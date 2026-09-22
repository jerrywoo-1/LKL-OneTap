/**
 * RAG 新建时检测与 API 档案的重叠，避免手工再建一份「同接口知识」。
 */
import { listActiveOrdered } from '@/storage/repositories/lkl-api-config';
import { getRagDocumentBySource } from '@/lib/rag/store';
import { normalizeKnowledgeUrl } from '@/lib/rag/normalize-url';

export type ApiOverlapMatch = {
  api_id: string;
  name: string;
  path: string;
  score: number;
  alreadyInRag: boolean;
  ragDocumentId: number | null;
  reasons: string[];
};

function norm(s: string): string {
  return String(s || '')
    .toLowerCase()
    .replace(/\s+/g, '')
    .replace(/[（）()【】\[\]]/g, '');
}

function canonicalizeUrl(raw: string): string {
  try {
    return normalizeKnowledgeUrl(raw);
  } catch {
    return raw.trim().toLowerCase();
  }
}

function scoreOne(params: {
  title: string;
  content: string;
  url?: string;
  apiId: string;
  name: string;
  path: string;
  docUrl: string;
}): { score: number; reasons: string[] } {
  const { title, content, url, apiId, name, path, docUrl } = params;
  const t = norm(title);
  const n = norm(name);
  const hay = `${title}\n${content}`.toLowerCase();
  const reasons: string[] = [];
  let score = 0;

  if (url && docUrl) {
    const a = canonicalizeUrl(url);
    const b = canonicalizeUrl(docUrl);
    if (a && b && (a === b || a.includes(b) || b.includes(a))) {
      score += 70;
      reasons.push('链接与档案官方文档地址一致');
    }
  }

  if (apiId && (hay.includes(apiId.toLowerCase()) || t.includes(norm(apiId)))) {
    score += 45;
    reasons.push(`正文/标题含 API ID「${apiId}」`);
  }

  if (n && t) {
    if (t === n) {
      score += 55;
      reasons.push('标题与档案名称完全一致');
    } else if (t.includes(n) || n.includes(t)) {
      score += 40;
      reasons.push('标题与档案名称高度相近');
    }
  }

  if (path && path.length >= 8 && hay.includes(path.toLowerCase())) {
    score += 35;
    reasons.push('正文含档案路径');
  }

  const shortName = name.replace(/（[^）]*）|\([^)]*\)/g, '').trim();
  if (shortName.length >= 4 && title.includes(shortName)) {
    score += 15;
    if (!reasons.some((r) => r.includes('名称'))) {
      reasons.push('标题包含档案名称关键词');
    }
  }

  return { score, reasons };
}

/**
 * 在 API 档案中查找与拟新建 RAG 内容最可能重复的一条。
 * 无可靠命中时返回 null。
 */
export async function findApiArchiveOverlap(input: {
  title: string;
  content: string;
  url?: string;
}): Promise<ApiOverlapMatch | null> {
  const title = String(input.title || '').trim();
  const content = String(input.content || '').trim();
  const url = input.url?.trim();
  if (!title && !content && !url) return null;

  const apis = await listActiveOrdered({ includeDrafts: true });
  let best: {
    api_id: string;
    name: string;
    path: string;
    score: number;
    reasons: string[];
  } | null = null;

  for (const api of apis) {
    const apiId = String(api.api_id || '').trim();
    if (!apiId) continue;
    const name = String(api.name || '').trim();
    const path = String(api.path || '').trim();
    const docUrl = String(api.doc_url || '').trim();
    const { score, reasons } = scoreOne({
      title,
      content: content.slice(0, 8000),
      url,
      apiId,
      name,
      path,
      docUrl,
    });
    if (score < 40) continue;
    if (best && score <= best.score) continue;
    best = { api_id: apiId, name: name || apiId, path, score, reasons };
  }

  if (!best) return null;

  const existing = await getRagDocumentBySource('api_config', best.api_id);
  return {
    ...best,
    alreadyInRag: Boolean(existing),
    ragDocumentId: existing?.id ?? null,
  };
}
