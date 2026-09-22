import { getMysqlConnection } from '@/storage/database/mysql-client';
import type { RowDataPacket, ResultSetHeader } from 'mysql2';
import type { RagDocument, RagDocumentSourceType } from '@/lib/rag/types';
import {
  API_ARCHIVE_KNOWLEDGE_DOMAIN,
  defaultDomainForSourceType,
  normalizeRagKnowledgeDomain,
  type RagKnowledgeDomain,
} from '@/lib/rag-knowledge-domains';

let tableReady: Promise<void> | null = null;
let domainColumnReady = false;

function parseEmbedding(raw: unknown): number[] | null {
  if (!raw) return null;
  if (Array.isArray(raw)) {
    return raw.every((n) => typeof n === 'number') ? (raw as number[]) : null;
  }
  if (typeof raw === 'string') {
    try {
      const parsed = JSON.parse(raw) as unknown;
      return Array.isArray(parsed) && parsed.every((n) => typeof n === 'number')
        ? (parsed as number[])
        : null;
    } catch {
      return null;
    }
  }
  return null;
}

function mapSourceType(raw: unknown): RagDocumentSourceType {
  const v = String(raw || '');
  if (v === 'api_config') return 'api_config';
  if (v === 'url') return 'url';
  return 'manual';
}

function mapDocument(row: RowDataPacket): RagDocument {
  const sourceType = mapSourceType(row.source_type);
  return {
    id: Number(row.id),
    title: String(row.title || ''),
    content: String(row.content || ''),
    source_type: sourceType,
    source_ref: row.source_ref != null && String(row.source_ref) !== '' ? String(row.source_ref) : null,
    knowledge_domain: normalizeRagKnowledgeDomain(
      row.knowledge_domain != null
        ? String(row.knowledge_domain)
        : defaultDomainForSourceType(sourceType)
    ),
    is_enabled: Boolean(row.is_enabled),
    content_hash: String(row.content_hash || ''),
    keywords: String(row.keywords || ''),
    embedding: parseEmbedding(row.embedding_json),
    embedding_model: row.embedding_model ? String(row.embedding_model) : null,
    created_at: row.created_at ? String(row.created_at) : undefined,
    updated_at: row.updated_at ? String(row.updated_at) : undefined,
  };
}

async function ensureKnowledgeDomainColumn(conn: Awaited<ReturnType<typeof getMysqlConnection>>) {
  if (domainColumnReady) return;
  const [rows] = await conn.execute<RowDataPacket[]>(
    `SELECT COUNT(*) AS cnt FROM information_schema.COLUMNS
     WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'rag_documents' AND COLUMN_NAME = 'knowledge_domain'`
  );
  if (Number(rows[0]?.cnt) > 0) {
    domainColumnReady = true;
    return;
  }
  await conn.execute(`
    ALTER TABLE rag_documents
      ADD COLUMN knowledge_domain VARCHAR(32) NOT NULL DEFAULT 'general'
      COMMENT '知识域：api-doc|onboarding|ops-sop|recon|general'
      AFTER source_ref
  `);
  try {
    await conn.execute(
      'CREATE INDEX idx_rag_doc_domain ON rag_documents (knowledge_domain, is_enabled)'
    );
  } catch {
    /* index may exist */
  }
  await conn.execute(
    `UPDATE rag_documents SET knowledge_domain = 'api-doc' WHERE source_type = 'api_config'`
  );
  domainColumnReady = true;
}

