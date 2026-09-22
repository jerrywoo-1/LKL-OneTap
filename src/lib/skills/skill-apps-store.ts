/**
 * 对客 Skill 应用、API Key、确认令牌、调用日志
 */
import { createHash, randomBytes } from 'crypto';
import type { ResultSetHeader, RowDataPacket } from 'mysql2';
import { getMysqlConnection } from '@/storage/database/mysql-client';

export type SkillAppStatus = 'active' | 'disabled';

/** 对外 app_id：8 位，数字 + 大写字母 */
const APP_ID_ALPHABET = '0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZ';
const APP_ID_LENGTH = 8;

export function generatePublicAppId(): string {
  const bytes = randomBytes(APP_ID_LENGTH);
  let out = '';
  for (let i = 0; i < APP_ID_LENGTH; i++) {
    out += APP_ID_ALPHABET[bytes[i]! % APP_ID_ALPHABET.length];
  }
  return out;
}

export type SkillApp = {
  /** 内部主键（关联用） */
  id: number;
  /** 对外应用 ID：8 位数字+大写字母 */
  app_id: string;
  owner_user_id: string;
  name: string;
  bound_debug_config_id: number | null;
  /** 对客凭证组合；优先于体验参数 */
  default_credential_profile_id: number | null;
  status: SkillAppStatus;
  created_at: string;
  updated_at: string;
};

export type SkillAppKey = {
  id: number;
  app_id: number;
  key_prefix: string;
  name: string;
  last_used_at: string | null;
  revoked_at: string | null;
  created_at: string;
};

export type SkillOpenInvocation = {
  id: number;
  request_id: string;
  /** 内部应用主键 */
  app_id: number;
  /** 对外应用 ID（8 位） */
  app_code: string;
  /** 调用时应用名称快照；旧数据可能为空，列表会回退到当前应用名 */
  app_name: string;
  owner_user_id: string;
  skill_id: string;
  tool_id: string;
  api_id: string;
  status: string;
  ok: boolean;
  code: string | null;
  message: string | null;
  dry_run: boolean;
  /** http | mcp | console */
  via: string | null;
  duration_ms: number | null;
  prompt_tokens: number | null;
  completion_tokens: number | null;
  total_tokens: number | null;
  created_at: string;
};

export type SkillApiKeyAuth = {
  keyId: number;
  app: SkillApp;
  keyPrefix: string;
};

let tablesReady: Promise<void> | null = null;

function formatTs(raw: unknown): string {
  if (raw instanceof Date) {
    const p = (n: number) => String(n).padStart(2, '0');
    return `${raw.getFullYear()}-${p(raw.getMonth() + 1)}-${p(raw.getDate())} ${p(raw.getHours())}:${p(raw.getMinutes())}:${p(raw.getSeconds())}`;
  }
  const s = String(raw || '');
  if (/^\d{4}-\d{2}-\d{2}T/.test(s)) {
    const d = new Date(s);
    if (!Number.isNaN(d.getTime())) return formatTs(d);
  }
  return s.replace('T', ' ').slice(0, 19);
}

function hashSecret(value: string): string {
  return createHash('sha256').update(value).digest('hex');
}

export function generateSkillApiKeyPlaintext(): {
  plaintext: string;
  prefix: string;
  hash: string;
} {
  const raw = randomBytes(24).toString('hex');
  const plaintext = `oxsk_${raw}`;
  const prefix = plaintext.slice(0, 12);
  return { plaintext, prefix, hash: hashSecret(plaintext) };
}

export function generateConfirmTokenPlaintext(): {
  plaintext: string;
  hash: string;
} {
  const plaintext = `cfm_${randomBytes(24).toString('hex')}`;
  return { plaintext, hash: hashSecret(plaintext) };
}

export function generateRequestId(): string {
  return `req_${randomBytes(12).toString('hex')}`;
}

