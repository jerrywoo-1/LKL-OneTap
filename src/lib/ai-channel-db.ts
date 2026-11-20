import { getMysqlConnection } from '@/storage/database/mysql-client';
import type { RowDataPacket } from 'mysql2';
import {
  type AiAgentProvider,
  inferAgentProvider,
} from '@/lib/ai-agent-providers';
import {
  filterAgentsByRole,
  LEGACY_SERVICE_CHANNEL_LABELS,
  parseAllowedRoles,
} from '@/lib/ai-agent-access';
import type { UserRole } from '@/types/auth';

import { DEFAULT_AGENT_TAG_COLOR_ID, isValidAgentTagColorId } from '@/lib/agent-tag-colors';
import { readAgentAvatarUrl } from '@/lib/agent-avatar';

export interface AiChannelRow {
  id: number;
  channel_code: string;
  channel_name: string;
  /** 会话列表标签色模版 id */
  tag_color: string;
  /** 自定义头像；空则前端用默认 Bot */
  avatar_url: string;
  channel_type: string;
  provider: AiAgentProvider;
  allowed_roles: UserRole[] | null;
  is_enabled: boolean;
  is_default: boolean;
  priority: number;
  config_values: Record<string, string | number | boolean>;
  remark: string;
  created_at: string;
  updated_at: string;
}

let providerColumnReady: boolean | null = null;
let allowedRolesColumnReady: boolean | null = null;
let tagColorColumnReady: boolean | null = null;
let avatarColumnReady: boolean | null = null;

export async function ensureAiChannelProviderColumn(): Promise<boolean> {
  if (providerColumnReady === true) return true;
  if (providerColumnReady === false) return false;

  const conn = await getMysqlConnection();
  try {
    const [rows] = await conn.execute<RowDataPacket[]>(
      `SELECT COUNT(*) AS cnt FROM information_schema.COLUMNS
       WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'ai_channel_config' AND COLUMN_NAME = 'provider'`
    );
    if (Number(rows[0]?.cnt) > 0) {
      providerColumnReady = true;
      return true;
    }
    await conn.execute(
      `ALTER TABLE ai_channel_config
       ADD COLUMN provider VARCHAR(20) NOT NULL DEFAULT 'coze'
       COMMENT '提供方: coze | lakala' AFTER channel_type`
    );
    await conn.execute(
      `UPDATE ai_channel_config SET provider = 'lakala' WHERE channel_code = 'lakala_ai' OR channel_code LIKE 'lakala_%'`
    );
    await conn.execute(
      `UPDATE ai_channel_config SET provider = 'coze' WHERE provider IS NULL OR provider = '' OR channel_code IN ('local_ai', 'coze_bot') OR channel_code LIKE 'coze_%'`
    );
    providerColumnReady = true;
    return true;
  } catch (err) {
    console.warn('[ai-channel-db] provider 列迁移失败:', err);
    providerColumnReady = false;
    return false;
  } finally {
    conn.release();
  }
}

export async function ensureAiChannelAllowedRolesColumn(): Promise<boolean> {
  if (allowedRolesColumnReady === true) return true;
  if (allowedRolesColumnReady === false) return false;

  await ensureAiChannelProviderColumn();
  const conn = await getMysqlConnection();
  try {
    const [rows] = await conn.execute<RowDataPacket[]>(
      `SELECT COUNT(*) AS cnt FROM information_schema.COLUMNS
       WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'ai_channel_config' AND COLUMN_NAME = 'allowed_roles'`
    );
    if (Number(rows[0]?.cnt) > 0) {
      allowedRolesColumnReady = true;
      return true;
    }
    await conn.execute(
      `ALTER TABLE ai_channel_config
       ADD COLUMN allowed_roles JSON NULL
       COMMENT '允许使用的角色列表；NULL 表示不限制'
       AFTER provider`
    );
    allowedRolesColumnReady = true;
    return true;
  } catch (err) {
    console.warn('[ai-channel-db] allowed_roles 列迁移失败:', err);
    allowedRolesColumnReady = false;
    return false;
  } finally {
    conn.release();
  }
}

function parseConfigValues(raw: unknown): Record<string, string | number | boolean> {
  if (!raw) return {};
  if (typeof raw === 'string') {
    try {
      return JSON.parse(raw) as Record<string, string | number | boolean>;
    } catch {
      return {};
    }
  }
  return raw as Record<string, string | number | boolean>;
}

