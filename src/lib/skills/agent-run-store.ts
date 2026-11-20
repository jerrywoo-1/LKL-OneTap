/**
 * 平台运行记录。一次 AgentJob 对应一行，步骤快照可回放。
 * 不保存凭证和 OSS 临时密钥。
 */
import { getMysqlConnection } from '@/storage/database/mysql-client';
import type { RowDataPacket } from 'mysql2';
import { resolveSkillAgentPolicy, type SkillDefinition } from '@/lib/skills/skill-definition';
import type { SkillContext } from '@/lib/skills/types';

export type AgentRunDeliveryStatus =
  | 'delivered'
  | 'running'
  | 'needs_human'
  | 'failed'
  | 'blocked';

export type AgentRunDeliveryStats = {
  delivered: number;
  running: number;
  needsHuman: number;
  failed: number;
  blocked: number;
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
        CREATE TABLE IF NOT EXISTS ox_agent_runs (
          id VARCHAR(64) PRIMARY KEY,
          skill_id VARCHAR(64) NOT NULL,
          goal VARCHAR(255) NOT NULL,
          status VARCHAR(32) NOT NULL,
          runtime VARCHAR(16) NOT NULL,
          cursor_index INT NOT NULL DEFAULT 0,
          steps_json JSON NOT NULL,
          outcome_kind VARCHAR(32) NULL,
          delivery_status VARCHAR(16) NOT NULL,
          poll_spent_ms INT NOT NULL DEFAULT 0,
          auto_resume_count INT NOT NULL DEFAULT 0,
          last_note VARCHAR(512) NULL,
          artifact_url VARCHAR(512) NULL,
          created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
          updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
          INDEX idx_skill_updated (skill_id, updated_at),
          INDEX idx_delivery (skill_id, delivery_status)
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

function artifactUrl(ctx: SkillContext): string | null {
  const bag = ctx as Record<string, unknown>;
  for (const key of ['filePublicUrl', 'reportPublicUrl']) {
    const value = bag[key];
    if (typeof value === 'string' && value.trim()) return value.trim().slice(0, 512);
  }
  return null;
}

function deliveryStatus(
  def: Pick<SkillDefinition, 'agent' | 'id'>,
  ctx: SkillContext
): AgentRunDeliveryStatus {
  const job = ctx.job;
  if (!job) return 'blocked';
  if (job.status === 'awaiting_confirm') return 'needs_human';
  if (job.status === 'failed' || job.status === 'cancelled') return 'failed';
  const keys = resolveSkillAgentPolicy(def).required_artifact_keys;
  const ready =
    keys.length === 0
      ? job.status === 'completed'
      : keys.every((key) => {
          const value = (ctx as Record<string, unknown>)[key];
          return typeof value === 'string' ? value.trim().length > 0 : value != null && value !== '';
        });
  if (job.status === 'completed' && ready) return 'delivered';
  if (job.status === 'running') return 'running';
  return 'blocked';
}

const EMPTY_STATS: AgentRunDeliveryStats = {
  delivered: 0,
  running: 0,
  needsHuman: 0,
  failed: 0,
  blocked: 0,
};

function mapStats(rows: RowDataPacket[]): AgentRunDeliveryStats {
  const out = { ...EMPTY_STATS };
  for (const row of rows) {
    const n = Number(row.total) || 0;
    const status = String(row.delivery_status || '');
    if (status === 'delivered') out.delivered = n;
    else if (status === 'running') out.running = n;
    else if (status === 'needs_human') out.needsHuman = n;
    else if (status === 'failed') out.failed = n;
    else if (status === 'blocked') out.blocked = n;
  }
  return out;
}

/** 把当前任务快照写入 ox_agent_runs。失败只打日志，不打断对话。 */
export async function saveAgentRun(params: {
  definition: Pick<SkillDefinition, 'id' | 'agent'>;
  context: SkillContext;
}): Promise<void> {
  const job = params.context.job;
  if (!job?.id) return;
  try {
    await ensureTable();
    const policy = resolveSkillAgentPolicy(params.definition);
    const steps = job.steps.map((step) => ({
      toolId: step.toolId,
      label: step.label,
      status: step.status,
      note: step.note ? String(step.note).slice(0, 240) : undefined,
    }));
    const last = [...job.steps].reverse().find((step) => step.note);
    const conn = await getMysqlConnection();
    try {
      await conn.execute(
        `INSERT INTO ox_agent_runs (
           id, skill_id, goal, status, runtime, cursor_index, steps_json,
           outcome_kind, delivery_status, poll_spent_ms, auto_resume_count,
           last_note, artifact_url
         ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
         ON DUPLICATE KEY UPDATE
           goal = VALUES(goal),
           status = VALUES(status),
           runtime = VALUES(runtime),
           cursor_index = VALUES(cursor_index),
           steps_json = VALUES(steps_json),
           outcome_kind = VALUES(outcome_kind),
           delivery_status = VALUES(delivery_status),
           poll_spent_ms = VALUES(poll_spent_ms),
           auto_resume_count = VALUES(auto_resume_count),
           last_note = VALUES(last_note),
           artifact_url = VALUES(artifact_url)`,
        [
          job.id,
          params.definition.id,
          job.goal.slice(0, 255),
          job.status,
          policy.runtime,
          job.cursor,
          JSON.stringify(steps),
          last?.status || job.status,
          deliveryStatus(params.definition, params.context),
          job.pollSpentMs || 0,
          job.autoResumeCount || 0,
          last?.note ? String(last.note).slice(0, 512) : null,
          artifactUrl(params.context),
        ]
      );
    } finally {
      conn.release();
    }
  } catch (err) {
    console.warn('[ox_agent_runs] save failed', err);
  }
}

export async function agentRunDeliveryStats(
  skillId?: string
): Promise<AgentRunDeliveryStats> {
  try {
    await ensureTable();
    const conn = await getMysqlConnection();
    try {
      const [rows] = skillId
        ? await conn.execute<RowDataPacket[]>(
            `SELECT delivery_status, COUNT(*) AS total
             FROM ox_agent_runs WHERE skill_id = ? GROUP BY delivery_status`,
            [skillId]
          )
        : await conn.execute<RowDataPacket[]>(
            `SELECT delivery_status, COUNT(*) AS total
             FROM ox_agent_runs GROUP BY delivery_status`
          );
      return mapStats(rows);
    } finally {
      conn.release();
    }
  } catch (err) {
    console.warn('[ox_agent_runs] stats failed', err);
    return { ...EMPTY_STATS };
  }
}