async function ensureTables(): Promise<void> {
  if (tablesReady) {
    await tablesReady;
    return;
  }
  tablesReady = (async () => {
    const conn = await getMysqlConnection();
    try {
      await conn.execute(`
        CREATE TABLE IF NOT EXISTS ox_skill_apps (
          id BIGINT AUTO_INCREMENT PRIMARY KEY,
          app_code CHAR(8) NOT NULL,
          owner_user_id VARCHAR(36) NOT NULL,
          name VARCHAR(128) NOT NULL,
          bound_debug_config_id INT NULL,
          status VARCHAR(16) NOT NULL DEFAULT 'active',
          created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
          updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
          UNIQUE KEY uk_app_code (app_code),
          INDEX idx_owner (owner_user_id),
          INDEX idx_status (status)
        ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
      `);
      await conn.execute(`
        CREATE TABLE IF NOT EXISTS ox_skill_app_keys (
          id BIGINT AUTO_INCREMENT PRIMARY KEY,
          app_id BIGINT NOT NULL,
          key_prefix VARCHAR(16) NOT NULL,
          key_hash CHAR(64) NOT NULL,
          name VARCHAR(64) NOT NULL DEFAULT 'default',
          last_used_at TIMESTAMP NULL,
          revoked_at TIMESTAMP NULL,
          created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
          UNIQUE KEY uk_key_hash (key_hash),
          INDEX idx_app (app_id),
          INDEX idx_prefix (key_prefix)
        ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
      `);
      await conn.execute(`
        CREATE TABLE IF NOT EXISTS ox_skill_confirm_tokens (
          id BIGINT AUTO_INCREMENT PRIMARY KEY,
          token_hash CHAR(64) NOT NULL,
          app_id BIGINT NOT NULL,
          skill_id VARCHAR(64) NOT NULL,
          tool_id VARCHAR(64) NOT NULL,
          api_id VARCHAR(64) NOT NULL,
          params_json MEDIUMTEXT NOT NULL,
          context_json MEDIUMTEXT NULL,
          request_id VARCHAR(64) NOT NULL,
          expires_at TIMESTAMP NOT NULL,
          used_at TIMESTAMP NULL,
          created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
          UNIQUE KEY uk_token_hash (token_hash),
          INDEX idx_app_exp (app_id, expires_at)
        ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
      `);
      await conn.execute(`
        CREATE TABLE IF NOT EXISTS ox_skill_open_invocations (
          id BIGINT AUTO_INCREMENT PRIMARY KEY,
          request_id VARCHAR(64) NOT NULL,
          app_id BIGINT NOT NULL,
          app_name VARCHAR(128) NULL,
          owner_user_id VARCHAR(36) NOT NULL,
          skill_id VARCHAR(64) NOT NULL,
          tool_id VARCHAR(64) NOT NULL,
          api_id VARCHAR(64) NOT NULL,
          status VARCHAR(32) NOT NULL,
          ok TINYINT(1) NOT NULL DEFAULT 0,
          code VARCHAR(32) NULL,
          message VARCHAR(512) NULL,
          dry_run TINYINT(1) NOT NULL DEFAULT 0,
          via VARCHAR(16) NULL,
          duration_ms INT NULL,
          prompt_tokens INT NULL,
          completion_tokens INT NULL,
          total_tokens INT NULL,
          created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
          INDEX idx_request_id (request_id),
          INDEX idx_app_created (app_id, created_at),
          INDEX idx_owner_created (owner_user_id, created_at)
        ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
      `);
      await conn.execute(`
        CREATE TABLE IF NOT EXISTS ox_skill_app_entitlements (
          id BIGINT AUTO_INCREMENT PRIMARY KEY,
          app_id BIGINT NOT NULL,
          skill_id VARCHAR(64) NOT NULL,
          status VARCHAR(16) NOT NULL DEFAULT 'active',
          created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
          updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
          UNIQUE KEY uk_app_skill (app_id, skill_id),
          INDEX idx_app_status (app_id, status),
          INDEX idx_skill (skill_id)
        ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
      `);
      await conn.execute(`
        CREATE TABLE IF NOT EXISTS ox_skill_open_sessions (
          id BIGINT AUTO_INCREMENT PRIMARY KEY,
          session_id VARCHAR(64) NOT NULL,
          app_id BIGINT NOT NULL,
          context_json MEDIUMTEXT NULL,
          last_skill_id VARCHAR(64) NULL,
          pending_confirm_token VARCHAR(128) NULL,
          pending_skill_id VARCHAR(64) NULL,
          created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
          updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
          UNIQUE KEY uk_app_session (app_id, session_id),
          INDEX idx_updated (updated_at)
        ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
      `);
      // 兼容首次建表为 INT 的旧结构（users.id 为 VARCHAR，如 admin-001）
      for (const sql of [
        `ALTER TABLE ox_skill_apps MODIFY COLUMN owner_user_id VARCHAR(36) NOT NULL`,
        `ALTER TABLE ox_skill_apps ADD COLUMN app_code CHAR(8) NULL`,
        `ALTER TABLE ox_skill_open_invocations MODIFY COLUMN owner_user_id VARCHAR(36) NOT NULL`,
        `ALTER TABLE ox_skill_open_invocations ADD COLUMN app_name VARCHAR(128) NULL`,
        `ALTER TABLE ox_skill_open_invocations ADD COLUMN via VARCHAR(16) NULL`,
        `ALTER TABLE ox_skill_open_invocations ADD COLUMN prompt_tokens INT NULL`,
        `ALTER TABLE ox_skill_open_invocations ADD COLUMN completion_tokens INT NULL`,
        `ALTER TABLE ox_skill_open_invocations ADD COLUMN total_tokens INT NULL`,
        `ALTER TABLE ox_skill_apps ADD COLUMN default_credential_profile_id BIGINT NULL`,
      ]) {
        try {
          await conn.execute(sql);
        } catch {
          /* 已是目标类型或表尚不存在 */
        }
      }

      // 旧应用补齐对外 app_id（app_code）
      try {
        const [missing] = await conn.execute<RowDataPacket[]>(
          `SELECT id FROM ox_skill_apps
           WHERE app_code IS NULL OR app_code = '' OR CHAR_LENGTH(app_code) <> 8`
        );
        for (const row of missing) {
          for (let attempt = 0; attempt < 8; attempt++) {
            const code = generatePublicAppId();
            try {
              await conn.execute(
                `UPDATE ox_skill_apps SET app_code = ? WHERE id = ?`,
                [code, row.id]
              );
              break;
            } catch {
              /* 唯一冲突则重试 */
            }
          }
        }
        try {
          await conn.execute(
            `ALTER TABLE ox_skill_apps MODIFY COLUMN app_code CHAR(8) NOT NULL`
          );
        } catch {
          /* ignore */
        }
        try {
          await conn.execute(
            `ALTER TABLE ox_skill_apps ADD UNIQUE KEY uk_app_code (app_code)`
          );
        } catch {
          /* 已有唯一索引 */
        }
      } catch {
        /* 表尚未就绪时跳过 */
      }
    } finally {
      conn.release();
    }
  })().catch((err) => {
    tablesReady = null;
    throw err;
  });
  await tablesReady;
}

