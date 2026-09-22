import { listActiveOrdered, getByApiId } from '@/storage/repositories/lkl-api-config';
import { buildChunkFromApiConfig, hashContent } from '@/lib/rag/chunk-builder';
import { createEmbeddings } from '@/lib/rag/openai-compatible';
import {
  countRagDocuments,
  createRagDocument,
  deleteApiConfigDocumentFragments,
  deleteApiConfigDocumentsByApiId,
  deleteUrlDocumentsByHash,
  getRagDocumentById,
  listRagDocuments,
  updateRagDocument,
  upsertApiConfigDocument,
} from '@/lib/rag/store';
import { getEmbeddingEndpoint, type RagProviderConfig } from '@/lib/rag/types';
import { resolveRagProviderConfig } from '@/lib/rag/resolve-config';
import {
  fetchUrlAsKnowledge,
  makeUrlSourceRef,
  urlContentHashKey,
} from '@/lib/rag/url-fetch';
import { findApiArchiveOverlap } from '@/lib/rag/api-overlap';

const EMBED_BATCH = 8;

function assertEmbeddingConfigured(config: RagProviderConfig) {
  const ep = getEmbeddingEndpoint(config);
  if (!ep.model) {
    throw new Error(
      '未配置向量模型。请到「系统设置 → AI Agent → 知识与检索」填写向量模型与 API；DeepSeek 一般只做对话'
    );
  }
  if (!ep.apiKey) {
    throw new Error('未配置向量 API Key（可填写「向量 API Key」，或回退使用对话 API Key）');
  }
}

