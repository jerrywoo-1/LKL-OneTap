/**
 * OxAgent 质量管控：回合轨迹 + 人工质检
 * 正文仍以 chat_messages 为准；本表存检索回放与质检标注。
 */
import { getMysqlConnection } from '@/storage/database/mysql-client';
import type { ResultSetHeader, RowDataPacket } from 'mysql2';
import type { RagTrace } from '@/lib/coze-stream-status';

export type OxQcStatus = 'pending' | 'reviewed';

export type OxQualityTurnRow = {
  id: number;
  session_id: string;
  user_message_id: string;
  assistant_message_id: string;
  ai_channel_code: string | null;
  question_preview: string;
  answer_preview: string;
  answer_mode: string | null;
  retrieval_query: string | null;
  trace: RagTrace | null;
  qc_status: OxQcStatus;
  qc_score: number | null;
  qc_labels: string[];
  qc_note: string | null;
  reviewed_by: string | null;
  reviewed_at: string | null;
  created_at: string;
  updated_at: string;
};

let tableReady: Promise<void> | null = null;

export async function ensureOxAgentQualityTurnsTable(): Promise<void> {
  if (tableReady) {
    await tableReady;
    return;
  }
  tableReady = (async () => {
    const conn = await getMysqlConnection();
    try {
      await conn.execute(`
        CREATE TABLE IF NOT EXISTS ox_agent_quality_turns (
          id BIGINT AUTO_INCREMENT PRIMARY KEY,
          session_id VARCHAR(64) NOT NULL,
          user_message_id VARCHAR(64) NOT NULL,
          assistant_message_id VARCHAR(64) NOT NULL,
          ai_channel_code VARCHAR(64) NULL,
          question_preview VARCHAR(500) NOT NULL DEFAULT '',
          answer_preview VARCHAR(500) NOT NULL DEFAULT '',
          answer_mode VARCHAR(64) NULL,
          retrieval_query VARCHAR(1000) NULL,
          trace_json MEDIUMTEXT NULL,
          qc_status VARCHAR(32) NOT NULL DEFAULT 'pending',
          qc_score TINYINT NULL,
          qc_labels JSON NULL,
          qc_note VARCHAR(1000) NULL,
          reviewed_by VARCHAR(64) NULL,
          reviewed_at TIMESTAMP NULL,
          created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
          updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
          UNIQUE KEY uk_ox_qc_assistant_msg (assistant_message_id),
          INDEX idx_ox_qc_created (created_at),
          INDEX idx_ox_qc_status (qc_status, created_at),
          INDEX idx_ox_qc_session (session_id),
          INDEX idx_ox_qc_channel (ai_channel_code)
        ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
          COMMENT='OxAgent 问答质量回合'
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

function parseLabels(raw: unknown): string[] {
  if (!raw) return [];
  if (Array.isArray(raw)) {
    return raw.map((x) => String(x)).filter(Boolean);
  }
  if (typeof raw === 'string') {
    try {
      const p = JSON.parse(raw) as unknown;
      return Array.isArray(p) ? p.map((x) => String(x)).filter(Boolean) : [];
    } catch {
      return [];
    }
  }
  return [];
}

function parseTrace(raw: unknown): RagTrace | null {
  if (!raw) return null;
  if (typeof raw === 'object') return raw as RagTrace;
  if (typeof raw === 'string') {
    try {
      return JSON.parse(raw) as RagTrace;
    } catch {
      return null;
    }
  }
  return null;
}

function formatMysqlDateTime(raw: unknown): string {
  if (raw == null || raw === '') return '';
  if (raw instanceof Date && !Number.isNaN(raw.getTime())) {
    const y = raw.getFullYear();
    const m = String(raw.getMonth() + 1).padStart(2, '0');
    const d = String(raw.getDate()).padStart(2, '0');
    const hh = String(raw.getHours()).padStart(2, '0');
    const mm = String(raw.getMinutes()).padStart(2, '0');
    const ss = String(raw.getSeconds()).padStart(2, '0');
    return `${y}-${m}-${d} ${hh}:${mm}:${ss}`;
  }
  const s = String(raw).trim();
  // 已是 YYYY-MM-DD HH:mm:ss
  if (/^\d{4}-\d{2}-\d{2}[ T]\d{2}:\d{2}:\d{2}/.test(s)) {
    return s.slice(0, 19).replace('T', ' ');
  }
  const parsed = new Date(s);
  if (!Number.isNaN(parsed.getTime())) {
    return formatMysqlDateTime(parsed);
  }
  return s;
}

function mapRow(row: RowDataPacket): OxQualityTurnRow {
  return {
    id: Number(row.id),
    session_id: String(row.session_id),
    user_message_id: String(row.user_message_id),
    assistant_message_id: String(row.assistant_message_id),
    ai_channel_code: row.ai_channel_code ? String(row.ai_channel_code) : null,
    question_preview: String(row.question_preview || ''),
    answer_preview: String(row.answer_preview || ''),
    answer_mode: row.answer_mode ? String(row.answer_mode) : null,
    retrieval_query: row.retrieval_query ? String(row.retrieval_query) : null,
    trace: parseTrace(row.trace_json),
    qc_status: row.qc_status === 'reviewed' ? 'reviewed' : 'pending',
    qc_score: row.qc_score != null ? Number(row.qc_score) : null,
    qc_labels: parseLabels(row.qc_labels),
    qc_note: row.qc_note != null ? String(row.qc_note) : null,
    reviewed_by: row.reviewed_by != null ? String(row.reviewed_by) : null,
    reviewed_at: row.reviewed_at ? formatMysqlDateTime(row.reviewed_at) : null,
    created_at: formatMysqlDateTime(row.created_at),
    updated_at: formatMysqlDateTime(row.updated_at),
  };
}

function previewText(text: string, max = 480): string {
  const t = text.replace(/\s+/g, ' ').trim();
  return t.length <= max ? t : `${t.slice(0, max)}…`;
}

export async function upsertOxQualityTurn(input: {
  sessionId: string;
  userMessageId: string;
  assistantMessageId: string;
  aiChannelCode?: string | null;
  question: string;
  answer: string;
  trace?: RagTrace | null;
}): Promise<number> {
  await ensureOxAgentQualityTurnsTable();
  const conn = await getMysqlConnection();
  try {
    const trace = input.trace || null;
    const [result] = await conn.execute<ResultSetHeader>(
      `INSERT INTO ox_agent_quality_turns
        (session_id, user_message_id, assistant_message_id, ai_channel_code,
         question_preview, answer_preview, answer_mode, retrieval_query, trace_json)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
       ON DUPLICATE KEY UPDATE
         question_preview = VALUES(question_preview),
         answer_preview = VALUES(answer_preview),
         answer_mode = VALUES(answer_mode),
         retrieval_query = VALUES(retrieval_query),
         trace_json = VALUES(trace_json),
         ai_channel_code = VALUES(ai_channel_code),
         updated_at = CURRENT_TIMESTAMP`,
      [
        input.sessionId,
        input.userMessageId,
        input.assistantMessageId,
        input.aiChannelCode || null,
        previewText(input.question),
        previewText(input.answer),
        trace?.answerMode || null,
        trace?.retrievalQuery?.slice(0, 1000) || null,
        trace ? JSON.stringify(trace) : null,
      ]
    );
    if (result.insertId) return Number(result.insertId);
    const [rows] = await conn.execute<RowDataPacket[]>(
      'SELECT id FROM ox_agent_quality_turns WHERE assistant_message_id = ? LIMIT 1',
      [input.assistantMessageId]
    );
    return Number(rows[0]?.id) || 0;
  } finally {
    conn.release();
  }
}

export async function listOxQualityTurns(options?: {
  status?: OxQcStatus | 'all';
  q?: string;
  limit?: number;
  offset?: number;
}): Promise<{ items: OxQualityTurnRow[]; total: number }> {
  await ensureOxAgentQualityTurnsTable();
  const limit = Math.min(100, Math.max(1, options?.limit ?? 20));
  const offset = Math.max(0, options?.offset ?? 0);
  const where: string[] = [];
  const params: Array<string | number> = [];

  if (options?.status && options.status !== 'all') {
    where.push('qc_status = ?');
    params.push(options.status);
  }
  if (options?.q?.trim()) {
    where.push('(question_preview LIKE ? OR answer_preview LIKE ? OR IFNULL(retrieval_query,\'\') LIKE ?)');
    const like = `%${options.q.trim()}%`;
    params.push(like, like, like);
  }
  const whereSql = where.length ? `WHERE ${where.join(' AND ')}` : '';

  const conn = await getMysqlConnection();
  try {
    const [countRows] = await conn.execute<RowDataPacket[]>(
      `SELECT COUNT(*) AS c FROM ox_agent_quality_turns ${whereSql}`,
      params
    );
    const total = Number(countRows[0]?.c) || 0;
    const [rows] = await conn.execute<RowDataPacket[]>(
      `SELECT * FROM ox_agent_quality_turns ${whereSql}
       ORDER BY created_at DESC
       LIMIT ${limit} OFFSET ${offset}`,
      params
    );
    return { items: rows.map(mapRow), total };
  } finally {
    conn.release();
  }
}

export async function getOxQualityTurnById(id: number): Promise<OxQualityTurnRow | null> {
  await ensureOxAgentQualityTurnsTable();
  const conn = await getMysqlConnection();
  try {
    const [rows] = await conn.execute<RowDataPacket[]>(
      'SELECT * FROM ox_agent_quality_turns WHERE id = ? LIMIT 1',
      [id]
    );
    return rows[0] ? mapRow(rows[0]) : null;
  } finally {
    conn.release();
  }
}

export async function getChatMessagePair(params: {
  sessionId: string;
  userMessageId: string;
  assistantMessageId: string;
}): Promise<{ question: string; answer: string } | null> {
  const conn = await getMysqlConnection();
  try {
    const [rows] = await conn.execute<RowDataPacket[]>(
      `SELECT id, role, content FROM chat_messages
       WHERE session_id = ? AND id IN (?, ?)`,
      [params.sessionId, params.userMessageId, params.assistantMessageId]
    );
    const user = rows.find((r) => String(r.id) === params.userMessageId);
    const asst = rows.find((r) => String(r.id) === params.assistantMessageId);
    if (!user || !asst) return null;
    return {
      question: String(user.content || ''),
      answer: String(asst.content || ''),
    };
  } finally {
    conn.release();
  }
}

export async function updateOxQualityReview(
  id: number,
  patch: {
    qc_status?: OxQcStatus;
    qc_score?: number | null;
    qc_labels?: string[];
    qc_note?: string | null;
    reviewed_by?: string | null;
  }
): Promise<boolean> {
  await ensureOxAgentQualityTurnsTable();
  const sets: string[] = ['updated_at = CURRENT_TIMESTAMP'];
  const vals: Array<string | number | null> = [];

  if (patch.qc_status !== undefined) {
    sets.push('qc_status = ?');
    vals.push(patch.qc_status);
  }
  if (patch.qc_score !== undefined) {
    sets.push('qc_score = ?');
    vals.push(patch.qc_score);
  }
  if (patch.qc_labels !== undefined) {
    sets.push('qc_labels = ?');
    vals.push(JSON.stringify(patch.qc_labels));
  }
  if (patch.qc_note !== undefined) {
    sets.push('qc_note = ?');
    vals.push(patch.qc_note);
  }
  if (patch.reviewed_by !== undefined) {
    sets.push('reviewed_by = ?');
    vals.push(patch.reviewed_by);
  }
  if (patch.qc_status === 'reviewed') {
    sets.push('reviewed_at = CURRENT_TIMESTAMP');
  }

  if (sets.length <= 1) return true;

  const conn = await getMysqlConnection();
  try {
    vals.push(id);
    const [result] = await conn.execute<ResultSetHeader>(
      `UPDATE ox_agent_quality_turns SET ${sets.join(', ')} WHERE id = ?`,
      vals
    );
    return result.affectedRows > 0;
  } finally {
    conn.release();
  }
}

export async function countOxQualityPending(): Promise<number> {
  await ensureOxAgentQualityTurnsTable();
  const conn = await getMysqlConnection();
  try {
    const [rows] = await conn.execute<RowDataPacket[]>(
      `SELECT COUNT(*) AS c FROM ox_agent_quality_turns WHERE qc_status = 'pending'`
    );
    return Number(rows[0]?.c) || 0;
  } finally {
    conn.release();
  }
}
