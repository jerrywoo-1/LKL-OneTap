/**
 * AI 开放平台「OneTap」会话仓库（独立表 ai_chat_*）。
 * 与开发者平台 chat-session.ts 同形，表物理隔离。
 */
import { randomUUID } from 'crypto';
import { getMysqlConnection } from '@/storage/database/mysql-client';
import { ensureAiChannelTagColorColumn } from '@/lib/ai-channel-db';
import type { ChatOwner } from '@/lib/chat-owner';
import type {
  ChatMessageRecord,
  ChatSessionChannel,
  ChatSessionDetail,
  ChatSessionSummary,
} from '@/types/chat-session';
import type { RowDataPacket, ResultSetHeader } from 'mysql2';

const SESSIONS = 'ai_chat_sessions';
const MESSAGES = 'ai_chat_messages';

let tablesReady = false;
let tablesEnsurePromise: Promise<void> | null = null;
let skillStateColumnsReady = false;
let skillStateColumnsPromise: Promise<void> | null = null;
let pinnedColumnReady = false;
let pinnedColumnPromise: Promise<void> | null = null;

function parseJsonColumn(raw: unknown): Record<string, unknown> | null {
  if (!raw) return null;
  if (typeof raw === 'object' && !Array.isArray(raw)) {
    return raw as Record<string, unknown>;
  }
  if (typeof raw === 'string') {
    try {
      const parsed = JSON.parse(raw) as unknown;
      if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
        return parsed as Record<string, unknown>;
      }
    } catch {
      return null;
    }
  }
  return null;
}

async function ensureAiChatSkillStateColumns(): Promise<void> {
  if (skillStateColumnsReady) return;
  if (skillStateColumnsPromise) return skillStateColumnsPromise;

  skillStateColumnsPromise = (async () => {
    await ensureAiChatTables();
    const conn = await getMysqlConnection();
    try {
      const alters = [
        `ALTER TABLE ${SESSIONS} ADD COLUMN skill_context JSON NULL COMMENT 'Skill 会话上下文' AFTER external_session_id`,
        `ALTER TABLE ${SESSIONS} ADD COLUMN selected_skill_id VARCHAR(64) NULL COMMENT '当前 Skill id' AFTER skill_context`,
      ];
      for (const sql of alters) {
        try {
          await conn.execute(sql);
        } catch (error) {
          const code = (error as { code?: string }).code;
          if (code !== 'ER_DUP_FIELDNAME') throw error;
        }
      }
      skillStateColumnsReady = true;
    } finally {
      conn.release();
    }
  })().finally(() => {
    skillStateColumnsPromise = null;
  });

  return skillStateColumnsPromise;
}

async function ensureAiChatPinnedColumn(): Promise<void> {
  if (pinnedColumnReady) return;
  if (pinnedColumnPromise) return pinnedColumnPromise;

  pinnedColumnPromise = (async () => {
    await ensureAiChatTables();
    await ensureAiChatSkillStateColumns();
    const conn = await getMysqlConnection();
    try {
      try {
        await conn.execute(
          `ALTER TABLE ${SESSIONS} ADD COLUMN is_pinned TINYINT(1) NOT NULL DEFAULT 0
           COMMENT '用户置顶' AFTER selected_skill_id`
        );
      } catch (error) {
        const code = (error as { code?: string }).code;
        if (code !== 'ER_DUP_FIELDNAME') throw error;
      }
      try {
        await conn.execute(
          `CREATE INDEX idx_ai_chat_pinned ON ${SESSIONS} (owner_type, owner_id, is_pinned, updated_at)`
        );
      } catch {
        // 索引已存在时忽略
      }
      pinnedColumnReady = true;
    } finally {
      conn.release();
    }
  })().finally(() => {
    pinnedColumnPromise = null;
  });

  return pinnedColumnPromise;
}