export async function embedDocumentsByIds(
  ids: number[],
  config: RagProviderConfig
): Promise<{ embedded: number; failed: number; lastError?: string }> {
  assertEmbeddingConfigured(config);
  const ep = getEmbeddingEndpoint(config);
  let embedded = 0;
  let failed = 0;
  let lastError: string | undefined;

  for (let i = 0; i < ids.length; i += EMBED_BATCH) {
    const batchIds = ids.slice(i, i + EMBED_BATCH);
    const docs = [];
    for (const id of batchIds) {
      const doc = await getRagDocumentById(id);
      if (doc) docs.push(doc);
    }
    if (docs.length === 0) continue;

    try {
      const vectors = await createEmbeddings({
        baseUrl: ep.baseUrl,
        apiKey: ep.apiKey,
        model: ep.model,
        dimensions: ep.dimensions,
        inputs: docs.map((d) => d.content.slice(0, 8000)),
      });
      for (let j = 0; j < docs.length; j++) {
        await updateRagDocument(docs[j].id, {
          embedding: vectors[j] ?? null,
          embedding_model: ep.model,
        });
        if (vectors[j]) embedded += 1;
        else failed += 1;
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      lastError = msg;
      console.warn('[rag] embed batch failed:', err);
      failed += docs.length;
    }
  }

  return { embedded, failed, lastError };
}

export type SyncApiToRagResult = {
  action: 'upserted' | 'removed' | 'noop';
  created?: boolean;
  documentId?: number;
  removed?: number;
  embedded?: boolean;
  embedSkipped?: string;
};

/**
 * 将单条 API 档案投影到 RAG（档案主数据源）。
 * 已删除/停用则清理投影；否则 upsert 主条并清理历史分片。
 */
export async function syncApiConfigToRag(
  apiId: string,
  options?: { embed?: boolean }
): Promise<SyncApiToRagResult> {
  const id = String(apiId || '').trim();
  if (!id) return { action: 'noop' };

  const row = await getByApiId(id);
  const inactive =
    !row || row.is_active === false || row.is_active === 0;

  if (inactive) {
    const removed = await deleteApiConfigDocumentsByApiId(id);
    return { action: 'removed', removed };
  }

  const built = buildChunkFromApiConfig(row);
  await deleteApiConfigDocumentFragments(row.api_id);
  const result = await upsertApiConfigDocument({
    title: built.title,
    content: built.content,
    source_ref: built.source_id,
    content_hash: built.content_hash,
    keywords: built.keywords,
  });

  let embedded = false;
  let embedSkipped: string | undefined;
  if (options?.embed !== false) {
    try {
      const config = await resolveRagProviderConfig();
      await embedSingleDocument(result.id, config);
      embedded = true;
    } catch (err) {
      embedSkipped = err instanceof Error ? err.message : String(err);
      console.warn('[rag] auto-embed skipped:', id, embedSkipped);
    }
  }

  return {
    action: 'upserted',
    created: result.created,
    documentId: result.id,
    embedded,
    embedSkipped,
  };
}

/** 档案写操作后调用：失败只打日志，不阻断主流程 */
export async function syncApiConfigToRagSafe(apiId: string): Promise<void> {
  try {
    await syncApiConfigToRag(apiId, { embed: true });
  } catch (err) {
    console.warn('[rag] auto-sync from api archive failed:', apiId, err);
  }
}

/** 将 API 档案导入为知识条目（可选 apiIds；默认全部有效档案） */
export async function importApiConfigsAsDocuments(options?: {
  apiIds?: string[];
  embed?: boolean;
  config?: RagProviderConfig;
}): Promise<{
  imported: number;
  updated: number;
  embedded: number;
  totalDocuments: number;
}> {
  const rows = await listActiveOrdered({ includeDrafts: true });
  const filter = options?.apiIds?.length
    ? new Set(options.apiIds)
    : null;

  let imported = 0;
  let updated = 0;
  const touchIds: number[] = [];

  for (const row of rows) {
    if (!row.api_id) continue;
    if (filter && !filter.has(row.api_id)) continue;
    const built = buildChunkFromApiConfig(row);
    // 清理历史多分片（apiId#req 等），主条仍用 upsert 更新
    await deleteApiConfigDocumentFragments(row.api_id);
    const result = await upsertApiConfigDocument({
      title: built.title,
      content: built.content,
      source_ref: built.source_id,
      content_hash: built.content_hash,
      keywords: built.keywords,
    });
    if (result.created) imported += 1;
    else updated += 1;
    touchIds.push(result.id);
  }

  let embedded = 0;
  if (options?.embed && options.config && touchIds.length > 0) {
    const r = await embedDocumentsByIds(touchIds, options.config);
    embedded = r.embedded;
  }

  return {
    imported,
    updated,
    embedded,
    totalDocuments: await countRagDocuments(),
  };
}

/** 为全部已启用且缺向量（或强制）的条目重新生成 embedding */
export async function reembedAllEnabledDocuments(
  config: RagProviderConfig,
  options?: { force?: boolean }
): Promise<{ total: number; embedded: number; failed: number; lastError?: string }> {
  const { items } = await listRagDocuments({
    enabledOnly: true,
    limit: 5000,
    offset: 0,
    purpose: 'retrieve',
  });
  const ids = items
    .filter((d) => options?.force || !d.embedding)
    .map((d) => d.id);
  if (ids.length === 0) {
    return { total: items.length, embedded: 0, failed: 0 };
  }
  const result = await embedDocumentsByIds(ids, config);
  return {
    total: items.length,
    embedded: result.embedded,
    failed: result.failed,
    lastError: result.lastError,
  };
}

export async function embedSingleDocument(
  id: number,
  config: RagProviderConfig
): Promise<void> {
  const doc = await getRagDocumentById(id);
  if (!doc) throw new Error('知识条目不存在');
  const r = await embedDocumentsByIds([id], config);
  if (r.failed > 0 && r.embedded === 0) {
    throw new Error('生成向量失败，请检查 Embedding 模型与余额');
  }
}

/**
 * 从在线链接导入知识条目。可传已编辑正文；过长自动分片。
 * 同一 URL 再次导入会替换旧片段。
 */
export async function importUrlAsDocuments(options: {
  url: string;
  title?: string;
  content?: string;
  embed?: boolean;
  config?: RagProviderConfig;
}): Promise<{
  url: string;
  created: number;
  embedded: number;
  chunkCount: number;
  ids: number[];
}> {
  const url = options.url.trim();
  if (!url) throw new Error('请填写链接');

  let title = (options.title || '').trim();
  let content = (options.content || '').trim();

  if (!content) {
    const fetched = await fetchUrlAsKnowledge(url);
    title = title || fetched.title;
    content = fetched.content;
  }
  if (!title) title = url;
  if (!content) throw new Error('正文为空，无法入库');

  // 保证来源行存在
  if (!content.startsWith('来源:')) {
    content = `来源: ${url}\n\n${content}`;
  }

  // 一篇链接一条知识（与 API 档案一致）；检索侧按虚拟章节打分，不再按字数拆多条
  const hash = urlContentHashKey(url);
  await deleteUrlDocumentsByHash(hash);

  const id = await createRagDocument({
    title: title.slice(0, 256),
    content,
    source_type: 'url',
    source_ref: makeUrlSourceRef(url, 1),
    content_hash: hashContent(content),
    keywords: `url ${url}`.slice(0, 500),
    is_enabled: true,
  });
  const ids = [id];

  let embedded = 0;
  if (options.embed !== false && options.config) {
    const r = await embedDocumentsByIds(ids, options.config);
    embedded = r.embedded;
  }

  return {
    url,
    created: ids.length,
    embedded,
    chunkCount: 1,
    ids,
  };
}

/**
 * 批量从链接导入。逐条抓取入库；与 API 档案重合时按 onOverlap 跳过或强制写入。
 */
export async function importUrlBatch(options: {
  items: Array<{ title?: string; url: string }>;
  embed?: boolean;
  config?: RagProviderConfig;
  /** skip=跳过重合（默认）；force=仍写入链接知识 */
  onOverlap?: 'skip' | 'force';
}): Promise<{
  ok: number;
  failed: number;
  skipped: number;
  embedded: number;
  results: Array<{
    url: string;
    title: string;
    status: 'ok' | 'failed' | 'skipped';
    message?: string;
    ids?: number[];
    overlap?: Awaited<ReturnType<typeof findApiArchiveOverlap>>;
  }>;
}> {
  const onOverlap = options.onOverlap === 'force' ? 'force' : 'skip';
  const results: Array<{
    url: string;
    title: string;
    status: 'ok' | 'failed' | 'skipped';
    message?: string;
    ids?: number[];
    overlap?: Awaited<ReturnType<typeof findApiArchiveOverlap>>;
  }> = [];
  let ok = 0;
  let failed = 0;
  let skipped = 0;
  let embedded = 0;

  const items = options.items.slice(0, 100);
  for (const item of items) {
    const url = String(item.url || '').trim();
    const title = String(item.title || '').trim();
    if (!url) {
      failed += 1;
      results.push({ url: '', title, status: 'failed', message: '链接为空' });
      continue;
    }

    try {
      if (onOverlap === 'skip') {
        const overlap = await findApiArchiveOverlap({ title, content: '', url });
        if (overlap) {
          skipped += 1;
          results.push({
            url,
            title: title || overlap.name,
            status: 'skipped',
            message: `与 API 档案「${overlap.name}」重合，已跳过`,
            overlap,
          });
          continue;
        }
      }

      const result = await importUrlAsDocuments({
        url,
        title: title || undefined,
        embed: options.embed !== false,
        config: options.config,
      });
      ok += 1;
      embedded += result.embedded;
      results.push({
        url: result.url,
        title: title || result.url,
        status: 'ok',
        ids: result.ids,
        message: `写入 ${result.created} 条`,
      });
    } catch (err) {
      failed += 1;
      results.push({
        url,
        title,
        status: 'failed',
        message: err instanceof Error ? err.message : String(err),
      });
    }
  }

  return { ok, failed, skipped, embedded, results };
}

export { hashContent };
