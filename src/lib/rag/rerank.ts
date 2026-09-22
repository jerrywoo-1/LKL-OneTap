/**
 * 检索后重排：对候选命中用对话模型做 listwise 排序。
 * 失败时回退原顺序（fail-open）。
 */
import { chatCompletion } from '@/lib/rag/openai-compatible';
import type { RagHit, RagProviderConfig } from '@/lib/rag/types';
import { isSdkOrClientGuideQuery } from '@/lib/rag/compose-answer';

function snippet(content: string, max = 220): string {
  return content
    .replace(/^来源:\s*\S+\s*\n+/m, '')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, max);
}

function parseIdOrder(raw: string, valid: Set<string>): string[] {
  const ids: string[] = [];
  const seen = new Set<string>();
  // JSON 数组优先
  try {
    const m = raw.match(/\[[\s\S]*?\]/);
    if (m) {
      const arr = JSON.parse(m[0]) as unknown;
      if (Array.isArray(arr)) {
        for (const x of arr) {
          const id = String(x).trim();
          if (valid.has(id) && !seen.has(id)) {
            seen.add(id);
            ids.push(id);
          }
        }
      }
    }
  } catch {
    /* fallthrough */
  }
  if (ids.length === 0) {
    for (const m of raw.matchAll(/\b(\d{1,6})\b/g)) {
      const id = m[1];
      if (valid.has(id) && !seen.has(id)) {
        seen.add(id);
        ids.push(id);
      }
    }
  }
  return ids;
}

function heuristicBoost(query: string, hit: RagHit): number {
  const q = query.toLowerCase();
  const title = hit.title.toLowerCase();
  let b = 0;
  if (title && q.includes(title.slice(0, Math.min(6, title.length)))) b += 0.15;
  const tokens = q.split(/[\s，,、]+/).filter((t) => t.length >= 2);
  for (const t of tokens) {
    if (title.includes(t)) b += 0.08;
  }
  if (isSdkOrClientGuideQuery(query)) {
    if (/sdk|php|composer|java|python/i.test(hit.title)) b += 0.35;
    if (hit.sourceType === 'manual' || hit.sourceType === 'url') b += 0.2;
    if (
      hit.sourceType === 'api_config' &&
      /加密|主扫|扫码|preorder|scanpay|encry/i.test(hit.title)
    ) {
      b -= 0.3;
    }
  }
  return b;
}

/**
 * 对候选 hits 重排，截断到 topK。
 */
export async function rerankHits(params: {
  query: string;
  hits: RagHit[];
  topK: number;
  config: RagProviderConfig;
}): Promise<{ hits: RagHit[]; reranked: boolean }> {
  const { query, hits, topK, config } = params;
  if (hits.length <= 1 || !config.rerank_enabled) {
    return { hits: hits.slice(0, topK), reranked: false };
  }

  // 先做廉价启发式，保证无模型时也有提升
  const heur = [...hits]
    .map((h) => ({ ...h, score: h.score + heuristicBoost(query, h) }))
    .sort((a, b) => b.score - a.score);

  const apiKey = config.pipeline_api_key || config.api_key;
  const baseUrl = config.pipeline_base_url || config.base_url;
  const model = config.pipeline_chat_model || config.chat_model;
  if (!apiKey || !model || heur.length < 2) {
    return { hits: heur.slice(0, topK), reranked: false };
  }

  const candidates = heur.slice(0, Math.min(12, Math.max(topK * 3, topK)));
  const lines = candidates.map((h, i) => {
    const id = String(h.documentId ?? i + 1);
    return `${id} | ${h.sourceType || '?'} | ${h.title} | ${snippet(h.content)}`;
  });
  const valid = new Set(candidates.map((h, i) => String(h.documentId ?? i + 1)));

  try {
    const raw = await chatCompletion({
      baseUrl,
      apiKey,
      model,
      temperature: 0,
      maxTokens: 200,
      messages: [
        {
          role: 'system',
          content: [
            '你是检索重排器。根据用户问题，对候选知识条目按相关性从高到低排序。',
            '只输出 JSON 数组，元素为候选的数字 id，例如 [3,1,5]。不要其它文字。',
            '规则：',
            '- 问题中出现的路径、API ID、URL 若某候选正文/标题含有，必须排在前面。',
            '- SDK/手册问题优先 manual/url 且标题含 SDK 的条目，不要优先具体加密交易 API。',
            '- 参数/接口事实题优先 api_config 且标题匹配的接口。',
            '- 明显不相关的放后面。',
          ].join('\n'),
        },
        {
          role: 'user',
          content: `问题：${query}\n候选（id | 来源 | 标题 | 摘要）：\n${lines.join('\n')}\n排序：`,
        },
      ],
    });

    const order = parseIdOrder(raw, valid);
    if (order.length === 0) {
      return { hits: heur.slice(0, topK), reranked: false };
    }

    const byId = new Map(
      candidates.map((h, i) => [String(h.documentId ?? i + 1), h] as const)
    );
    const ranked: RagHit[] = [];
    for (const id of order) {
      const h = byId.get(id);
      if (h) {
        ranked.push(h);
        byId.delete(id);
      }
    }
    for (const h of byId.values()) ranked.push(h);

    // 用新次序重写分数便于 citations 展示
    const top = ranked.slice(0, topK).map((h, i) => ({
      ...h,
      score: Math.max(h.score, 1 - i * 0.03),
    }));
    return { hits: top, reranked: true };
  } catch (err) {
    console.warn('[rag] rerank failed:', err);
    return { hits: heur.slice(0, topK), reranked: false };
  }
}