export async function ensureAiChatTables(): Promise<void> {
  if (tablesReady) return;
  if (tablesEnsurePromise) return tablesEnsurePromise;

  tablesEnsurePromise = (async () => {
    const conn = await getMysqlConnection();
    try {
      await conn.execute(`
        CREATE TABLE IF NOT EXISTS ${SESSIONS} (
          id VARCHAR(36) PRIMARY KEY DEFAULT (UUID()),
          owner_type VARCHAR(16) NOT NULL DEFAULT 'visitor',
          owner_id VARCHAR(36) NOT NULL,
          title VARCHAR(200) NOT NULL DEFAULT '新对话',
          channel VARCHAR(50) NOT NULL DEFAULT 'labao',
          source_api_id VARCHAR(128) NULL,
          ai_channel_code VARCHAR(64) NULL,
          external_session_id VARCHAR(128) NULL,
          created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
          updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
          INDEX idx_ai_chat_owner (owner_type, owner_id),
          INDEX idx_ai_chat_owner_channel (owner_type, owner_id, channel),
          INDEX idx_ai_chat_updated (updated_at),
          INDEX idx_ai_chat_ai_channel (ai_channel_code)
        )
      `);
      await conn.execute(`
        CREATE TABLE IF NOT EXISTS ${MESSAGES} (
          id VARCHAR(36) PRIMARY KEY DEFAULT (UUID()),
          session_id VARCHAR(36) NOT NULL,
          sort_order INT NOT NULL DEFAULT 0,
          role VARCHAR(16) NOT NULL,
          content MEDIUMTEXT NOT NULL,
          images JSON NULL,
          created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
          INDEX idx_ai_chat_msg_session (session_id),
          INDEX idx_ai_chat_msg_session_sort (session_id, sort_order),
          INDEX idx_ai_chat_msg_created (created_at),
          CONSTRAINT fk_ai_chat_messages_session
            FOREIGN KEY (session_id) REFERENCES ${SESSIONS}(id) ON DELETE CASCADE
        )
      `);
      tablesReady = true;
    } finally {
      conn.release();
    }
  })().finally(() => {
    tablesEnsurePromise = null;
  });

  return tablesEnsurePromise;
}

interface SessionRow extends RowDataPacket {
  id: string;
  owner_type: string;
  owner_id: string;
  title: string;
  channel: string;
  source_api_id?: string | null;
  ai_channel_code?: string | null;
  ai_channel_name?: string | null;
  ai_channel_tag_color?: string | null;
  external_session_id: string | null;
  skill_context?: string | Record<string, unknown> | null;
  selected_skill_id?: string | null;
  is_pinned?: number | boolean | null;
  message_count: number;
  created_at: string;
  updated_at: string;
}

interface MessageRow extends RowDataPacket {
  id: string;
  sort_order: number;
  role: string;
  content: string;
  images: string | unknown[] | null;
  created_at: string;
}

function readPinnedFlag(value: unknown): boolean {
  if (value === true || value === 1) return true;
  if (value === false || value === 0 || value == null) return false;
  if (typeof value === 'bigint') return value === BigInt(1);
  if (typeof value === 'string') {
    const normalized = value.trim().toLowerCase();
    return normalized === '1' || normalized === 'true';
  }
  if (typeof Buffer !== 'undefined' && Buffer.isBuffer(value)) {
    return value.length > 0 && value[0] === 1;
  }
  if (value instanceof Uint8Array) {
    return value.length > 0 && value[0] === 1;
  }
  return Number(value) === 1;
}