function mapApp(row: RowDataPacket): SkillApp {
  const code = String(row.app_code || '')
    .trim()
    .toUpperCase();
  return {
    id: Number(row.id),
    app_id: code.length === APP_ID_LENGTH ? code : String(row.id),
    owner_user_id: String(row.owner_user_id),
    name: String(row.name),
    bound_debug_config_id:
      row.bound_debug_config_id != null ? Number(row.bound_debug_config_id) : null,
    default_credential_profile_id:
      row.default_credential_profile_id != null
        ? Number(row.default_credential_profile_id)
        : null,
    status: row.status === 'disabled' ? 'disabled' : 'active',
    created_at: formatTs(row.created_at),
    updated_at: formatTs(row.updated_at),
  };
}

function mapKey(row: RowDataPacket): SkillAppKey {
  return {
    id: Number(row.id),
    app_id: Number(row.app_id),
    key_prefix: String(row.key_prefix),
    name: String(row.name || '默认'),
    last_used_at: row.last_used_at ? formatTs(row.last_used_at) : null,
    revoked_at: row.revoked_at ? formatTs(row.revoked_at) : null,
    created_at: formatTs(row.created_at),
  };
}

function mapInvocation(row: RowDataPacket): SkillOpenInvocation {
  const snapshot = row.app_name != null ? String(row.app_name).trim() : '';
  const current =
    row.current_app_name != null ? String(row.current_app_name).trim() : '';
  const appCode = String(row.current_app_code || row.app_code || '')
    .trim()
    .toUpperCase();
  return {
    id: Number(row.id),
    request_id: String(row.request_id),
    app_id: Number(row.app_id),
    app_code: appCode.length === APP_ID_LENGTH ? appCode : String(row.app_id),
    app_name: snapshot || current || `#${Number(row.app_id)}`,
    owner_user_id: String(row.owner_user_id),
    skill_id: String(row.skill_id),
    tool_id: String(row.tool_id),
    api_id: String(row.api_id),
    status: String(row.status),
    ok: Boolean(row.ok),
    code: row.code != null ? String(row.code) : null,
    message: row.message != null ? String(row.message) : null,
    dry_run: Boolean(row.dry_run),
    via: row.via != null ? String(row.via) : null,
    duration_ms: row.duration_ms != null ? Number(row.duration_ms) : null,
    prompt_tokens:
      row.prompt_tokens != null ? Number(row.prompt_tokens) : null,
    completion_tokens:
      row.completion_tokens != null ? Number(row.completion_tokens) : null,
    total_tokens: row.total_tokens != null ? Number(row.total_tokens) : null,
    created_at: formatTs(row.created_at),
  };
}

