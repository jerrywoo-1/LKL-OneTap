import { NextRequest, NextResponse } from 'next/server';
import { getMysqlConnection } from '@/storage/database/mysql-client';
import type { RowDataPacket } from 'mysql2';
import { requireAdmin, handleAuthError } from '@/lib/auth-middleware';
import { AI_CHANNEL_LABEL_DEFAULTS } from '@/lib/ai-channel-labels';
import {
  AI_AGENT_PROVIDER_SCHEMAS,
  AI_AGENT_PROVIDER_META,
  generateAgentChannelCode,
  validateAgentConfig,
  type AiAgentProvider,
} from '@/lib/ai-agent-providers';
import {
  AI_AGENT_ASSIGNABLE_ROLES,
  parseAllowedRoles,
  serializeAllowedRoles,
} from '@/lib/ai-agent-access';
import {
  DEFAULT_AGENT_TAG_COLOR_ID,
  isValidAgentTagColorId,
} from '@/lib/agent-tag-colors';
import {
  ensureAiChannelAllowedRolesColumn,
  ensureAiChannelAvatarColumn,
  ensureAiChannelProviderColumn,
  ensureAiChannelTagColorColumn,
  listAiChannels,
  getAiChannelByCode,
} from '@/lib/ai-channel-db';
import { normalizeAgentAvatarForSave } from '@/lib/agent-avatar';
import type { UserRole } from '@/types/auth';
import {
  maskConfigValues,
  mergeConfigValuesPreservingSecrets,
  secretPresenceFlags,
} from '@/lib/secret-mask';

function secretKeysForProvider(provider: string): string[] {
  const p =
    provider === 'lakala' ||
    provider === 'openai_rag' ||
    provider === 'coze' ||
    provider === 'ox_open'
      ? provider
      : 'coze';
  return AI_AGENT_PROVIDER_SCHEMAS[p].fields
    .filter((f) => f.type === 'password')
    .map((f) => f.key);
}

function sanitizeChannelForResponse(channel: {
  provider?: string;
  config_values: Record<string, string | number | boolean>;
}) {
  const provider = channel.provider || 'coze';
  const secretKeys = secretKeysForProvider(provider);
  const masked = maskConfigValues(channel.config_values, { secretKeys });
  return {
    ...channel,
    provider,
    config_values: masked,
    ...secretPresenceFlags(channel.config_values),
  };
}

// AI渠道配置类型
interface AIChannelConfig {
  id: number;
  channel_code: string;
  channel_name: string;
  channel_type: string;
  provider?: string;
  is_enabled: boolean;
  is_default: boolean;
  priority: number;
  config_values: Record<string, string | number | boolean>;
  remark: string;
  created_at: string;
  updated_at: string;
}

function labelByCode(code: string): { channel_name: string; remark: string } | undefined {
  return AI_CHANNEL_LABEL_DEFAULTS.find((r) => r.channel_code === code);
}

/** 运营已移除的 Agent channel_code；种子初始化不再种回 */
const AGENT_REMOVED_CONFIG_KEY = 'ox_ai_channel_removed';

async function ensureSystemConfigForAgentRemoved(): Promise<void> {
  const conn = await getMysqlConnection();
  try {
    await conn.execute(`
      CREATE TABLE IF NOT EXISTS system_config (
        id INT AUTO_INCREMENT PRIMARY KEY,
        config_key VARCHAR(100) NOT NULL UNIQUE,
        config_value MEDIUMTEXT,
        config_type VARCHAR(50) DEFAULT 'text',
        description VARCHAR(255),
        is_encrypted BOOLEAN DEFAULT FALSE,
        created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
        updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
        INDEX idx_config_key (config_key)
      ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
    `);
  } finally {
    conn.release();
  }
}

