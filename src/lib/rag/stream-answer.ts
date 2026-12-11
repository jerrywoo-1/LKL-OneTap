import type { ChatAttachment } from '@/lib/chat-attachments';
import {
  composeMessageWithAttachmentText,
  materializeChatAttachments,
} from '@/lib/chat-attachment-materialize';
import {
  chatCompletionResult,
  streamChatCompletion,
  pickUserVisibleCompletion,
  stripThinkingWrappers,
  type ChatCompletionMessage,
  type ChatContentPart,
} from '@/lib/rag/openai-compatible';
import {
  buildScenarioLockedAppendix,
  buildVerbatimBlocks,
  formatReferenceFooter,
  isGuideDocQuery,
  isSampleCodeQuery,
  isScenarioOrIntegrationQuery,
  pickGuideHitsForSummarize,
  tryComposeStructuredAnswer,
} from '@/lib/rag/compose-answer';
import { parseLlmTokenUsage } from '@/lib/open-api/invocation-meta';
import { type HistoryItem } from '@/lib/rag/resolve-followup';
import { buildGroundingConstraint, extractQueryAnchors } from '@/lib/rag/retrieval-contract';
import { runRagRetrieval } from '@/lib/rag/run-retrieval';
import {
  type RagProviderConfig,
  type RagHit,
} from '@/lib/rag/types';

const HISTORY_TURNS_DEFAULT = 10;

