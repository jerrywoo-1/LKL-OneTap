/**
 * 对客 OxAgent 应用、API Key、开通、会话与调用日志
 */
import { createHash, randomBytes } from 'crypto';
import type { ResultSetHeader, RowDataPacket } from 'mysql2';
import { getMysqlConnection } from '@/storage/database/mysql-client';
import type { HistoryItem } from '@/lib/rag/resolve-followup';

export type AgentAppStatus = 'active' | 'disabled';

const APP_ID_ALPHABET = '0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZ';
const APP_ID_LENGTH = 8;
const HISTORY_TURNS_MAX = 20;

export function generatePublicAgentAppId(): string {
  const bytes = randomBytes(APP_ID_LENGTH);
  let out = '';
  for (let i = 0; i < APP_ID_LENGTH; i++) {
    out += APP_ID_ALPHABET[bytes[i]! % APP_ID_ALPHABET.length];
  }
  return out;
}

export type AgentApp = {
  id: number;
  app_id: string;
  owner_user_id: string;
  name: string;
  status: AgentAppStatus;
  created_at: string;
  updated_at: string;
};

export type AgentAppKey = {
  id: number;
  app_id: number;
  key_prefix: string;
  name: string;
  last_used_at: string | null;
  revoked_at: string | null;
  created_at: string;
};

export type AgentApiKeyAuth = {
  keyId: number;
  app: AgentApp;
  keyPrefix: string;
};

export type AgentOpenInvocation = {
  id: number;
  request_id: string;
  app_id: number;
  app_code: string;
  app_name: string;
  owner_user_id: string;
  channel_code: string;
  /** http | mcp | console */
  via: string | null;
  status: string;
  ok: boolean;
  code: string | null;
  message: string | null;
  duration_ms: number | null;
  prompt_tokens: number | null;
  completion_tokens: number | null;
  total_tokens: number | null;
  created_at: string;
};

export type AgentAppEntitlement = {
  app_id: number;
  channel_code: string;
  status: 'active' | 'disabled';
  created_at: string;
  updated_at: string;
};