export async function listSkillAppsByOwner(ownerUserId: string): Promise<SkillApp[]> {
  await ensureTables();
  const conn = await getMysqlConnection();
  try {
    const [rows] = await conn.execute<RowDataPacket[]>(
      `SELECT * FROM ox_skill_apps WHERE owner_user_id = ? ORDER BY id DESC`,
      [ownerUserId]
    );
    return rows.map(mapApp);
  } finally {
    conn.release();
  }
}

export async function getSkillAppById(appId: number): Promise<SkillApp | null> {
  await ensureTables();
  const conn = await getMysqlConnection();
  try {
    const [rows] = await conn.execute<RowDataPacket[]>(
      `SELECT * FROM ox_skill_apps WHERE id = ? LIMIT 1`,
      [appId]
    );
    return rows[0] ? mapApp(rows[0]) : null;
  } finally {
    conn.release();
  }
}

export async function createSkillApp(input: {
  ownerUserId: string;
  name: string;
  boundDebugConfigId?: number | null;
  defaultCredentialProfileId?: number | null;
}): Promise<SkillApp> {
  await ensureTables();
  const conn = await getMysqlConnection();
  try {
    let insertId: number | null = null;
    let lastError: unknown;
    for (let attempt = 0; attempt < 8; attempt++) {
      const appCode = generatePublicAppId();
      try {
        const [result] = await conn.execute<ResultSetHeader>(
          `INSERT INTO ox_skill_apps (app_code, owner_user_id, name, bound_debug_config_id, default_credential_profile_id, status)
           VALUES (?, ?, ?, ?, ?, 'active')`,
          [
            appCode,
            input.ownerUserId,
            input.name.trim().slice(0, 128),
            input.boundDebugConfigId ?? null,
            input.defaultCredentialProfileId ?? null,
          ]
        );
        insertId = Number(result.insertId);
        break;
      } catch (err) {
        lastError = err;
      }
    }
    if (insertId == null) {
      throw lastError instanceof Error
        ? lastError
        : new Error('创建应用失败：无法生成唯一 app_id');
    }
    const created = await getSkillAppById(insertId);
    if (!created) throw new Error('创建应用失败');
    return created;
  } finally {
    conn.release();
  }
}

export async function updateSkillApp(
  appId: number,
  ownerUserId: string,
  patch: {
    name?: string;
    boundDebugConfigId?: number | null;
    defaultCredentialProfileId?: number | null;
    status?: SkillAppStatus;
  }
): Promise<SkillApp | null> {
  await ensureTables();
  const existing = await getSkillAppById(appId);
  if (!existing || existing.owner_user_id !== ownerUserId) return null;

  const name = patch.name !== undefined ? patch.name.trim().slice(0, 128) : existing.name;
  const bound =
    patch.boundDebugConfigId !== undefined
      ? patch.boundDebugConfigId
      : existing.bound_debug_config_id;
  const profileId =
    patch.defaultCredentialProfileId !== undefined
      ? patch.defaultCredentialProfileId
      : existing.default_credential_profile_id;
  const status = patch.status ?? existing.status;

  const conn = await getMysqlConnection();
  try {
    await conn.execute(
      `UPDATE ox_skill_apps
       SET name = ?, bound_debug_config_id = ?, default_credential_profile_id = ?, status = ?
       WHERE id = ? AND owner_user_id = ?`,
      [name, bound, profileId, status, appId, ownerUserId]
    );
  } finally {
    conn.release();
  }
  return getSkillAppById(appId);
}

export async function deleteSkillApp(
  appId: number,
  ownerUserId: string
): Promise<boolean> {
  const updated = await updateSkillApp(appId, ownerUserId, { status: 'disabled' });
  return Boolean(updated);
}

export async function listKeysForApp(appId: number): Promise<SkillAppKey[]> {
  await ensureTables();
  const conn = await getMysqlConnection();
  try {
    const [rows] = await conn.execute<RowDataPacket[]>(
      `SELECT id, app_id, key_prefix, name, last_used_at, revoked_at, created_at
       FROM ox_skill_app_keys
       WHERE app_id = ?
       ORDER BY id DESC`,
      [appId]
    );
    return rows.map(mapKey);
  } finally {
    conn.release();
  }
}