/** 确保知识条目表存在；若有旧 rag_chunks 则迁移一次 */
export async function ensureRagDocumentsTable(): Promise<void> {
  if (tableReady) {
    await tableReady;
    return;
  }
  tableReady = (async () => {
    const conn = await getMysqlConnection();
    try {
      await conn.execute(`
        CREATE TABLE IF NOT EXISTS rag_documents (
          id BIGINT AUTO_INCREMENT PRIMARY KEY,
          title VARCHAR(256) NOT NULL DEFAULT '',
          content MEDIUMTEXT NOT NULL,
          source_type VARCHAR(32) NOT NULL DEFAULT 'manual',
          source_ref VARCHAR(64) NULL,
          is_enabled TINYINT(1) NOT NULL DEFAULT 1,
          content_hash VARCHAR(64) NOT NULL DEFAULT '',
          keywords TEXT NULL,
          embedding_json MEDIUMTEXT NULL,
          embedding_model VARCHAR(128) NULL,
          created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
          updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
          UNIQUE KEY uk_rag_doc_source (source_type, source_ref),
          INDEX idx_rag_doc_enabled (is_enabled),
          INDEX idx_rag_doc_updated (updated_at)
        ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
          COMMENT='OxAgent知识条目'
      `);

      // 迁移旧表 rag_chunks → rag_documents（仅当 documents 为空且 chunks 有数据）
      const [docCnt] = await conn.execute<RowDataPacket[]>(
        'SELECT COUNT(*) AS c FROM rag_documents'
      );
      if (Number(docCnt[0]?.c) === 0) {
        const [tables] = await conn.execute<RowDataPacket[]>(
          `SELECT TABLE_NAME FROM information_schema.TABLES
           WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'rag_chunks'`
        );
        if (tables.length > 0) {
          await conn.execute(`
            INSERT INTO rag_documents
              (title, content, source_type, source_ref, is_enabled, content_hash, keywords,
               embedding_json, embedding_model, created_at, updated_at)
            SELECT title, content,
                   CASE WHEN source_type = 'api_config' THEN 'api_config' ELSE 'manual' END,
                   source_id, 1, content_hash, keywords, embedding_json, embedding_model,
                   created_at, updated_at
            FROM rag_chunks
            ON DUPLICATE KEY UPDATE
              title = VALUES(title),
              content = VALUES(content),
              content_hash = VALUES(content_hash),
              keywords = VALUES(keywords),
              embedding_json = VALUES(embedding_json),
              embedding_model = VALUES(embedding_model),
              updated_at = VALUES(updated_at)
          `);
        }
      }

      await ensureKnowledgeDomainColumn(conn);
    } finally {
      conn.release();
    }
  })().catch((err) => {
    tableReady = null;
    throw err;
  });
  await tableReady;
}

export async function listRagDocuments(options?: {
  q?: string;
  sourceType?: RagDocumentSourceType | 'all';
  knowledgeDomains?: RagKnowledgeDomain[] | null;
  enabledOnly?: boolean;
  limit?: number;
  offset?: number;
  /**
   * admin：管理列表，limit 上限 200
   * retrieve：检索/刷向量，允许更大批次（默认上限 5000）
   */
  purpose?: 'admin' | 'retrieve';
}): Promise<{ items: RagDocument[]; total: number }> {
  await ensureRagDocumentsTable();
  const conn = await getMysqlConnection();
  try {
    const where: string[] = [];
    const params: Array<string | number> = [];

    if (options?.enabledOnly) {
      where.push('is_enabled = 1');
    }
    if (options?.sourceType && options.sourceType !== 'all') {
      where.push('source_type = ?');
      params.push(options.sourceType);
    }
    if (options?.knowledgeDomains && options.knowledgeDomains.length > 0) {
      const domains = options.knowledgeDomains;
      where.push(
        `knowledge_domain IN (${domains.map(() => '?').join(',')})`
      );
      params.push(...domains);
    }
    if (options?.q?.trim()) {
      where.push('(title LIKE ? OR content LIKE ? OR keywords LIKE ? OR IFNULL(source_ref,\'\') LIKE ?)');
      const like = `%${options.q.trim()}%`;
      params.push(like, like, like, like);
    }

    const whereSql = where.length ? `WHERE ${where.join(' AND ')}` : '';
    const [countRows] = await conn.execute<RowDataPacket[]>(
      `SELECT COUNT(*) AS c FROM rag_documents ${whereSql}`,
      params
    );
    const total = Number(countRows[0]?.c) || 0;
    // 管理列表限 200；检索池曾误用此上限，导致超过 200 条启用知识永远进不了召回
    const maxCap = options?.purpose === 'retrieve' ? 5000 : 200;
    const limit = Math.min(maxCap, Math.max(1, options?.limit ?? 50));
    const offset = Math.max(0, options?.offset ?? 0);

    const [rows] = await conn.execute<RowDataPacket[]>(
      `SELECT id, title, content, source_type, source_ref, knowledge_domain, is_enabled, content_hash, keywords,
              embedding_json, embedding_model, created_at, updated_at
       FROM rag_documents ${whereSql}
       ORDER BY updated_at DESC, id DESC
       LIMIT ${limit} OFFSET ${offset}`,
      params
    );

    return { items: rows.map(mapDocument), total };
  } finally {
    conn.release();
  }
}

