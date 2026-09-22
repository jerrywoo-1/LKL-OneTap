import type { RagChunkRecord, RagHit } from '@/lib/rag/types';
import { splitKnowledgeSections } from '@/lib/rag/chunk-builder';
import { productMatchBoost } from '@/lib/rag/product-aliases';

export function cosineSimilarity(a: number[], b: number[]): number {
  if (a.length === 0 || b.length === 0 || a.length !== b.length) return 0;
  let dot = 0;
  let na = 0;
  let nb = 0;
  for (let i = 0; i < a.length; i++) {
    dot += a[i] * b[i];
    na += a[i] * a[i];
    nb += b[i] * b[i];
  }
  if (na === 0 || nb === 0) return 0;
  return dot / (Math.sqrt(na) * Math.sqrt(nb));
}

/** 简单中英分词：英文 token + 连续中文片段及其 2-gram */
export function tokenizeQuery(text: string): string[] {
  const lower = text.toLowerCase();
  const tokens = new Set<string>();
  for (const m of lower.match(/[a-z0-9_./-]{2,}/g) || []) {
    tokens.add(m);
  }
  for (const run of lower.match(/[\u4e00-\u9fff]+/g) || []) {
    if (run.length >= 2) tokens.add(run);
    for (let i = 0; i < run.length - 1; i++) {
      tokens.add(run.slice(i, i + 2));
    }
  }
  return [...tokens];
}

function keywordScore(queryTokens: string[], haystack: string): number {
  if (queryTokens.length === 0) return 0;
  const hay = haystack.toLowerCase();
  let hit = 0;
  for (const t of queryTokens) {
    if (hay.includes(t)) hit += 1;
  }
  return hit / queryTokens.length;
}

function scoreOne(params: {
  title: string;
  keywords: string;
  content: string;
  embedding: number[] | null;
  queryTokens: string[];
  query: string;
  queryEmbedding?: number[] | null;
  hasVector: boolean;
  sourceType?: string;
}): number {
  const kw = keywordScore(
    params.queryTokens,
    `${params.title}\n${params.keywords}\n${params.content}`
  );
  let vec = 0;
  if (
    params.hasVector &&
    params.embedding &&
    params.queryEmbedding &&
    params.embedding.length === params.queryEmbedding.length
  ) {
    vec = cosineSimilarity(params.queryEmbedding, params.embedding);
  }
  const base = params.hasVector ? vec * 0.55 + kw * 0.45 : kw;
  const boost = productMatchBoost(
    params.query,
    params.title,
    params.keywords,
    params.content,
    params.sourceType
  );
  return base + boost;
}

export function rankChunks(params: {
  chunks: RagChunkRecord[];
  query: string;
  queryEmbedding?: number[] | null;
  topK: number;
}): RagHit[] {
  const { chunks, query, queryEmbedding, topK } = params;
  const tokens = tokenizeQuery(query);
  const hasVector =
    Array.isArray(queryEmbedding) &&
    queryEmbedding.length > 0 &&
    chunks.some((c) => c.embedding && c.embedding.length === queryEmbedding.length);

  const scored = chunks.map((chunk) => {
    const score = scoreOne({
      title: chunk.title,
      keywords: chunk.keywords,
      content: chunk.content,
      embedding: chunk.embedding,
      queryTokens: tokens,
      query,
      queryEmbedding,
      hasVector,
      sourceType: chunk.source_type,
    });
    return {
      source_id: chunk.source_id,
      title: chunk.title,
      content: chunk.content,
      score,
      documentId: chunk.id,
      sourceType: chunk.source_type,
    };
  });

  return scored
    .filter((h) => h.score > 0.02)
    .sort((a, b) => b.score - a.score)
    .slice(0, topK);
}

/**
 * 折中检索：库内仍是整篇文档；打分时按 ## 分节做虚拟片段，再按文档去重，
 * 返回命中文档的完整正文（便于管理，又兼顾章节命中）。
 */
export function rankDocumentsWithVirtualSections(params: {
  documents: RagChunkRecord[];
  query: string;
  queryEmbedding?: number[] | null;
  topK: number;
  /** 多轮焦点：命中时额外加权 */
  preferred?: { apiId?: string; title?: string };
}): RagHit[] {
  const { documents, query, queryEmbedding, topK, preferred } = params;
  const tokens = tokenizeQuery(query);
  const hasVector =
    Array.isArray(queryEmbedding) &&
    queryEmbedding.length > 0 &&
    documents.some((c) => c.embedding && c.embedding.length === queryEmbedding.length);

  type Cand = {
    key: string;
    score: number;
    doc: RagChunkRecord;
  };
  const best = new Map<string, Cand>();

  const preferBoost = (doc: RagChunkRecord): number => {
    if (!preferred) return 0;
    let b = 0;
    if (preferred.apiId) {
      const a = preferred.apiId.replace(/_/g, '');
      const bId = String(doc.source_id || '').replace(/_/g, '');
      if (doc.source_id === preferred.apiId || a === bId) b += 0.35;
    }
    if (preferred.title && (doc.title === preferred.title || doc.title.includes(preferred.title))) {
      b += 0.2;
    }
    return b;
  };

  for (const doc of documents) {
    const key = String(doc.id ?? doc.source_id);
    const wholeScore =
      scoreOne({
        title: doc.title,
        keywords: doc.keywords,
        content: doc.content,
        embedding: doc.embedding,
        queryTokens: tokens,
        query,
        queryEmbedding,
        hasVector,
        sourceType: doc.source_type,
      }) + preferBoost(doc);

    let maxScore = wholeScore;
    for (const sec of splitKnowledgeSections(doc.content)) {
      const secScore =
        scoreOne({
          title: `${doc.title} · ${sec.label}`,
          keywords: `${doc.keywords} ${sec.label}`,
          content: sec.text,
          embedding: doc.embedding,
          queryTokens: tokens,
          query,
          queryEmbedding,
          hasVector,
          sourceType: doc.source_type,
        }) + preferBoost(doc);
      if (secScore > maxScore) maxScore = secScore;
    }

    const prev = best.get(key);
    if (!prev || maxScore > prev.score) {
      best.set(key, { key, score: maxScore, doc });
    }
  }

  return [...best.values()]
    .filter((c) => c.score > 0.02)
    .sort((a, b) => b.score - a.score)
    .slice(0, topK)
    .map((c) => ({
      source_id: c.doc.source_id,
      title: c.doc.title,
      content: c.doc.content,
      score: c.score,
      documentId: c.doc.id,
      sourceType: c.doc.source_type,
    }));
}
