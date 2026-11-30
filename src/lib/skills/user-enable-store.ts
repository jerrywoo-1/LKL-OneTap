/**
 * 技能：登录用户开通（工具版块）。
 * App entitlement 仍只服务 Open API / MCP 对客边界。
 */
import type { ResultSetHeader, RowDataPacket } from 'mysql2';
import { getMysqlConnection } from '@/storage/database/mysql-client';
import {
  listPublishedSkillCatalog,
} from '@/lib/skills/skill-definition-store';

type EnableRow = RowDataPacket & {
  owner_user_id: string;
  skill_id: string;
  is_enabled: number;
  updated_at: Date | string | null;
};

export type UserSkillAccount = {
  id: string;
  displayName: string;
  description: string;
  category: string;
  provider: string;
  logo: string;
  kind: 'template' | 'assembled' | 'artifact';
  toolCount: number;
  helpSuggestions: string[];
  enabled: boolean;
  updatedAt: string | null;
};

let ensurePromise: Promise<void> | null = null;

export async function ensureSkillUserEnableTables(): Promise<void> {
  if (ensurePromise) return ensurePromise;
  ensurePromise = (async () => {
    const conn = await getMysqlConnection();
    try {
      await conn.execute(`
        CREATE TABLE IF NOT EXISTS ox_skill_user_enables (
          id BIGINT AUTO_INCREMENT PRIMARY KEY,
          owner_user_id VARCHAR(36) NOT NULL,
          skill_id VARCHAR(64) NOT NULL,
          is_enabled TINYINT(1) NOT NULL DEFAULT 1,
          created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
          updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
          UNIQUE KEY uk_owner_skill (owner_user_id, skill_id),
          INDEX idx_owner (owner_user_id),
          INDEX idx_skill (skill_id)
        ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
      `);
    } finally {
      conn.release();
    }
  })();
  return ensurePromise;
}

export async function setUserSkillEnabled(
  ownerUserId: string,
  skillId: string,
  enabled: boolean
): Promise<void> {
  const id = skillId.trim();
  if (!ownerUserId || !id) throw new Error('参数无效');
  await ensureSkillUserEnableTables();
  const conn = await getMysqlConnection();
  try {
    if (enabled) {
      await conn.execute<ResultSetHeader>(
        `INSERT INTO ox_skill_user_enables (owner_user_id, skill_id, is_enabled)
         VALUES (?, ?, 1)
         ON DUPLICATE KEY UPDATE is_enabled = 1`,
        [ownerUserId, id]
      );
      return;
    }
    await conn.execute(
      `INSERT INTO ox_skill_user_enables (owner_user_id, skill_id, is_enabled)
       VALUES (?, ?, 0)
       ON DUPLICATE KEY UPDATE is_enabled = 0`,
      [ownerUserId, id]
    );
  } finally {
    conn.release();
  }
}

export async function isUserSkillEnabled(
  ownerUserId: string | null | undefined,
  skillId: string
): Promise<boolean> {
  if (!ownerUserId?.trim() || !skillId.trim()) return false;
  await ensureSkillUserEnableTables();
  const conn = await getMysqlConnection();
  try {
    const [rows] = await conn.execute<EnableRow[]>(
      `SELECT is_enabled FROM ox_skill_user_enables
       WHERE owner_user_id = ? AND skill_id = ? LIMIT 1`,
      [ownerUserId, skillId.trim()]
    );
    return Boolean(rows?.[0]?.is_enabled);
  } finally {
    conn.release();
  }
}

/** 返回该用户已开通的 skill_id 集合 */
export async function listEnabledSkillIdsForUser(
  ownerUserId: string
): Promise<Set<string>> {
  await ensureSkillUserEnableTables();
  const conn = await getMysqlConnection();
  try {
    const [rows] = await conn.execute<EnableRow[]>(
      `SELECT skill_id FROM ox_skill_user_enables
       WHERE owner_user_id = ? AND is_enabled = 1`,
      [ownerUserId]
    );
    return new Set((rows || []).map((r) => String(r.skill_id)));
  } finally {
    conn.release();
  }
}

export async function listUserSkillAccounts(
  ownerUserId: string
): Promise<UserSkillAccount[]> {
  await ensureSkillUserEnableTables();
  const catalog = await listPublishedSkillCatalog();
  const conn = await getMysqlConnection();
  let rows: EnableRow[] = [];
  try {
    const [found] = await conn.execute<EnableRow[]>(
      `SELECT owner_user_id, skill_id, is_enabled, updated_at
       FROM ox_skill_user_enables
       WHERE owner_user_id = ?`,
      [ownerUserId]
    );
    rows = found || [];
  } finally {
    conn.release();
  }
  const byId = new Map(rows.map((r) => [String(r.skill_id), r]));
  return catalog.map((item) => {
    const row = byId.get(item.id);
    return {
      id: item.id,
      displayName: item.displayName,
      description: item.description,
      category: item.category,
      provider: item.provider || '',
      logo: item.logo || '',
      kind: item.kind,
      toolCount: item.toolCount,
      helpSuggestions: item.help_suggestions || [],
      enabled: Boolean(row?.is_enabled),
      updatedAt: row?.updated_at
        ? new Date(row.updated_at).toISOString()
        : null,
    };
  });
}

export async function getUserSkillAccount(
  ownerUserId: string,
  skillId: string
): Promise<UserSkillAccount | null> {
  const all = await listUserSkillAccounts(ownerUserId);
  return all.find((item) => item.id === skillId) || null;
}
