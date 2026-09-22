/**
 * 检索前查询改写：口语补充检索词。
 * 契约：只许加词，不可丢掉显式锚点；失败 fail-open 回退原句。
 */
import { chatCompletion } from '@/lib/rag/openai-compatible';
import type { RagProviderConfig } from '@/lib/rag/types';
import {
  isSdkOrClientGuideQuery,
  isScenarioOrIntegrationQuery,
} from '@/lib/rag/compose-answer';
import {
  ensureAnchorsInQuery,
  extractQueryAnchors,
  type QueryAnchors,
} from '@/lib/rag/retrieval-contract';

/** @deprecated 使用 extractQueryAnchors；保留导出以免外部引用断裂 */
export function extractApiPaths(text: string): string[] {
  return extractQueryAnchors(text).paths;
}

function needsRewrite(question: string, retrievalQuery: string, anchors: QueryAnchors): boolean {
  const q = question.trim();
  if (q.length < 4) return false;
  // 已很具体的参数题
  if (/^[`'"「]?[a-z0-9_.]+[`'"」]?\s*(是什么|什么意思|是否必填|必填吗)/i.test(q)) {
    return false;
  }
  // 锚点很多且问句本身已是检索友好串：不必改写
  if (anchors.all.length >= 2 && q.length <= 200) {
    // 仍允许对纯口语包装句改写，但下方会强制拼回锚点
  }
  if (q === retrievalQuery && q.length <= 12 && !/对接|怎么|如何|SDK/i.test(q)) {
    return false;
  }
  return (
    isSdkOrClientGuideQuery(q) ||
    isScenarioOrIntegrationQuery(q) ||
    /怎么|如何|什么|哪些|对接|接入|集成|流程|步骤|示例/.test(q) ||
    q.length !== retrievalQuery.length
  );
}

/**
 * 产出用于 embedding/关键词检索的查询句；不改变面向用户的 answerQuery。
 */
export async function rewriteRetrievalQuery(params: {
  question: string;
  retrievalQuery: string;
  config: RagProviderConfig;
}): Promise<{ query: string; rewritten: boolean; anchors: QueryAnchors }> {
  const { question, retrievalQuery, config } = params;
  const base = (retrievalQuery || question).trim();
  const anchors = extractQueryAnchors(`${question}\n${base}`);

  if (!config.query_rewrite_enabled) {
    return { query: ensureAnchorsInQuery(base, anchors), rewritten: false, anchors };
  }
  const apiKey = config.pipeline_api_key || config.api_key;
  const baseUrl = config.pipeline_base_url || config.base_url;
  const model = config.pipeline_chat_model || config.chat_model;
  if (!apiKey || !model) {
    return { query: ensureAnchorsInQuery(base, anchors), rewritten: false, anchors };
  }
  if (!needsRewrite(question, base, anchors)) {
    return { query: ensureAnchorsInQuery(base, anchors), rewritten: false, anchors };
  }

  try {
    const raw = await chatCompletion({
      baseUrl,
      apiKey,
      model,
      temperature: 0.1,
      maxTokens: 160,
      messages: [
        {
          role: 'system',
          content: [
            '你是检索查询改写器。根据用户问题，输出一句用于在拉卡拉开放平台知识库检索的查询文本。',
            '硬性规则：',
            '1. 只输出一行，不要解释、不要引号、不要 Markdown。',
            '2. 只能「补充」检索词，禁止删除用户原文中的路径、API ID、URL、字段名（含下划线标识符）。',
            '3. 可增加同义词或产品名；不要把问题改成另一个无关接口。',
            '4. 若问 SDK/对接：突出语言与 SDK，不要改成某个具体交易加密接口名。',
            '5. 有路径/ID 时原样保留；无锚点时长度约 8～40 字。',
          ].join('\n'),
        },
        {
          role: 'user',
          content: [
            `用户问题：${question}`,
            `当前检索句：${base}`,
            anchors.all.length
              ? `必须保留的锚点：${anchors.all.slice(0, 20).join(' | ')}`
              : '',
            '改写后的检索句：',
          ]
            .filter(Boolean)
            .join('\n'),
        },
      ],
    });
    const line = raw
      .split('\n')
      .map((s) => s.trim())
      .find((s) => s.length >= 4 && !/^改写|查询|输出/.test(s));
    if (!line) {
      return { query: ensureAnchorsInQuery(base, anchors), rewritten: false, anchors };
    }
    const cleaned = line
      .replace(/^["「『]+|["」』]+$/g, '')
      .replace(/^检索句[:：]\s*/, '')
      .trim()
      .slice(0, 400);
    if (cleaned.length < 4) {
      return { query: ensureAnchorsInQuery(base, anchors), rewritten: false, anchors };
    }

    const withAnchors = ensureAnchorsInQuery(cleaned, anchors);
    return { query: withAnchors, rewritten: withAnchors !== base, anchors };
  } catch (err) {
    console.warn('[rag] query rewrite failed:', err);
    return { query: ensureAnchorsInQuery(base, anchors), rewritten: false, anchors };
  }
}
