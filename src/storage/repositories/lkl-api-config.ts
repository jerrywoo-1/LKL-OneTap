/**
 * lkl_api_config 表 — 仅 MySQL（已移除 Supabase 运行时路径）
 */
import { getMysqlConnection, withMysqlConnection } from '@/storage/database/mysql-client';
import type { RowDataPacket } from 'mysql2';

let apiConfigUrlColumnsReady = false;
let apiConfigUrlColumnsMigration: Promise<void> | null = null;
let publishStatusColumnReady = false;
let publishStatusColumnMigration: Promise<void> | null = null;
let sm4EncryptColumnReady = false;
let sm4EncryptColumnMigration: Promise<void> | null = null;

export type ApiPublishStatus = 'draft' | 'published';

/** 首次写入前自动补齐 test_url / prod_url（对应 scripts/migrate-add-api-urls.sql） */
async function ensureApiConfigUrlColumns(): Promise<void> {
  if (apiConfigUrlColumnsReady) return;
  if (apiConfigUrlColumnsMigration) {
    await apiConfigUrlColumnsMigration;
    return;
  }

  apiConfigUrlColumnsMigration = (async () => {
    const conn = await getMysqlConnection();
    try {
      const [cols] = await conn.execute<RowDataPacket[]>(
        `SELECT COLUMN_NAME FROM information_schema.COLUMNS
         WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'lkl_api_config'
           AND COLUMN_NAME IN ('test_url', 'prod_url')`
      );
      const existing = new Set(cols.map((r) => String(r.COLUMN_NAME)));

      if (!existing.has('test_url')) {
        await conn.execute(
          `ALTER TABLE lkl_api_config
           ADD COLUMN test_url VARCHAR(512) NULL COMMENT '测试环境完整请求地址' AFTER doc_url`
        );
      }
      if (!existing.has('prod_url')) {
        await conn.execute(
          `ALTER TABLE lkl_api_config
           ADD COLUMN prod_url VARCHAR(512) NULL COMMENT '生产环境完整请求地址' AFTER test_url`
        );
      }
      apiConfigUrlColumnsReady = true;
    } catch (err) {
      apiConfigUrlColumnsMigration = null;
      const [cols] = await conn.execute<RowDataPacket[]>(
        `SELECT COLUMN_NAME FROM information_schema.COLUMNS
         WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'lkl_api_config'
           AND COLUMN_NAME IN ('test_url', 'prod_url')`
      );
      if (cols.length >= 2) {
        apiConfigUrlColumnsReady = true;
        return;
      }
      console.warn('[lkl-api-config] test_url/prod_url 迁移失败:', err);
      throw err;
    } finally {
      conn.release();
    }
  })();

  await apiConfigUrlColumnsMigration;
}

/** 首次读写前自动补齐 publish_status（对应 scripts/migrations/add-api-publish-status.sql） */
async function ensurePublishStatusColumn(): Promise<void> {
  if (publishStatusColumnReady) return;
  if (publishStatusColumnMigration) {
    await publishStatusColumnMigration;
    return;
  }

  publishStatusColumnMigration = (async () => {
    const conn = await getMysqlConnection();
    try {
      const [cols] = await conn.execute<RowDataPacket[]>(
        `SELECT COLUMN_NAME FROM information_schema.COLUMNS
         WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'lkl_api_config'
           AND COLUMN_NAME = 'publish_status'`
      );
      if (cols.length === 0) {
        await conn.execute(
          `ALTER TABLE lkl_api_config
           ADD COLUMN publish_status VARCHAR(16) NOT NULL DEFAULT 'published'
           COMMENT 'draft=待发布, published=已发布' AFTER is_active`
        );
        await conn.execute(
          `UPDATE lkl_api_config SET publish_status = 'published'
           WHERE publish_status IS NULL OR publish_status = ''`
        );
      }
      publishStatusColumnReady = true;
    } catch (err) {
      publishStatusColumnMigration = null;
      const [cols] = await conn.execute<RowDataPacket[]>(
        `SELECT COLUMN_NAME FROM information_schema.COLUMNS
         WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'lkl_api_config'
           AND COLUMN_NAME = 'publish_status'`
      );
      if (cols.length > 0) {
        publishStatusColumnReady = true;
        return;
      }
      console.warn('[lkl-api-config] publish_status 迁移失败:', err);
      throw err;
    } finally {
      conn.release();
    }
  })();

  await publishStatusColumnMigration;
}