export async function listEnabledDocumentsForRetrieve(options?: {
  knowledgeDomains?: RagKnowledgeDomain[] | null;
}): Promise<RagDocument[]> {
  const { items } = await listRagDocuments({
    enabledOnly: true,
    knowledgeDomains: options?.knowledgeDomains,
    limit: 5000,
    offset: 0,
    purpose: 'retrieve',
  });
  return items;
}

export async function getRagDocumentById(id: number): Promise<RagDocument | null> {
  await ensureRagDocumentsTable();
  const conn = await getMysqlConnection();
  try {
    const [rows] = await conn.execute<RowDataPacket[]>(
      `SELECT id, title, content, source_type, source_ref, knowledge_domain, is_enabled, content_hash, keywords,
              embedding_json, embedding_model, created_at, updated_at
       FROM rag_documents WHERE id = ? LIMIT 1`,
      [id]
    );
    return rows[0] ? mapDocument(rows[0]) : null;
  } finally {
    conn.release();
  }
}

export async function getRagDocumentBySource(
  sourceType: RagDocumentSourceType,
  sourceRef: string
): Promise<RagDocument | null> {
  await ensureRagDocumentsTable();
  const conn = await getMysqlConnection();
  try {
    const [rows] = await conn.execute<RowDataPacket[]>(
      `SELECT id, title, content, source_type, source_ref, knowledge_domain, is_enabled, content_hash, keywords,
              embedding_json, embedding_model, created_at, updated_at
       FROM rag_documents WHERE source_type = ? AND source_ref = ? LIMIT 1`,
      [sourceType, sourceRef]
    );
    return rows[0] ? mapDocument(rows[0]) : null;
  } finally {
    conn.release();
  }
}