function mapSession(row: SessionRow): ChatSessionSummary {
  return {
    id: row.id,
    title: row.title,
    channel: row.channel as ChatSessionChannel,
    sourceApiId: row.source_api_id ?? null,
    aiChannelCode: row.ai_channel_code ?? null,
    aiChannelName: row.ai_channel_name ?? null,
    aiChannelTagColor: row.ai_channel_tag_color ?? null,
    externalSessionId: row.external_session_id,
    skillContext: parseJsonColumn(row.skill_context),
    selectedSkillId: row.selected_skill_id ?? null,
    pinned: readPinnedFlag(row.is_pinned),
    messageCount: Number(row.message_count) || 0,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

function mapMessage(row: MessageRow): ChatMessageRecord {
  let images: string[] | null = null;
  if (row.images) {
    if (typeof row.images === 'string') {
      try {
        images = JSON.parse(row.images) as string[];
      } catch {
        images = null;
      }
    } else if (Array.isArray(row.images)) {
      images = row.images as string[];
    }
  }
  return {
    id: row.id,
    sortOrder: Number(row.sort_order) || 0,
    role: row.role as ChatMessageRecord['role'],
    content: row.content,
    images,
    createdAt: row.created_at,
  };
}

async function sessionSelectSql(): Promise<string> {
  await ensureAiChatSkillStateColumns();
  await ensureAiChatPinnedColumn();
  const hasTagColor = await ensureAiChannelTagColorColumn();
  const tagCol = hasTagColor
    ? ', ac.tag_color AS ai_channel_tag_color'
    : ', NULL AS ai_channel_tag_color';
  return `s.id, s.owner_type, s.owner_id, s.title, s.channel, s.external_session_id,
            s.skill_context, s.selected_skill_id, s.is_pinned,
            s.source_api_id, s.ai_channel_code, ac.channel_name AS ai_channel_name${tagCol}`;
}

/** 列表查询含 JOIN messages + GROUP BY 时，用 MAX 聚合保证 is_pinned 不被冲掉 */
function sessionListSelectSql(selectCore: string): string {
  return selectCore.replace(/s\.is_pinned/g, 'MAX(s.is_pinned) AS is_pinned');
}

const SESSION_FROM_JOIN = `FROM ${SESSIONS} s
     LEFT JOIN ai_channel_config ac ON ac.channel_code = s.ai_channel_code`;

export async function listAiChatSessions(
  owner: ChatOwner,
  channel?: ChatSessionChannel
): Promise<ChatSessionSummary[]> {
  await ensureAiChatTables();
  const conn = await getMysqlConnection();
  try {
    const selectCore = sessionListSelectSql(await sessionSelectSql());
    const baseSql = `SELECT ${selectCore},
            COUNT(m.id) AS message_count,
            DATE_FORMAT(s.created_at, '%Y-%m-%d %H:%i:%s') AS created_at,
            DATE_FORMAT(s.updated_at, '%Y-%m-%d %H:%i:%s') AS updated_at
     ${SESSION_FROM_JOIN}
     LEFT JOIN ${MESSAGES} m ON m.session_id = s.id
     WHERE s.owner_type = ? AND s.owner_id = ?`;

    const [rows] = channel
      ? await conn.execute<SessionRow[]>(
          `${baseSql} AND s.channel = ?
     GROUP BY s.id
     ORDER BY is_pinned DESC, s.updated_at DESC
     LIMIT 50`,
          [owner.ownerType, owner.ownerId, channel]
        )
      : await conn.execute<SessionRow[]>(
          `${baseSql}
     GROUP BY s.id
     ORDER BY is_pinned DESC, s.updated_at DESC
     LIMIT 50`,
          [owner.ownerType, owner.ownerId]
        );
    return rows.map(mapSession);
  } finally {
    conn.release();
  }
}

export async function createAiChatSession(
  owner: ChatOwner,
  params: {
    title?: string;
    channel: ChatSessionChannel;
    externalSessionId?: string;
    aiChannelCode?: string | null;
    sourceApiId?: string | null;
  }
): Promise<ChatSessionSummary> {
  await ensureAiChatTables();
  const id = randomUUID();
  const title = (params.title || '新任务').slice(0, 200);
  const sourceApiId = params.sourceApiId?.trim().slice(0, 128) || null;
  const conn = await getMysqlConnection();
  try {
    await conn.execute<ResultSetHeader>(
      `INSERT INTO ${SESSIONS}
        (id, owner_type, owner_id, title, source_api_id, channel, ai_channel_code, external_session_id)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        id,
        owner.ownerType,
        owner.ownerId,
        title,
        sourceApiId,
        params.channel,
        params.aiChannelCode || null,
        params.externalSessionId || null,
      ]
    );
    const selectCore = await sessionSelectSql();
    const [rows] = await conn.execute<SessionRow[]>(
      `SELECT ${selectCore},
            0 AS message_count,
            DATE_FORMAT(s.created_at, '%Y-%m-%d %H:%i:%s') AS created_at,
            DATE_FORMAT(s.updated_at, '%Y-%m-%d %H:%i:%s') AS updated_at
     ${SESSION_FROM_JOIN} WHERE s.id = ? LIMIT 1`,
      [id]
    );
    return mapSession(rows[0]);
  } finally {
    conn.release();
  }
}

export async function getAiSessionExternalSessionId(
  sessionId: string,
  owner: ChatOwner
): Promise<string | null> {
  const conn = await getMysqlConnection();
  try {
    const [rows] = await conn.execute<RowDataPacket[]>(
      `SELECT external_session_id FROM ${SESSIONS}
       WHERE id = ? AND owner_type = ? AND owner_id = ? LIMIT 1`,
      [sessionId, owner.ownerType, owner.ownerId]
    );
    const id = rows[0]?.external_session_id;
    return typeof id === 'string' && id ? id : null;
  } finally {
    conn.release();
  }
}

export async function getAiSessionAiChannelCode(
  sessionId: string,
  owner: ChatOwner
): Promise<string | null> {
  const conn = await getMysqlConnection();
  try {
    const [rows] = await conn.execute<RowDataPacket[]>(
      `SELECT ai_channel_code FROM ${SESSIONS}
       WHERE id = ? AND owner_type = ? AND owner_id = ? LIMIT 1`,
      [sessionId, owner.ownerType, owner.ownerId]
    );
    const code = rows[0]?.ai_channel_code;
    return typeof code === 'string' && code ? code : null;
  } finally {
    conn.release();
  }
}

export async function getAiSessionSourceApiId(
  sessionId: string,
  owner: ChatOwner
): Promise<string | null> {
  const conn = await getMysqlConnection();
  try {
    const [rows] = await conn.execute<RowDataPacket[]>(
      `SELECT source_api_id FROM ${SESSIONS}
       WHERE id = ? AND owner_type = ? AND owner_id = ? LIMIT 1`,
      [sessionId, owner.ownerType, owner.ownerId]
    );
    const apiId = rows[0]?.source_api_id;
    return typeof apiId === 'string' && apiId.trim() ? apiId.trim() : null;
  } finally {
    conn.release();
  }
}

export async function getAiChatSessionForOwner(
  sessionId: string,
  owner: ChatOwner
): Promise<ChatSessionDetail | null> {
  await ensureAiChatTables();
  const conn = await getMysqlConnection();
  try {
    const selectCore = await sessionSelectSql();
    const [sessionRows] = await conn.execute<SessionRow[]>(
      `SELECT ${selectCore},
            0 AS message_count,
            DATE_FORMAT(s.created_at, '%Y-%m-%d %H:%i:%s') AS created_at,
            DATE_FORMAT(s.updated_at, '%Y-%m-%d %H:%i:%s') AS updated_at
     ${SESSION_FROM_JOIN}
     WHERE s.id = ? AND s.owner_type = ? AND s.owner_id = ?
     LIMIT 1`,
      [sessionId, owner.ownerType, owner.ownerId]
    );

    if (!sessionRows[0]) return null;

    const [messageRows] = await conn.execute<MessageRow[]>(
      `SELECT id, sort_order, role, content, images,
              DATE_FORMAT(created_at, '%Y-%m-%d %H:%i:%s') AS created_at
       FROM ${MESSAGES}
       WHERE session_id = ?
       ORDER BY sort_order ASC, created_at ASC, id ASC`,
      [sessionId]
    );

    const summary = mapSession(sessionRows[0]);
    const messages = messageRows.map(mapMessage);
    return { ...summary, messageCount: messages.length, messages };
  } finally {
    conn.release();
  }
}

export async function appendAiChatMessages(
  sessionId: string,
  owner: ChatOwner,
  messages: Array<{ role: string; content: string; images?: string[] | null }>
): Promise<{ ok: false } | { ok: true; messageIds: string[] }> {
  if (messages.length === 0) return { ok: true, messageIds: [] };
  await ensureAiChatTables();

  const conn = await getMysqlConnection();
  try {
    const [sessionRows] = await conn.execute<RowDataPacket[]>(
      `SELECT id FROM ${SESSIONS} WHERE id = ? AND owner_type = ? AND owner_id = ? LIMIT 1`,
      [sessionId, owner.ownerType, owner.ownerId]
    );
    if (!sessionRows[0]) return { ok: false };

    const [maxRows] = await conn.execute<RowDataPacket[]>(
      `SELECT COALESCE(MAX(sort_order), -1) AS max_sort FROM ${MESSAGES} WHERE session_id = ?`,
      [sessionId]
    );
    let nextSort = Number(maxRows[0]?.max_sort ?? -1) + 1;

    const messageIds: string[] = [];
    for (const msg of messages) {
      const id = randomUUID();
      messageIds.push(id);
      await conn.execute(
        `INSERT INTO ${MESSAGES} (id, session_id, sort_order, role, content, images)
         VALUES (?, ?, ?, ?, ?, ?)`,
        [
          id,
          sessionId,
          nextSort++,
          msg.role,
          msg.content,
          msg.images?.length ? JSON.stringify(msg.images) : null,
        ]
      );
    }

    await conn.execute(
      `UPDATE ${SESSIONS} SET updated_at = CURRENT_TIMESTAMP WHERE id = ?`,
      [sessionId]
    );
    return { ok: true, messageIds };
  } finally {
    conn.release();
  }
}

export async function updateAiChatSessionMeta(
  sessionId: string,
  owner: ChatOwner,
  patch: {
    title?: string;
    externalSessionId?: string;
    skillContext?: Record<string, unknown> | null;
    selectedSkillId?: string | null;
    pinned?: boolean;
  }
): Promise<boolean> {
  // 用值是否到位判断，避免调用方写了 pinned: undefined 仍被当成「要改置顶」
  const hasSkillContext = patch.skillContext !== undefined;
  const hasSelectedSkillId = patch.selectedSkillId !== undefined;
  const hasPinned = typeof patch.pinned === 'boolean';
  if (
    patch.title === undefined &&
    patch.externalSessionId === undefined &&
    !hasSkillContext &&
    !hasSelectedSkillId &&
    !hasPinned
  ) {
    return true;
  }

  await ensureAiChatSkillStateColumns();
  if (hasPinned) await ensureAiChatPinnedColumn();
  const conn = await getMysqlConnection();
  try {
    const sets: string[] = [];
    const args: (string | number | null)[] = [];
    if (patch.title !== undefined) {
      sets.push('title = ?');
      args.push(patch.title.slice(0, 200));
    }
    if (patch.externalSessionId !== undefined) {
      sets.push('external_session_id = ?');
      args.push(patch.externalSessionId || null);
    }
    if (hasSkillContext) {
      sets.push('skill_context = ?');
      args.push(
        patch.skillContext && Object.keys(patch.skillContext).length > 0
          ? JSON.stringify(patch.skillContext)
          : null
      );
    }
    if (hasSelectedSkillId) {
      sets.push('selected_skill_id = ?');
      args.push(patch.selectedSkillId?.trim().slice(0, 64) || null);
    }
    if (hasPinned) {
      sets.push('is_pinned = ?');
      args.push(patch.pinned ? 1 : 0);
    }
    // 重命名 / 置顶不抢「最近更新」排序；技能上下文等仍触达时间
    const touchUpdatedAt =
      patch.externalSessionId !== undefined || hasSkillContext || hasSelectedSkillId;
    if (touchUpdatedAt) {
      sets.push('updated_at = CURRENT_TIMESTAMP');
    }
    args.push(sessionId, owner.ownerType, owner.ownerId);

    const [result] = await conn.execute<ResultSetHeader>(
      `UPDATE ${SESSIONS} SET ${sets.join(', ')}
       WHERE id = ? AND owner_type = ? AND owner_id = ?`,
      args as (string | number | null)[]
    );
    return result.affectedRows > 0;
  } finally {
    conn.release();
  }
}

export async function getAiSessionSkillState(
  sessionId: string,
  owner: ChatOwner
): Promise<{ skillContext: Record<string, unknown> | null; selectedSkillId: string | null } | null> {
  await ensureAiChatSkillStateColumns();
  const conn = await getMysqlConnection();
  try {
    const [rows] = await conn.execute<RowDataPacket[]>(
      `SELECT skill_context, selected_skill_id FROM ${SESSIONS}
       WHERE id = ? AND owner_type = ? AND owner_id = ? LIMIT 1`,
      [sessionId, owner.ownerType, owner.ownerId]
    );
    if (!rows[0]) return null;
    return {
      skillContext: parseJsonColumn(rows[0].skill_context),
      selectedSkillId:
        typeof rows[0].selected_skill_id === 'string' && rows[0].selected_skill_id
          ? String(rows[0].selected_skill_id)
          : null,
    };
  } finally {
    conn.release();
  }
}

export async function replaceAiLastAssistantMessage(
  sessionId: string,
  owner: ChatOwner,
  content: string
): Promise<boolean> {
  const conn = await getMysqlConnection();
  try {
    const [sessionRows] = await conn.execute<RowDataPacket[]>(
      `SELECT id FROM ${SESSIONS} WHERE id = ? AND owner_type = ? AND owner_id = ? LIMIT 1`,
      [sessionId, owner.ownerType, owner.ownerId]
    );
    if (!sessionRows[0]) return false;

    const [msgRows] = await conn.execute<RowDataPacket[]>(
      `SELECT id FROM ${MESSAGES}
       WHERE session_id = ? AND role = 'assistant'
       ORDER BY sort_order DESC, created_at DESC, id DESC
       LIMIT 1`,
      [sessionId]
    );
    if (!msgRows[0]) return false;

    await conn.execute(`UPDATE ${MESSAGES} SET content = ? WHERE id = ?`, [
      content.slice(0, 50000),
      msgRows[0].id,
    ]);
    await conn.execute(
      `UPDATE ${SESSIONS} SET updated_at = CURRENT_TIMESTAMP WHERE id = ?`,
      [sessionId]
    );
    return true;
  } finally {
    conn.release();
  }
}

export async function deleteAiChatSession(
  sessionId: string,
  owner: ChatOwner
): Promise<boolean> {
  const conn = await getMysqlConnection();
  try {
    const [result] = await conn.execute<ResultSetHeader>(
      `DELETE FROM ${SESSIONS} WHERE id = ? AND owner_type = ? AND owner_id = ?`,
      [sessionId, owner.ownerType, owner.ownerId]
    );
    return result.affectedRows > 0;
  } finally {
    conn.release();
  }
}

export async function mergeVisitorAiSessionsToUser(
  visitorId: string,
  userId: string
): Promise<number> {
  await ensureAiChatTables();
  const conn = await getMysqlConnection();
  try {
    const [result] = await conn.execute<ResultSetHeader>(
      `UPDATE ${SESSIONS}
     SET owner_type = 'user', owner_id = ?
     WHERE owner_type = 'visitor' AND owner_id = ?`,
      [userId, visitorId]
    );
    return result.affectedRows;
  } finally {
    conn.release();
  }
}

export async function getAiChatMessagePair(params: {
  sessionId: string;
  userMessageId: string;
  assistantMessageId: string;
}): Promise<{ question: string; answer: string } | null> {
  const conn = await getMysqlConnection();
  try {
    const [rows] = await conn.execute<RowDataPacket[]>(
      `SELECT id, role, content FROM ${MESSAGES}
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