function mapRow(row: RowDataPacket): AiChannelRow {
  const provider = inferAgentProvider(
    String(row.channel_code),
    row.provider as string | undefined
  );
  return {
    id: Number(row.id),
    channel_code: String(row.channel_code),
    channel_name: String(row.channel_name),
    tag_color: isValidAgentTagColorId(String(row.tag_color || ''))
      ? String(row.tag_color)
      : DEFAULT_AGENT_TAG_COLOR_ID,
    avatar_url: readAgentAvatarUrl(row.avatar_url),
    channel_type: String(row.channel_type),
    provider,
    is_enabled: Boolean(row.is_enabled),
    is_default: Boolean(row.is_default),
    priority: Number(row.priority) || 0,
    allowed_roles: parseAllowedRoles(row.allowed_roles),
    config_values: parseConfigValues(row.config_values),
    remark: String(row.remark || ''),
    created_at: String(row.created_at),
    updated_at: String(row.updated_at),
  };
}

export async function ensureAiChannelAvatarColumn(): Promise<boolean> {
  if (avatarColumnReady === true) return true;
  if (avatarColumnReady === false) return false;

  const conn = await getMysqlConnection();
  try {
    const [rows] = await conn.execute<RowDataPacket[]>(
      `SELECT COUNT(*) AS cnt FROM information_schema.COLUMNS
       WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'ai_channel_config' AND COLUMN_NAME = 'avatar_url'`
    );
    if (Number(rows[0]?.cnt) > 0) {
      avatarColumnReady = true;
      return true;
    }
    await conn.execute(
      `ALTER TABLE ai_channel_config
       ADD COLUMN avatar_url VARCHAR(512) NULL DEFAULT NULL
       COMMENT '自定义头像 URL；空则使用默认 Bot 图标'
       AFTER tag_color`
    );
    avatarColumnReady = true;
    return true;
  } catch (err) {
    console.warn('[ai-channel-db] avatar_url 列迁移失败:', err);
    avatarColumnReady = false;
    return false;
  } finally {
    conn.release();
  }
}

export async function ensureAiChannelTagColorColumn(): Promise<boolean> {
  if (tagColorColumnReady === true) return true;
  if (tagColorColumnReady === false) return false;

  const conn = await getMysqlConnection();
  try {
    const [rows] = await conn.execute<RowDataPacket[]>(
      `SELECT COUNT(*) AS cnt FROM information_schema.COLUMNS
       WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'ai_channel_config' AND COLUMN_NAME = 'tag_color'`
    );
    if (Number(rows[0]?.cnt) > 0) {
      tagColorColumnReady = true;
      return true;
    }
    await conn.execute(
      `ALTER TABLE ai_channel_config
       ADD COLUMN tag_color VARCHAR(16) NULL DEFAULT 'sky'
       COMMENT '会话列表标签色模版 id'
       AFTER channel_name`
    );
    tagColorColumnReady = true;
    return true;
  } catch (err) {
    console.warn('[ai-channel-db] tag_color 列迁移失败:', err);
    tagColorColumnReady = false;
    return false;
  } finally {
    conn.release();
  }
}

export async function listAiChannels(channelType?: string): Promise<AiChannelRow[]> {
  await ensureAiChannelProviderColumn();
  await ensureAiChannelAllowedRolesColumn();
  await ensureAiChannelTagColorColumn();
  await ensureAiChannelAvatarColumn();
  const conn = await getMysqlConnection();
  try {
    let query = 'SELECT * FROM ai_channel_config';
    const params: string[] = [];
    if (channelType) {
      query += ' WHERE channel_type = ?';
      params.push(channelType);
    }
    query += ' ORDER BY priority DESC, id ASC';
    const [rows] = await conn.execute<RowDataPacket[]>(query, params);
    return rows.map(mapRow);
  } finally {
    conn.release();
  }
}

export async function getAiChannelByCode(channelCode: string): Promise<AiChannelRow | null> {
  await ensureAiChannelProviderColumn();
  await ensureAiChannelAvatarColumn();
  const conn = await getMysqlConnection();
  try {
    const [rows] = await conn.execute<RowDataPacket[]>(
      'SELECT * FROM ai_channel_config WHERE channel_code = ? LIMIT 1',
      [channelCode]
    );
    return rows[0] ? mapRow(rows[0]) : null;
  } finally {
    conn.release();
  }
}