async function loadAgentRemovedIds(): Promise<string[]> {
  await ensureSystemConfigForAgentRemoved();
  const conn = await getMysqlConnection();
  try {
    const [rows] = await conn.execute<RowDataPacket[]>(
      'SELECT config_value FROM system_config WHERE config_key = ? LIMIT 1',
      [AGENT_REMOVED_CONFIG_KEY]
    );
    const raw = rows?.[0]?.config_value;
    if (!raw) return [];
    try {
      const parsed = JSON.parse(String(raw)) as { ids?: unknown };
      if (!Array.isArray(parsed?.ids)) return [];
      return parsed.ids.map((id) => String(id || '').trim()).filter(Boolean);
    } catch {
      return [];
    }
  } finally {
    conn.release();
  }
}

async function saveAgentRemovedIds(ids: string[]): Promise<void> {
  await ensureSystemConfigForAgentRemoved();
  const unique = [...new Set(ids.map((id) => id.trim()).filter(Boolean))];
  const conn = await getMysqlConnection();
  try {
    await conn.execute(
      `INSERT INTO system_config (config_key, config_value, config_type, description, is_encrypted)
       VALUES (?, ?, 'json', ?, 0)
       ON DUPLICATE KEY UPDATE config_value = VALUES(config_value), updated_at = CURRENT_TIMESTAMP`,
      [
        AGENT_REMOVED_CONFIG_KEY,
        JSON.stringify({ ids: unique }),
        '已移除的 AI Agent channel_code（含种子墓碑）',
      ]
    );
  } finally {
    conn.release();
  }
}

async function markAgentRemoved(channelCode: string): Promise<void> {
  const ids = await loadAgentRemovedIds();
  if (ids.includes(channelCode)) return;
  await saveAgentRemovedIds([...ids, channelCode]);
}

async function clearAgentRemoved(channelCode: string): Promise<void> {
  const ids = await loadAgentRemovedIds();
  if (!ids.includes(channelCode)) return;
  await saveAgentRemovedIds(ids.filter((id) => id !== channelCode));
}

// 默认配置（数据库不可用时使用）
/** 初始化种子：home_ai 由管理员在「AI Agent」中新建；此处仅保留 doc_ai 占位 */
const DEFAULT_CHANNELS: AIChannelConfig[] = [
  {
    id: 1,
    channel_code: 'lakala_ai',
    channel_name: labelByCode('lakala_ai')!.channel_name,
    channel_type: 'doc_ai',
    is_enabled: true,
    is_default: true,
    priority: 100,
    config_values: { bot_id: '', app_id: '', app_secret: '' },
    remark: labelByCode('lakala_ai')!.remark,
    created_at: new Date().toISOString(),
    updated_at: new Date().toISOString(),
  },
];

// 初始化AI渠道配置表
async function initAIChannelTable(): Promise<{ success: boolean; message: string }> {
  try {
    const conn = await getMysqlConnection();

    await conn.execute(`
        CREATE TABLE IF NOT EXISTS ai_channel_config (
          id INT AUTO_INCREMENT PRIMARY KEY,
          channel_code VARCHAR(50) NOT NULL UNIQUE COMMENT '渠道编码',
          channel_name VARCHAR(100) NOT NULL COMMENT '渠道名称',
          channel_type VARCHAR(50) NOT NULL COMMENT '渠道类型',
          provider VARCHAR(20) NOT NULL DEFAULT 'coze' COMMENT '提供方: coze | lakala',
          allowed_roles JSON NULL COMMENT '允许使用的角色列表',
          is_enabled TINYINT(1) DEFAULT 0 COMMENT '是否启用',
          is_default TINYINT(1) DEFAULT 0 COMMENT '是否默认渠道',
          priority INT DEFAULT 0 COMMENT '优先级',
          config_values JSON COMMENT '配置参数值',
          remark VARCHAR(500) COMMENT '备注说明',
          created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
          updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
          INDEX idx_channel_type (channel_type),
          INDEX idx_enabled (is_enabled)
        ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci COMMENT='AI渠道配置表'
      `);

    const removed = new Set(await loadAgentRemovedIds());
    for (const channel of DEFAULT_CHANNELS) {
      if (removed.has(channel.channel_code)) continue;
      await conn.execute(
        `INSERT INTO ai_channel_config (channel_code, channel_name, channel_type, provider, is_enabled, is_default, priority, config_values, remark) 
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?) 
           ON DUPLICATE KEY UPDATE channel_name = VALUES(channel_name), remark = VALUES(remark), provider = VALUES(provider)`,
        [
          channel.channel_code,
          channel.channel_name,
          channel.channel_type,
          channel.channel_code === 'lakala_ai' || channel.channel_code.startsWith('lakala_')
            ? 'lakala'
            : 'coze',
          channel.is_enabled ? 1 : 0,
          channel.is_default ? 1 : 0,
          channel.priority,
          JSON.stringify(channel.config_values),
          channel.remark,
        ]
      );
    }

    conn.release();
    return { success: true, message: 'AI渠道配置表初始化成功' };
  } catch (error) {
    console.error('初始化AI渠道配置表失败:', error);
    return { success: false, message: `初始化失败: ${error instanceof Error ? error.message : '未知错误'}` };
  }
}

