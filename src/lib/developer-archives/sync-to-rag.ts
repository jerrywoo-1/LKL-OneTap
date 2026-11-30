/**
 * 从开发者平台 Archives Open API 同步到 OneTap RAG（api-doc）。
 */
import {
  exportArchivesRag,
  listAllArchives,
  type ArchiveListItem,
  type ArchiveRagDocument,
} from '@/lib/developer-archives/client';
import {
  countRagDocuments,
  deleteApiConfigDocumentsByApiId,
  listRagDocuments,
  upsertApiConfigDocument,
} from '@/lib/rag/store';
import { resolveRagProviderConfig } from '@/lib/rag/resolve-config';
import type { RagProviderConfig } from '@/lib/rag/types';

export type DeveloperArchiveCandidate = {
  api_id: string;
  name: string;
  path: string;
  imported: boolean;
  documentId: number | null;
  content_hash?: string;
  updated_at?: string;
  category?: string;
};

function normalizeRagDoc(doc: ArchiveRagDocument): {
  api_id: string;
  title: string;
  content: string;
  keywords: string;
  content_hash: string;
} | null {
  const apiId = String(doc.api_id || '').trim();
  if (!apiId) return null;
  const title = String(doc.title || doc.api_id || apiId).trim().slice(0, 256);
  const content = String(doc.content || '').trim();
  if (!content) return null;
  const contentHash = String(doc.content_hash || '').trim();
  if (!contentHash) return null;
  return {
    api_id: apiId,
    title,
    content,
    keywords: String(doc.keywords || '').slice(0, 2000),
    content_hash: contentHash,
  };
}

/** 运营台候选列表：开发者已发布档案 ∩ 本地是否已投影 */
export async function listDeveloperArchiveCandidates(): Promise<
  DeveloperArchiveCandidate[]
> {
  const items = await listAllArchives();
  const { items: local } = await listRagDocuments({
    sourceType: 'api_config',
    limit: 5000,
    purpose: 'retrieve',
  });
  const byRef = new Map(
    local
      .filter((d) => d.source_ref && !String(d.source_ref).includes('#'))
      .map((d) => [String(d.source_ref), d])
  );

  return items.map((item: ArchiveListItem) => {
    const hit = byRef.get(item.api_id);
    return {
      api_id: item.api_id,
      name: item.name || item.api_id,
      path: item.path || '',
      imported: Boolean(hit),
      documentId: hit?.id ?? null,
      content_hash: item.content_hash,
      updated_at: item.updated_at,
      category: item.category_name || item.category,
    };
  });
}

export async function syncDeveloperArchivesToRag(options?: {
  apiIds?: string[];
  embed?: boolean;
  config?: RagProviderConfig;
  /** 全量同步时删除远端已不存在的本地 api_config 投影 */
  pruneMissing?: boolean;
}): Promise<{
  imported: number;
  updated: number;
  embedded: number;
  removed: number;
  totalDocuments: number;
  skipped: number;
}> {
  const filter = options?.apiIds?.length
    ? [...new Set(options.apiIds.map((x) => String(x).trim()).filter(Boolean))]
    : undefined;

  const exported = await exportArchivesRag(filter);
  let imported = 0;
  let updated = 0;
  let skipped = 0;
  const touchIds: number[] = [];
  const seen = new Set<string>();

  for (const raw of exported.documents) {
    const doc = normalizeRagDoc(raw);
    if (!doc) {
      skipped += 1;
      continue;
    }
    seen.add(doc.api_id);
    const result = await upsertApiConfigDocument({
      title: doc.title,
      content: doc.content,
      source_ref: doc.api_id,
      content_hash: doc.content_hash,
      keywords: doc.keywords,
    });
    if (result.created) imported += 1;
    else updated += 1;
    touchIds.push(result.id);
  }

  let removed = 0;
  const toRemove = new Set<string>([
    ...(exported.inactive || []),
    ...(exported.missing || []),
  ]);
  if (options?.pruneMissing !== false && !filter) {
    const { items: local } = await listRagDocuments({
      sourceType: 'api_config',
      limit: 5000,
      purpose: 'retrieve',
    });
    for (const row of local) {
      const ref = String(row.source_ref || '').trim();
      if (!ref || ref.includes('#')) continue;
      if (!seen.has(ref)) toRemove.add(ref);
    }
  }
  for (const apiId of toRemove) {
    if (filter && !filter.includes(apiId)) continue;
    removed += await deleteApiConfigDocumentsByApiId(apiId);
  }

  let embedded = 0;
  if (options?.embed !== false && touchIds.length > 0) {
    let config = options?.config;
    if (!config) {
      try {
        config = await resolveRagProviderConfig();
      } catch {
        config = undefined;
      }
    }
    if (config) {
      const { embedDocumentsByIds } = await import('@/lib/rag/documents-service');
      const r = await embedDocumentsByIds(touchIds, config);
      embedded = r.embedded;
    }
  }

  return {
    imported,
    updated,
    embedded,
    removed,
    skipped,
    totalDocuments: await countRagDocuments(),
  };
}