export async function listEnabledAiChannels(
  channelType: string,
  channelCode?: string | null
): Promise<AiChannelRow[]> {
  if (channelCode) {
    const one = await getAiChannelByCode(channelCode);
    if (!one || !one.is_enabled) return [];
    if (one.channel_type !== channelType) return [];
    return [one];
  }
  const all = await listAiChannels(channelType);
  return all.filter((c) => c.is_enabled);
}

/** 当前角色可用的已启用 Agent */
export async function listAgentsForRole(
  channelType: string,
  role: UserRole | undefined | null
): Promise<AiChannelRow[]> {
  const all = await listAiChannels(channelType);
  return filterAgentsByRole(all, role);
}

function pickDefaultFromEnabled(enabled: AiChannelRow[]): AiChannelRow | null {
  if (enabled.length === 0) return null;
  return enabled.find((c) => c.is_default) ?? enabled[0] ?? null;
}

/** 场景内默认 Agent：优先 is_default，否则取已启用中优先级最高者；可按角色过滤 */
export async function getDefaultAiChannel(
  channelType: string,
  role?: UserRole | null
): Promise<AiChannelRow | null> {
  const enabled = await listAgentsForRole(channelType, role);
  return pickDefaultFromEnabled(enabled);
}

/**
 * 服务端后台任务（文档解析、档案同步等）：取已启用且设为默认的 Agent，不按用户角色过滤。
 */
export async function getSystemDefaultAiChannel(
  channelType: string
): Promise<AiChannelRow | null> {
  const all = await listAiChannels(channelType);
  const enabled = all.filter((c) => c.is_enabled);
  return pickDefaultFromEnabled(enabled);
}

/** 将活动日志中的 service_channel 转为展示名（兼容历史编码与 channel_code） */
export async function resolveServiceChannelDisplayNames(
  values: Array<string | null | undefined>
): Promise<Record<string, string>> {
  const result: Record<string, string> = {};
  const codesToLookup = new Set<string>();

  for (const raw of values) {
    if (!raw) continue;
    const v = raw.trim();
    if (!v) continue;
    if (LEGACY_SERVICE_CHANNEL_LABELS[v]) {
      result[v] = LEGACY_SERVICE_CHANNEL_LABELS[v];
      continue;
    }
    if (result[v]) continue;
    codesToLookup.add(v);
  }

  if (codesToLookup.size === 0) return result;

  await ensureAiChannelAllowedRolesColumn();
  const conn = await getMysqlConnection();
  try {
    const codes = [...codesToLookup];
    const placeholders = codes.map(() => '?').join(',');
    const [rows] = await conn.execute<RowDataPacket[]>(
      `SELECT channel_code, channel_name FROM ai_channel_config
       WHERE channel_code IN (${placeholders}) OR channel_name IN (${placeholders})`,
      [...codes, ...codes]
    );
    const codeToName = new Map<string, string>();
    const nameSet = new Set<string>();
    for (const row of rows) {
      const code = String(row.channel_code);
      const name = String(row.channel_name);
      codeToName.set(code, name);
      nameSet.add(name);
    }
    for (const v of codes) {
      if (codeToName.has(v)) {
        result[v] = codeToName.get(v)!;
      } else if (nameSet.has(v)) {
        result[v] = v;
      } else {
        result[v] = v;
      }
    }
  } finally {
    conn.release();
  }

  return result;
}

/** 对外暴露的 Agent 选项（不含密钥） */
export function toPublicAgentOption(row: AiChannelRow) {
  return {
    channel_code: row.channel_code,
    channel_name: row.channel_name,
    tag_color: row.tag_color,
    avatar_url: row.avatar_url || '',
    provider: row.provider,
    provider_label:
      row.provider === 'coze'
        ? '扣子智能体'
        : row.provider === 'openai_rag'
          ? 'OxAgent'
          : row.provider === 'ox_open'
            ? 'OneTap Ox（Open API）'
            : '拉卡拉AI',
    channel_type: row.channel_type,
    is_default: row.is_default,
    allowed_roles: row.allowed_roles,
    remark: row.remark,
  };
}