export type AgentOpenSession = {
  session_id: string;
  app_id: number;
  history: HistoryItem[];
  last_channel_code: string | null;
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

export function generateAgentApiKeyPlaintext(): {
  plaintext: string;
  prefix: string;
  hash: string;
} {
  const raw = randomBytes(24).toString('hex');
  const plaintext = `oxak_${raw}`;
  const prefix = plaintext.slice(0, 12);
  return { plaintext, prefix, hash: hashSecret(plaintext) };
}

export function generateAgentRequestId(): string {
  return `agt_${Date.now().toString(36)}_${randomBytes(4).toString('hex')}`;
}

export function generateAgentSessionId(): string {
  return `ags_${randomBytes(12).toString('hex')}`;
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
        CREATE TABLE IF NOT EXISTS ox_agent_apps (
          id BIGINT AUTO_INCREMENT PRIMARY KEY,
          app_code CHAR(8) NOT NULL,
          owner_user_id VARCHAR(36) NOT NULL,
          name VARCHAR(128) NOT NULL,
          status VARCHAR(16) NOT NULL DEFAULT 'active',
          created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
          updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
          UNIQUE KEY uk_app_code (app_code),
          INDEX idx_owner (owner_user_id),
          INDEX idx_status (status)
        ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
      `);
      await conn.execute(`
        CREATE TABLE IF NOT EXISTS ox_agent_app_keys (
          id BIGINT AUTO_INCREMENT PRIMARY KEY,
          app_id BIGINT NOT NULL,
          key_prefix VARCHAR(16) NOT NULL,
          key_hash CHAR(64) NOT NULL,
          name VARCHAR(64) NOT NULL DEFAULT '默认',
          last_used_at TIMESTAMP NULL,
          revoked_at TIMESTAMP NULL,
          created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
          UNIQUE KEY uk_key_hash (key_hash),
          INDEX idx_app (app_id),
          INDEX idx_prefix (key_prefix)
        ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
      `);
      await conn.execute(`
        CREATE TABLE IF NOT EXISTS ox_agent_app_entitlements (
          id BIGINT AUTO_INCREMENT PRIMARY KEY,
          app_id BIGINT NOT NULL,
          channel_code VARCHAR(64) NOT NULL,
          status VARCHAR(16) NOT NULL DEFAULT 'active',
          created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
          updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
          UNIQUE KEY uk_app_channel (app_id, channel_code),
          INDEX idx_app_status (app_id, status),
          INDEX idx_channel (channel_code)
        ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
      `);
      await conn.execute(`
        CREATE TABLE IF NOT EXISTS ox_agent_open_sessions (
          id BIGINT AUTO_INCREMENT PRIMARY KEY,
          session_id VARCHAR(64) NOT NULL,
          app_id BIGINT NOT NULL,
          history_json MEDIUMTEXT NULL,
          last_channel_code VARCHAR(64) NULL,
          created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
          updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
          UNIQUE KEY uk_app_session (app_id, session_id),
          INDEX idx_updated (updated_at)
        ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
      `);
      await conn.execute(`
        CREATE TABLE IF NOT EXISTS ox_agent_open_invocations (
          id BIGINT AUTO_INCREMENT PRIMARY KEY,
          request_id VARCHAR(64) NOT NULL,
          app_id BIGINT NOT NULL,
          app_name VARCHAR(128) NULL,
          owner_user_id VARCHAR(36) NOT NULL,
          channel_code VARCHAR(64) NOT NULL,
          via VARCHAR(16) NULL,
          status VARCHAR(32) NOT NULL,
          ok TINYINT(1) NOT NULL DEFAULT 0,
          code VARCHAR(32) NULL,
          message VARCHAR(512) NULL,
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
      for (const sql of [
        `ALTER TABLE ox_agent_open_invocations ADD COLUMN via VARCHAR(16) NULL`,
        `ALTER TABLE ox_agent_open_invocations ADD COLUMN prompt_tokens INT NULL`,
        `ALTER TABLE ox_agent_open_invocations ADD COLUMN completion_tokens INT NULL`,
        `ALTER TABLE ox_agent_open_invocations ADD COLUMN total_tokens INT NULL`,
      ]) {
        try {
          await conn.execute(sql);
        } catch {
          /* 已存在 */
        }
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

function mapApp(row: RowDataPacket): AgentApp {
  const code = String(row.app_code || '')
    .trim()
    .toUpperCase();
  return {
    id: Number(row.id),
    app_id: code.length === APP_ID_LENGTH ? code : String(row.id),
    owner_user_id: String(row.owner_user_id),
    name: String(row.name),
    status: row.status === 'disabled' ? 'disabled' : 'active',
    created_at: formatTs(row.created_at),
    updated_at: formatTs(row.updated_at),
  };
}

function mapKey(row: RowDataPacket): AgentAppKey {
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

function mapInvocation(row: RowDataPacket): AgentOpenInvocation {
  const snapshot = row.app_name != null ? String(row.app_name).trim() : '';
  const current =
    row.current_app_name != null ? String(row.current_app_name).trim() : '';
  const appCode = String(row.current_app_code || '')
    .trim()
    .toUpperCase();
  return {
    id: Number(row.id),
    request_id: String(row.request_id),
    app_id: Number(row.app_id),
    app_code: appCode.length === APP_ID_LENGTH ? appCode : String(row.app_id),
    app_name: snapshot || current || `应用`,
    owner_user_id: String(row.owner_user_id),
    channel_code: String(row.channel_code || ''),
    via: row.via != null ? String(row.via) : null,
    status: String(row.status),
    ok: Boolean(row.ok),
    code: row.code != null ? String(row.code) : null,
    message: row.message != null ? String(row.message) : null,
    duration_ms: row.duration_ms != null ? Number(row.duration_ms) : null,
    prompt_tokens:
      row.prompt_tokens != null ? Number(row.prompt_tokens) : null,
    completion_tokens:
      row.completion_tokens != null ? Number(row.completion_tokens) : null,
    total_tokens: row.total_tokens != null ? Number(row.total_tokens) : null,
    created_at: formatTs(row.created_at),
  };
}

function parseHistoryJson(raw: unknown): HistoryItem[] {
  if (!raw) return [];
  try {
    const parsed = typeof raw === 'string' ? JSON.parse(raw) : raw;
    if (!Array.isArray(parsed)) return [];
    return parsed
      .filter(
        (x) =>
          x &&
          (x.role === 'user' || x.role === 'assistant') &&
          typeof x.content === 'string'
      )
      .map((x) => ({
        role: x.role as 'user' | 'assistant',
        content: String(x.content).slice(0, 8000),
      }))
      .slice(-HISTORY_TURNS_MAX * 2);
  } catch {
    return [];
  }
}

export async function listAgentAppsByOwner(ownerUserId: string): Promise<AgentApp[]> {
  await ensureTables();
  const conn = await getMysqlConnection();
  try {
    const [rows] = await conn.execute<RowDataPacket[]>(
      `SELECT * FROM ox_agent_apps WHERE owner_user_id = ? ORDER BY id DESC`,
      [ownerUserId]
    );
    return rows.map(mapApp);
  } finally {
    conn.release();
  }
}

export async function getAgentAppById(appId: number): Promise<AgentApp | null> {
  await ensureTables();
  const conn = await getMysqlConnection();
  try {
    const [rows] = await conn.execute<RowDataPacket[]>(
      `SELECT * FROM ox_agent_apps WHERE id = ? LIMIT 1`,
      [appId]
    );
    return rows[0] ? mapApp(rows[0]) : null;
  } finally {
    conn.release();
  }
}

export async function createAgentApp(input: {
  ownerUserId: string;
  name: string;
}): Promise<AgentApp> {
  await ensureTables();
  const conn = await getMysqlConnection();
  try {
    let insertId: number | null = null;
    let lastError: unknown;
    for (let attempt = 0; attempt < 8; attempt++) {
      const appCode = generatePublicAgentAppId();
      try {
        const [result] = await conn.execute<ResultSetHeader>(
          `INSERT INTO ox_agent_apps (app_code, owner_user_id, name, status)
           VALUES (?, ?, ?, 'active')`,
          [appCode, input.ownerUserId, input.name.trim().slice(0, 128)]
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
    const created = await getAgentAppById(insertId);
    if (!created) throw new Error('创建应用失败');
    return created;
  } finally {
    conn.release();
  }
}

export async function updateAgentApp(
  appId: number,
  ownerUserId: string,
  patch: { name?: string; status?: AgentAppStatus }
): Promise<AgentApp | null> {
  await ensureTables();
  const existing = await getAgentAppById(appId);
  if (!existing || existing.owner_user_id !== ownerUserId) return null;
  const name = patch.name !== undefined ? patch.name.trim().slice(0, 128) : existing.name;
  const status = patch.status ?? existing.status;
  const conn = await getMysqlConnection();
  try {
    await conn.execute(
      `UPDATE ox_agent_apps SET name = ?, status = ? WHERE id = ? AND owner_user_id = ?`,
      [name, status, appId, ownerUserId]
    );
  } finally {
    conn.release();
  }
  return getAgentAppById(appId);
}

export async function deleteAgentApp(
  appId: number,
  ownerUserId: string
): Promise<boolean> {
  const updated = await updateAgentApp(appId, ownerUserId, { status: 'disabled' });
  return Boolean(updated);
}

export async function listKeysForAgentApp(appId: number): Promise<AgentAppKey[]> {
  await ensureTables();
  const conn = await getMysqlConnection();
  try {
    const [rows] = await conn.execute<RowDataPacket[]>(
      `SELECT id, app_id, key_prefix, name, last_used_at, revoked_at, created_at
       FROM ox_agent_app_keys WHERE app_id = ? ORDER BY id DESC`,
      [appId]
    );
    return rows.map(mapKey);
  } finally {
    conn.release();
  }
}

export async function createAgentAppKey(input: {
  appId: number;
  name?: string;
}): Promise<{ key: AgentAppKey; plaintext: string }> {
  await ensureTables();
  const generated = generateAgentApiKeyPlaintext();
  const conn = await getMysqlConnection();
  try {
    const [result] = await conn.execute<ResultSetHeader>(
      `INSERT INTO ox_agent_app_keys (app_id, key_prefix, key_hash, name)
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
       FROM ox_agent_app_keys WHERE id = ? LIMIT 1`,
      [result.insertId]
    );
    if (!rows[0]) throw new Error('创建 API Key 失败');
    return { key: mapKey(rows[0]), plaintext: generated.plaintext };
  } finally {
    conn.release();
  }
}

export async function revokeAgentAppKey(
  keyId: number,
  appId: number
): Promise<boolean> {
  await ensureTables();
  const conn = await getMysqlConnection();
  try {
    const [result] = await conn.execute<ResultSetHeader>(
      `UPDATE ox_agent_app_keys
       SET revoked_at = CURRENT_TIMESTAMP
       WHERE id = ? AND app_id = ? AND revoked_at IS NULL`,
      [keyId, appId]
    );
    return result.affectedRows > 0;
  } finally {
    conn.release();
  }
}

export async function authenticateAgentApiKey(
  rawKey: string
): Promise<AgentApiKeyAuth | null> {
  const key = rawKey.trim();
  if (!key.startsWith('oxak_') || key.length < 20) return null;
  await ensureTables();
  const hash = hashSecret(key);
  const conn = await getMysqlConnection();
  try {
    const [rows] = await conn.execute<RowDataPacket[]>(
      `SELECT k.id AS key_id, k.key_prefix, k.revoked_at,
              a.id AS app_pk, a.app_code, a.owner_user_id, a.name,
              a.status, a.created_at, a.updated_at
       FROM ox_agent_app_keys k
       INNER JOIN ox_agent_apps a ON a.id = k.app_id
       WHERE k.key_hash = ?
       LIMIT 1`,
      [hash]
    );
    const row = rows[0];
    if (!row || row.revoked_at) return null;
    if (row.status === 'disabled') return null;

    await conn.execute(
      `UPDATE ox_agent_app_keys SET last_used_at = CURRENT_TIMESTAMP WHERE id = ?`,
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
        status: row.status,
        created_at: row.created_at,
        updated_at: row.updated_at,
      } as RowDataPacket),
    };
  } finally {
    conn.release();
  }
}

export async function listEntitlementsForAgentApp(
  appId: number
): Promise<AgentAppEntitlement[]> {
  await ensureTables();
  const conn = await getMysqlConnection();
  try {
    const [rows] = await conn.execute<RowDataPacket[]>(
      `SELECT app_id, channel_code, status, created_at, updated_at
       FROM ox_agent_app_entitlements
       WHERE app_id = ? AND status = 'active'
       ORDER BY id DESC`,
      [appId]
    );
    return rows.map((r) => ({
      app_id: Number(r.app_id),
      channel_code: String(r.channel_code),
      status: 'active' as const,
      created_at: formatTs(r.created_at),
      updated_at: formatTs(r.updated_at),
    }));
  } finally {
    conn.release();
  }
}

export async function isAgentEntitledForApp(
  appId: number,
  channelCode: string
): Promise<boolean> {
  await ensureTables();
  const conn = await getMysqlConnection();
  try {
    const [rows] = await conn.execute<RowDataPacket[]>(
      `SELECT id FROM ox_agent_app_entitlements
       WHERE app_id = ? AND channel_code = ? AND status = 'active'
       LIMIT 1`,
      [appId, channelCode]
    );
    return rows.length > 0;
  } finally {
    conn.release();
  }
}

export async function upsertAgentEntitlement(input: {
  appId: number;
  channelCode: string;
  status?: 'active' | 'disabled';
}): Promise<void> {
  await ensureTables();
  const conn = await getMysqlConnection();
  try {
    await conn.execute(
      `INSERT INTO ox_agent_app_entitlements (app_id, channel_code, status)
       VALUES (?, ?, ?)
       ON DUPLICATE KEY UPDATE status = VALUES(status), updated_at = CURRENT_TIMESTAMP`,
      [input.appId, input.channelCode, input.status || 'active']
    );
  } finally {
    conn.release();
  }
}

export async function getOrCreateAgentOpenSession(input: {
  appId: number;
  sessionId?: string;
}): Promise<AgentOpenSession> {
  await ensureTables();
  const sessionId = input.sessionId?.trim() || generateAgentSessionId();
  const conn = await getMysqlConnection();
  try {
    const [rows] = await conn.execute<RowDataPacket[]>(
      `SELECT session_id, app_id, history_json, last_channel_code
       FROM ox_agent_open_sessions
       WHERE app_id = ? AND session_id = ?
       LIMIT 1`,
      [input.appId, sessionId]
    );
    if (rows[0]) {
      return {
        session_id: String(rows[0].session_id),
        app_id: Number(rows[0].app_id),
        history: parseHistoryJson(rows[0].history_json),
        last_channel_code: rows[0].last_channel_code
          ? String(rows[0].last_channel_code)
          : null,
      };
    }
    await conn.execute(
      `INSERT INTO ox_agent_open_sessions (session_id, app_id, history_json)
       VALUES (?, ?, ?)`,
      [sessionId, input.appId, JSON.stringify([])]
    );
    return {
      session_id: sessionId,
      app_id: input.appId,
      history: [],
      last_channel_code: null,
    };
  } finally {
    conn.release();
  }
}

export async function updateAgentOpenSession(input: {
  appId: number;
  sessionId: string;
  history: HistoryItem[];
  lastChannelCode?: string | null;
}): Promise<void> {
  await ensureTables();
  const clipped = input.history.slice(-HISTORY_TURNS_MAX * 2);
  const conn = await getMysqlConnection();
  try {
    await conn.execute(
      `UPDATE ox_agent_open_sessions
       SET history_json = ?, last_channel_code = COALESCE(?, last_channel_code),
           updated_at = CURRENT_TIMESTAMP
       WHERE app_id = ? AND session_id = ?`,
      [
        JSON.stringify(clipped),
        input.lastChannelCode ?? null,
        input.appId,
        input.sessionId,
      ]
    );
  } finally {
    conn.release();
  }
}

export async function recordAgentOpenInvocation(input: {
  requestId: string;
  appId: number;
  appName?: string;
  ownerUserId: string;
  channelCode: string;
  via?: string | null;
  status: string;
  ok: boolean;
  code?: string | null;
  message?: string | null;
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
        `INSERT INTO ox_agent_open_invocations
         (request_id, app_id, app_name, owner_user_id, channel_code, via, status, ok, code, message, duration_ms, prompt_tokens, completion_tokens, total_tokens)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        [
          input.requestId,
          input.appId,
          (input.appName || '').trim().slice(0, 128) || null,
          input.ownerUserId,
          input.channelCode,
          input.via || null,
          input.status,
          input.ok ? 1 : 0,
          input.code || null,
          (input.message || '').slice(0, 512) || null,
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
    console.warn('[ox_agent_open_invocations] record failed', err);
  }
}

export async function listAgentOpenInvocationsForOwner(options: {
  ownerUserId: string;
  appId?: number;
  page?: number;
  pageSize?: number;
}): Promise<{
  items: AgentOpenInvocation[];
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
    const where = options.appId
      ? `i.owner_user_id = ? AND i.app_id = ?`
      : `i.owner_user_id = ?`;
    const params = options.appId
      ? [options.ownerUserId, options.appId]
      : [options.ownerUserId];

    const [countRows] = await conn.execute<RowDataPacket[]>(
      `SELECT COUNT(*) AS total FROM ox_agent_open_invocations i WHERE ${where}`,
      params
    );
    const total = Number(countRows[0]?.total) || 0;
    const [rows] = await conn.execute<RowDataPacket[]>(
      `SELECT i.*, a.name AS current_app_name, a.app_code AS current_app_code
       FROM ox_agent_open_invocations i
       LEFT JOIN ox_agent_apps a ON a.id = i.app_id
       WHERE ${where}
       ORDER BY i.id DESC
       LIMIT ${pageSize} OFFSET ${offset}`,
      params
    );
    return { items: rows.map(mapInvocation), total, page, pageSize };
  } finally {
    conn.release();
  }
}