// 获取所有渠道配置（仅管理员）
export async function GET(request: NextRequest) {
  try {
    await requireAdmin();
  } catch (error) {
    return handleAuthError(error);
  }

  try {
    const { searchParams } = new URL(request.url);
    const channelType = searchParams.get('channel_type');
    
    const channels = await listAiChannels(channelType || undefined);
    const sanitized = channels.map((ch) => sanitizeChannelForResponse(ch));
    const removed = await loadAgentRemovedIds();
    const present = new Set(channels.map((ch) => ch.channel_code));
    const restorable = DEFAULT_CHANNELS.filter(
      (seed) => removed.includes(seed.channel_code) && !present.has(seed.channel_code)
    ).map((seed) => ({
      channel_code: seed.channel_code,
      channel_name: seed.channel_name,
    }));

    return NextResponse.json({
      success: true,
      data: sanitized,
      restorable,
      providerSchemas: AI_AGENT_PROVIDER_SCHEMAS,
      providers: AI_AGENT_PROVIDER_META,
      schemas: AI_AGENT_PROVIDER_SCHEMAS,
    });
  } catch (error) {
    console.error('获取AI渠道配置失败:', error);
    return NextResponse.json({
      success: true,
      data: DEFAULT_CHANNELS.map((ch) =>
        sanitizeChannelForResponse({ ...ch, provider: 'lakala' })
      ),
      restorable: [],
      providerSchemas: AI_AGENT_PROVIDER_SCHEMAS,
      providers: AI_AGENT_PROVIDER_META,
      schemas: AI_AGENT_PROVIDER_SCHEMAS,
      needsInit: true,
    });
  }
}

// 初始化表（仅管理员）
export async function PUT() {
  try {
    await requireAdmin();
  } catch (error) {
    return handleAuthError(error);
  }

  const result = await initAIChannelTable();
  
  if (result.success) {
    return NextResponse.json({ success: true, message: result.message });
  } else {
    return NextResponse.json({ success: false, message: result.message }, { status: 500 });
  }
}