export async function createRagDocument(input: {
  title: string;
  content: string;
  source_type?: RagDocumentSourceType;
  source_ref?: string | null;
  knowledge_domain?: RagKnowledgeDomain | null;
  is_enabled?: boolean;
  content_hash: string;
  keywords?: string;
  embedding?: number[] | null;
  embedding_model?: string | null;
}): Promise<number> {
  await ensureRagDocumentsTable();
  const sourceType = input.source_type || 'manual';
  const domain =
    input.knowledge_domain ||
    defaultDomainForSourceType(sourceType);
  const conn = await getMysqlConnection();
  try {
    const [result] = await conn.execute<ResultSetHeader>(
      `INSERT INTO rag_documents
        (title, content, source_type, source_ref, knowledge_domain, is_enabled, content_hash, keywords, embedding_json, embedding_model)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        input.title.slice(0, 256),
        input.content,
        sourceType,
        input.source_ref || null,
        domain,
        input.is_enabled === false ? 0 : 1,
        input.content_hash,
        input.keywords || '',
        input.embedding ? JSON.stringify(input.embedding) : null,
        input.embedding_model || null,
      ]
    );
    return Number(result.insertId);
  } finally {
    conn.release();
  }
}

export async function updateRagDocument(
  id: number,
  patch: {
    title?: string;
    content?: string;
    is_enabled?: boolean;
    content_hash?: string;
    keywords?: string;
    knowledge_domain?: RagKnowledgeDomain;
    embedding?: number[] | null;
    embedding_model?: string | null;
    clearEmbedding?: boolean;
  }
): Promise<void> {
  await ensureRagDocumentsTable();
  const sets: string[] = ['updated_at = NOW()'];
  const vals: Array<string | number | null> = [];

  if (patch.title !== undefined) {
    sets.push('title = ?');
    vals.push(patch.title.slice(0, 256));
  }
  if (patch.content !== undefined) {
    sets.push('content = ?');
    vals.push(patch.content);
  }
  if (patch.is_enabled !== undefined) {
    sets.push('is_enabled = ?');
    vals.push(patch.is_enabled ? 1 : 0);
  }
  if (patch.content_hash !== undefined) {
    sets.push('content_hash = ?');
    vals.push(patch.content_hash);
  }
  if (patch.keywords !== undefined) {
    sets.push('keywords = ?');
    vals.push(patch.keywords);
  }
  if (patch.knowledge_domain !== undefined) {
    sets.push('knowledge_domain = ?');
    vals.push(patch.knowledge_domain);
  }
  if (patch.clearEmbedding) {
    sets.push('embedding_json = NULL', 'embedding_model = NULL');
  } else if (patch.embedding !== undefined) {
    sets.push('embedding_json = ?', 'embedding_model = ?');
    vals.push(patch.embedding ? JSON.stringify(patch.embedding) : null);
    vals.push(patch.embedding_model || null);
  }

  vals.push(id);
  const conn = await getMysqlConnection();
  try {
    await conn.execute(`UPDATE rag_documents SET ${sets.join(', ')} WHERE id = ?`, vals);
  } finally {
    conn.release();
  }
}

export async function upsertApiConfigDocument(input: {
  title: string;
  content: string;
  source_ref: string;
  content_hash: string;
  keywords: string;
}): Promise<{ id: number; created: boolean }> {
  const existing = await getRagDocumentBySource('api_config', input.source_ref);
  if (existing) {
    const contentChanged = existing.content_hash !== input.content_hash;
    await updateRagDocument(existing.id, {
      title: input.title,
      content: input.content,
      content_hash: input.content_hash,
      keywords: input.keywords,
      knowledge_domain: API_ARCHIVE_KNOWLEDGE_DOMAIN,
      clearEmbedding: contentChanged,
    });
    return { id: existing.id, created: false };
  }
  const id = await createRagDocument({
    title: input.title,
    content: input.content,
    source_type: 'api_config',
    source_ref: input.source_ref,
    knowledge_domain: API_ARCHIVE_KNOWLEDGE_DOMAIN,
    content_hash: input.content_hash,
    keywords: input.keywords,
    is_enabled: true,
  });
  return { id, created: true };
}

/** 删除某 API 的历史多分片（仅 apiId#*，保留或留给 upsert 的主条） */
export async function deleteApiConfigDocumentFragments(apiId: string): Promise<number> {
  const id = apiId.trim();
  if (!id) return 0;
  await ensureRagDocumentsTable();
  const conn = await getMysqlConnection();
  try {
    const [result] = await conn.execute<ResultSetHeader>(
      `DELETE FROM rag_documents
       WHERE source_type = 'api_config' AND source_ref LIKE ?`,
      [`${id}#%`]
    );
    return result.affectedRows;
  } finally {
    conn.release();
  }
}

/** 删除某 API 的全部知识（主条 + 分片） */
export async function deleteApiConfigDocumentsByApiId(apiId: string): Promise<number> {
  const id = apiId.trim();
  if (!id) return 0;
  await ensureRagDocumentsTable();
  const conn = await getMysqlConnection();
  try {
    const [result] = await conn.execute<ResultSetHeader>(
      `DELETE FROM rag_documents
       WHERE source_type = 'api_config'
         AND (source_ref = ? OR source_ref LIKE ?)`,
      [id, `${id}#%`]
    );
    return result.affectedRows;
  } finally {
    conn.release();
  }
}

export async function hasApiConfigDocuments(apiId: string): Promise<boolean> {
  const id = apiId.trim();
  if (!id) return false;
  await ensureRagDocumentsTable();
  const conn = await getMysqlConnection();
  try {
    const [rows] = await conn.execute<RowDataPacket[]>(
      `SELECT id FROM rag_documents
       WHERE source_type = 'api_config'
         AND (source_ref = ? OR source_ref LIKE ?)
       LIMIT 1`,
      [id, `${id}#%`]
    );
    return rows.length > 0;
  } finally {
    conn.release();
  }
}