export async function createSkillAppKey(input: {
  appId: number;
  name?: string;
}): Promise<{ key: SkillAppKey; plaintext: string }> {
  await ensureTables();
  const generated = generateSkillApiKeyPlaintext();
  const conn = await getMysqlConnection();
  try {
    const [result] = await conn.execute<ResultSetHeader>(
      `INSERT INTO ox_skill_app_keys (app_id, key_prefix, key_hash, name)
       VALUES (?, ?, ?, ?)`,
      [
        input.appId,
        generated.prefix,
        generated.hash,
        (input.name || '默认').trim().slice(0, 64) || '默认',
      ]
    );
    const [rows] = await conn.execute<RowDataPacket[]>(
      `SELECT id, app_id, key_prefix, name, last_used_at, revoked_at, created_at
       FROM ox_skill_app_keys WHERE id = ? LIMIT 1`,
      [result.insertId]
    );
    if (!rows[0]) throw new Error('创建 API Key 失败');
    return { key: mapKey(rows[0]), plaintext: generated.plaintext };
  } finally {
    conn.release();
  }
}

export async function revokeSkillAppKey(
  keyId: number,
  appId: number
): Promise<boolean> {
  await ensureTables();
  const conn = await getMysqlConnection();
  try {
    const [result] = await conn.execute<ResultSetHeader>(
      `UPDATE ox_skill_app_keys
       SET revoked_at = CURRENT_TIMESTAMP
       WHERE id = ? AND app_id = ? AND revoked_at IS NULL`,
      [keyId, appId]
    );
    return result.affectedRows > 0;
  } finally {
    conn.release();
  }
}

export async function authenticateSkillApiKey(
  rawKey: string
): Promise<SkillApiKeyAuth | null> {
  const key = rawKey.trim();
  if (!key.startsWith('oxsk_') || key.length < 20) return null;
  await ensureTables();
  const hash = hashSecret(key);
  const conn = await getMysqlConnection();
  try {
    const [rows] = await conn.execute<RowDataPacket[]>(
      `SELECT k.id AS key_id, k.key_prefix, k.revoked_at,
              a.id AS app_pk, a.app_code, a.owner_user_id, a.name, a.bound_debug_config_id,
              a.status, a.created_at, a.updated_at
       FROM ox_skill_app_keys k
       INNER JOIN ox_skill_apps a ON a.id = k.app_id
       WHERE k.key_hash = ?
       LIMIT 1`,
      [hash]
    );
    const row = rows[0];
    if (!row || row.revoked_at) return null;
    if (row.status === 'disabled') return null;

    await conn.execute(
      `UPDATE ox_skill_app_keys SET last_used_at = CURRENT_TIMESTAMP WHERE id = ?`,
      [row.key_id]
    );

    return {
      keyId: Number(row.key_id),
      keyPrefix: String(row.key_prefix),
      app: mapApp({
        id: row.app_pk,
        app_code: row.app_code,
        owner_user_id: row.owner_user_id,
        name: row.name,
        bound_debug_config_id: row.bound_debug_config_id,
        status: row.status,
        created_at: row.created_at,
        updated_at: row.updated_at,
      } as RowDataPacket),
    };
  } finally {
    conn.release();
  }
}