/** 首次读写前自动补齐 sm4_encrypt，并对历史 *_encry 接口回填（进程内幂等） */
export async function ensureSm4EncryptColumn(): Promise<void> {
  if (sm4EncryptColumnReady) return;
  if (sm4EncryptColumnMigration) {
    await sm4EncryptColumnMigration;
    return;
  }

  sm4EncryptColumnMigration = (async () => {
    const conn = await getMysqlConnection();
    try {
      const [cols] = await conn.execute<RowDataPacket[]>(
        `SELECT COLUMN_NAME FROM information_schema.COLUMNS
         WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'lkl_api_config'
           AND COLUMN_NAME = 'sm4_encrypt'`
      );
      if (cols.length === 0) {
        await conn.execute(
          `ALTER TABLE lkl_api_config
           ADD COLUMN sm4_encrypt TINYINT(1) NOT NULL DEFAULT 0
           COMMENT '1=调试时对请求体做SM4全报文加密' AFTER is_active`
        );
      }
      await conn.execute(
        `UPDATE lkl_api_config
         SET sm4_encrypt = 1
         WHERE sm4_encrypt = 0
           AND (
             api_id IN ('scanpay_preorder_encry', 'counter_order_create_encry')
             OR api_id LIKE '%\\_encry'
           )`
      );
      sm4EncryptColumnReady = true;
    } catch (err) {
      sm4EncryptColumnMigration = null;
      const [cols] = await conn.execute<RowDataPacket[]>(
        `SELECT COLUMN_NAME FROM information_schema.COLUMNS
         WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'lkl_api_config'
           AND COLUMN_NAME = 'sm4_encrypt'`
      );
      if (cols.length > 0) {
        sm4EncryptColumnReady = true;
        return;
      }
      console.warn('[lkl-api-config] sm4_encrypt 迁移失败:', err);
      throw err;
    } finally {
      conn.release();
    }
  })();

  await sm4EncryptColumnMigration;
}

export interface LklApiConfigRow extends RowDataPacket {
  id: number;
  api_id: string;
  name: string;
  description: string | null;
  method: string;
  path: string;
  category: string;
  tags: unknown;
  request_params: unknown;
  param_groups?: unknown;
  response_fields: unknown;
  response_example: unknown;
  error_codes: unknown;
  notes: unknown;
  is_active: boolean | number;
  publish_status?: ApiPublishStatus | string | null;
  sm4_encrypt?: boolean | number | null;
  sort_order: number;
  doc_url: string | null;
  test_url: string | null;
  prod_url: string | null;
  created_at: Date | string;
  updated_at: Date | string;
}

function toJson(v: unknown): string {
  if (v === null || v === undefined) return 'null';
  if (typeof v === 'string') return v;
  return JSON.stringify(v);
}

export async function listActiveOrdered(options?: {
  includeDrafts?: boolean;
}): Promise<LklApiConfigRow[]> {
  await ensurePublishStatusColumn();
  await ensureSm4EncryptColumn();
  const includeDrafts = options?.includeDrafts ?? false;
  return withMysqlConnection(async (conn) => {
    const [rows] = includeDrafts
      ? await conn.execute<LklApiConfigRow[]>(
          'SELECT * FROM lkl_api_config WHERE is_active = 1 ORDER BY sort_order ASC, id ASC'
        )
      : await conn.execute<LklApiConfigRow[]>(
          `SELECT * FROM lkl_api_config
           WHERE is_active = 1 AND COALESCE(publish_status, 'published') = 'published'
           ORDER BY sort_order ASC, id ASC`
        );
    return rows;
  });
}

export async function getByApiId(apiId: string): Promise<LklApiConfigRow | null> {
  await ensureSm4EncryptColumn();
  return withMysqlConnection(async (conn) => {
    const [rows] = await conn.execute<LklApiConfigRow[]>(
      'SELECT * FROM lkl_api_config WHERE api_id = ? LIMIT 1',
      [apiId]
    );
    return rows[0] ?? null;
  });
}

export async function getByNumericId(id: string | number): Promise<LklApiConfigRow | null> {
  await ensureSm4EncryptColumn();
  return withMysqlConnection(async (conn) => {
    const [rows] = await conn.execute<LklApiConfigRow[]>(
      'SELECT * FROM lkl_api_config WHERE id = ? LIMIT 1',
      [id]
    );
    return rows[0] ?? null;
  });
}

export async function countActiveByCategory(categoryId: string): Promise<number> {
  return withMysqlConnection(async (conn) => {
    const [rows] = await conn.execute<RowDataPacket[]>(
      'SELECT COUNT(*) AS c FROM lkl_api_config WHERE category = ? AND is_active = 1',
      [categoryId]
    );
    return Number((rows[0] as { c: number }).c) || 0;
  });
}

