import { randomUUID } from 'crypto';
import { getMysqlConnection } from '@/storage/database/mysql-client';
import { ensureAiChannelTagColorColumn } from '@/lib/ai-channel-db';
import type { ChatOwner } from '@/lib/chat-owner';
import type { ChatMessageRecord, ChatSessionChannel, ChatSessionDetail, ChatSessionSummary } from '@/types/chat-session';
import type { RowDataPacket, ResultSetHeader } from 'mysql2';

let sortOrderMigration: Promise<boolean> | null = null;
let sortOrderReady = false;
let sortOrderUnavailable = false;

let aiChannelColumnReady = false;
let aiChannelColumnUnavailable = false;

let sourceApiIdColumnReady = false;
let sourceApiIdColumnUnavailable = false;

let pinnedColumnReady = false;
let pinnedColumnUnavailable = false;

async function ensureChatSessionPinnedColumn(): Promise<boolean> {
  if (pinnedColumnReady) return true;
  if (pinnedColumnUnavailable) return false;

  const conn = await getMysqlConnection();
  try {
    const [rows] = await conn.execute<RowDataPacket[]>(
      `SELECT COUNT(*) AS cnt FROM information_schema.COLUMNS
       WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'chat_sessions' AND COLUMN_NAME = 'is_pinned'`
    );
    if (Number(rows[0]?.cnt) > 0) {
      pinnedColumnReady = true;
      return true;
    }
    await conn.execute(
      `ALTER TABLE chat_sessions ADD COLUMN is_pinned TINYINT(1) NOT NULL DEFAULT 0
       COMMENT '用户置顶' AFTER external_session_id`
    );
    try {
      await conn.execute(
        `CREATE INDEX idx_chat_session_pinned
         ON chat_sessions (owner_type, owner_id, is_pinned, updated_at)`
      );
    } catch {
      // 索引已存在时忽略
    }
    pinnedColumnReady = true;
    return true;
  } catch (err) {
    console.warn('[chat-session] is_pinned 迁移失败:', err);
    pinnedColumnUnavailable = true;
    return false;
  } finally {
    conn.release();
  }
}

async function ensureChatSessionSourceApiIdColumn(): Promise<boolean> {
  if (sourceApiIdColumnReady) return true;
  if (sourceApiIdColumnUnavailable) return false;

  const conn = await getMysqlConnection();
  try {
    const [rows] = await conn.execute<RowDataPacket[]>(
      `SELECT COUNT(*) AS cnt FROM information_schema.COLUMNS
       WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'chat_sessions' AND COLUMN_NAME = 'source_api_id'`
    );
    if (Number(rows[0]?.cnt) > 0) {
      sourceApiIdColumnReady = true;
      return true;
    }
    await conn.execute(
      `ALTER TABLE chat_sessions ADD COLUMN source_api_id VARCHAR(128) NULL
       COMMENT '调试 AI 绑定的 API ID' AFTER title`
    );
    try {
      await conn.execute(
        `CREATE INDEX idx_chat_session_source_api
         ON chat_sessions (owner_type, owner_id, channel, source_api_id)`
      );
    } catch {
      // 索引已存在时忽略
    }
    sourceApiIdColumnReady = true;
    return true;
  } catch (err) {
    console.warn('[chat-session] source_api_id 迁移失败:', err);
    sourceApiIdColumnUnavailable = true;
    return false;
  } finally {
    conn.release();
  }
}

async function ensureChatSessionAiChannelColumn(): Promise<boolean> {
  if (aiChannelColumnReady) return true;
  if (aiChannelColumnUnavailable) return false;

  const conn = await getMysqlConnection();
  try {
    const [rows] = await conn.execute<RowDataPacket[]>(
      `SELECT COUNT(*) AS cnt FROM information_schema.COLUMNS
       WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'chat_sessions' AND COLUMN_NAME = 'ai_channel_code'`
    );
    if (Number(rows[0]?.cnt) > 0) {
      aiChannelColumnReady = true;
      return true;
    }
    await conn.execute(
      `ALTER TABLE chat_sessions ADD COLUMN ai_channel_code VARCHAR(64) NULL
       COMMENT '绑定的 AI Agent' AFTER channel`
    );
    aiChannelColumnReady = true;
    return true;
  } catch (err) {
    console.warn('[chat-session] ai_channel_code 迁移失败:', err);
    aiChannelColumnUnavailable = true;
    return false;
  } finally {
    conn.release();
  }
}