export async function createConfirmToken(input: {
  appId: number;
  skillId: string;
  toolId: string;
  apiId: string;
  params: Record<string, unknown>;
  context?: Record<string, unknown> | null;
  requestId: string;
  ttlSeconds?: number;
}): Promise<{ plaintext: string; expiresAt: string }> {
  await ensureTables();
  const generated = generateConfirmTokenPlaintext();
  const ttl = Math.min(3600, Math.max(60, input.ttlSeconds ?? 600));
  const expires = new Date(Date.now() + ttl * 1000);
  const expiresAt = formatTs(expires);
  const conn = await getMysqlConnection();
  try {
    await conn.execute(
      `INSERT INTO ox_skill_confirm_tokens
       (token_hash, app_id, skill_id, tool_id, api_id, params_json, context_json, request_id, expires_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        generated.hash,
        input.appId,
        input.skillId,
        input.toolId,
        input.apiId,
        JSON.stringify(input.params),
        input.context ? JSON.stringify(input.context) : null,
        input.requestId,
        expiresAt,
      ]
    );
  } finally {
    conn.release();
  }
  return { plaintext: generated.plaintext, expiresAt };
}

export async function consumeConfirmToken(input: {
  token: string;
  appId: number;
  /** 可选；不传则仅按 token + app 查找（统一 confirm 入口） */
  skillId?: string;
}): Promise<{
  skillId: string;
  toolId: string;
  apiId: string;
  params: Record<string, unknown>;
  context: Record<string, unknown> | null;
  requestId: string;
} | null> {
  await ensureTables();
  const hash = hashSecret(input.token.trim());
  const conn = await getMysqlConnection();
  try {
    const [rows] = await conn.execute<RowDataPacket[]>(
      input.skillId
        ? `SELECT * FROM ox_skill_confirm_tokens
           WHERE token_hash = ? AND app_id = ? AND skill_id = ?
           LIMIT 1`
        : `SELECT * FROM ox_skill_confirm_tokens
           WHERE token_hash = ? AND app_id = ?
           LIMIT 1`,
      input.skillId
        ? [hash, input.appId, input.skillId]
        : [hash, input.appId]
    );
    const row = rows[0];
    if (!row || row.used_at) return null;
    let expiresAt: Date | null = null;
    if (row.expires_at instanceof Date) {
      expiresAt = row.expires_at;
    } else {
      const raw = String(row.expires_at || '').trim();
      if (raw) {
        // MySQL DATETIME 无时区：按本地时间解析
        expiresAt = new Date(raw.includes('T') ? raw : raw.replace(' ', 'T'));
      }
    }
    if (!expiresAt || Number.isNaN(expiresAt.getTime())) return null;
    // 允许 2s 时钟偏差
    if (expiresAt.getTime() + 2000 < Date.now()) return null;

    const [result] = await conn.execute<ResultSetHeader>(
      `UPDATE ox_skill_confirm_tokens
       SET used_at = CURRENT_TIMESTAMP
       WHERE id = ? AND used_at IS NULL`,
      [row.id]
    );
    if (result.affectedRows < 1) return null;

    let params: Record<string, unknown> = {};
    let context: Record<string, unknown> | null = null;
    try {
      params = JSON.parse(String(row.params_json || '{}')) as Record<string, unknown>;
    } catch {
      params = {};
    }
    if (row.context_json) {
      try {
        context = JSON.parse(String(row.context_json)) as Record<string, unknown>;
      } catch {
        context = null;
      }
    }

    return {
      skillId: String(row.skill_id),
      toolId: String(row.tool_id),
      apiId: String(row.api_id),
      params,
      context,
      requestId: String(row.request_id),
    };
  } finally {
    conn.release();
  }
}

export async function recordOpenInvocation(input: {
  requestId: string;
  appId: number;
  appName?: string;
  ownerUserId: string;
  skillId: string;
  toolId: string;
  apiId: string;
  status: string;
  ok: boolean;
  code?: string | null;
  message?: string | null;
  dryRun?: boolean;
  via?: string | null;
  durationMs?: number | null;
  promptTokens?: number | null;
  completionTokens?: number | null;
  totalTokens?: number | null;
}): Promise<void> {
  try {
    await ensureTables();
    const conn = await getMysqlConnection();
    try {
      await conn.execute(
        `INSERT INTO ox_skill_open_invocations
         (request_id, app_id, app_name, owner_user_id, skill_id, tool_id, api_id, status, ok, code, message, dry_run, via, duration_ms, prompt_tokens, completion_tokens, total_tokens)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        [
          input.requestId,
          input.appId,
          (input.appName || '').trim().slice(0, 128) || null,
          input.ownerUserId,
          input.skillId,
          input.toolId,
          input.apiId,
          input.status,
          input.ok ? 1 : 0,
          input.code || null,
          (input.message || '').slice(0, 512) || null,
          input.dryRun ? 1 : 0,
          input.via || null,
          input.durationMs ?? null,
          input.promptTokens ?? null,
          input.completionTokens ?? null,
          input.totalTokens ?? null,
        ]
      );
    } finally {
      conn.release();
    }
  } catch (err) {
    console.warn('[ox_skill_open_invocations] record failed', err);
  }
}