export async function insertApiConfig(params: {
  api_id: string;
  name: string;
  description: string;
  method: string;
  path: string;
  category: string;
  request_params: unknown;
  response_fields: unknown;
  response_example: unknown;
  error_codes: unknown;
  notes: unknown;
  doc_url: string;
  test_url?: string;
  prod_url?: string;
  publish_status?: ApiPublishStatus;
  sm4_encrypt?: boolean;
}): Promise<void> {
  await ensureApiConfigUrlColumns();
  await ensurePublishStatusColumn();
  await ensureSm4EncryptColumn();
  const publishStatus = params.publish_status ?? 'draft';
  const sm4Encrypt = params.sm4_encrypt ? 1 : 0;
  await withMysqlConnection(async (conn) => {
    await conn.execute(
      `INSERT INTO lkl_api_config (
      api_id, name, description, method, path, category, tags,
      request_params, response_fields, response_example, error_codes, notes,
      is_active, publish_status, sm4_encrypt, sort_order, doc_url, test_url, prod_url, created_at, updated_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, ?, ?, 100, ?, ?, ?, NOW(), NOW())`,
      [
        params.api_id,
        params.name,
        params.description,
        params.method,
        params.path,
        params.category,
        toJson([]),
        toJson(params.request_params ?? []),
        toJson(params.response_fields ?? []),
        toJson(params.response_example ?? {}),
        toJson(params.error_codes ?? []),
        toJson(params.notes ?? []),
        publishStatus,
        sm4Encrypt,
        params.doc_url,
        params.test_url?.trim() || null,
        params.prod_url?.trim() || null,
      ]
    );
  });
}

export async function updateById(
  id: number,
  fields: Record<string, unknown>
): Promise<void> {
  if (fields.test_url !== undefined || fields.prod_url !== undefined) {
    await ensureApiConfigUrlColumns();
  }
  if (fields.sm4_encrypt !== undefined) {
    await ensureSm4EncryptColumn();
  }
  await withMysqlConnection(async (conn) => {
    const allowed = [
      'name',
      'description',
      'method',
      'path',
      'category',
      'tags',
      'request_params',
      'param_groups',
      'response_fields',
      'response_example',
      'error_codes',
      'notes',
      'doc_url',
      'test_url',
      'prod_url',
      'sort_order',
      'is_active',
      'publish_status',
      'sm4_encrypt',
    ] as const;
    const sets: string[] = ['updated_at = NOW()'];
    const vals: Array<string | number | boolean | null> = [];
    for (const key of allowed) {
      if (fields[key] !== undefined) {
        let v: string | number | boolean | null = fields[key] as string | number | boolean | null;
        if (
          [
            'tags',
            'request_params',
            'param_groups',
            'response_fields',
            'response_example',
            'error_codes',
            'notes',
          ].includes(key)
        ) {
          v = typeof v === 'string' ? v : JSON.stringify(fields[key]);
        }
        if (key === 'sm4_encrypt') {
          v = v === true || v === 1 || v === '1' ? 1 : 0;
        }
        sets.push(`${key} = ?`);
        vals.push(v);
      }
    }
    vals.push(id);
    await conn.execute(`UPDATE lkl_api_config SET ${sets.join(', ')} WHERE id = ?`, vals);
  });
}

export async function softDeleteByApiId(apiId: string): Promise<void> {
  await withMysqlConnection(async (conn) => {
    await conn.execute(
      'UPDATE lkl_api_config SET is_active = 0, updated_at = NOW() WHERE api_id = ?',
      [apiId]
    );
  });
}

export async function restoreByApiId(apiId: string): Promise<void> {
  await withMysqlConnection(async (conn) => {
    await conn.execute(
      'UPDATE lkl_api_config SET is_active = 1, updated_at = NOW() WHERE api_id = ?',
      [apiId]
    );
  });
}

export async function publishByApiId(apiId: string): Promise<void> {
  await ensurePublishStatusColumn();
  await withMysqlConnection(async (conn) => {
    await conn.execute(
      `UPDATE lkl_api_config SET publish_status = 'published', updated_at = NOW()
       WHERE api_id = ? AND is_active = 1`,
      [apiId]
    );
  });
}

export async function listDeletedSummaries(): Promise<
  Pick<LklApiConfigRow, 'api_id' | 'name' | 'category' | 'method' | 'path' | 'updated_at'>[]
> {
  return withMysqlConnection(async (conn) => {
    const [rows] = await conn.execute<RowDataPacket[]>(
      'SELECT api_id, name, category, method, path, updated_at FROM lkl_api_config WHERE is_active = 0 ORDER BY updated_at DESC'
    );
    return rows as Pick<LklApiConfigRow, 'api_id' | 'name' | 'category' | 'method' | 'path' | 'updated_at'>[];
  });
}

export async function hardDeleteByNumericId(id: number): Promise<void> {
  await withMysqlConnection(async (conn) => {
    await conn.execute('DELETE FROM lkl_api_config WHERE id = ?', [id]);
  });
}

export async function updatePartialByNumericId(
  id: number,
  patch: Record<string, unknown>
): Promise<void> {
  await updateById(id, patch);
}