/** 按段落优先级截取，尽量保留路径/参数/注意事项，避免尾部 URL 被整段砍掉 */
function truncateForPrompt(content: string, maxChars: number): string {
  if (content.length <= maxChars) return content;

  const sections = content.split(/\n(?=##\s+)/).filter((s) => s.trim());
  const priorityOf = (s: string): number => {
    const t = s.trim();
    if (/^##\s*概览/.test(t) || /^(API ID|名称|分类|方法|路径|简介|官方文档)/m.test(t)) {
      return 0;
    }
    if (/^##\s*请求示例/.test(t)) return 1;
    if (/^##\s*请求参数/.test(t)) return 2;
    if (/^##\s*响应示例/.test(t)) return 3;
    if (/^##\s*注意事项|使用说明|使用逻辑/.test(t)) return 4;
    if (/^##\s*响应字段/.test(t)) return 5;
    if (/^##\s*错误码/.test(t)) return 6;
    return 7;
  };

  const order = sections.map((s, i) => ({ s, i, p: priorityOf(s) }));
  order.sort((a, b) => a.p - b.p || a.i - b.i);

  const selected = new Set<number>();
  let used = 0;
  for (const item of order) {
    const cost = item.s.length + (used > 0 ? 2 : 0);
    if (used + cost > maxChars) {
      if (item.p <= 2 && !selected.has(item.i)) {
        const remain = maxChars - used - 2;
        if (remain > 200) {
          sections[item.i] = `${item.s.slice(0, remain)}\n…（本节已截断）`;
          selected.add(item.i);
          used += remain + 2;
        }
      }
      continue;
    }
    selected.add(item.i);
    used += cost;
  }

  if (selected.size === 0) {
    return `${content.slice(0, maxChars)}\n…（已截断）`;
  }

  return sections.filter((_, i) => selected.has(i)).join('\n\n');
}

function agentPromptLayers(config: RagProviderConfig): string[] {
  const lines: string[] = [];
  if (config.persona) {
    lines.push(`【人设】${config.persona}`);
  }
  if (config.system_prompt_extra) {
    lines.push(`【补充要求】${config.system_prompt_extra}`);
  }
  if (config.answer_style === 'strict') {
    lines.push('【策略】严谨模式：少寒暄，优先给出可核对的结论；不要扩写知识库没有的内容。');
  } else if (config.answer_style === 'tutorial') {
    lines.push(
      '【策略】讲解模式：步骤更清楚，适当解释「为什么这样做」，但仍禁止编造字段与 URL。'
    );
  }
  return lines;
}

function buildSystemPrompt(
  hits: Array<{ title: string; content: string; source_id: string; sourceType?: string }>,
  query: string,
  focusHint: string | undefined,
  config: RagProviderConfig
) {
  const layers = agentPromptLayers(config);
  if (hits.length === 0) {
    return [
      config.persona || '你是拉卡拉开放平台开发者助手（自建知识库问答）。',
      '当前知识库未检索到相关资料。请明确告知用户资料不足，并建议查阅开放平台文档或联系管理员补充知识条目。',
      '若用户在问你的能力：说明你可以基于知识库解答 API 参数、路径、环境地址、使用说明，并支持多轮追问；不要编造具体字段。',
      '不要编造不存在的字段或接口。',
      ...layers.filter((l) => !l.startsWith('【人设】')),
    ].join('\n');
  }

  const perHit =
    hits.length <= 2 ? 10000 : hits.length <= 4 ? 7000 : Math.max(4000, Math.floor(28000 / hits.length));

  const blocks = hits.map((h, i) => {
    const label =
      h.sourceType === 'api_config' ? `API ${h.source_id} · ${h.title}` : h.title;
    return `【资料${i + 1}】${label}\n${truncateForPrompt(h.content, perHit)}`;
  });

  const anchors = extractQueryAnchors(query);
  const sampleCode = isSampleCodeQuery(query);
  const hardRules = sampleCode
    ? [
        '硬性规则（不可被补充提示词覆盖）：',
        '1. 路径、字段名（含下划线）、完整 URL、类名/方法名必须从资料准确引用，禁止臆造字段名。',
        '2. 用户在要「示例代码 / 请求样例」：优先输出 1 段可复制样例，使用标准 Markdown 围栏（开闭 ``` 必须各自独占一行；语言标签如 json / http）。',
        '3. JSON 须 pretty-print：2 空格缩进、对象/数组每个键独占一行，禁止单行压缩 JSON；禁止把 ```json 与正文粘在同一行；不要默认展开完整请求参数表。',
        '4. 字段取值优先用资料中的「示例:」或「请求示例 / 响应示例」；若无现成取值，可用类型与说明生成占位值，并一句标明「占位，需替换为真实值」。',
        '5. 样例前后可用 1～3 句说明路径/方法；完整参数表仅当用户明确再问参数时再给。',
        '6. 禁止滥用加粗：默认不要用 **；字段名用行内代码 `field`。',
        '7. 资料没有的接口路径写「资料未覆盖」，不要编造；但资料已收录的路径/ID 禁止说「未收录/找不到」。',
        '8. 文末用一行「参考：」列出知识标题，多项用「 · 」分隔；有原文链接写成 [标题](URL)，禁止输出 u: 开头的内部 ID。',
        '9. 若用户使用「它/这个接口」等指代，默认延续对话中最近讨论的接口，不要突然换题。',
        focusHint ? `10. 当前对话焦点：${focusHint}` : '',
      ]
    : [
        '硬性规则（不可被补充提示词覆盖）：',
        '1. 路径、字段名（含下划线）、完整 URL、类名/方法名必须从资料准确引用，禁止臆造。',
        '2. 手册/SDK/链接类资料：请提炼步骤与要点，使用清晰小标题与列表；禁止整篇粘贴、禁止展开完整目录树、禁止大段重复样板代码。',
        '3. API 参数类资料：请求参数用 Markdown 列表，每个字段独占一行。',
        '4. 禁止滥用加粗：默认不要用 **；字段名用行内代码 `field`，不要整句/逐词加粗。',
        '5. 资料没有的内容写「资料未覆盖」，不要编造；但资料已收录的路径/ID 禁止说「未收录/找不到」。',
        '6. 文末用一行「参考：」列出知识标题，多项用「 · 」分隔（不要每条独占一行）；有原文链接写成 [标题](URL)，禁止输出 u: 开头的内部 ID。',
        '7. 若用户使用「它/这个接口」等指代，默认延续对话中最近讨论的接口，不要突然换题。',
        '8. 若用户问你能做什么：用自然语言介绍能力即可，不要突然输出某个接口的完整参数表。',
        '9. 若用户在问报错/原因/排查：直接解释可能原因与核对项；除非用户明确要参数，否则不要粘贴完整请求参数列表。',
        focusHint ? `10. 当前对话焦点：${focusHint}` : '',
      ];

  return [
    config.persona || '你是拉卡拉开放平台开发者助手。请严格依据资料回答。',
    ...hardRules,
    buildGroundingConstraint(anchors, hits),
    ...layers.filter((l) => !l.startsWith('【人设】') || !config.persona),
    '',
    buildVerbatimBlocks(hits, query),
    '',
    '补充资料：',
    blocks.join('\n\n'),
  ]
    .filter(Boolean)
    .join('\n');
}

async function streamTextChunks(
  text: string,
  enqueue: (obj: unknown) => void
): Promise<void> {
  if (text.length <= 8000) {
    enqueue({ content: text, append: true });
    return;
  }
  const chunkSize = 100;
  for (let i = 0; i < text.length; i += chunkSize) {
    enqueue({ content: text.slice(i, i + chunkSize), append: true });
  }
}

function sanitizeLeadIn(raw: string): string {
  let t = raw.trim();
  if (!t) return '';
  // 去掉模型误贴的代码块/参数列表
  if (/^[-*`#]/.test(t) && t.includes('`') && t.length > 200) return '';
  if (/###\s*请求参数|out_order_no|参考：/.test(t)) {
    t = t.split(/\n###\s*请求参数|\n参考：/)[0]?.trim() || '';
  }
  // 限制长度，避免模型偷写长文
  if (t.length > 280) t = `${t.slice(0, 280).trim()}…`;
  return t;
}

/**
 * 本地已有标准答案：模型只写短引导，正文由服务端原样拼接（禁止改字段/URL）。
 */
async function streamPolishedLockedAnswer(params: {
  question: string;
  lockedBody: string;
  topicLabel: string;
  config: RagProviderConfig;
  enqueue: (obj: unknown) => void;
}): Promise<void> {
  const { question, lockedBody, topicLabel, config, enqueue } = params;

  // 严谨模式：不润色，直接原文
  if (config.answer_style === 'strict') {
    await streamTextChunks(lockedBody, enqueue);
    return;
  }

  let leadIn = '';
  try {
    const layers = agentPromptLayers(config);
    const result = await chatCompletionResult({
      baseUrl: config.base_url,
      apiKey: config.api_key,
      model: config.chat_model,
      temperature: config.answer_style === 'tutorial' ? 0.5 : 0.4,
      maxTokens: config.answer_style === 'tutorial' ? 180 : 120,
      messages: [
        {
          role: 'system',
          content: [
            config.persona || '你是拉卡拉开放平台开发者助手。',
            '系统即将在你的文字后面【原样粘贴】一份标准答案（含参数/路径/URL）。',
            '你只输出 1～3 句中文引导，承接用户问题与答案主题，语气专业友好。',
            '禁止：复述任何字段名、路径、URL、参数表；禁止「根据知识库」开头；禁止 Markdown 标题与列表。',
            ...layers.filter((l) => !l.startsWith('【人设】')),
          ].join('\n'),
        },
        {
          role: 'user',
          content: `用户问题：${question}\n答案主题：${topicLabel}\n请只输出引导语：`,
        },
      ],
    });
    leadIn = sanitizeLeadIn(pickUserVisibleCompletion(result));
    if (result.usage) enqueue({ usage: result.usage });
  } catch (err) {
    console.warn('[rag] polish lead-in failed, fallback raw answer:', err);
  }

  if (leadIn) {
    await streamTextChunks(`${leadIn}\n\n${lockedBody}`, enqueue);
  } else {
    await streamTextChunks(lockedBody, enqueue);
  }
}

/** 压缩手册正文：折叠目录树，减少模型照抄动机 */
function compressGuideContentForPrompt(content: string, maxChars: number): string {
  let t = content.replace(/^来源:\s*\S+\s*\n+/m, '').trim();
  // ASCII/Unicode 目录树连续行
  t = t.replace(
    /(?:^[ \t]*[│├└─┌┐┘┴┬┤|\\/`+*.]+[^\n]*\n){6,}/gm,
    '（目录结构已省略：回答时概括模块用途即可，勿展开整棵树）\n'
  );
  // 超长纯缩进树状列表
  t = t.replace(/(?:^[ \t]{2,}[\w./-]+\/?\s*\n){10,}/gm, '（文件列表已省略）\n');
  return truncateForPrompt(t, maxChars);
}

/**
 * 手册 / SDK / 链接文档：模型精简提炼后输出（非整篇粘贴）。
 * 先非流式生成完整答案再 append，避免流式误判造成乱码。
 */
async function streamGuideSummarizedAnswer(params: {
  question: string;
  hits: RagHit[];
  history: HistoryItem[];
  config: RagProviderConfig;
  enqueue: (obj: unknown) => void;
}): Promise<void> {
  const { question, hits, history, config, enqueue } = params;
  const guides = pickGuideHitsForSummarize(hits, 2);
  const layers = agentPromptLayers(config);
  const styleHint =
    config.answer_style === 'tutorial'
      ? '讲解稍详细，步骤写清楚。'
      : config.answer_style === 'strict'
        ? '条目化、少铺垫，但仍要覆盖完整对接步骤。'
        : '专业清晰，步骤完整。';

  const materials = guides
    .map(
      (h, i) =>
        `【资料${i + 1} · ${h.title}】\n${compressGuideContentForPrompt(h.content, 12000)}`
    )
    .join('\n\n');

  const sampleCode = isSampleCodeQuery(question);
  const system = [
    config.persona || '你是拉卡拉开放平台开发者助手。',
    '任务：根据【资料】回答用户问题；只使用与问题相关的资料要点，忽略无关段落。',
    '篇幅与结构：',
    '1. 全文应完整可用，禁止只输出一句概述。',
    '2. 结构按「用户问题」组织，不要套用固定模板。',
    '   - 若问 SDK/安装/配置：可用 概述 → 获取与安装 → 配置 → 调用步骤 → 注意事项 → 参考',
    '   - 若问退款/退货/支付等业务：用 概述 → 适用场景 → 关键步骤/接口 → 注意事项 → 参考；禁止写 Composer/PHP 安装除非问题明确问 SDK。',
    '3. 提炼资料要点，使用 Markdown；类名、字段、路径须与资料一致，禁止臆造。',
    '4. 禁止滥用加粗：默认不要用 **；字段名用行内代码 `field`，不要整句/逐词加粗。',
    sampleCode
      ? '5. 用户明确要示例代码：基于资料字段与示例值组 1 段样例（``` 开闭各自独占一行；语言 json/http）；JSON 须 2 空格缩进、每键一行，禁止单行压缩；无完整现成示例时可用占位值并标明需替换。'
      : '5. 代码仅在资料有完整示例且与问题相关时给出，最多 1 段短示例。',
    '6. 文末用一行「参考：」写知识标题，多项用「 · 」分隔；有「来源:」URL 时写成 [标题](URL)，禁止输出 u: 内部 ID。',
    buildGroundingConstraint(extractQueryAnchors(question), guides),
    styleHint,
    ...layers.filter((l) => !l.startsWith('【人设】')),
    '',
    materials,
  ].join('\n');

  const hist = history
    .filter((h) => h.role === 'user' || h.role === 'assistant')
    .slice(-4)
    .map((h) => ({ role: h.role as 'user' | 'assistant', content: h.content }));

  const messages: Array<{ role: 'system' | 'user' | 'assistant'; content: string }> = [
    { role: 'system', content: system },
    ...hist,
    {
      role: 'user',
      content: `${question}\n\n请紧扣上述问题作答；资料若与问题无关请明确说明并忽略。`,
    },
  ];

  const emit = async (text: string) => {
    const cleaned = text.trim();
    if (!cleaned) return false;
    enqueue({ content: cleaned, append: true });
    return true;
  };

  try {
    let result = await chatCompletionResult({
      baseUrl: config.base_url,
      apiKey: config.api_key,
      model: config.chat_model,
      temperature: 0.3,
      maxTokens: 2000,
      messages,
    });
    if (result.usage) enqueue({ usage: result.usage });
    let text = pickUserVisibleCompletion(result);

    // 过短则加强制指令再生成一次
    if (text.trim().length < 280) {
      result = await chatCompletionResult({
        baseUrl: config.base_url,
        apiKey: config.api_key,
        model: config.chat_model,
        temperature: 0.35,
        maxTokens: 2000,
        messages: [
          ...messages,
          {
            role: 'assistant',
            content: text.trim() || '（过短）',
          },
          {
            role: 'user',
            content:
              '上一答过短。请重新紧扣用户问题完整作答，总字数不少于 280 字；不要写与问题无关的 SDK 安装步骤。只输出最终正文，不要思考过程。',
          },
        ],
      });
      if (result.usage) enqueue({ usage: result.usage });
      text = pickUserVisibleCompletion(result);
    }

    const withRef = appendGuideCitations(text, guides);
    if (await emit(withRef)) return;
  } catch (err) {
    console.warn('[rag] guide summarize non-stream failed, fallback stream:', err);
  }

  const upstream = await streamChatCompletion({
    baseUrl: config.base_url,
    apiKey: config.api_key,
    model: config.chat_model,
    temperature: 0.3,
    maxTokens: 2000,
    messages,
  });
  await pipeOpenAiSseToEnqueue(upstream, enqueue);
  const footer = formatReferenceFooter(guides);
  if (footer) {
    enqueue({ content: `\n\n${footer}`, append: true });
  }
}

function appendGuideCitations(
  text: string,
  guides: Array<{ title: string; content: string; source_id: string; sourceType?: string }>
): string {
  const body = text.trim();
  if (!body) return body;
  if (/参考：\s*\[/.test(body) || /https?:\/\//i.test(body.split('参考：')[1] || '')) {
    // 已有可点链接则去掉可能混入的 u: 行；并把多行「参考：」收成一行
    const cleaned = body.replace(/\n?参考：\s*`?u:[a-f0-9]+`?/gi, '').trim();
    return compactReferenceLines(cleaned);
  }
  const footer = formatReferenceFooter(guides);
  const cleaned = body.replace(/\n?参考：\s*.+$/gim, '').trim();
  if (!footer) return cleaned;
  return `${cleaned}\n\n${footer}`;
}

/** 把连续多行「参考：xxx」收成单行「参考：a · b」 */
function compactReferenceLines(text: string): string {
  const lines = text.split('\n');
  const out: string[] = [];
  let i = 0;
  while (i < lines.length) {
    const line = lines[i];
    if (!/^参考[：:]/.test(line.trim())) {
      out.push(line);
      i += 1;
      continue;
    }
    const parts: string[] = [];
    while (i < lines.length) {
      const cur = lines[i].trim();
      if (!cur) {
        // 参考块内空行：若下一行仍是参考则跳过，否则结束
        const next = lines[i + 1]?.trim() || '';
        if (/^参考[：:]/.test(next)) {
          i += 1;
          continue;
        }
        break;
      }
      if (!/^参考[：:]/.test(cur)) break;
      const body = cur.replace(/^参考[：:]\s*/, '').trim();
      if (body && !parts.includes(body)) parts.push(body);
      i += 1;
    }
    if (parts.length > 0) out.push(`参考：${parts.join(' · ')}`);
  }
  return out.join('\n').trim();
}

async function pipeOpenAiSseToEnqueue(
  upstream: ReadableStream<Uint8Array>,
  enqueue: (obj: unknown) => void
): Promise<void> {
  const reader = upstream.getReader();
  const decoder = new TextDecoder();
  let buffer = '';

  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    buffer += decoder.decode(value, { stream: true });
    const lines = buffer.split('\n');
    buffer = lines.pop() || '';

    for (const line of lines) {
      const trimmed = line.trim();
      if (!trimmed.startsWith('data:')) continue;
      const payload = trimmed.slice(5).trim();
      if (!payload || payload === '[DONE]') continue;
      try {
        const parsed = JSON.parse(payload) as {
          choices?: Array<{
            delta?: { content?: string; reasoning_content?: string };
          }>;
          usage?: unknown;
        };
        const delta = parsed.choices?.[0]?.delta?.content;
        // 忽略 reasoning_content，避免推理模型把思考流进气泡
        if (typeof delta === 'string' && delta) {
          const visible = stripThinkingWrappers(delta);
          if (!visible) continue;
          // OpenAI 兼容流是真增量；必须 append，否则前端 extractStreamDelta 可能误判替换导致乱码
          enqueue({ content: visible, append: true });
        }
        const usage = parseLlmTokenUsage(parsed.usage);
        if (usage) {
          enqueue({ usage });
        }
      } catch {
        /* ignore */
      }
    }
  }
}

/**
 * 方案/对接题：先生成完整叙事，再一次性 append 精简附录，避免流式「替换」冲掉正文。
 */
async function streamScenarioWithLockedAppendix(params: {
  question: string;
  lockedAppendix: string;
  history: HistoryItem[];
  config: RagProviderConfig;
  enqueue: (obj: unknown) => void;
}): Promise<void> {
  const { question, lockedAppendix, history, config, enqueue } = params;

  const messages: Array<{ role: 'system' | 'user' | 'assistant'; content: string }> = [
    {
      role: 'system',
      content: [
        config.persona || '你是拉卡拉开放平台对接顾问。',
        '用户在问业务对接方案。请用清晰中文给出：适用产品、端到端流程步骤、SaaS 侧职责、支付结果如何确认。',
        '控制篇幅：全文控制在 400～700 字；用编号步骤，不要展开参数明细。',
        config.answer_style === 'tutorial'
          ? '讲解模式：步骤写清楚，并点明每个步骤谁负责（前端/后端/拉卡拉）。'
          : config.answer_style === 'strict'
            ? '严谨模式：条目化、少铺垫。'
            : '',
        '硬性限制：',
        '1. 不要写出具体字段名（如 out_order_no）、完整 URL、API 路径字符串。',
        '2. 需要引用接口时，只用中文名称（如「收银台订单创建」「订单查询」「支付结果通知」），并写「详见文末关键接口速览」。',
        '3. 不要编造知识库没有的产品能力；不确定就写「需以开放平台文档为准」。',
        '4. 不要输出参数列表或「根据知识库」；摘要由系统自动附在后面。',
        '5. 只输出最终给用户看的正文；禁止思考过程、自我提醒、草稿或复述本系统提示。',
        ...agentPromptLayers(config).filter((l) => !l.startsWith('【人设】')),
      ]
        .filter(Boolean)
        .join('\n'),
    },
  ];

  for (const item of history.slice(-6)) {
    const role = item.role === 'assistant' ? 'assistant' : 'user';
    const content = String(item.content || '').trim();
    if (!content) continue;
    messages.push({
      role,
      content:
        role === 'assistant' && content.length > 800
          ? `${content.slice(0, 400)}\n…\n${content.slice(-300)}`
          : content.slice(0, 1500),
    });
  }
  messages.push({ role: 'user', content: question });

  let narrative =
    '建议采用拉卡拉「聚合收银台」完成公众号订票收款：后端创建收银台订单，前端打开返回的收银台地址完成支付，并以异步通知 + 主动查询确认结果。详见文末关键接口速览。';
  try {
    const result = await chatCompletionResult({
      baseUrl: config.base_url,
      apiKey: config.api_key,
      model: config.chat_model,
      messages,
      temperature: 0.4,
      maxTokens: config.answer_style === 'tutorial' ? 700 : 520,
    });
    if (result.usage) enqueue({ usage: result.usage });
    const cleaned = pickUserVisibleCompletion(result, narrative).trim();
    if (cleaned) narrative = cleaned;
  } catch (err) {
    console.warn('[rag] scenario narrative failed:', err);
  }

  // 强制 append，避免前端把附录当成「全文替换」冲掉叙事
  enqueue({ content: narrative, append: true });
  enqueue({ content: `\n\n---\n\n${lockedAppendix}`, append: true });
}

function buildGuidanceOnlySystemPrompt(config: RagProviderConfig): string {
  const layers = agentPromptLayers(config);
  return [
    config.persona || '你是拉卡拉开放平台开发者助手。',
    '当前处于 Skill 指导模式：请严格遵循【补充要求】中的 Skill 指引与用户对话。',
    '聚焦 Skill 业务流程与追问；不要编造指引中未出现的接口路径、字段或 URL。',
    '若用户问到具体 API 细节而指引未覆盖，可说明需查阅开放平台文档，勿臆造参数表。',
    ...layers.filter((l) => !l.startsWith('【人设】')),
  ].join('\n');
}

function buildAgentOnlySystemPrompt(config: RagProviderConfig): string {
  const layers = agentPromptLayers(config);
  return [
    config.persona || '你是拉卡拉开放平台开发者助手。',
    '当前专家未连接系统知识库：请仅依据人设与补充要求回答，不要假装已检索知识库或编造接口字段、路径与 URL。',
    '资料不足时如实说明，并建议用户查阅开放平台文档或改用已连接知识库的专家。',
    ...layers.filter((l) => !l.startsWith('【人设】')),
  ].join('\n');
}

async function streamNoRetrievalAnswer(params: {
  message: string;
  history?: HistoryItem[];
  config: RagProviderConfig;
  systemPrompt: string;
  answerMode: string;
  stepLabel: string;
}): Promise<ReadableStream> {
  const { message, history = [], config } = params;

  return new ReadableStream({
    async start(controller) {
      let closed = false;
      const enqueue = (obj: unknown) => {
        if (closed) return;
        controller.enqueue(
          new TextEncoder().encode(`data: ${JSON.stringify(obj)}\n\n`)
        );
      };
      const close = () => {
        if (closed) return;
        closed = true;
        try {
          controller.enqueue(new TextEncoder().encode('data: [DONE]\n\n'));
        } catch {
          /* ignore */
        }
        controller.close();
      };

      try {
        enqueue({ status: { phase: 'answering' } });
        enqueue({
          meta: {
            answerMode: params.answerMode,
            steps: [params.stepLabel],
          },
        });

        const messages: Array<{
          role: 'system' | 'user' | 'assistant';
          content: string;
        }> = [{ role: 'system', content: params.systemPrompt }];

        const historyLimit = Math.max(0, config.history_turns ?? HISTORY_TURNS_DEFAULT);
        for (const item of history.slice(-historyLimit)) {
          const role = item.role === 'assistant' ? 'assistant' : 'user';
          const content = String(item.content || '').trim();
          if (!content) continue;
          const clipped =
            role === 'assistant' && content.length > 1800
              ? `${content.slice(0, 900)}\n…\n${content.slice(-700)}`
              : content.slice(0, 3000);
          messages.push({ role, content: clipped });
        }
        messages.push({ role: 'user', content: message });

        const upstream = await streamChatCompletion({
          baseUrl: config.base_url,
          apiKey: config.api_key,
          model: config.chat_model,
          messages,
          temperature: 0.35,
        });
        await pipeOpenAiSseToEnqueue(upstream, enqueue);
        close();
      } catch (error) {
        const msg = error instanceof Error ? error.message : '对话失败';
        enqueue({ content: `\n\n[错误] ${msg}` });
        close();
      }
    },
  });
}

/**
 * 指导类 Skill：仅包内 instructions 对话，不跑知识库检索。
 */
export async function streamGuidanceOnlyAnswer(params: {
  message: string;
  history?: HistoryItem[];
  config: RagProviderConfig;
}): Promise<ReadableStream> {
  return streamNoRetrievalAnswer({
    ...params,
    systemPrompt: buildGuidanceOnlySystemPrompt(params.config),
    answerMode: 'skill_guidance',
    stepLabel: '回答模式：Skill 包内指引（未检索知识库）',
  });
}

/**
 * 场景专家关闭系统知识库：仅人设 / 补充要求对话。
 */
export async function streamAgentOnlyAnswer(params: {
  message: string;
  history?: HistoryItem[];
  config: RagProviderConfig;
}): Promise<ReadableStream> {
  return streamNoRetrievalAnswer({
    ...params,
    systemPrompt: buildAgentOnlySystemPrompt(params.config),
    answerMode: 'agent_only',
    stepLabel: '回答模式：专家人设（未连接系统知识库）',
  });
}

function buildUserContentWithImages(
  text: string,
  imageDataUrls: string[]
): string | ChatContentPart[] {
  if (!imageDataUrls.length) return text;
  const parts: ChatContentPart[] = [{ type: 'text', text }];
  for (const url of imageDataUrls.slice(0, 5)) {
    parts.push({ type: 'image_url', image_url: { url } });
  }
  return parts;
}

/**
 * OxAgent 问答：
 * - 事实题：模型短引导 + 锁定正文
 * - 方案/对接题：模型写叙事 + 锁定接口附录
 * - 其它：对话模型（带检索资料）
 * - 有附件时：文档抽正文注入；图片走多模态
 */
export async function streamRagAnswer(params: {
  message: string;
  history?: HistoryItem[];
  config: RagProviderConfig;
  attachments?: ChatAttachment[] | null;
}): Promise<ReadableStream> {
  const { history = [], config } = params;
  if (config.use_rag === false) {
    // 专家关闭知识库：有附件时仍走下方多模态路径（不检索）；无附件则仅人设对话
    const hasAtt =
      Array.isArray(params.attachments) && params.attachments.length > 0;
    if (!hasAtt) {
      return streamAgentOnlyAnswer({
        message: params.message,
        history,
        config,
      });
    }
  }
  const encoder = new TextEncoder();

  return new ReadableStream({
    async start(controller) {
      let closed = false;
      const enqueue = (obj: unknown) => {
        if (closed) return;
        controller.enqueue(encoder.encode(`data: ${JSON.stringify(obj)}\n\n`));
      };
      const close = () => {
        if (closed) return;
        closed = true;
        try {
          controller.enqueue(encoder.encode('data: [DONE]\n\n'));
        } catch {
          /* ignore */
        }
        controller.close();
      };

      try {
        const materialized = await materializeChatAttachments(params.attachments);
        const hasAttachments =
          materialized.imageDataUrls.length > 0 ||
          materialized.textBlocks.length > 0 ||
          materialized.notes.length > 0;
        const message = hasAttachments
          ? composeMessageWithAttachmentText(params.message, materialized)
          : params.message;

        const skipKb = config.use_rag === false;
        const retrieval = skipKb
          ? {
              empty: true as const,
              emptyMessage: '',
              turnHistory: history,
              answerQuery: message,
              retrievalQuery: message,
              queryRewritten: false,
              followupResolved: false,
              preferred: null,
              hits: [] as RagHit[],
              reranked: false,
              steps: ['检索：已跳过（专家未连接系统知识库）'],
            }
          : await runRagRetrieval({
              message,
              history,
              config,
              onProgress: (event) => {
                if (event.status) enqueue({ status: event.status });
                if (event.meta) enqueue({ meta: event.meta });
              },
            });

        // 有附件时：即便知识库为空也允许走模型（看图 / 读文档）
        if (retrieval.empty && !hasAttachments && !skipKb) {
          enqueue({
            content:
              retrieval.emptyMessage ||
              '知识库为空或条目均未启用。请管理员在「系统设置 → AI Agent → 知识与检索」中新增条目后再试。',
          });
          close();
          return;
        }

        const {
          turnHistory,
          answerQuery,
          retrievalQuery,
          queryRewritten,
          followupResolved,
          preferred,
          hits,
          reranked,
          steps: retrievalSteps,
        } = retrieval.empty
          ? {
              turnHistory: history,
              answerQuery: message,
              retrievalQuery: message,
              queryRewritten: false,
              followupResolved: false,
              preferred: null,
              hits: [] as RagHit[],
              reranked: false,
              steps: skipKb
                ? ['检索：已跳过（专家未连接系统知识库）']
                : ['检索：已跳过（知识库为空，附件直答）'],
            }
          : retrieval;
        const steps = [...retrievalSteps];
        const preferredForAnswer = preferred || undefined;

        const emitAnswerMode = (mode: string, label: string) => {
          const last = steps[steps.length - 1] || '';
          if (!last.startsWith('回答模式：')) {
            steps.push(`回答模式：${label}`);
          } else {
            steps[steps.length - 1] = `回答模式：${label}`;
          }
          enqueue({
            meta: {
              answerMode: mode,
              steps: [...steps],
              retrievalQuery,
              queryRewritten,
              reranked,
              followupResolved,
              citations: hits.map((h) => ({
                apiId: h.source_id,
                title: h.title,
                score: Number(h.score.toFixed(4)),
                documentId: h.documentId,
                sourceType: h.sourceType,
              })),
            },
          });
        };

        enqueue({ status: { phase: 'answering' } });

        // 有用户附件时优先走模型综合（避免被 API 事实锁定抢走）
        if (!hasAttachments) {
          const composed = tryComposeStructuredAnswer(
            answerQuery,
            hits,
            preferredForAnswer
          );

          if (composed) {
            const topic =
              preferredForAnswer?.title ||
              preferredForAnswer?.apiId ||
              hits[0]?.title ||
              '接口资料';
            emitAnswerMode('locked_polish', '事实锁定');
            await streamPolishedLockedAnswer({
              question: message,
              lockedBody: composed,
              topicLabel: topic,
              config,
              enqueue,
            });
            close();
            return;
          }

          const wantsGuideSummarize =
            isGuideDocQuery(message) || isGuideDocQuery(answerQuery);
          if (
            config.enable_guide_summarize !== false &&
            wantsGuideSummarize &&
            pickGuideHitsForSummarize(hits, 1).length > 0
          ) {
            emitAnswerMode('guide_summarize', '手册提炼');
            await streamGuideSummarizedAnswer({
              question: message,
              hits,
              history: turnHistory,
              config,
              enqueue,
            });
            close();
            return;
          }

          if (
            config.enable_scenario_locked !== false &&
            (isScenarioOrIntegrationQuery(message) ||
              isScenarioOrIntegrationQuery(answerQuery))
          ) {
            const appendix = buildScenarioLockedAppendix(hits, preferredForAnswer);
            if (appendix) {
              emitAnswerMode('scenario_locked', '方案附录');
              await streamScenarioWithLockedAppendix({
                question: message,
                lockedAppendix: appendix,
                history: turnHistory,
                config,
                enqueue,
              });
              close();
              return;
            }
          }
        }

        emitAnswerMode(
          hasAttachments ? 'llm_with_attachments' : 'llm',
          hasAttachments ? '附件综合' : '模型综合'
        );
        const focusHint = preferredForAnswer
          ? [
              preferredForAnswer.title,
              preferredForAnswer.apiId ? `\`${preferredForAnswer.apiId}\`` : '',
            ]
              .filter(Boolean)
              .join(' ')
          : '';

        const systemContent = hits.length
          ? buildSystemPrompt(
              hits,
              answerQuery,
              focusHint || undefined,
              config
            )
          : [
              config.persona || '你是拉卡拉开放平台开发者助手。',
              '用户上传了附件。请结合附件内容回答；无法识别时说明原因并给出下一步建议。',
              '不要编造附件里不存在的字段或印章信息。',
            ].join('\n');

        const messages: ChatCompletionMessage[] = [
          { role: 'system', content: systemContent },
        ];

        const historyLimit = Math.max(0, config.history_turns ?? HISTORY_TURNS_DEFAULT);
        for (const item of turnHistory.slice(-historyLimit)) {
          const role = item.role === 'assistant' ? 'assistant' : 'user';
          const content = String(item.content || '').trim();
          if (!content) continue;
          const clipped =
            role === 'assistant' && content.length > 1800
              ? `${content.slice(0, 900)}\n…\n${content.slice(-700)}`
              : content.slice(0, 3000);
          messages.push({ role, content: clipped });
        }
        messages.push({
          role: 'user',
          content: buildUserContentWithImages(
            message,
            materialized.imageDataUrls
          ),
        });

        const upstream = await streamChatCompletion({
          baseUrl: config.base_url,
          apiKey: config.api_key,
          model: config.chat_model,
          messages,
          temperature: 0.3,
        });
        await pipeOpenAiSseToEnqueue(upstream, enqueue);

        close();
      } catch (error) {
        const msg = error instanceof Error ? error.message : 'OxAgent 问答失败';
        enqueue({ content: `\n\n[错误] ${msg}` });
        close();
      }
    },
  });
}