// 更新渠道配置（仅管理员）
export async function POST(request: NextRequest) {
  try {
    await requireAdmin();
  } catch (error) {
    return handleAuthError(error);
  }

  try {
    const body = await request.json();
    const op = body.op as string | undefined;

    if (op === 'create') {
      const provider = body.provider as AiAgentProvider;
      const channel_type = body.channel_type as string;
      const channel_name = String(body.channel_name || '').trim();
      if (provider !== 'coze' && provider !== 'lakala' && provider !== 'openai_rag' && provider !== 'ox_open') {
        return NextResponse.json({ success: false, message: '无效的提供方' }, { status: 400 });
      }
      if (!channel_name) {
        return NextResponse.json({ success: false, message: '请填写 Agent 名称' }, { status: 400 });
      }
      const config_values = (body.config_values || {}) as Record<string, string | number | boolean>;
      const err = validateAgentConfig(provider, config_values);
      if (err) {
        return NextResponse.json({ success: false, message: err }, { status: 400 });
      }
      await ensureAiChannelProviderColumn();
      await ensureAiChannelAllowedRolesColumn();
      await ensureAiChannelTagColorColumn();
      await ensureAiChannelAvatarColumn();
      const tagColor = isValidAgentTagColorId(body.tag_color)
        ? body.tag_color
        : DEFAULT_AGENT_TAG_COLOR_ID;
      const channel_code = generateAgentChannelCode(provider);
      const rolesRaw = parseAllowedRoles(body.allowed_roles);
      const allowedRolesJson = serializeAllowedRoles(
        rolesRaw ?? [...AI_AGENT_ASSIGNABLE_ROLES]
      );
      const avatarUrl = normalizeAgentAvatarForSave(body.avatar_url);
      const conn = await getMysqlConnection();
      try {
        await conn.execute(
          `INSERT INTO ai_channel_config (channel_code, channel_name, tag_color, avatar_url, channel_type, provider, allowed_roles, is_enabled, is_default, priority, config_values, remark)
           VALUES (?, ?, ?, ?, ?, ?, ?, 0, 0, 10, ?, ?)`,
          [
            channel_code,
            channel_name,
            tagColor,
            avatarUrl || null,
            channel_type || 'home_ai',
            provider,
            allowedRolesJson,
            JSON.stringify(config_values),
            String(body.remark || ''),
          ]
        );
      } finally {
        conn.release();
      }
      return NextResponse.json({ success: true, message: 'Agent 已创建', data: { channel_code } });
    }

    if (op === 'delete') {
      const channel_code = body.channel_code as string;
      if (!channel_code) {
        return NextResponse.json({ success: false, message: '缺少 channel_code' }, { status: 400 });
      }
      const conn = await getMysqlConnection();
      try {
        const [rows] = await conn.execute<RowDataPacket[]>(
          'SELECT is_default FROM ai_channel_config WHERE channel_code = ?',
          [channel_code]
        );
        if (!rows[0]) {
          return NextResponse.json({ success: false, message: 'Agent 不存在' }, { status: 404 });
        }
        // 写墓碑，避免 init 种子再次种回（与连接器 / Skill 一致）
        await markAgentRemoved(channel_code);
        await conn.execute('DELETE FROM ai_channel_config WHERE channel_code = ?', [channel_code]);
      } finally {
        conn.release();
      }
      return NextResponse.json({
        success: true,
        message: '已移除（不会自动种回；系统种子可稍后恢复）',
      });
    }

    if (op === 'restore') {
      const channel_code = String(body.channel_code || '').trim();
      if (!channel_code) {
        return NextResponse.json({ success: false, message: '缺少 channel_code' }, { status: 400 });
      }
      const seed = DEFAULT_CHANNELS.find((row) => row.channel_code === channel_code);
      if (!seed) {
        return NextResponse.json(
          { success: false, message: '该 Agent 不是系统种子，无法从预置恢复' },
          { status: 400 }
        );
      }
      await clearAgentRemoved(channel_code);
      const existing = await getAiChannelByCode(channel_code);
      if (existing) {
        return NextResponse.json({
          success: true,
          message: '已从预置恢复',
          data: sanitizeChannelForResponse(existing),
        });
      }
      const conn = await getMysqlConnection();
      try {
        await conn.execute(
          `INSERT INTO ai_channel_config (channel_code, channel_name, channel_type, provider, is_enabled, is_default, priority, config_values, remark)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
          [
            seed.channel_code,
            seed.channel_name,
            seed.channel_type,
            seed.channel_code === 'lakala_ai' || seed.channel_code.startsWith('lakala_')
              ? 'lakala'
              : 'coze',
            seed.is_enabled ? 1 : 0,
            seed.is_default ? 1 : 0,
            seed.priority,
            JSON.stringify(seed.config_values),
            seed.remark,
          ]
        );
      } finally {
        conn.release();
      }
      const restored = await getAiChannelByCode(channel_code);
      return NextResponse.json({
        success: true,
        message: '已从预置恢复',
        data: restored ? sanitizeChannelForResponse(restored) : null,
      });
    }

    if (op === 'update_meta') {
      const channel_code = body.channel_code as string;
      const channel_name = body.channel_name != null ? String(body.channel_name).trim() : undefined;
      const remark = body.remark != null ? String(body.remark) : undefined;
      if (!channel_code) {
        return NextResponse.json({ success: false, message: '缺少 channel_code' }, { status: 400 });
      }
      await ensureAiChannelAllowedRolesColumn();
      await ensureAiChannelTagColorColumn();
      await ensureAiChannelAvatarColumn();
      const conn = await getMysqlConnection();
      try {
        const parts: string[] = [];
        const vals: (string | number | null)[] = [];
        if (channel_name) {
          parts.push('channel_name = ?');
          vals.push(channel_name.slice(0, 100));
        }
        if (body.tag_color !== undefined) {
          if (!isValidAgentTagColorId(body.tag_color)) {
            return NextResponse.json(
              { success: false, message: '无效的标签配色' },
              { status: 400 }
            );
          }
          parts.push('tag_color = ?');
          vals.push(body.tag_color);
        }
        if (body.avatar_url !== undefined) {
          const avatarUrl = normalizeAgentAvatarForSave(body.avatar_url);
          parts.push('avatar_url = ?');
          vals.push(avatarUrl || null);
        }
        if (remark !== undefined) {
          parts.push('remark = ?');
          vals.push(remark.slice(0, 500));
        }
        if (body.allowed_roles !== undefined) {
          const roles = parseAllowedRoles(body.allowed_roles) as UserRole[] | null;
          if (roles && roles.length === 0) {
            return NextResponse.json(
              { success: false, message: '请至少选择一个可用角色' },
              { status: 400 }
            );
          }
          parts.push('allowed_roles = ?');
          vals.push(serializeAllowedRoles(roles));
        }
        if (parts.length) {
          vals.push(channel_code);
          await conn.execute(
            `UPDATE ai_channel_config SET ${parts.join(', ')} WHERE channel_code = ?`,
            vals
          );
        }
      } finally {
        conn.release();
      }
      return NextResponse.json({ success: true, message: '已更新' });
    }

    const { channel_code, is_enabled, is_default, config_values } = body;

    if (!channel_code) {
      return NextResponse.json({ success: false, message: '渠道编码不能为空' }, { status: 400 });
    }

    const conn = await getMysqlConnection();

    if (is_default) {
      const [rows] = await conn.execute<RowDataPacket[]>(
        'SELECT channel_type FROM ai_channel_config WHERE channel_code = ?',
        [channel_code]
      );
      if (rows.length > 0) {
        await conn.execute('UPDATE ai_channel_config SET is_default = 0 WHERE channel_type = ?', [
          rows[0].channel_type,
        ]);
      }
    }

    const updates: string[] = [];
    const values: (string | number | boolean | null)[] = [];

    if (typeof is_enabled === 'boolean') {
      updates.push('is_enabled = ?');
      values.push(is_enabled ? 1 : 0);
    }
    if (typeof is_default === 'boolean') {
      updates.push('is_default = ?');
      values.push(is_default ? 1 : 0);
    }
    if (config_values) {
      const existing = await getAiChannelByCode(channel_code);
      if (existing) {
        const merged = mergeConfigValuesPreservingSecrets(
          existing.config_values,
          config_values as Record<string, string | number | boolean>
        );
        const configErr = validateAgentConfig(existing.provider, merged);
        if (configErr) {
          conn.release();
          return NextResponse.json({ success: false, message: configErr }, { status: 400 });
        }
        updates.push('config_values = ?');
        values.push(JSON.stringify(merged));
      } else {
        updates.push('config_values = ?');
        values.push(JSON.stringify(config_values));
      }
    }

    if (updates.length > 0) {
      values.push(channel_code);
      await conn.execute(
        `UPDATE ai_channel_config SET ${updates.join(', ')} WHERE channel_code = ?`,
        values
      );
    }

    conn.release();

    return NextResponse.json({ success: true, message: '配置更新成功' });
  } catch (error) {
    console.error('更新AI渠道配置失败:', error);
    return NextResponse.json({ 
      success: false, 
      message: '更新配置失败' 
    }, { status: 500 });
  }
}

// 测试渠道连接（仅管理员）
export async function PATCH(request: NextRequest) {
  try {
    await requireAdmin();
  } catch (error) {
    return handleAuthError(error);
  }

  try {
    const body = await request.json();
    const { channel_code } = body;

    if (!channel_code) {
      return NextResponse.json({ success: false, message: '渠道编码不能为空' }, { status: 400 });
    }

    const row = await getAiChannelByCode(channel_code);
    const provider = row?.provider ?? (channel_code.startsWith('lakala') ? 'lakala' : 'coze');
    const config_values = mergeConfigValuesPreservingSecrets(
      row?.config_values,
      (body.config_values || {}) as Record<string, string | number | boolean>
    );

    if (provider === 'coze') {
      // 测试扣子Bot
      if (!config_values.bot_id || !config_values.access_token) {
        return NextResponse.json({ success: false, message: '请配置Bot ID和Access Token' });
      }
      
      const baseUrl = (config_values.base_url as string) || 'https://api.coze.cn';
      
      try {
        // 创建超时控制器
        const controller = new AbortController();
        const timeoutId = setTimeout(() => controller.abort(), 30000);
        
        const response = await fetch(`${baseUrl}/v3/chat`, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'Authorization': `Bearer ${config_values.access_token}`,
          },
          body: JSON.stringify({
            bot_id: config_values.bot_id,
            user_id: 'test_user',
            stream: false,
            additional_messages: [
              { role: 'user', content: '你好，这是一个测试消息', content_type: 'text' }
            ],
          }),
          signal: controller.signal,
        });
        
        clearTimeout(timeoutId);
        
        if (response.ok) {
          return NextResponse.json({ success: true, message: '扣子Bot连接测试成功' });
        } else {
          const errorData = await response.json();
          return NextResponse.json({ 
            success: false, 
            message: `连接失败: ${errorData.msg || response.statusText}` 
          });
        }
      } catch (error) {
        if (error instanceof Error && error.name === 'AbortError') {
          return NextResponse.json({ success: false, message: '连接超时，请检查网络或API地址' });
        }
        return NextResponse.json({ 
          success: false, 
          message: `连接失败: ${error instanceof Error ? error.message : '网络错误'}` 
        });
      }
    } else if (provider === 'lakala') {
      // 测试拉卡拉AI
      if (!config_values.app_id || !config_values.app_secret) {
        return NextResponse.json({ success: false, message: '请配置App ID和App Secret' });
      }
      
      // 固定的API地址
      const LAKALA_AI_API_URL = 'https://aiagent.lakala.com/api/chat/realtime';
      
      try {
        const headers: Record<string, string> = {
          'Content-Type': 'application/json',
          'X-App-Id': String(config_values.app_id ?? ''),
          'X-App-Secret': String(config_values.app_secret ?? ''),
        };
        if (config_values.bot_id) {
          headers['X-Bot-Id'] = String(config_values.bot_id);
        }
        const response = await fetch(LAKALA_AI_API_URL, {
          method: 'POST',
          headers,
          body: JSON.stringify({ message: '测试连接' }),
        });
        
        if (response.ok) {
          return NextResponse.json({ success: true, message: '拉卡拉AI连接测试成功' });
        } else {
          return NextResponse.json({ 
            success: false, 
            message: `连接失败: ${response.statusText}` 
          });
        }
      } catch (error) {
        return NextResponse.json({ 
          success: false, 
          message: `连接失败: ${error instanceof Error ? error.message : '网络错误'}` 
        });
      }
    } else if (provider === 'openai_rag') {
      try {
        const { pingOpenAiCompatible } = await import('@/lib/rag/openai-compatible');
        const { resolveChatModelFromAgentConfig } = await import(
          '@/lib/ai-model-provider-store'
        );
        const resolved = await resolveChatModelFromAgentConfig(config_values);
        const chat = resolved.answer;
        if (!chat.api_key || !chat.base_url) {
          return NextResponse.json({
            success: false,
            message: '请先在「AI Agent → 模型」配置并启用对话模型，再于 Agent 中引用',
          });
        }
        await pingOpenAiCompatible({
          baseUrl: chat.base_url,
          apiKey: chat.api_key,
          chatModel: chat.chat_model,
        });
        return NextResponse.json({
          success: true,
          message: '对话接口连通成功（会话模型在「会话模型」菜单；向量在「知识与检索」）',
        });
      } catch (error) {
        return NextResponse.json({
          success: false,
          message: `连接失败: ${error instanceof Error ? error.message : '网络错误'}`,
        });
      }
    } else if (provider === 'ox_open') {
      try {
        const {
          parseOxOpenChannelConfig,
          resolveOxOpenBaseUrl,
        } = await import('@/lib/onetap-remote-client');
        const cfg = parseOxOpenChannelConfig(config_values);
        if (!cfg.api_key) {
          return NextResponse.json({
            success: false,
            message: '请填写 oxak_ 开头的 API Key',
          });
        }
        if (!cfg.api_key.startsWith('oxak_')) {
          return NextResponse.json({
            success: false,
            message:
              '请填写 oxak_ 开头的 API Key（若表单仍是脱敏占位，请重新粘贴完整 Key，或刷新后重试测连）',
          });
        }
        const baseUrl = resolveOxOpenBaseUrl(cfg);
        if (!baseUrl) {
          return NextResponse.json({
            success: false,
            message:
              '请填写 OneTap API 根地址（须含挂载前缀，如 https://host/onetap），或设置 OX_AGENT_BASE_URL。测连与真实对话均走 HTTP，不再支持同仓进程内捷径。',
          });
        }
        const { looksMissingAppBasePath } = await import('@/lib/app-base-path');
        const res = await fetch(`${baseUrl}/api/v1/agents`, {
          headers: { Authorization: `Bearer ${cfg.api_key}` },
        });
        if (!res.ok) {
          const t = await res.text().catch(() => '');
          const hint =
            (res.status === 404 || /<!doctype html/i.test(t)) &&
            looksMissingAppBasePath(baseUrl)
              ? '；若 OneTap 挂在 /onetap 下，根地址请写成 https://<host>/onetap（不要只填域名）'
              : '';
          return NextResponse.json({
            success: false,
            message: `OneTap 校验失败（HTTP ${res.status}）：${t.slice(0, 120)}${hint}`,
          });
        }
        const j = (await res.json()) as { data?: unknown[] };
        const n = Array.isArray(j.data) ? j.data.length : 0;
        const baseHint = looksMissingAppBasePath(baseUrl)
          ? '（警告：根地址像缺少 /onetap，对话时也可能 404）'
          : '';
        return NextResponse.json({
          success: true,
          message: `Open API 连通成功，当前 Key 已开通 ${n} 个 OxAgent${baseHint}`,
        });
      } catch (error) {
        return NextResponse.json({
          success: false,
          message: `连接失败: ${error instanceof Error ? error.message : '网络错误'}`,
        });
      }
    }
    
    return NextResponse.json({ success: false, message: '未知的渠道类型' }, { status: 400 });
  } catch (error) {
    console.error('测试连接失败:', error);
    return NextResponse.json({ 
      success: false, 
      message: '测试连接失败' 
    }, { status: 500 });
  }
}