/** 首次访问时自动补齐 sort_order 列（进程内仅执行一次） */
async function ensureChatMessageSortOrder(): Promise<boolean> {
  if (sortOrderReady) return true;
  if (sortOrderUnavailable) return false;

  if (sortOrderMigration) {
    return sortOrderMigration;
  }

  sortOrderMigration = (async () => {
    const conn = await getMysqlConnection();
    try {
      const [rows] = await conn.execute<RowDataPacket[]>(
        `SELECT COUNT(*) AS cnt FROM information_schema.COLUMNS
         WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'chat_messages' AND COLUMN_NAME = 'sort_order'`
      );
      if (Number(rows[0]?.cnt) > 0) {
        sortOrderReady = true;
        return true;
      }

      await conn.execute(
        'ALTER TABLE chat_messages ADD COLUMN sort_order INT NOT NULL DEFAULT 0 AFTER session_id'
      );
      await conn.execute(`
        UPDATE chat_messages m
        JOIN (
          SELECT id,
                 ROW_NUMBER() OVER (PARTITION BY session_id ORDER BY created_at ASC, id ASC) - 1 AS seq
          FROM chat_messages
        ) t ON m.id = t.id
        SET m.sort_order = t.seq
      `);
      try {
        await conn.execute(
          'CREATE INDEX idx_chat_msg_session_sort ON chat_messages (session_id, sort_order)'
        );
      } catch {
        // 索引已存在时忽略
      }
      sortOrderReady = true;
      return true;
    } catch (err) {
      console.warn('[chat-session] sort_order 迁移失败:', err);
      const [rows] = await conn.execute<RowDataPacket[]>(
        `SELECT COUNT(*) AS cnt FROM information_schema.COLUMNS
         WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'chat_messages' AND COLUMN_NAME = 'sort_order'`
      );
      if (Number(rows[0]?.cnt) > 0) {
        sortOrderReady = true;
        return true;
      }
      sortOrderUnavailable = true;
      return false;
    } finally {
      conn.release();
    }
  })().finally(() => {
    sortOrderMigration = null;
  });

  return sortOrderMigration;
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
    pinned: (() => {
      const value = row.is_pinned as unknown;
      if (value === true || value === 1) return true;
      if (typeof value === 'string') {
        const normalized = value.trim().toLowerCase();
        return normalized === '1' || normalized === 'true';
      }
      return Number(value) === 1;
    })(),
    messageCount: Number(row.message_count) || 0,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

const SESSION_SELECT_FIELDS = `s.id, s.owner_type, s.owner_id, s.title, s.channel, s.external_session_id`;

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

const SESSION_FROM_JOIN = `FROM chat_sessions s
     LEFT JOIN ai_channel_config ac ON ac.channel_code = s.ai_channel_code`;

async function sessionSelectSql(): Promise<string> {
  const hasSourceApi = await ensureChatSessionSourceApiIdColumn();
  const sourceCol = hasSourceApi ? ', s.source_api_id' : ', NULL AS source_api_id';
  const hasPinned = await ensureChatSessionPinnedColumn();
  const pinnedCol = hasPinned ? ', s.is_pinned' : ', 0 AS is_pinned';
  const hasAi = await ensureChatSessionAiChannelColumn();
  if (!hasAi) {
    return `${SESSION_SELECT_FIELDS}${sourceCol}${pinnedCol}, NULL AS ai_channel_code, NULL AS ai_channel_name, NULL AS ai_channel_tag_color`;
  }
  const hasTagColor = await ensureAiChannelTagColorColumn();
  const tagCol = hasTagColor ? ', ac.tag_color AS ai_channel_tag_color' : ", NULL AS ai_channel_tag_color";
  return `${SESSION_SELECT_FIELDS}${sourceCol}${pinnedCol}, s.ai_channel_code, ac.channel_name AS ai_channel_name${tagCol}`;
}

export async function listChatSessions(
  owner: ChatOwner,
  channel?: ChatSessionChannel
): Promise<ChatSessionSummary[]> {
  const conn = await getMysqlConnection();
  try {
    const selectCore = await sessionSelectSql();
    const baseSql = `SELECT ${selectCore},
            COUNT(m.id) AS message_count,
            DATE_FORMAT(s.created_at, '%Y-%m-%d %H:%i:%s') AS created_at,
            DATE_FORMAT(s.updated_at, '%Y-%m-%d %H:%i:%s') AS updated_at
     ${SESSION_FROM_JOIN}
     LEFT JOIN chat_messages m ON m.session_id = s.id
     WHERE s.owner_type = ? AND s.owner_id = ?`;

    const hasPinned = await ensureChatSessionPinnedColumn();
    const orderBy = hasPinned
      ? 'ORDER BY s.is_pinned DESC, s.updated_at DESC'
      : 'ORDER BY s.updated_at DESC';
    const [rows] = channel
      ? await conn.execute<SessionRow[]>(
          `${baseSql} AND s.channel = ?
     GROUP BY s.id
     ${orderBy}
     LIMIT 50`,
          [owner.ownerType, owner.ownerId, channel]
        )
      : await conn.execute<SessionRow[]>(
          `${baseSql}
     GROUP BY s.id
     ${orderBy}
     LIMIT 50`,
          [owner.ownerType, owner.ownerId]
        );
    return rows.map(mapSession);
  } finally {
    conn.release();
  }
}

export async function findChatSessionBySourceApiId(
  owner: ChatOwner,
  channel: ChatSessionChannel,
  sourceApiId: string
): Promise<ChatSessionSummary | null> {
  const hasSourceApi = await ensureChatSessionSourceApiIdColumn();
  if (!hasSourceApi || !sourceApiId.trim()) return null;

  const conn = await getMysqlConnection();
  try {
    const selectCore = await sessionSelectSql();
    const [rows] = await conn.execute<SessionRow[]>(
      `SELECT ${selectCore},
            COUNT(m.id) AS message_count,
            DATE_FORMAT(s.created_at, '%Y-%m-%d %H:%i:%s') AS created_at,
            DATE_FORMAT(s.updated_at, '%Y-%m-%d %H:%i:%s') AS updated_at
       ${SESSION_FROM_JOIN}
       LEFT JOIN chat_messages m ON m.session_id = s.id
       WHERE s.owner_type = ? AND s.owner_id = ? AND s.channel = ? AND s.source_api_id = ?
       GROUP BY s.id
       ORDER BY s.updated_at DESC
       LIMIT 1`,
      [owner.ownerType, owner.ownerId, channel, sourceApiId.trim()]
    );
    return rows[0] ? mapSession(rows[0]) : null;
  } finally {
    conn.release();
  }
}

export async function createChatSession(
  owner: ChatOwner,
  params: {
    title?: string;
    channel: ChatSessionChannel;
    externalSessionId?: string;
    aiChannelCode?: string | null;
    sourceApiId?: string | null;
  }
): Promise<ChatSessionSummary> {
  const id = randomUUID();
  const title = (params.title || '新任务').slice(0, 200);
  const sourceApiId = params.sourceApiId?.trim().slice(0, 128) || null;
  const hasAiCol = await ensureChatSessionAiChannelColumn();
  const hasSourceApiCol = await ensureChatSessionSourceApiIdColumn();
  const conn = await getMysqlConnection();
  try {
    if (hasAiCol && hasSourceApiCol) {
      await conn.execute<ResultSetHeader>(
        `INSERT INTO chat_sessions (id, owner_type, owner_id, title, source_api_id, channel, ai_channel_code, external_session_id)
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
    } else if (hasAiCol) {
      await conn.execute<ResultSetHeader>(
        `INSERT INTO chat_sessions (id, owner_type, owner_id, title, channel, ai_channel_code, external_session_id)
       VALUES (?, ?, ?, ?, ?, ?, ?)`,
        [
          id,
          owner.ownerType,
          owner.ownerId,
          title,
          params.channel,
          params.aiChannelCode || null,
          params.externalSessionId || null,
        ]
      );
    } else {
      await conn.execute<ResultSetHeader>(
        `INSERT INTO chat_sessions (id, owner_type, owner_id, title, channel, external_session_id)
       VALUES (?, ?, ?, ?, ?, ?)`,
        [id, owner.ownerType, owner.ownerId, title, params.channel, params.externalSessionId || null]
      );
    }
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

export async function getSessionExternalSessionId(
  sessionId: string,
  owner: ChatOwner
): Promise<string | null> {
  const conn = await getMysqlConnection();
  try {
    const [rows] = await conn.execute<RowDataPacket[]>(
      `SELECT external_session_id FROM chat_sessions
       WHERE id = ? AND owner_type = ? AND owner_id = ? LIMIT 1`,
      [sessionId, owner.ownerType, owner.ownerId]
    );
    const id = rows[0]?.external_session_id;
    return typeof id === 'string' && id ? id : null;
  } finally {
    conn.release();
  }
}

export async function getSessionAiChannelCode(
  sessionId: string,
  owner: ChatOwner
): Promise<string | null> {
  const hasAiCol = await ensureChatSessionAiChannelColumn();
  if (!hasAiCol) return null;
  const conn = await getMysqlConnection();
  try {
    const [rows] = await conn.execute<RowDataPacket[]>(
      `SELECT ai_channel_code FROM chat_sessions
       WHERE id = ? AND owner_type = ? AND owner_id = ? LIMIT 1`,
      [sessionId, owner.ownerType, owner.ownerId]
    );
    const code = rows[0]?.ai_channel_code;
    return typeof code === 'string' && code ? code : null;
  } finally {
    conn.release();
  }
}

export async function getSessionSourceApiId(
  sessionId: string,
  owner: ChatOwner
): Promise<string | null> {
  const hasSourceApi = await ensureChatSessionSourceApiIdColumn();
  if (!hasSourceApi) return null;
  const conn = await getMysqlConnection();
  try {
    const [rows] = await conn.execute<RowDataPacket[]>(
      `SELECT source_api_id FROM chat_sessions
       WHERE id = ? AND owner_type = ? AND owner_id = ? LIMIT 1`,
      [sessionId, owner.ownerType, owner.ownerId]
    );
    const apiId = rows[0]?.source_api_id;
    return typeof apiId === 'string' && apiId.trim() ? apiId.trim() : null;
  } finally {
    conn.release();
  }
}

export async function getChatSessionForOwner(
  sessionId: string,
  owner: ChatOwner
): Promise<ChatSessionDetail | null> {
  const hasSortOrder = await ensureChatMessageSortOrder();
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

    if (!sessionRows[0]) {
      return null;
    }

    const [messageRows] = hasSortOrder
      ? await conn.execute<MessageRow[]>(
          `SELECT id, sort_order, role, content, images,
                  DATE_FORMAT(created_at, '%Y-%m-%d %H:%i:%s') AS created_at
           FROM chat_messages
           WHERE session_id = ?
           ORDER BY sort_order ASC, created_at ASC, id ASC`,
          [sessionId]
        )
      : await conn.execute<MessageRow[]>(
          `SELECT id, 0 AS sort_order, role, content, images,
                  DATE_FORMAT(created_at, '%Y-%m-%d %H:%i:%s') AS created_at
           FROM chat_messages
           WHERE session_id = ?
           ORDER BY created_at ASC, id ASC`,
          [sessionId]
        );

    const summary = mapSession(sessionRows[0]);
    const messages = messageRows.map(mapMessage);
    return { ...summary, messageCount: messages.length, messages };
  } finally {
    conn.release();
  }
}

export async function appendChatMessages(
  sessionId: string,
  owner: ChatOwner,
  messages: Array<{ role: string; content: string; images?: string[] | null }>
): Promise<{ ok: false } | { ok: true; messageIds: string[] }> {
  if (messages.length === 0) return { ok: true, messageIds: [] };

  const hasSortOrder = await ensureChatMessageSortOrder();
  const conn = await getMysqlConnection();
  try {
    const [sessionRows] = await conn.execute<RowDataPacket[]>(
      'SELECT id FROM chat_sessions WHERE id = ? AND owner_type = ? AND owner_id = ? LIMIT 1',
      [sessionId, owner.ownerType, owner.ownerId]
    );
    if (!sessionRows[0]) {
      return { ok: false };
    }

    let nextSort = 0;
    if (hasSortOrder) {
      const [maxRows] = await conn.execute<RowDataPacket[]>(
        'SELECT COALESCE(MAX(sort_order), -1) AS max_sort FROM chat_messages WHERE session_id = ?',
        [sessionId]
      );
      nextSort = Number(maxRows[0]?.max_sort ?? -1) + 1;
    }

    const messageIds: string[] = [];
    for (const msg of messages) {
      const id = randomUUID();
      messageIds.push(id);
      if (hasSortOrder) {
        await conn.execute(
          `INSERT INTO chat_messages (id, session_id, sort_order, role, content, images)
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
      } else {
        await conn.execute(
          `INSERT INTO chat_messages (id, session_id, role, content, images)
           VALUES (?, ?, ?, ?, ?)`,
          [
            id,
            sessionId,
            msg.role,
            msg.content,
            msg.images?.length ? JSON.stringify(msg.images) : null,
          ]
        );
      }
    }

    await conn.execute('UPDATE chat_sessions SET updated_at = CURRENT_TIMESTAMP WHERE id = ?', [sessionId]);
    return { ok: true, messageIds };
  } finally {
    conn.release();
  }
}

export async function updateChatSessionMeta(
  sessionId: string,
  owner: ChatOwner,
  patch: {
    title?: string;
    externalSessionId?: string;
    pinned?: boolean;
  }
): Promise<boolean> {
  const hasPinned = typeof patch.pinned === 'boolean';
  if (
    patch.title === undefined &&
    patch.externalSessionId === undefined &&
    !hasPinned
  ) {
    return true;
  }

  if (hasPinned) await ensureChatSessionPinnedColumn();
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
    if (hasPinned) {
      sets.push('is_pinned = ?');
      args.push(patch.pinned ? 1 : 0);
    }
    if (patch.externalSessionId !== undefined) {
      sets.push('updated_at = CURRENT_TIMESTAMP');
    }
    args.push(sessionId, owner.ownerType, owner.ownerId);
    const [result] = await conn.execute<ResultSetHeader>(
      `UPDATE chat_sessions SET ${sets.join(', ')}
       WHERE id = ? AND owner_type = ? AND owner_id = ?`,
      args as (string | number | null)[]
    );
    return result.affectedRows > 0;
  } finally {
    conn.release();
  }
}

