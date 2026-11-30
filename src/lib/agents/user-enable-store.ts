/**
 * 专家（OxAgent）：登录用户开通（工具版块）。
 * App entitlement 仍只服务 Open API / MCP 对客边界。
 */
import type { ResultSetHeader, RowDataPacket } from 'mysql2';
import { getMysqlConnection } from '@/storage/database/mysql-client';
import {
  getPublishedOxAgent,
  listPublishedOxAgents,
  type OpenAgentCatalogItem,
} from '@/lib/agents/list-open-agents';

type EnableRow = RowDataPacket & {
  owner_user_id: string;
  channel_code: string;
  is_enabled: number;
  updated_at: Date | string | null;
};

export type UserExpertAccount = OpenAgentCatalogItem & {
  enabled: boolean;
  updatedAt: string | null;
};

let ensurePromise: Promise<void> | null = null;

export async function ensureAgentUserEnableTables(): Promise<void> {
  if (ensurePromise) return ensurePromise;
  ensurePromise = (async () => {
    const conn = await getMysqlConnection();
    try {
      await conn.execute(`
        CREATE TABLE IF NOT EXISTS ox_agent_user_enables (
          id BIGINT AUTO_INCREMENT PRIMARY KEY,
          owner_user_id VARCHAR(36) NOT NULL,
          channel_code VARCHAR(64) NOT NULL,
          is_enabled TINYINT(1) NOT NULL DEFAULT 1,
          created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
          updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
          UNIQUE KEY uk_owner_channel (owner_user_id, channel_code),
          INDEX idx_owner (owner_user_id),
          INDEX idx_channel (channel_code)
        ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
      `);
    } finally {
      conn.release();
    }
  })();
  return ensurePromise;
}

export async function setUserExpertEnabled(
  ownerUserId: string,
  channelCode: string,
  enabled: boolean
): Promise<void> {
  const code = channelCode.trim();
  if (!ownerUserId || !code) throw new Error('参数无效');
  await ensureAgentUserEnableTables();
  const conn = await getMysqlConnection();
  try {
    await conn.execute<ResultSetHeader>(
      `INSERT INTO ox_agent_user_enables (owner_user_id, channel_code, is_enabled)
       VALUES (?, ?, ?)
       ON DUPLICATE KEY UPDATE is_enabled = VALUES(is_enabled)`,
      [ownerUserId, code, enabled ? 1 : 0]
    );
  } finally {
    conn.release();
  }
}

export async function isUserExpertEnabled(
  ownerUserId: string | null | undefined,
  channelCode: string
): Promise<boolean> {
  if (!ownerUserId?.trim() || !channelCode.trim()) return false;
  await ensureAgentUserEnableTables();
  const conn = await getMysqlConnection();
  try {
    const [rows] = await conn.execute<EnableRow[]>(
      `SELECT is_enabled FROM ox_agent_user_enables
       WHERE owner_user_id = ? AND channel_code = ? LIMIT 1`,
      [ownerUserId, channelCode.trim()]
    );
    return Boolean(rows?.[0]?.is_enabled);
  } finally {
    conn.release();
  }
}

export async function listEnabledExpertIdsForUser(
  ownerUserId: string
): Promise<Set<string>> {
  await ensureAgentUserEnableTables();
  const conn = await getMysqlConnection();
  try {
    const [rows] = await conn.execute<EnableRow[]>(
      `SELECT channel_code FROM ox_agent_user_enables
       WHERE owner_user_id = ? AND is_enabled = 1`,
      [ownerUserId]
    );
    return new Set((rows || []).map((r) => String(r.channel_code)));
  } finally {
    conn.release();
  }
}

export async function listUserExpertAccounts(
  ownerUserId: string
): Promise<UserExpertAccount[]> {
  await ensureAgentUserEnableTables();
  const catalog = await listPublishedOxAgents();
  const conn = await getMysqlConnection();
  let rows: EnableRow[] = [];
  try {
    const [found] = await conn.execute<EnableRow[]>(
      `SELECT owner_user_id, channel_code, is_enabled, updated_at
       FROM ox_agent_user_enables
       WHERE owner_user_id = ?`,
      [ownerUserId]
    );
    rows = found || [];
  } finally {
    conn.release();
  }
  const byId = new Map(rows.map((r) => [String(r.channel_code), r]));
  return catalog.map((item) => {
    const row = byId.get(item.id);
    return {
      ...item,
      enabled: Boolean(row?.is_enabled),
      updatedAt: row?.updated_at
        ? new Date(row.updated_at).toISOString()
        : null,
    };
  });
}

export async function getUserExpertAccount(
  ownerUserId: string,
  channelCode: string
): Promise<UserExpertAccount | null> {
  const published = await getPublishedOxAgent(channelCode);
  if (!published) return null;
  const enabled = await isUserExpertEnabled(ownerUserId, channelCode);
  return { ...published, enabled, updatedAt: null };
}
