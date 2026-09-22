/**
 * 每轮结束后的下一步建议：默认由模型根据本 Skill 工具目录 + Memory 生成；
 * 确认/取消/继续等门禁为确定性按钮；静态 help_suggestions 仅作最后兜底。
 *
 * 触发词（tools.triggers）同理：主路径由意图/规划模型决定，触发词仅启发式降级。
 */
import { chatCompletion } from '@/lib/rag/openai-compatible';
import type { RagProviderConfig } from '@/lib/rag/types';
import {
  formatMemoryForPlanner,
  formatToolCatalogForPlanner,
} from '@/lib/skills/agent-memory';
import {
  extractJsonObject,
  previewModelJsonFailure,
} from '@/lib/skills/parse-model-json';
import {
  resolveSkillAgentPolicy,
  type SkillDefinition,
} from '@/lib/skills/skill-definition';
import type { AgentJobStatus, SkillContext } from '@/lib/skills/types';

export type SuggestionGate = 'confirm' | 'continue' | 'failed' | 'restart';

export function gateSuggestions(gate: SuggestionGate): string[] {
  switch (gate) {
    case 'confirm':
      return ['确认', '取消'];
    case 'continue':
      return ['继续', '取消'];
    case 'failed':
      return ['继续', '重新开始', '取消'];
    case 'restart':
      return ['重新开始', '取消'];
    default:
      return [];
  }
}

function pipelineCreds(config: RagProviderConfig): {
  apiKey: string;
  baseUrl: string;
  model: string;
} | null {
  const apiKey = config.pipeline_api_key || config.api_key;
  const baseUrl = config.pipeline_base_url || config.base_url;
  const model = config.pipeline_chat_model || config.chat_model;
  if (!apiKey || !baseUrl || !model) return null;
  return { apiKey, baseUrl, model };
}

function staticFallbackSuggestions(def: SkillDefinition): string[] {
  const labels = def.tools.map((t) => t.label).filter(Boolean);
  if (labels.length) return labels.slice(0, 4);
  return (def.help_suggestions || []).slice(0, 4);
}

function normalizeSuggestionList(raw: unknown, max = 4): string[] {
  if (!Array.isArray(raw)) return [];
  const out: string[] = [];
  const seen = new Set<string>();
  for (const item of raw) {
    const s = String(item ?? '')
      .trim()
      .replace(/^[-*•]\s*/, '')
      .slice(0, 40);
    if (!s || seen.has(s)) continue;
    // 门禁词留给确定性路径，模型勿抢
    if (s === '确认' || s === '取消' || s === '确认执行') continue;
    seen.add(s);
    out.push(s);
    if (out.length >= max) break;
  }
  return out;
}

/**
 * 根据 job 状态选门禁；非门禁返回 null（走模型建议）。
 */
export function gateFromJobStatus(
  status: AgentJobStatus | string | null | undefined
): SuggestionGate | null {
  if (status === 'awaiting_confirm') return 'confirm';
  if (status === 'failed') return 'failed';
  if (status === 'running') return 'continue';
  return null;
}

export async function resolveNextSuggestions(params: {
  definition: SkillDefinition;
  config: RagProviderConfig;
  context?: SkillContext | null;
  userMessage?: string;
  /** 本轮发生了什么（短摘要，供模型） */
  turnSummary?: string;
  jobStatus?: AgentJobStatus | string | null;
  /** 显式门禁，优先于 jobStatus */
  gate?: SuggestionGate | null;
}): Promise<string[]> {
  const def = params.definition;
  const gate =
    params.gate ?? gateFromJobStatus(params.jobStatus ?? params.context?.job?.status);
  if (gate) return gateSuggestions(gate);

  const policy = resolveSkillAgentPolicy(def);
  const creds = pipelineCreds(params.config);
  const fallback = staticFallbackSuggestions(def);

  if (!policy.prefer_llm_plan || !creds) {
    return fallback;
  }

  const catalog = formatToolCatalogForPlanner(def);
  const memoryText = formatMemoryForPlanner(def, params.context || {});
  const turnSummary = (params.turnSummary || '').trim().slice(0, 1200);
  const userMessage = (params.userMessage || '').trim().slice(0, 400);

  try {
    const raw = await chatCompletion({
      baseUrl: creds.baseUrl,
      apiKey: creds.apiKey,
      model: creds.model,
      temperature: 0.3,
      maxTokens: 220,
      signal: AbortSignal.timeout(12_000),
      messages: [
        {
          role: 'system',
          content: [
            '你是开放平台 Skill 对话的「下一步建议」助手。只输出一行合法 JSON：',
            '{"suggestions":["建议1","建议2"],"confidence":0.9}',
            '规则（通用，勿假设特定业务场景）：',
            '1. suggestions 为 2～4 条中文短句，用户点选即作为下一轮输入；要具体可执行。',
            '2. 必须依据下方工具目录与 Memory 槽位；可引用工具 label，也可写成自然目标句。',
            '3. 不要输出「确认」「取消」「确认执行」；不要重复用户刚发过的整句。',
            '4. 若已有可交付产物（如 filePublicUrl），可建议打开/下载/再生成，但勿编造不存在的 Id。',
            '5. 不要输出 Markdown 或解释。',
            '',
            `Skill：${def.displayName}（${def.id}）`,
            '工具目录：',
            catalog || '（无）',
            'Memory：',
            memoryText || '（空）',
          ].join('\n'),
        },
        {
          role: 'user',
          content: [
            userMessage ? `用户本轮：${userMessage}` : '用户本轮：（无）',
            turnSummary ? `本轮结果摘要：\n${turnSummary}` : '本轮结果摘要：（无）',
            '请给出下一步建议。',
          ].join('\n'),
        },
      ],
    });

    const parsed = extractJsonObject(raw || '');
    const list = normalizeSuggestionList(
      parsed && typeof parsed === 'object'
        ? (parsed as { suggestions?: unknown }).suggestions
        : null
    );
    if (list.length >= 1) return list;

    if (policy.allow_heuristic_fallback) {
      console.warn(
        '[skill-next-suggestions] 模型建议无效，降级',
        previewModelJsonFailure(raw || '')
      );
      return fallback;
    }
    return fallback;
  } catch (e) {
    if (policy.allow_heuristic_fallback) {
      console.warn(
        '[skill-next-suggestions] 调用失败，降级',
        e instanceof Error ? e.message : e
      );
      return fallback;
    }
    return fallback;
  }
}