export async function listOpenInvocationsForOwner(options: {
  ownerUserId: string;
  appId?: number;
  page?: number;
  pageSize?: number;
}): Promise<{
  items: SkillOpenInvocation[];
  total: number;
  page: number;
  pageSize: number;
}> {
  await ensureTables();
  const pageSize = Math.min(100, Math.max(1, options.pageSize ?? 20));
  const page = Math.max(1, options.page ?? 1);
  const offset = (page - 1) * pageSize;
  const conn = await getMysqlConnection();
  try {
    if (options.appId) {
      const [countRows] = await conn.execute<RowDataPacket[]>(
        `SELECT COUNT(*) AS total FROM ox_skill_open_invocations
         WHERE owner_user_id = ? AND app_id = ?`,
        [options.ownerUserId, options.appId]
      );
      const total = Number(countRows[0]?.total) || 0;
      const [rows] = await conn.execute<RowDataPacket[]>(
        `SELECT i.*, a.name AS current_app_name, a.app_code AS current_app_code
         FROM ox_skill_open_invocations i
         LEFT JOIN ox_skill_apps a ON a.id = i.app_id
         WHERE i.owner_user_id = ? AND i.app_id = ?
         ORDER BY i.id DESC
         LIMIT ${pageSize} OFFSET ${offset}`,
        [options.ownerUserId, options.appId]
      );
      return { items: rows.map(mapInvocation), total, page, pageSize };
    }

    const [countRows] = await conn.execute<RowDataPacket[]>(
      `SELECT COUNT(*) AS total FROM ox_skill_open_invocations WHERE owner_user_id = ?`,
      [options.ownerUserId]
    );
    const total = Number(countRows[0]?.total) || 0;
    const [rows] = await conn.execute<RowDataPacket[]>(
      `SELECT i.*, a.name AS current_app_name, a.app_code AS current_app_code
       FROM ox_skill_open_invocations i
       LEFT JOIN ox_skill_apps a ON a.id = i.app_id
       WHERE i.owner_user_id = ?
       ORDER BY i.id DESC
       LIMIT ${pageSize} OFFSET ${offset}`,
      [options.ownerUserId]
    );
    return { items: rows.map(mapInvocation), total, page, pageSize };
  } finally {
    conn.release();
  }
}

export type SkillAppEntitlement = {
  app_id: number;
  skill_id: string;
  status: 'active' | 'disabled';
  created_at: string;
  updated_at: string;
};

export async function isSkillEntitledForApp(
  appId: number,
  skillId: string
): Promise<boolean> {
  await ensureTables();
  const conn = await getMysqlConnection();
  try {
    const [rows] = await conn.execute<RowDataPacket[]>(
      `SELECT id FROM ox_skill_app_entitlements
       WHERE app_id = ? AND skill_id = ? AND status = 'active'
       LIMIT 1`,
      [appId, skillId]
    );
    return rows.length > 0;
  } finally {
    conn.release();
  }
}

export async function listEntitlementsForApp(
  appId: number
): Promise<SkillAppEntitlement[]> {
  await ensureTables();
  const conn = await getMysqlConnection();
  try {
    const [rows] = await conn.execute<RowDataPacket[]>(
      `SELECT app_id, skill_id, status, created_at, updated_at
       FROM ox_skill_app_entitlements
       WHERE app_id = ? AND status = 'active'
       ORDER BY id DESC`,
      [appId]
    );
    return rows.map((r) => ({
      app_id: Number(r.app_id),
      skill_id: String(r.skill_id),
      status: r.status === 'disabled' ? 'disabled' : 'active',
      created_at: formatTs(r.created_at),
      updated_at: formatTs(r.updated_at),
    }));
  } finally {
    conn.release();
  }
}

/** 当前用户所有应用下已开通的 skill（去重，可带 app 维度） */
export async function listEntitlementsForOwner(ownerUserId: string): Promise<
  Array<SkillAppEntitlement & { app_name: string }>
> {
  await ensureTables();
  const conn = await getMysqlConnection();
  try {
    const [rows] = await conn.execute<RowDataPacket[]>(
      `SELECT e.app_id, e.skill_id, e.status, e.created_at, e.updated_at, a.name AS app_name
       FROM ox_skill_app_entitlements e
       INNER JOIN ox_skill_apps a ON a.id = e.app_id
       WHERE a.owner_user_id = ? AND e.status = 'active' AND a.status = 'active'
       ORDER BY e.id DESC`,
      [ownerUserId]
    );
    return rows.map((r) => ({
      app_id: Number(r.app_id),
      skill_id: String(r.skill_id),
      status: r.status === 'disabled' ? 'disabled' : 'active',
      created_at: formatTs(r.created_at),
      updated_at: formatTs(r.updated_at),
      app_name: String(r.app_name || ''),
    }));
  } finally {
    conn.release();
  }
}

export async function enableSkillForApp(input: {
  appId: number;
  skillId: string;
}): Promise<SkillAppEntitlement> {
  await ensureTables();
  const skillId = input.skillId.trim();
  if (!skillId) throw new Error('skill_id 无效');
  const conn = await getMysqlConnection();
  try {
    await conn.execute(
      `INSERT INTO ox_skill_app_entitlements (app_id, skill_id, status)
       VALUES (?, ?, 'active')
       ON DUPLICATE KEY UPDATE status = 'active', updated_at = CURRENT_TIMESTAMP`,
      [input.appId, skillId]
    );
    const [rows] = await conn.execute<RowDataPacket[]>(
      `SELECT app_id, skill_id, status, created_at, updated_at
       FROM ox_skill_app_entitlements
       WHERE app_id = ? AND skill_id = ?
       LIMIT 1`,
      [input.appId, skillId]
    );
    const r = rows[0];
    if (!r) throw new Error('开通失败');
    return {
      app_id: Number(r.app_id),
      skill_id: String(r.skill_id),
      status: 'active',
      created_at: formatTs(r.created_at),
      updated_at: formatTs(r.updated_at),
    };
  } finally {
    conn.release();
  }
}