/** 重新生成时覆盖会话中最后一条 AI 回复 */
export async function replaceLastAssistantMessage(
  sessionId: string,
  owner: ChatOwner,
  content: string
): Promise<boolean> {
  const hasSortOrder = await ensureChatMessageSortOrder();
  const conn = await getMysqlConnection();
  try {
    const [sessionRows] = await conn.execute<RowDataPacket[]>(
      'SELECT id FROM chat_sessions WHERE id = ? AND owner_type = ? AND owner_id = ? LIMIT 1',
      [sessionId, owner.ownerType, owner.ownerId]
    );
    if (!sessionRows[0]) return false;

    const [msgRows] = hasSortOrder
      ? await conn.execute<RowDataPacket[]>(
          `SELECT id FROM chat_messages
           WHERE session_id = ? AND role = 'assistant'
           ORDER BY sort_order DESC, created_at DESC, id DESC
           LIMIT 1`,
          [sessionId]
        )
      : await conn.execute<RowDataPacket[]>(
          `SELECT id FROM chat_messages
           WHERE session_id = ? AND role = 'assistant'
           ORDER BY created_at DESC, id DESC
           LIMIT 1`,
          [sessionId]
        );

    if (!msgRows[0]) return false;

    await conn.execute('UPDATE chat_messages SET content = ? WHERE id = ?', [
      content.slice(0, 50000),
      msgRows[0].id,
    ]);
    await conn.execute('UPDATE chat_sessions SET updated_at = CURRENT_TIMESTAMP WHERE id = ?', [
      sessionId,
    ]);
    return true;
  } finally {
    conn.release();
  }
}

export async function deleteChatSession(sessionId: string, owner: ChatOwner): Promise<boolean> {
  const conn = await getMysqlConnection();
  try {
    const [result] = await conn.execute<ResultSetHeader>(
      'DELETE FROM chat_sessions WHERE id = ? AND owner_type = ? AND owner_id = ?',
      [sessionId, owner.ownerType, owner.ownerId]
    );
    return result.affectedRows > 0;
  } finally {
    conn.release();
  }
}

/** 登录后将访客会话合并到用户账号 */
export async function mergeVisitorSessionsToUser(visitorId: string, userId: string): Promise<number> {
  const conn = await getMysqlConnection();
  try {
    const [result] = await conn.execute<ResultSetHeader>(
      `UPDATE chat_sessions
     SET owner_type = 'user', owner_id = ?
     WHERE owner_type = 'visitor' AND owner_id = ?`,
      [userId, visitorId]
    );
    return result.affectedRows;
  } finally {
    conn.release();
  }
}
