/**
 * 对话模型提供方配置（system_config.ai_model_providers）
 * 供 OxAgent 等自建链路引用；扣子/拉卡拉不使用。
 */
import { getMysqlConnection } from '@/storage/database/mysql-client';
import type { RowDataPacket } from 'mysql2';
import { listAiChannels } from '@/lib/ai-channel-db';
import { isMaskedSecretPlaceholder, maskSecret } from '@/lib/secret-mask';
import {
  getDefaultModelProviderId,
  parseAllowedModelProviderIds,
  serializeModelProviderIds,
} from '@/lib/ai-model-provider-ids';
import { normalizeOpenAiBaseUrl } from '@/lib/rag/openai-compatible';
import { normalizeModelLogoForSave } from '@/lib/model-logo';
import {
  MODEL_VENDOR_PRESETS,
  guessModelVendorFromBaseUrl,
  normalizeModelVendorId,
  type ModelVendorId,
} from '@/lib/model-vendor-presets';

export {
  getDefaultModelProviderId,
  parseAllowedModelProviderIds,
  serializeModelProviderIds,
} from '@/lib/ai-model-provider-ids';

export {
  MODEL_VENDOR_IDS,
  MODEL_VENDOR_ORDER,
  MODEL_VENDOR_PRESETS,
  guessModelVendorFromBaseUrl,
  isModelVendorId,
  normalizeModelVendorId,
  type ModelVendorId,
  type ModelVendorPreset,
} from '@/lib/model-vendor-presets';

const CONFIG_KEY = 'ai_model_providers';

/** 会话模型菜单不应配置 embedding；用于列表过滤与保存校验 */
export function looksLikeEmbeddingModel(modelName: string): boolean {
  const m = String(modelName || '').trim().toLowerCase();
  if (!m) return false;
  return (
    /embedding/.test(m) ||
    /^text-embed/.test(m) ||
    /\/embed\b/.test(m) ||
    /\bembed[-_]/.test(m)
  );
}

export type AiModelProvider = {
  id: string;
  name: string;
  vendor: ModelVendorId;
  api_key: string;
  base_url: string;
  chat_model: string;
  /** 自定义 Logo；空则展示厂商默认标 */
  logo_url: string;
  enabled: boolean;
  remark: string;
  created_at: string;
  updated_at: string;
};

export type AiModelProviderPublic = Omit<AiModelProvider, 'api_key'> & {
  api_key: string;
  has_api_key: boolean;
};

type StoredShape = { providers?: Record<string, unknown> };

let tableReady: Promise<void> | null = null;