export async function disableSkillForApp(input: {
  appId: number;
  skillId: string;
}): Promise<boolean> {
  await ensureTables();
  const conn = await getMysqlConnection();
  try {
    const [result] = await conn.execute<ResultSetHeader>(
      `UPDATE ox_skill_app_entitlements
       SET status = 'disabled'
       WHERE app_id = ? AND skill_id = ? AND status = 'active'`,
      [input.appId, input.skillId.trim()]
    );
    return result.affectedRows > 0;
  } finally {
    conn.release();
  }
}

export type SkillOpenSession = {
  session_id: string;
  app_id: number;
  context: Record<string, unknown>;
  last_skill_id: string | null;
  pending_confirm_token: string | null;
  pending_skill_id: string | null;
};

export function generateOpenSessionId(): string {
  return `sess_${randomBytes(12).toString('hex')}`;
}

export async function getOrCreateOpenSession(input: {
  appId: number;
  sessionId?: string | null;
}): Promise<SkillOpenSession> {
  await ensureTables();
  const sessionId = input.sessionId?.trim() || generateOpenSessionId();
  const conn = await getMysqlConnection();
  try {
    const [rows] = await conn.execute<RowDataPacket[]>(
      `SELECT session_id, app_id, context_json, last_skill_id,
              pending_confirm_token, pending_skill_id
       FROM ox_skill_open_sessions
       WHERE app_id = ? AND session_id = ?
       LIMIT 1`,
      [input.appId, sessionId]
    );
    if (rows[0]) {
      let context: Record<string, unknown> = {};
      if (rows[0].context_json) {
        try {
          context = JSON.parse(String(rows[0].context_json)) as Record<
            string,
            unknown
          >;
        } catch {
          context = {};
        }
      }
      return {
        session_id: String(rows[0].session_id),
        app_id: Number(rows[0].app_id),
        context,
        last_skill_id: rows[0].last_skill_id
          ? String(rows[0].last_skill_id)
          : null,
        pending_confirm_token: rows[0].pending_confirm_token
          ? String(rows[0].pending_confirm_token)
          : null,
        pending_skill_id: rows[0].pending_skill_id
          ? String(rows[0].pending_skill_id)
          : null,
      };
    }

    await conn.execute(
      `INSERT INTO ox_skill_open_sessions (session_id, app_id, context_json)
       VALUES (?, ?, ?)`,
      [sessionId, input.appId, '{}']
    );
    return {
      session_id: sessionId,
      app_id: input.appId,
      context: {},
      last_skill_id: null,
      pending_confirm_token: null,
      pending_skill_id: null,
    };
  } finally {
    conn.release();
  }
}

export async function updateOpenSession(input: {
  appId: number;
  sessionId: string;
  context?: Record<string, unknown> | null;
  lastSkillId?: string | null;
  pendingConfirmToken?: string | null;
  pendingSkillId?: string | null;
  clearPending?: boolean;
}): Promise<void> {
  await ensureTables();
  const conn = await getMysqlConnection();
  try {
    const sets: string[] = [];
    const args: Array<string | number | null> = [];
    if (input.context !== undefined) {
      sets.push('context_json = ?');
      args.push(JSON.stringify(input.context || {}));
    }
    if (input.lastSkillId !== undefined) {
      sets.push('last_skill_id = ?');
      args.push(input.lastSkillId);
    }
    if (input.clearPending) {
      sets.push('pending_confirm_token = NULL');
      sets.push('pending_skill_id = NULL');
    } else {
      if (input.pendingConfirmToken !== undefined) {
        sets.push('pending_confirm_token = ?');
        args.push(input.pendingConfirmToken);
      }
      if (input.pendingSkillId !== undefined) {
        sets.push('pending_skill_id = ?');
        args.push(input.pendingSkillId);
      }
    }
    if (!sets.length) return;
    args.push(input.appId, input.sessionId);
    await conn.execute(
      `UPDATE ox_skill_open_sessions
       SET ${sets.join(', ')}, updated_at = CURRENT_TIMESTAMP
       WHERE app_id = ? AND session_id = ?`,
      // mysql2 ExecuteValues 对动态组参类型过严
      args as (string | number)[]
    );
  } finally {
    conn.release();
  }
}
