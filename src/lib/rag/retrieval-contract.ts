/**
 * 检索契约（通用硬规则，避免按场景打补丁）：
 * 1. 显式锚点（路径 / api_id / URL / 字段名）必须进入检索句
 * 2. 改写只许加词，不许丢掉锚点
 * 3. 精确召回与语义召回双通道，精确命中保底进 Top-K
 * 4. 命中已覆盖的锚点时，回答不得声称「未收录」
 */
import type { RagChunkRecord, RagHit } from '@/lib/rag/types';

export type QueryAnchors = {
  paths: string[];
  apiIds: string[];
  urls: string[];
  /** snake_case / 标识符类 token */
  fieldTokens: string[];
  /** 去重后的全部锚点（检索保底用） */
  all: string[];
};

function uniqKeepOrder(items: string[]): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const raw of items) {
    const v = raw.trim();
    if (!v) continue;
    const key = v.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(v);
  }
  return out;
}

/** 从用户问句 / 检索句抽取不可丢弃的显式锚点 */
export function extractQueryAnchors(text: string): QueryAnchors {
  const src = String(text || '');

  const paths = uniqKeepOrder(
    (src.match(/\/api\/v\d+\/[a-z0-9_./-]*/gi) || []).map((p) =>
      p.replace(/[，。；、,.?!？！]+$/g, '')
    )
  ).filter((p) => p.length >= 8);

  const urls = uniqKeepOrder(
    (src.match(/https?:\/\/[^\s<>"'，。；]+/gi) || []).map((u) =>
      u.replace(/[，。；、,.?!？！)+]+$/g, '')
    )
  ).filter((u) => u.length >= 12);

  // API ID：counter_order_create、rfd_refund 等
  const apiIds = uniqKeepOrder(
    (src.match(/\b[a-z][a-z0-9]*(?:_[a-z0-9]+){1,6}\b/gi) || []).filter((id) => {
      const lower = id.toLowerCase();
      if (lower.length < 6 || lower.length > 64) return false;
      // 排除太像普通英文短语
      if (/^(http|https|content|type|application)$/i.test(lower)) return false;
      return true;
    })
  );

  // 字段名：merchant_no、refund_amount（短标识也保留）
  const fieldTokens = uniqKeepOrder(
    (src.match(/\b[a-z][a-z0-9]*(?:_[a-z0-9]+)+\b/gi) || []).filter((t) => {
      const lower = t.toLowerCase();
      return lower.length >= 3 && lower.length <= 48 && !apiIds.some((a) => a.toLowerCase() === lower);
    })
  ).slice(0, 12);

  const all = uniqKeepOrder([...paths, ...urls, ...apiIds, ...fieldTokens]);
  return { paths, apiIds, urls, fieldTokens, all };
}

/** 改写后强制带回缺失锚点（只加不删） */
export function ensureAnchorsInQuery(query: string, anchors: QueryAnchors): string {
  let q = (query || '').trim();
  if (anchors.all.length === 0) return q;
  const lower = q.toLowerCase();
  const missing = anchors.all.filter((a) => !lower.includes(a.toLowerCase()));
  if (missing.length === 0) return q;
  if (!q) return missing.join(' ');
  return `${q}\n${missing.join('\n')}`.trim();
}

function haystackOf(doc: Pick<RagChunkRecord, 'title' | 'keywords' | 'content' | 'source_id'>): string {
  return `${doc.title}\n${doc.source_id}\n${doc.keywords}\n${doc.content}`.toLowerCase();
}

export function anchorsMatchedInText(text: string, anchors: QueryAnchors): string[] {
  if (anchors.all.length === 0) return [];
  const hay = text.toLowerCase();
  return anchors.all.filter((a) => hay.includes(a.toLowerCase()));
}

export function documentMatchedAnchors(
  doc: Pick<RagChunkRecord, 'title' | 'keywords' | 'content' | 'source_id'>,
  anchors: QueryAnchors
): string[] {
  return anchorsMatchedInText(haystackOf(doc), anchors);
}

/**
 * 精确召回：类似知识库控件 LIKE，对每个锚点做子串命中。
 * 命中分按覆盖锚点比例，保证高于普通语义噪声。
 */
export function exactRecallByAnchors(params: {
  documents: RagChunkRecord[];
  anchors: QueryAnchors;
  limit?: number;
}): RagHit[] {
  const { documents, anchors, limit = 12 } = params;
  if (anchors.all.length === 0 || documents.length === 0) return [];

  const scored: RagHit[] = [];
  for (const doc of documents) {
    const matched = documentMatchedAnchors(doc, anchors);
    if (matched.length === 0) continue;
    // 路径/URL 命中权重大于普通 token
    let weight = 0;
    for (const m of matched) {
      if (anchors.paths.some((p) => p.toLowerCase() === m.toLowerCase())) weight += 1.2;
      else if (anchors.urls.some((u) => u.toLowerCase() === m.toLowerCase())) weight += 1.0;
      else if (anchors.apiIds.some((a) => a.toLowerCase() === m.toLowerCase())) weight += 0.9;
      else weight += 0.45;
    }
    const coverage = matched.length / anchors.all.length;
    const score = 0.72 + Math.min(0.28, weight * 0.08) + coverage * 0.05;
    scored.push({
      source_id: doc.source_id,
      title: doc.title,
      content: doc.content,
      score,
      documentId: doc.id,
      sourceType: doc.source_type,
    });
  }

  return scored.sort((a, b) => b.score - a.score).slice(0, limit);
}

/**
 * 标题/别名精确召回：用户点名接口中文名时（无 api_id/路径锚点）也能保底命中。
 * 规则：问句包含完整标题，或标题包含足够长的问句核心。
 */
export function exactRecallByTitle(params: {
  documents: RagChunkRecord[];
  query: string;
  limit?: number;
}): RagHit[] {
  const { documents, limit = 12 } = params;
  const q = String(params.query || '')
    .trim()
    .toLowerCase()
    .replace(/\s+/g, '');
  if (q.length < 2 || documents.length === 0) return [];

  const scored: RagHit[] = [];
  for (const doc of documents) {
    const title = String(doc.title || '').trim();
    if (title.length < 2) continue;
    const t = title.toLowerCase().replace(/\s+/g, '');
    const kw = String(doc.keywords || '').toLowerCase();

    let score = 0;
    if (t === q) {
      score = 0.99;
    } else if (t.length >= 4 && q.includes(t)) {
      score = 0.96;
    } else if (q.length >= 4 && t.includes(q)) {
      score = 0.93;
    } else if (q.length >= 4 && kw.includes(q)) {
      score = 0.88;
    } else {
      continue;
    }

    scored.push({
      source_id: doc.source_id,
      title: doc.title,
      content: doc.content,
      score,
      documentId: doc.id,
      sourceType: doc.source_type,
    });
  }

  return scored.sort((a, b) => b.score - a.score).slice(0, limit);
}

/** 合并多路精确命中（同文档取高分） */
export function mergeExactHitLists(lists: RagHit[][], limit = 12): RagHit[] {
  const best = new Map<string, RagHit>();
  for (const list of lists) {
    for (const h of list) {
      const k = String(h.documentId ?? h.source_id);
      const prev = best.get(k);
      if (!prev || h.score > prev.score) best.set(k, h);
    }
  }
  return [...best.values()].sort((a, b) => b.score - a.score).slice(0, limit);
}

function hitKey(h: RagHit): string {
  return String(h.documentId ?? h.source_id);
}

/**
 * 合并精确 + 语义：精确命中保底进入结果前端，再补语义结果去重截断。
 */
export function mergeExactAndSemanticHits(params: {
  exactHits: RagHit[];
  semanticHits: RagHit[];
  topK: number;
}): { hits: RagHit[]; exactCount: number; semanticOnlyCount: number } {
  const { exactHits, semanticHits, topK } = params;
  const out: RagHit[] = [];
  const seen = new Set<string>();

  for (const h of exactHits) {
    const k = hitKey(h);
    if (seen.has(k)) continue;
    seen.add(k);
    out.push({ ...h, score: Math.max(h.score, 0.85) });
  }
  const exactCount = out.length;

  for (const h of semanticHits) {
    const k = hitKey(h);
    if (seen.has(k)) {
      // 精确已收录时取较高分
      const idx = out.findIndex((x) => hitKey(x) === k);
      if (idx >= 0) out[idx] = { ...out[idx], score: Math.max(out[idx].score, h.score) };
      continue;
    }
    seen.add(k);
    out.push(h);
  }

  const trimmed = out.slice(0, Math.max(topK, exactCount));
  return {
    hits: trimmed,
    exactCount,
    semanticOnlyCount: Math.max(0, trimmed.length - exactCount),
  };
}

/** 重排后再次保证精确命中不被挤出 Top-K */
export function ensureExactHitsRetained(params: {
  hits: RagHit[];
  exactHits: RagHit[];
  topK: number;
}): RagHit[] {
  const { hits, exactHits, topK } = params;
  if (exactHits.length === 0) return hits.slice(0, topK);
  return mergeExactAndSemanticHits({
    exactHits,
    semanticHits: hits,
    topK,
  }).hits;
}

type HitLike = {
  title: string;
  content: string;
  source_id: string;
};

export function anchorsCoveredByHits(
  anchors: QueryAnchors,
  hits: HitLike[]
): { covered: string[]; missing: string[] } {
  if (anchors.all.length === 0) return { covered: [], missing: [] };
  const hay = hits.map((h) => `${h.title}\n${h.source_id}\n${h.content}`).join('\n').toLowerCase();
  const covered = anchors.all.filter((a) => hay.includes(a.toLowerCase()));
  const missing = anchors.all.filter((a) => !covered.some((c) => c.toLowerCase() === a.toLowerCase()));
  return { covered, missing };
}

/** 注入回答侧的通用 grounding 约束 */
export function buildGroundingConstraint(anchors: QueryAnchors, hits: HitLike[]): string {
  const { covered, missing } = anchorsCoveredByHits(anchors, hits);
  const lines: string[] = [
    '【检索契约】',
    '- 用户问题中的路径、API ID、URL、字段名若已出现在下方资料中，必须据此作答，禁止说「资料未收录/未找到」。',
    '- 仅当某个锚点确实不在资料中时，才可对该锚点单独说明「资料未覆盖」。',
  ];
  if (covered.length > 0) {
    lines.push(`- 资料已覆盖的锚点：${covered.slice(0, 12).join('、')}`);
  }
  if (missing.length > 0) {
    lines.push(`- 资料未覆盖的锚点：${missing.slice(0, 12).join('、')}`);
  }
  return lines.join('\n');
}