async function ensureSystemConfigTable(): Promise<void> {
  if (tableReady) {
    await tableReady;
    return;
  }
  tableReady = (async () => {
    const conn = await getMysqlConnection();
    try {
      await conn.execute(`
        CREATE TABLE IF NOT EXISTS system_config (
          id INT AUTO_INCREMENT PRIMARY KEY,
          config_key VARCHAR(100) NOT NULL UNIQUE,
          config_value TEXT,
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
  })().catch((err) => {
    tableReady = null;
    throw err;
  });
  await tableReady;
}

function trimUrl(raw: string): string {
  const s = String(raw || '').trim();
  if (!s) return '';
  try {
    return normalizeOpenAiBaseUrl(s);
  } catch {
    // 保存时先做轻量修正；完整校验在连通测试
    return s.replace(/^(https?):\/(?!\/)/i, '$1://').replace(/\/+$/, '');
  }
}

function normalizeVendor(raw: unknown): ModelVendorId {
  return normalizeModelVendorId(raw);
}

function normalizeProvider(raw: unknown, fallbackId?: string): AiModelProvider | null {
  if (!raw || typeof raw !== 'object') return null;
  const o = raw as Record<string, unknown>;
  const id = String(o.id || fallbackId || '').trim();
  if (!id) return null;
  const now = new Date().toISOString();
  const vendor = normalizeVendor(o.vendor);
  const preset = MODEL_VENDOR_PRESETS[vendor];
  return {
    id,
    name: String(o.name || preset.label || id).trim().slice(0, 64) || id,
    vendor,
    api_key: String(o.api_key || '').trim(),
    base_url: trimUrl(String(o.base_url || preset.base_url || '')),
    chat_model: String(o.chat_model || preset.chat_model || '').trim(),
    logo_url: normalizeModelLogoForSave(String(o.logo_url || '')),
    enabled: o.enabled !== false,
    remark: String(o.remark || '').trim().slice(0, 200),
    created_at: String(o.created_at || now),
    updated_at: String(o.updated_at || now),
  };
}

function seedTemplates(): Record<string, AiModelProvider> {
  const now = new Date().toISOString();
  const make = (
    id: string,
    vendor: ModelVendorId,
    name: string
  ): AiModelProvider => {
    const p = MODEL_VENDOR_PRESETS[vendor];
    return {
      id,
      name,
      vendor,
      api_key: '',
      base_url: p.base_url,
      chat_model: p.chat_model,
      logo_url: '',
      enabled: true,
      remark: '',
      created_at: now,
      updated_at: now,
    };
  };
  return {
    deepseek: make('deepseek', 'deepseek', 'DeepSeek'),
    qwen: make('qwen', 'qwen', '通义千问'),
  };
}

async function readRawMap(): Promise<Record<string, AiModelProvider>> {
  await ensureSystemConfigTable();
  const conn = await getMysqlConnection();
  try {
    const [rows] = await conn.execute<RowDataPacket[]>(
      'SELECT config_value FROM system_config WHERE config_key = ? LIMIT 1',
      [CONFIG_KEY]
    );
    if (!rows[0]?.config_value) return {};
    let parsed: unknown;
    try {
      parsed = JSON.parse(String(rows[0].config_value));
    } catch {
      return {};
    }
    const shape = parsed as StoredShape;
    const src =
      shape?.providers && typeof shape.providers === 'object'
        ? shape.providers
        : (parsed as Record<string, unknown>);
    const map: Record<string, AiModelProvider> = {};
    for (const [k, v] of Object.entries(src || {})) {
      const n = normalizeProvider(v, k);
      if (n) map[n.id] = n;
    }
    return map;
  } finally {
    conn.release();
  }
}

async function writeRawMap(map: Record<string, AiModelProvider>): Promise<void> {
  await ensureSystemConfigTable();
  const conn = await getMysqlConnection();
  try {
    await conn.execute(
      `INSERT INTO system_config (config_key, config_value, config_type, description, is_encrypted)
       VALUES (?, ?, 'json', ?, 1)
       ON DUPLICATE KEY UPDATE config_value = VALUES(config_value), updated_at = CURRENT_TIMESTAMP`,
      [
        CONFIG_KEY,
        JSON.stringify({ providers: map }),
        '对话模型提供方（OxAgent 引用）',
      ]
    );
  } finally {
    conn.release();
  }
}

/**
 * 从已有 OxAgent 内联凭证迁移一条模型配置（仅当目标 id 尚无有效 key 时写入）
 */
async function migrateFromOxAgents(
  map: Record<string, AiModelProvider>
): Promise<Record<string, AiModelProvider>> {
  try {
    const channels = await listAiChannels('home_ai');
    const ox = channels.find(
      (c) =>
        c.provider === 'openai_rag' &&
        String(c.config_values?.api_key || '').trim()
    );
    if (!ox) return map;

    const apiKey = String(ox.config_values.api_key || '').trim();
    const baseUrl = trimUrl(String(ox.config_values.base_url || ''));
    const chatModel = String(ox.config_values.chat_model || '').trim();
    if (!apiKey) return map;

    const linkedId = String(ox.config_values.model_provider_id || '').trim();
    if (linkedId && map[linkedId]?.api_key) return map;

    // 已有同 base_url 的启用项则跳过创建
    const existing = Object.values(map).find(
      (p) => p.api_key && trimUrl(p.base_url) === baseUrl
    );
    if (existing) return map;

    const vendor: ModelVendorId = guessModelVendorFromBaseUrl(baseUrl);
    const id =
      linkedId ||
      (vendor !== 'custom' && map[vendor] && !map[vendor].api_key ? vendor : '') ||
      `migrated-${ox.channel_code}`.slice(0, 64);
    const now = new Date().toISOString();
    if (!map[id]?.api_key) {
      const preset = MODEL_VENDOR_PRESETS[vendor];
      map[id] = {
        id,
        name: map[id]?.name || (vendor === 'custom' ? `${ox.channel_name} 对话模型` : preset.label),
        vendor,
        api_key: apiKey,
        base_url: baseUrl || map[id]?.base_url || preset.base_url,
        chat_model: chatModel || map[id]?.chat_model || preset.chat_model,
        logo_url: map[id]?.logo_url || '',
        enabled: true,
        remark: map[id]?.remark || '由 OxAgent 历史连接参数自动迁移',
        created_at: map[id]?.created_at || now,
        updated_at: now,
      };
    }
    return map;
  } catch {
    return map;
  }
}

async function ensureSeeded(): Promise<Record<string, AiModelProvider>> {
  let map = await readRawMap();
  let dirty = false;
  if (Object.keys(map).length === 0) {
    map = seedTemplates();
    dirty = true;
  }
  const before = JSON.stringify(map);
  map = await migrateFromOxAgents(map);
  if (JSON.stringify(map) !== before) dirty = true;
  if (dirty) await writeRawMap(map);
  return map;
}

export async function listModelProviders(): Promise<AiModelProvider[]> {
  const map = await ensureSeeded();
  return Object.values(map).sort((a, b) => a.name.localeCompare(b.name, 'zh-CN'));
}

export async function listEnabledModelProviders(): Promise<AiModelProvider[]> {
  return (await listModelProviders()).filter((p) => p.enabled);
}

export async function getModelProvider(
  id: string
): Promise<AiModelProvider | null> {
  const map = await ensureSeeded();
  return map[id] || null;
}

export async function saveModelProvider(
  input: Partial<AiModelProvider> & { id: string; name: string }
): Promise<AiModelProvider> {
  const map = await ensureSeeded();
  const existing = map[input.id];
  const now = new Date().toISOString();
  const vendor = normalizeVendor(input.vendor ?? existing?.vendor ?? 'custom');
  const preset = MODEL_VENDOR_PRESETS[vendor];

  let apiKey = existing?.api_key || '';
  if (input.api_key !== undefined) {
    if (!isMaskedSecretPlaceholder(input.api_key) && String(input.api_key).trim()) {
      apiKey = String(input.api_key).trim();
    }
  }

  const next: AiModelProvider = {
    id: input.id.trim().slice(0, 64),
    name: String(input.name || existing?.name || input.id)
      .trim()
      .slice(0, 64),
    vendor,
    api_key: apiKey,
    base_url: trimUrl(
      input.base_url !== undefined
        ? String(input.base_url)
        : existing?.base_url || preset.base_url
    ),
    chat_model: String(
      input.chat_model !== undefined
        ? input.chat_model
        : existing?.chat_model || preset.chat_model
    ).trim(),
    logo_url: normalizeModelLogoForSave(
      input.logo_url !== undefined ? input.logo_url : existing?.logo_url || ''
    ),
    enabled: input.enabled !== undefined ? Boolean(input.enabled) : existing?.enabled !== false,
    remark: String(
      input.remark !== undefined ? input.remark : existing?.remark || ''
    )
      .trim()
      .slice(0, 200),
    created_at: existing?.created_at || now,
    updated_at: now,
  };

  if (!next.base_url) {
    throw new Error('请填写 API 地址');
  }
  if (!next.chat_model) {
    throw new Error('请填写对话模型名');
  }

  map[next.id] = next;
  await writeRawMap(map);
  return next;
}

export async function listAgentsReferencingModelProvider(
  modelId: string
): Promise<Array<{ channel_code: string; channel_name: string }>> {
  const id = String(modelId || '').trim();
  if (!id) return [];
  const channels = await listAiChannels('home_ai');
  const out: Array<{ channel_code: string; channel_name: string }> = [];
  for (const ch of channels) {
    if (ch.provider !== 'openai_rag') continue;
    const ids = parseAllowedModelProviderIds(ch.config_values);
    if (!ids.includes(id)) continue;
    out.push({
      channel_code: ch.channel_code,
      channel_name: ch.channel_name || ch.channel_code,
    });
  }
  return out;
}

export async function deleteModelProvider(id: string): Promise<boolean> {
  const map = await ensureSeeded();
  if (!map[id]) return false;
  const refs = await listAgentsReferencingModelProvider(id);
  if (refs.length > 0) {
    const names = refs.map((r) => r.channel_name).join('、');
    throw new Error(
      `会话模型正被 Agent 选用，无法删除：${names}。请先在「Agent」中取消选用后再删。`
    );
  }
  delete map[id];
  await writeRawMap(map);
  return true;
}

export function toPublicModelProvider(p: AiModelProvider): AiModelProviderPublic {
  return {
    ...p,
    api_key: p.api_key ? maskSecret(p.api_key) || '******' : '',
    has_api_key: Boolean(p.api_key),
  };
}

export type ResolvedChatEndpoint = {
  api_key: string;
  base_url: string;
  chat_model: string;
};

async function loadEndpointById(id: string): Promise<ResolvedChatEndpoint | null> {
  const p = await getModelProvider(id);
  if (!p?.enabled || !p.api_key || !p.base_url || !p.chat_model) return null;
  return {
    api_key: p.api_key,
    base_url: p.base_url,
    chat_model: p.chat_model,
  };
}

/**
 * 解析 OxAgent 对话连接：
 * - pipeline：始终用默认模型（改写/重排）
 * - answer：可用会话覆盖（须在白名单内）
 */
export async function resolveChatModelFromAgentConfig(
  configValues: Record<string, string | number | boolean> | null | undefined,
  options?: { answerModelProviderId?: string | null }
): Promise<{
  answer: ResolvedChatEndpoint;
  pipeline: ResolvedChatEndpoint;
  defaultModelProviderId: string;
  allowedModelProviderIds: string[];
}> {
  const cfg = configValues || {};
  const allowed = parseAllowedModelProviderIds(cfg);
  const defaultId = getDefaultModelProviderId(cfg);
  const legacy: ResolvedChatEndpoint = {
    api_key: String(cfg.api_key || '').trim(),
    base_url: trimUrl(String(cfg.base_url || '')) || 'https://api.deepseek.com/v1',
    chat_model: String(cfg.chat_model || 'deepseek-chat').trim(),
  };

  let pipeline: ResolvedChatEndpoint | null = null;
  if (defaultId) {
    pipeline = await loadEndpointById(defaultId);
  }
  if (!pipeline && legacy.api_key && legacy.base_url && legacy.chat_model) {
    pipeline = legacy;
  }
  if (!pipeline) {
    if (defaultId) {
      const p = await getModelProvider(defaultId);
      if (p && !p.enabled) {
        throw new Error(`默认模型「${p.name}」已停用，请在「AI Agent → 模型」中启用或更换`);
      }
      if (p) {
        throw new Error(`默认模型「${p.name}」配置不完整，请补全 API Key / 地址 / 模型名`);
      }
      throw new Error(`未找到默认模型「${defaultId}」，请在「AI Agent → 模型」中配置`);
    }
    throw new Error('请先在 Agent 中选择默认对话模型');
  }

  const overrideRaw = String(options?.answerModelProviderId || '').trim();
  let answer = pipeline;
  if (overrideRaw && overrideRaw !== defaultId) {
    const allow =
      allowed.length === 0
        ? true
        : allowed.includes(overrideRaw);
    if (!allow) {
      throw new Error('所选模型不在当前 Agent 允许列表中');
    }
    const ov = await loadEndpointById(overrideRaw);
    if (!ov) {
      throw new Error('所选会话模型不可用或未启用');
    }
    answer = ov;
  }

  return {
    answer,
    pipeline,
    defaultModelProviderId: defaultId,
    allowedModelProviderIds: allowed.length ? allowed : defaultId ? [defaultId] : [],
  };
}
