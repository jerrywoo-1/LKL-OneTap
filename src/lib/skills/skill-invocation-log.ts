/**
 * Skill 调用摘要（轻量落库，供管理端近况展示）
 */
import { getMysqlConnection } from '@/storage/database/mysql-client';
import type { RowDataPacket } from 'mysql2';

export type SkillInvocationRow = {
  id: number;
  skill_id: string;
  tool_name: string;
  api_id: string;
  ok: boolean;
  code: string | null;
  created_at: string;
};

let tableReady: Promise<void> | null = null;

async function ensureTable(): Promise<void> {
  if (tableReady) {
    await tableReady;
    return;
  }
  tableReady = (async () => {
    const conn = await getMysqlConnection();
    try {
      await conn.execute(`
        CREATE TABLE IF NOT EXISTS ox_skill_invocations (
          id BIGINT AUTO_INCREMENT PRIMARY KEY,
          skill_id VARCHAR(64) NOT NULL,
          tool_name VARCHAR(64) NOT NULL,
          api_id VARCHAR(64) NOT NULL,
          ok TINYINT(1) NOT NULL DEFAULT 0,
          code VARCHAR(32) NULL,
          created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
          INDEX idx_skill_created (skill_id, created_at),
          INDEX idx_created (created_at)
        ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
      `);
    } finally {
      conn.release();
    }
  })().catch((err) => {
    tableReady = null;
    throw err;
  });
  await tableReady;
}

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

export async function recordSkillInvocation(input: {
  skillId: string;
  toolName: string;
  apiId: string;
  ok: boolean;
  code?: string | null;
}): Promise<void> {
  try {
    await ensureTable();
    const conn = await getMysqlConnection();
    try {
      await conn.execute(
        `INSERT INTO ox_skill_invocations (skill_id, tool_name, api_id, ok, code)
         VALUES (?, ?, ?, ?, ?)`,
        [
          input.skillId,
          input.toolName,
          input.apiId,
          input.ok ? 1 : 0,
          input.code || null,
        ]
      );
    } finally {
      conn.release();
    }
  } catch (err) {
    console.warn('[ox_skill_invocations] record failed', err);
  }
}

function mapInvocationRow(r: RowDataPacket): SkillInvocationRow {
  return {
    id: Number(r.id),
    skill_id: String(r.skill_id),
    tool_name: String(r.tool_name),
    api_id: String(r.api_id),
    ok: Boolean(r.ok),
    code: r.code != null ? String(r.code) : null,
    created_at: formatTs(r.created_at),
  };
}

export async function listRecentSkillInvocations(options?: {
  skillId?: string;
  limit?: number;
}): Promise<SkillInvocationRow[]> {
  const pageSize = Math.min(100, Math.max(1, options?.limit ?? 20));
  const paged = await listSkillInvocationsPaged({
    skillId: options?.skillId,
    page: 1,
    pageSize,
  });
  return paged.items;
}

/** 分页查询 Skill 调用记录 */
export async function listSkillInvocationsPaged(options?: {
  skillId?: string;
  page?: number;
  pageSize?: number;
}): Promise<{
  items: SkillInvocationRow[];
  total: number;
  page: number;
  pageSize: number;
}> {
  await ensureTable();
  const pageSize = Math.min(100, Math.max(1, options?.pageSize ?? 20));
  const page = Math.max(1, options?.page ?? 1);
  const offset = (page - 1) * pageSize;
  const skillId = options?.skillId?.trim() || '';

  const conn = await getMysqlConnection();
  try {
    if (skillId) {
      const [countRows] = await conn.execute<RowDataPacket[]>(
        'SELECT COUNT(*) AS total FROM ox_skill_invocations WHERE skill_id = ?',
        [skillId]
      );
      const total = Number(countRows[0]?.total) || 0;
      const [rows] = await conn.execute<RowDataPacket[]>(
        `SELECT id, skill_id, tool_name, api_id, ok, code, created_at
         FROM ox_skill_invocations
         WHERE skill_id = ?
         ORDER BY id DESC
         LIMIT ${pageSize} OFFSET ${offset}`,
        [skillId]
      );
      return { items: rows.map(mapInvocationRow), total, page, pageSize };
    }

    const [countRows] = await conn.execute<RowDataPacket[]>(
      'SELECT COUNT(*) AS total FROM ox_skill_invocations'
    );
    const total = Number(countRows[0]?.total) || 0;
    const [rows] = await conn.execute<RowDataPacket[]>(
      `SELECT id, skill_id, tool_name, api_id, ok, code, created_at
       FROM ox_skill_invocations
       ORDER BY id DESC
       LIMIT ${pageSize} OFFSET ${offset}`
    );
    return { items: rows.map(mapInvocationRow), total, page, pageSize };
  } finally {
    conn.release();
  }
}

export async function skillInvocationStats(skillId: string): Promise<{
  total: number;
  success: number;
  fail: number;
}> {
  await ensureTable();
  const conn = await getMysqlConnection();
  try {
    const [rows] = await conn.execute<RowDataPacket[]>(
      `SELECT
         COUNT(*) AS total,
         SUM(CASE WHEN ok = 1 THEN 1 ELSE 0 END) AS success,
         SUM(CASE WHEN ok = 0 THEN 1 ELSE 0 END) AS fail
       FROM ox_skill_invocations
       WHERE skill_id = ?`,
      [skillId]
    );
    const r = rows[0] || {};
    return {
      total: Number(r.total) || 0,
      success: Number(r.success) || 0,
      fail: Number(r.fail) || 0,
    };
  } finally {
    conn.release();
  }
}