export async function deleteRagDocument(id: number): Promise<boolean> {
  await ensureRagDocumentsTable();
  const conn = await getMysqlConnection();
  try {
    const [result] = await conn.execute<ResultSetHeader>(
      'DELETE FROM rag_documents WHERE id = ?',
      [id]
    );
    return result.affectedRows > 0;
  } finally {
    conn.release();
  }
}

/** 删除同一链接导入的全部片段（source_ref = u:{hash} 或 u:{hash}:pN） */
export async function deleteUrlDocumentsByHash(urlHash: string): Promise<number> {
  await ensureRagDocumentsTable();
  const conn = await getMysqlConnection();
  try {
    const base = `u:${urlHash}`;
    const [result] = await conn.execute<ResultSetHeader>(
      `DELETE FROM rag_documents
       WHERE source_type = 'url'
         AND (source_ref = ? OR source_ref LIKE ?)`,
      [base, `${base}:p%`]
    );
    return result.affectedRows;
  } finally {
    conn.release();
  }
}

export async function countRagDocuments(options?: {
  enabledOnly?: boolean;
}): Promise<number> {
  await ensureRagDocumentsTable();
  const conn = await getMysqlConnection();
  try {
    const sql = options?.enabledOnly
      ? 'SELECT COUNT(*) AS c FROM rag_documents WHERE is_enabled = 1'
      : 'SELECT COUNT(*) AS c FROM rag_documents';
    const [rows] = await conn.execute<RowDataPacket[]>(sql);
    return Number(rows[0]?.c) || 0;
  } finally {
    conn.release();
  }
}

/** 管理侧健康度：条目统计 + 未向量化抽样 */
export async function getRagKnowledgeHealth(options?: {
  sampleLimit?: number;
}): Promise<{
  total: number;
  enabled: number;
  enabledWithoutEmbedding: number;
  urlSourceCount: number;
  latestUpdatedAt: string | null;
  samplesWithoutEmbedding: Array<{ id: number; title: string; source_type: string }>;
}> {
  await ensureRagDocumentsTable();
  const sampleLimit = Math.min(50, Math.max(1, options?.sampleLimit ?? 10));
  const conn = await getMysqlConnection();
  try {
    const [statsRows] = await conn.execute<RowDataPacket[]>(
      `SELECT
         COUNT(*) AS total,
         SUM(CASE WHEN is_enabled = 1 THEN 1 ELSE 0 END) AS enabled,
         SUM(CASE WHEN is_enabled = 1 AND (embedding_json IS NULL OR embedding_json = '' OR embedding_json = 'null') THEN 1 ELSE 0 END) AS enabled_no_emb,
         SUM(CASE WHEN source_type = 'url' THEN 1 ELSE 0 END) AS url_count,
         MAX(updated_at) AS latest_updated
       FROM rag_documents`
    );
    const s = statsRows[0] || {};
    const [samples] = await conn.execute<RowDataPacket[]>(
      `SELECT id, title, source_type FROM rag_documents
       WHERE is_enabled = 1
         AND (embedding_json IS NULL OR embedding_json = '' OR embedding_json = 'null')
       ORDER BY updated_at DESC
       LIMIT ${sampleLimit}`
    );
    return {
      total: Number(s.total) || 0,
      enabled: Number(s.enabled) || 0,
      enabledWithoutEmbedding: Number(s.enabled_no_emb) || 0,
      urlSourceCount: Number(s.url_count) || 0,
      latestUpdatedAt: s.latest_updated ? String(s.latest_updated) : null,
      samplesWithoutEmbedding: samples.map((r) => ({
        id: Number(r.id),
        title: String(r.title || ''),
        source_type: String(r.source_type || ''),
      })),
    };
  } finally {
    conn.release();
  }
}

/** @deprecated 兼容旧调用名 */
export async function ensureRagChunksTable(): Promise<void> {
  await ensureRagDocumentsTable();
}

export async function countRagChunks(): Promise<number> {
  return countRagDocuments();
}
