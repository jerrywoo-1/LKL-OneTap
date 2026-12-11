/**
 * 运营侧连接器目录。系统种子 + 支付中台场景扩展；运营可改上架、端点与文案。
 */
import type { ResultSetHeader, RowDataPacket } from 'mysql2';
import { getMysqlConnection } from '@/storage/database/mysql-client';
import {
  normalizeConnectorLogoForSave,
  readConnectorLogoUrl,
} from '@/lib/connectors/logo';
import { normalizeRemoteMcpUrl } from '@/lib/connectors/mcp-http';
import {
  CONNECTOR_KEY_APPLY_URLS,
  CONNECTOR_SEED_CATEGORIES,
  CONNECTOR_SEED_PROVIDERS,
  MOSS_TOOLS,
  QICHACHA_MCP_URL,
  SHUIDI_MCP_URL,
  TEXTIN_MCP_URL,
  TIANYANCHA_MCP_URL,
  UNIONPAY_MCP_MARKET_URL,
  YEEPAY_YOP_TOOLS,
  normalizeConnectorCategory,
  normalizeConnectorProvider,
  type ConnectorAdapter,
  type ConnectorAuthField,
  type ConnectorCapability,
  type ConnectorCatalogRecord,
  type ConnectorKind,
  type StdioTransportConfig,
  isConnectorAdapter,
  isConnectorId,
} from '@/lib/connectors/types';

type CatalogRow = RowDataPacket & {
  id: string;
  name: string;
  summary: string;
  kind: string;
  adapter: string;
  transport_label: string;
  logo_url: string | null;
  endpoint_url: string | null;
  key_apply_url: string | null;
  category: string | null;
  provider: string | null;
  stdio_json: string | null;
  auth_fields_json: string;
  default_capabilities_json: string | null;
  is_system: number;
  is_published: number;
  sort_order: number;
  updated_at: Date | string | null;
};

let ensurePromise: Promise<void> | null = null;

/** 运营已移除的连接器 id；seed 不再种回（含系统预置） */
const CONNECTOR_REMOVED_CONFIG_KEY = 'ox_connector_catalog_removed';

async function ensureSystemConfigTableForRemoved(): Promise<void> {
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

async function loadConnectorRemovedIds(): Promise<string[]> {
  await ensureSystemConfigTableForRemoved();
  const conn = await getMysqlConnection();
  try {
    const [rows] = await conn.execute<RowDataPacket[]>(
      'SELECT config_value FROM system_config WHERE config_key = ? LIMIT 1',
      [CONNECTOR_REMOVED_CONFIG_KEY]
    );
    const raw = rows?.[0]?.config_value;
    if (!raw) return [];
    try {
      const parsed = JSON.parse(String(raw)) as { ids?: unknown };
      if (!Array.isArray(parsed?.ids)) return [];
      return parsed.ids
        .map((id) => String(id || '').trim())
        .filter((id) => Boolean(id) && isConnectorId(id));
    } catch {
      return [];
    }
  } finally {
    conn.release();
  }
}

async function saveConnectorRemovedIds(ids: string[]): Promise<void> {
  await ensureSystemConfigTableForRemoved();
  const unique = [...new Set(ids.map((id) => id.trim()).filter(Boolean))];
  const conn = await getMysqlConnection();
  try {
    await conn.execute(
      `INSERT INTO system_config (config_key, config_value, config_type, description, is_encrypted)
       VALUES (?, ?, 'json', ?, 0)
       ON DUPLICATE KEY UPDATE config_value = VALUES(config_value), updated_at = CURRENT_TIMESTAMP`,
      [
        CONNECTOR_REMOVED_CONFIG_KEY,
        JSON.stringify({ ids: unique }),
        '已移除的连接器目录 id（含系统预置墓碑）',
      ]
    );
  } finally {
    conn.release();
  }
}

async function markConnectorRemoved(id: string): Promise<void> {
  const ids = await loadConnectorRemovedIds();
  if (ids.includes(id)) return;
  await saveConnectorRemovedIds([...ids, id]);
}

async function clearConnectorRemoved(id: string): Promise<void> {
  const ids = await loadConnectorRemovedIds();
  if (!ids.includes(id)) return;
  await saveConnectorRemovedIds(ids.filter((x) => x !== id));
}


const SHUIDI_AUTH: ConnectorAuthField[] = [
  {
    key: 'api_key',
    label: 'API Key',
    input: 'password',
    secret: true,
    required: true,
    inject: 'bearer',
    placeholder: '粘贴提供方 API Key',
  },
];

const BEARER_AUTH: ConnectorAuthField[] = [
  {
    key: 'api_key',
    label: 'API Key / Token',
    input: 'password',
    secret: true,
    required: true,
    inject: 'bearer',
    placeholder: 'Bearer Token 或开放平台 API Key',
  },
];

/**
 * 天眼查官方兼容配置：Authorization 头直接放 API Key（不加 Bearer 前缀）。
 * 见 https://www.tianyancha.com/ai/guide.md 「API Key MCP」
 */
const TIANYANCHA_AUTH: ConnectorAuthField[] = [
  {
    key: 'api_key',
    label: 'API Key',
    input: 'password',
    secret: true,
    required: true,
    inject: 'header',
    headerName: 'Authorization',
    placeholder: '天眼 AI 控制台 API Key（原样填入，不要加 Bearer）',
  },
];

/** 合合 TextIn：官方自定义 Header 鉴权 */
const TEXTIN_AUTH: ConnectorAuthField[] = [
  {
    key: 'app_id',
    label: 'APP_ID',
    input: 'text',
    secret: false,
    required: true,
    inject: 'header',
    headerName: 'x-ti-app-id',
    placeholder: '合合开放平台 APP_ID',
  },
  {
    key: 'secret_code',
    label: 'APP_SECRET',
    input: 'password',
    secret: true,
    required: true,
    inject: 'header',
    headerName: 'x-ti-secret-code',
    placeholder: '合合开放平台 APP_SECRET',
  },
];

const ALIPAY_AUTH: ConnectorAuthField[] = [
  {
    key: 'api_key',
    label: '受限密钥 / 访问令牌',
    input: 'password',
    secret: true,
    required: true,
    inject: 'bearer',
    placeholder: '支付宝 MCP 场景密钥或代理 Token',
  },
  {
    key: 'app_id',
    label: 'AppID（可选备注）',
    input: 'text',
    secret: false,
    required: false,
    inject: 'none',
    placeholder: '2014…',
  },
];

const MOSS_AUTH: ConnectorAuthField[] = [
  {
    key: 'business_channel_id',
    label: '渠道号',
    input: 'text',
    required: true,
    placeholder: 'BUSINESS_CHANNEL_ID',
  },
  {
    key: 'env_str',
    label: '环境',
    input: 'select',
    required: true,
    options: ['sit', 'prod'],
  },
  {
    key: 'mer_pri_key',
    label: '商户私钥',
    input: 'textarea',
    secret: true,
    required: true,
    placeholder: 'MER_PRI_KEY',
  },
];

const MOSS_STDIO: StdioTransportConfig = {
  command: 'uvx',
  args: ['moss_mcp_server'],
  env_map: {
    ENV_STR: 'env_str',
    BUSINESS_CHANNEL_ID: 'business_channel_id',
    MER_PRI_KEY: 'mer_pri_key',
  },
};

/** 易宝 YOP 官方 MCP：本地 stdio，无需商户密钥即可查文档/生成密钥 */
const YEEPAY_YOP_STDIO: StdioTransportConfig = {
  command: 'uvx',
  args: ['yop-mcp'],
  env_map: {},
};

type SeedRow = {
  id: string;
  name: string;
  summary: string;
  kind: ConnectorKind;
  adapter: ConnectorAdapter;
  transport_label: string;
  endpoint_url: string | null;
  key_apply_url: string | null;
  category: string | null;
  provider: string | null;
  stdio: StdioTransportConfig | null;
  auth_fields: ConnectorAuthField[];
  default_capabilities: ConnectorCapability[];
  is_system: boolean;
  is_published: boolean;
  sort_order: number;
};

function keyApplyOf(id: string): string | null {
  return CONNECTOR_KEY_APPLY_URLS[id] || null;
}

function categoryOf(id: string): string | null {
  return normalizeConnectorCategory(CONNECTOR_SEED_CATEGORIES[id]);
}

function seedInsertParams(
  seed: SeedRow
): Array<string | number | null> {
  return [
    seed.id,
    seed.name,
    seed.summary,
    seed.kind,
    seed.adapter,
    seed.transport_label,
    seed.endpoint_url,
    seed.key_apply_url,
    seed.category,
    seed.provider,
    seed.stdio ? JSON.stringify(seed.stdio) : null,
    JSON.stringify(seed.auth_fields),
    seed.default_capabilities.length
      ? JSON.stringify(seed.default_capabilities)
      : null,
    seed.is_system ? 1 : 0,
    seed.is_published ? 1 : 0,
    seed.sort_order,
  ];
}

function providerOf(id: string): string | null {
  return normalizeConnectorProvider(CONNECTOR_SEED_PROVIDERS[id]);
}

/** 仅允许 http(s) 外链；非法清空 */
export function normalizeKeyApplyUrl(raw: string | null | undefined): string | null {
  const trimmed = String(raw || '').trim().slice(0, 512);
  if (!trimmed) return null;
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return null;
    return trimmed;
  } catch {
    return null;
  }
}

const SEEDS: SeedRow[] = [
  {
    id: 'lakala-open',
    name: '拉卡拉开放平台',
    summary:
      '统一执行面。Skill 只声明本连接器；测试/生产在连接器详情用环境切换维护凭证，对话按用户意图选网关。',
    kind: 'action',
    adapter: 'lakala_credentials',
    transport_label: '签名网关',
    endpoint_url: null,
    key_apply_url: null,
    category: categoryOf('lakala-open'),
    provider: providerOf('lakala-open'),
    stdio: null,
    auth_fields: [],
    default_capabilities: [],
    is_system: true,
    is_published: true,
    sort_order: 10,
  },
  {
    id: 'lakala-open-test',
    name: '拉卡拉开放平台（测试·已弃用）',
    summary: '已并回统一连接器 lakala-open。请到「拉卡拉开放平台」用环境切换维护测试凭证。',
    kind: 'action',
    adapter: 'lakala_credentials',
    transport_label: '签名网关 · 测试（弃用）',
    endpoint_url: null,
    key_apply_url: null,
    category: categoryOf('lakala-open-test'),
    provider: providerOf('lakala-open-test'),
    stdio: null,
    auth_fields: [],
    default_capabilities: [],
    is_system: true,
    is_published: false,
    sort_order: 11,
  },
  {
    id: 'lakala-open-prod',
    name: '拉卡拉开放平台（生产·已弃用）',
    summary: '已并回统一连接器 lakala-open。请到「拉卡拉开放平台」用环境切换维护生产凭证。',
    kind: 'action',
    adapter: 'lakala_credentials',
    transport_label: '签名网关 · 生产（弃用）',
    endpoint_url: null,
    key_apply_url: null,
    category: categoryOf('lakala-open-prod'),
    provider: providerOf('lakala-open-prod'),
    stdio: null,
    auth_fields: [],
    default_capabilities: [],
    is_system: true,
    is_published: false,
    sort_order: 12,
  },
  {
    id: 'shuidi',
    name: '水滴征信',
    summary:
      '查询企业信息。在水滴控制台创建 API Key，粘贴到这里。工具列表在连通时向对方 MCP 获取。',
    kind: 'query',
    adapter: 'remote_mcp',
    transport_label: '远程 MCP',
    endpoint_url: SHUIDI_MCP_URL,
    key_apply_url: keyApplyOf('shuidi'),
    category: categoryOf('shuidi'),
    provider: providerOf('shuidi'),
    stdio: null,
    auth_fields: SHUIDI_AUTH,
    default_capabilities: [],
    is_system: true,
    is_published: true,
    sort_order: 20,
  },
  {
    id: 'moss',
    name: '拉卡拉 MOSS',
    summary:
      '四方收银台。渠道号和商户私钥在 MOSS 平台申请，由 OneTap 注入本机 moss_mcp_server，不进对话。',
    kind: 'action',
    adapter: 'stdio_mcp',
    transport_label: '本机 MCP',
    endpoint_url: null,
    key_apply_url: null,
    category: categoryOf('moss'),
    provider: providerOf('moss'),
    stdio: MOSS_STDIO,
    auth_fields: MOSS_AUTH,
    default_capabilities: MOSS_TOOLS,
    is_system: true,
    is_published: true,
    sort_order: 30,
  },
  {
    id: 'tianyancha',
    name: '天眼查',
    summary:
      '企业工商、司法、股权与受益人等数据（远程 MCP）。API Key 在天眼 AI 控制台申请；端点须为 https://mcp.tianyancha.com/mcp，Authorization 头填原始 Key（不加 Bearer）。',
    kind: 'query',
    adapter: 'remote_mcp',
    transport_label: '远程 MCP',
    endpoint_url: TIANYANCHA_MCP_URL,
    key_apply_url: keyApplyOf('tianyancha'),
    category: categoryOf('tianyancha'),
    provider: providerOf('tianyancha'),
    stdio: null,
    auth_fields: TIANYANCHA_AUTH,
    default_capabilities: [],
    is_system: true,
    is_published: true,
    sort_order: 40,
  },
  {
    id: 'qichacha',
    name: '企查查',
    summary:
      '企业尽调与风险扫描（远程 MCP）。API Key 在企查查智能体平台申请；若默认端点不可用请运营在目录中改写。',
    kind: 'query',
    adapter: 'remote_mcp',
    transport_label: '远程 MCP',
    endpoint_url: QICHACHA_MCP_URL,
    key_apply_url: keyApplyOf('qichacha'),
    category: categoryOf('qichacha'),
    provider: providerOf('qichacha'),
    stdio: null,
    auth_fields: BEARER_AUTH,
    default_capabilities: [],
    is_system: true,
    is_published: true,
    sort_order: 50,
  },
  {
    id: 'textin',
    name: '合合 TextIn',
    summary:
      '证照 / 票据 / 合同等文档结构化（官方远程 MCP）。鉴权使用 x-ti-app-id / x-ti-secret-code；端点默认为 /xparse-mcp，可运营覆写。',
    kind: 'query',
    adapter: 'remote_mcp',
    transport_label: '远程 MCP',
    endpoint_url: TEXTIN_MCP_URL,
    key_apply_url: keyApplyOf('textin'),
    category: categoryOf('textin'),
    provider: providerOf('textin'),
    stdio: null,
    auth_fields: TEXTIN_AUTH,
    default_capabilities: [],
    is_system: true,
    is_published: true,
    sort_order: 60,
  },
  {
    id: 'alipay-pay',
    name: '支付宝支付 MCP',
    summary:
      '对话内下单 / 查单 / 退款演示通道。官方多为 stdio；此处按远程 MCP 占位，运营填入可用 HTTP 端点与受限密钥后再连通。',
    kind: 'action',
    adapter: 'remote_mcp',
    transport_label: '远程 MCP',
    endpoint_url: null,
    key_apply_url: keyApplyOf('alipay-pay'),
    category: categoryOf('alipay-pay'),
    provider: providerOf('alipay-pay'),
    stdio: null,
    auth_fields: ALIPAY_AUTH,
    default_capabilities: [],
    is_system: true,
    is_published: true,
    sort_order: 70,
  },
  {
    id: 'unionpay-pay',
    name: '银联支付 MCP',
    summary:
      '银联签约 / 扫码等支付工具（MCP 集市）。默认指向银联 MCP 集市入口，运营可改为具体支付服务 URL。',
    kind: 'action',
    adapter: 'remote_mcp',
    transport_label: '远程 MCP',
    endpoint_url: UNIONPAY_MCP_MARKET_URL,
    key_apply_url: keyApplyOf('unionpay-pay'),
    category: categoryOf('unionpay-pay'),
    provider: providerOf('unionpay-pay'),
    stdio: null,
    auth_fields: BEARER_AUTH,
    default_capabilities: [],
    is_system: true,
    is_published: true,
    sort_order: 80,
  },
  {
    id: 'unionpay-risk',
    name: '银联商户风控',
    summary:
      '入网综合评估 / 产业风控标签。端点默认走银联 MCP 集市；若仅有机构 API，请运营改为自封装 MCP 地址。',
    kind: 'query',
    adapter: 'remote_mcp',
    transport_label: '远程 MCP',
    endpoint_url: UNIONPAY_MCP_MARKET_URL,
    key_apply_url: keyApplyOf('unionpay-risk'),
    category: categoryOf('unionpay-risk'),
    provider: providerOf('unionpay-risk'),
    stdio: null,
    auth_fields: BEARER_AUTH,
    default_capabilities: [],
    is_system: true,
    is_published: true,
    sort_order: 90,
  },
  {
    id: 'yeepay-yop',
    name: '易宝 YOP MCP',
    summary:
      '易宝开放平台官方开发者 MCP（stdio：uvx yop-mcp）。用于查产品/API 文档、生成密钥与证书，不是收单交易通道。服务端需已安装 uv；对话技能侧提供对接指引。',
    kind: 'query',
    adapter: 'stdio_mcp',
    transport_label: '本机 MCP',
    endpoint_url: null,
    key_apply_url: keyApplyOf('yeepay-yop'),
    category: categoryOf('yeepay-yop'),
    provider: providerOf('yeepay-yop'),
    stdio: YEEPAY_YOP_STDIO,
    auth_fields: [],
    default_capabilities: YEEPAY_YOP_TOOLS,
    is_system: true,
    is_published: true,
    sort_order: 100,
  },
];

function parseAuthInject(
  raw: unknown
): ConnectorAuthField['inject'] | undefined {
  if (raw === 'bearer' || raw === 'header' || raw === 'none') return raw;
  return undefined;
}

function parseAuthFields(raw: string | null | undefined): ConnectorAuthField[] {
  if (!raw) return [];
  try {
    const value = JSON.parse(raw) as ConnectorAuthField[];
    if (!Array.isArray(value)) return [];
    const fields: ConnectorAuthField[] = [];
    for (const item of value) {
      const key = String(item?.key || '').trim();
      if (!key) continue;
      const input: ConnectorAuthField['input'] =
        item?.input === 'password' ||
        item?.input === 'textarea' ||
        item?.input === 'select'
          ? item.input
          : 'text';
      const inject = parseAuthInject(item?.inject);
      const headerName =
        typeof item?.headerName === 'string'
          ? item.headerName.trim().slice(0, 128)
          : undefined;
      fields.push({
        key,
        label: String(item?.label || '').trim() || key,
        input,
        secret: Boolean(item?.secret),
        required: item?.required !== false,
        options: Array.isArray(item?.options)
          ? item.options.map((opt) => String(opt))
          : undefined,
        placeholder:
          typeof item?.placeholder === 'string' ? item.placeholder : undefined,
        inject,
        headerName: headerName || undefined,
      });
    }
    return fields;
  } catch {
    return [];
  }
}

function parseCapabilities(raw: string | null | undefined): ConnectorCapability[] {
  if (!raw) return [];
  try {
    const value = JSON.parse(raw) as ConnectorCapability[];
    if (!Array.isArray(value)) return [];
    return value
      .map((item) => ({
        name: String(item?.name || '').trim(),
        description: String(item?.description || '').trim(),
      }))
      .filter((item) => item.name);
  } catch {
    return [];
  }
}

function parseStdio(raw: string | null | undefined): StdioTransportConfig | null {
  if (!raw) return null;
  try {
    const value = JSON.parse(raw) as StdioTransportConfig;
    if (!value?.command || !Array.isArray(value.args)) return null;
    return {
      command: String(value.command),
      args: value.args.map((item) => String(item)),
      env_map:
        value.env_map && typeof value.env_map === 'object'
          ? Object.fromEntries(
              Object.entries(value.env_map).map(([key, field]) => [
                String(key),
                String(field),
              ])
            )
          : {},
    };
  } catch {
    return null;
  }
}

function mapRow(row: CatalogRow): ConnectorCatalogRecord {
  const adapter = isConnectorAdapter(row.adapter) ? row.adapter : 'remote_mcp';
  const logoUrl = readConnectorLogoUrl(row.logo_url);
  return {
    id: row.id,
    name: row.name,
    summary: row.summary || '',
    kind: row.kind === 'query' ? 'query' : 'action',
    adapter,
    transportLabel: row.transport_label || '',
    logoUrl: logoUrl || null,
    endpointUrl: row.endpoint_url ? String(row.endpoint_url) : null,
    keyApplyUrl:
      normalizeKeyApplyUrl(row.key_apply_url) ||
      keyApplyOf(String(row.id)) ||
      null,
    category: normalizeConnectorCategory(row.category),
    provider: normalizeConnectorProvider(row.provider),
    stdio: parseStdio(row.stdio_json),
    authFields: parseAuthFields(row.auth_fields_json),
    defaultCapabilities: parseCapabilities(row.default_capabilities_json),
    isSystem: Boolean(row.is_system),
    isPublished: Boolean(row.is_published),
    sortOrder: Number(row.sort_order) || 0,
    updatedAt: row.updated_at ? new Date(row.updated_at).toISOString() : null,
  };
}

/** 存量系统连接器：空 Key 入口回填种子默认（不覆盖运营已改；分类不回填，避免运营清空后又被种子写回） */
async function syncSeedKeyApplyUrls(
  conn: Awaited<ReturnType<typeof getMysqlConnection>>
): Promise<void> {
  for (const seed of SEEDS) {
    if (seed.key_apply_url) {
      await conn.execute(
        `UPDATE ox_connector_catalog
         SET key_apply_url = ?
         WHERE id = ? AND (key_apply_url IS NULL OR key_apply_url = '')`,
        [seed.key_apply_url, seed.id]
      );
    }
  }
}

/** 存量：空提供商回填种子默认（不覆盖运营已改） */
async function syncSeedProviders(
  conn: Awaited<ReturnType<typeof getMysqlConnection>>
): Promise<void> {
  for (const seed of SEEDS) {
    if (seed.provider) {
      await conn.execute(
        `UPDATE ox_connector_catalog
         SET provider = ?
         WHERE id = ? AND (provider IS NULL OR provider = '')`,
        [seed.provider, seed.id]
      );
    }
  }
}

/** 拉卡拉开放平台：上架统一 id；下架历史 test/prod 拆分 */
async function syncLakalaOpenSplit(
  conn: Awaited<ReturnType<typeof getMysqlConnection>>
): Promise<void> {
  const primary = SEEDS.find((row) => row.id === 'lakala-open');
  if (primary) {
    await conn.execute(
      `UPDATE ox_connector_catalog
       SET name = ?, summary = ?, transport_label = ?, is_published = 1, sort_order = ?
       WHERE id = 'lakala-open' AND is_system = 1`,
      [
        primary.name,
        primary.summary,
        primary.transport_label,
        primary.sort_order,
      ]
    );
  }
  for (const id of ['lakala-open-test', 'lakala-open-prod'] as const) {
    const seed = SEEDS.find((row) => row.id === id);
    if (!seed) continue;
    await conn.execute(
      `UPDATE ox_connector_catalog
       SET name = ?, summary = ?, transport_label = ?, is_published = 0, sort_order = ?
       WHERE id = ? AND is_system = 1`,
      [seed.name, seed.summary, seed.transport_label, seed.sort_order, id]
    );
  }
}

/**
 * 天眼查：端点补全 /mcp；鉴权改为 Authorization 原样 Key（官方兼容配置）。
 * 仅当仍为旧默认端点或旧 Bearer 单字段时覆盖。
 */
async function syncTianyanchaOfficialAuth(
  conn: Awaited<ReturnType<typeof getMysqlConnection>>
): Promise<void> {
  const seed = SEEDS.find((row) => row.id === 'tianyancha');
  if (!seed) return;
  const [rows] = await conn.execute<RowDataPacket[]>(
    `SELECT endpoint_url, auth_fields_json, summary FROM ox_connector_catalog WHERE id = 'tianyancha' LIMIT 1`
  );
  const row = rows?.[0] as
    | {
        endpoint_url?: string | null;
        auth_fields_json?: string | null;
        summary?: string | null;
      }
    | undefined;
  if (!row) return;

  const endpoint = String(row.endpoint_url || '').trim();
  const needsEndpointFix =
    !endpoint ||
    endpoint === 'https://mcp.tianyancha.com' ||
    endpoint === 'https://mcp.tianyancha.com/' ||
    endpoint === 'https://mcp.tianyancha.com/mcp/' ||
    endpoint === 'https://mcp.tianyancha.com/v1' ||
    endpoint === 'https://mcp.tianyancha.com/v1/';
  const authFields = parseAuthFields(row.auth_fields_json);
  const stillBearerOnly =
    authFields.length === 1 &&
    authFields[0]?.key === 'api_key' &&
    (authFields[0]?.inject === 'bearer' || !authFields[0]?.inject);

  if (!needsEndpointFix && !stillBearerOnly) return;

  await conn.execute(
    `UPDATE ox_connector_catalog
     SET endpoint_url = ?, auth_fields_json = ?, summary = ?, key_apply_url = COALESCE(NULLIF(key_apply_url, ''), ?), updated_at = NOW()
     WHERE id = 'tianyancha'`,
    [
      needsEndpointFix || !endpoint ? seed.endpoint_url : endpoint,
      stillBearerOnly ? JSON.stringify(seed.auth_fields) : (row.auth_fields_json ?? null),
      seed.summary,
      seed.key_apply_url ?? null,
    ]
  );
}

/**
 * 合合 TextIn：把旧端点 / 单 Bearer 种子升级为官方 xparse-mcp + 双 Header。
 * 仅当仍为旧默认时覆盖，避免冲掉运营定制。
 */
async function syncTextinOfficialAuth(
  conn: Awaited<ReturnType<typeof getMysqlConnection>>
): Promise<void> {
  const seed = SEEDS.find((row) => row.id === 'textin');
  if (!seed) return;
  const [rows] = await conn.execute<RowDataPacket[]>(
    `SELECT endpoint_url, auth_fields_json FROM ox_connector_catalog WHERE id = 'textin' LIMIT 1`
  );
  const row = rows?.[0] as
    | { endpoint_url?: string | null; auth_fields_json?: string | null }
    | undefined;
  if (!row) return;

  const endpoint = String(row.endpoint_url || '').trim();
  const oldEndpoint =
    !endpoint ||
    endpoint === 'https://api.textin.com/mcp' ||
    endpoint === 'https://api.textin.com/mcp/';
  const authFields = parseAuthFields(row.auth_fields_json);
  const stillBearerOnly =
    authFields.length === 1 &&
    authFields[0]?.key === 'api_key' &&
    (authFields[0]?.inject === 'bearer' || !authFields[0]?.inject);

  if (oldEndpoint || stillBearerOnly) {
    await conn.execute(
      `UPDATE ox_connector_catalog
       SET endpoint_url = ?, auth_fields_json = ?, summary = ?, updated_at = NOW()
       WHERE id = 'textin'`,
      [
        seed.endpoint_url,
        JSON.stringify(seed.auth_fields),
        seed.summary,
      ]
    );
  }
}

async function seedIfEmpty(): Promise<void> {
  const removed = new Set(await loadConnectorRemovedIds());
  const conn = await getMysqlConnection();
  try {
    const [rows] = await conn.execute<RowDataPacket[]>(
      'SELECT COUNT(*) AS c FROM ox_connector_catalog'
    );
    const count = Number((rows?.[0] as { c?: number } | undefined)?.c || 0);
    if (count > 0) {
      for (const seed of SEEDS) {
        if (removed.has(seed.id)) continue;
        await conn.execute(
          `INSERT IGNORE INTO ox_connector_catalog
           (id, name, summary, kind, adapter, transport_label, endpoint_url, key_apply_url, category, provider, stdio_json,
            auth_fields_json, default_capabilities_json, is_system, is_published, sort_order)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
          seedInsertParams(seed)
        );
      }
      await syncSeedKeyApplyUrls(conn);
      await syncSeedProviders(conn);
      await syncLakalaOpenSplit(conn);
      await syncTianyanchaOfficialAuth(conn);
      await syncTextinOfficialAuth(conn);
      return;
    }
    for (const seed of SEEDS) {
      if (removed.has(seed.id)) continue;
      await conn.execute(
        `INSERT INTO ox_connector_catalog
         (id, name, summary, kind, adapter, transport_label, endpoint_url, key_apply_url, category, provider, stdio_json,
          auth_fields_json, default_capabilities_json, is_system, is_published, sort_order)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        seedInsertParams(seed)
      );
    }
  } finally {
    conn.release();
  }
}

export async function ensureConnectorCatalogTables(): Promise<void> {
  if (ensurePromise) return ensurePromise;
  ensurePromise = (async () => {
    const conn = await getMysqlConnection();
    try {
      await conn.execute(`
        CREATE TABLE IF NOT EXISTS ox_connector_catalog (
          id VARCHAR(64) PRIMARY KEY,
          name VARCHAR(128) NOT NULL,
          summary VARCHAR(1000) NOT NULL DEFAULT '',
          kind VARCHAR(16) NOT NULL,
          adapter VARCHAR(32) NOT NULL,
          transport_label VARCHAR(64) NOT NULL DEFAULT '',
          logo_url VARCHAR(512) NULL,
          endpoint_url VARCHAR(512) NULL,
          key_apply_url VARCHAR(512) NULL,
          category VARCHAR(32) NULL,
          provider VARCHAR(64) NULL,
          stdio_json MEDIUMTEXT NULL,
          auth_fields_json MEDIUMTEXT NOT NULL,
          default_capabilities_json MEDIUMTEXT NULL,
          is_system TINYINT(1) NOT NULL DEFAULT 0,
          is_published TINYINT(1) NOT NULL DEFAULT 0,
          sort_order INT NOT NULL DEFAULT 100,
          created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
          updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
          INDEX idx_published_sort (is_published, sort_order)
        ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
      `);
      for (const ddl of [
        `ALTER TABLE ox_connector_catalog ADD COLUMN logo_url VARCHAR(512) NULL`,
        `ALTER TABLE ox_connector_catalog ADD COLUMN key_apply_url VARCHAR(512) NULL`,
        `ALTER TABLE ox_connector_catalog ADD COLUMN category VARCHAR(32) NULL`,
        `ALTER TABLE ox_connector_catalog ADD COLUMN provider VARCHAR(64) NULL`,
      ]) {
        try {
          await conn.execute(ddl);
        } catch {
          /* column may already exist */
        }
      }
    } finally {
      conn.release();
    }
    await seedIfEmpty();
  })();
  return ensurePromise;
}

export async function listConnectorCatalog(options?: {
  publishedOnly?: boolean;
}): Promise<ConnectorCatalogRecord[]> {
  await ensureConnectorCatalogTables();
  const conn = await getMysqlConnection();
  try {
    const [rows] = await conn.execute<CatalogRow[]>(
      options?.publishedOnly
        ? `SELECT * FROM ox_connector_catalog WHERE is_published = 1 ORDER BY sort_order ASC, id ASC`
        : `SELECT * FROM ox_connector_catalog ORDER BY sort_order ASC, id ASC`
    );
    return (rows || []).map(mapRow);
  } finally {
    conn.release();
  }
}

export async function getConnectorCatalog(
  id: string
): Promise<ConnectorCatalogRecord | null> {
  if (!isConnectorId(id)) return null;
  await ensureConnectorCatalogTables();
  const conn = await getMysqlConnection();
  try {
    const [rows] = await conn.execute<CatalogRow[]>(
      `SELECT * FROM ox_connector_catalog WHERE id = ? LIMIT 1`,
      [id]
    );
    return rows?.[0] ? mapRow(rows[0]) : null;
  } finally {
    conn.release();
  }
}

export function normalizeAuthFields(
  raw: unknown
): { ok: true; fields: ConnectorAuthField[] } | { ok: false; message: string } {
  if (!Array.isArray(raw)) {
    return { ok: false, message: '鉴权字段必须是数组' };
  }
  const fields: ConnectorAuthField[] = [];
  for (const item of raw) {
    if (!item || typeof item !== 'object') {
      return { ok: false, message: '鉴权字段格式无效' };
    }
    const row = item as Record<string, unknown>;
    const key = String(row.key || '').trim();
    if (!/^[a-z][a-z0-9_]{0,63}$/.test(key)) {
      return { ok: false, message: `字段 key 无效：${key || '（空）'}` };
    }
    const input =
      row.input === 'password' || row.input === 'textarea' || row.input === 'select'
        ? row.input
        : 'text';
    const inject = parseAuthInject(row.inject);
    const headerName =
      typeof row.headerName === 'string'
        ? row.headerName.trim().slice(0, 128)
        : typeof row.header_name === 'string'
          ? String(row.header_name).trim().slice(0, 128)
          : '';
    if (inject === 'header' && !headerName) {
      return {
        ok: false,
        message: `字段 ${key} 为自定义 Header 时必须填写 headerName`,
      };
    }
    fields.push({
      key,
      label: String(row.label || key).trim().slice(0, 64),
      input,
      secret: Boolean(row.secret) || input === 'password',
      required: row.required !== false,
      options:
        input === 'select' && Array.isArray(row.options)
          ? row.options.map((opt) => String(opt).trim()).filter(Boolean)
          : undefined,
      placeholder:
        typeof row.placeholder === 'string'
          ? row.placeholder.trim().slice(0, 128)
          : undefined,
      inject,
      headerName: headerName || undefined,
    });
  }
  return { ok: true, fields };
}

function assertHttpsEndpoint(url: string): string | null {
  const text = url.trim();
  if (!text) return '请填写 MCP 端点';
  try {
    const parsed = new URL(text);
    if (parsed.protocol !== 'https:') return '远程 MCP 端点必须是 https';
    if (!parsed.hostname) return '端点缺少主机名';
    return null;
  } catch {
    return '端点不是合法 URL';
  }
}

export async function createRemoteMcpConnector(input: {
  id: string;
  name: string;
  summary: string;
  kind?: ConnectorKind;
  endpointUrl: string;
  logoUrl?: string | null;
  keyApplyUrl?: string | null;
  category?: string | null;
  provider?: string | null;
  authFields?: ConnectorAuthField[];
  isPublished?: boolean;
  sortOrder?: number;
}): Promise<ConnectorCatalogRecord> {
  await ensureConnectorCatalogTables();
  if (!isConnectorId(input.id)) {
    throw new Error('连接器 ID 须为小写字母开头的短横线 slug');
  }
  const endpointError = assertHttpsEndpoint(input.endpointUrl);
  if (endpointError) throw new Error(endpointError);
  const name = input.name.trim().slice(0, 128);
  if (!name) throw new Error('请填写名称');
  const authFields =
    input.authFields && input.authFields.length > 0 ? input.authFields : SHUIDI_AUTH;
  const logoUrl = normalizeConnectorLogoForSave(input.logoUrl) || null;
  const keyApplyUrl = normalizeKeyApplyUrl(input.keyApplyUrl);
  const category = normalizeConnectorCategory(input.category);
  const provider = normalizeConnectorProvider(input.provider);

  await clearConnectorRemoved(input.id);
  const conn = await getMysqlConnection();
  try {
    const [exists] = await conn.execute<RowDataPacket[]>(
      'SELECT id FROM ox_connector_catalog WHERE id = ? LIMIT 1',
      [input.id]
    );
    if (exists?.[0]) throw new Error('该连接器 ID 已存在');
    await conn.execute<ResultSetHeader>(
      `INSERT INTO ox_connector_catalog
       (id, name, summary, kind, adapter, transport_label, logo_url, endpoint_url, key_apply_url, category, provider, stdio_json,
        auth_fields_json, default_capabilities_json, is_system, is_published, sort_order)
       VALUES (?, ?, ?, ?, 'remote_mcp', '远程 MCP', ?, ?, ?, ?, ?, NULL, ?, NULL, 0, ?, ?)`,
      [
        input.id,
        name,
        input.summary.trim().slice(0, 1000),
        input.kind === 'action' ? 'action' : 'query',
        logoUrl,
        normalizeRemoteMcpUrl(input.endpointUrl.trim()),
        keyApplyUrl,
        category,
        provider,
        JSON.stringify(authFields),
        input.isPublished ? 1 : 0,
        input.sortOrder ?? 100,
      ]
    );
  } finally {
    conn.release();
  }
  const created = await getConnectorCatalog(input.id);
  if (!created) throw new Error('创建失败');
  return created;
}

export async function updateConnectorCatalog(
  id: string,
  patch: {
    name?: string;
    summary?: string;
    kind?: ConnectorKind;
    transportLabel?: string;
    logoUrl?: string | null;
    endpointUrl?: string | null;
    keyApplyUrl?: string | null;
    category?: string | null;
    provider?: string | null;
    authFields?: ConnectorAuthField[];
    isPublished?: boolean;
    sortOrder?: number;
  }
): Promise<ConnectorCatalogRecord> {
  const current = await getConnectorCatalog(id);
  if (!current) throw new Error('连接器不存在');

  let endpointUrl = current.endpointUrl;
  if (current.adapter === 'remote_mcp' && patch.endpointUrl !== undefined) {
    const endpointError = assertHttpsEndpoint(String(patch.endpointUrl || ''));
    if (endpointError) throw new Error(endpointError);
    endpointUrl = normalizeRemoteMcpUrl(String(patch.endpointUrl).trim());
  }

  const name = patch.name !== undefined ? patch.name.trim().slice(0, 128) : current.name;
  if (!name) throw new Error('请填写名称');
  const summary =
    patch.summary !== undefined
      ? patch.summary.trim().slice(0, 1000)
      : current.summary;
  const kind = patch.kind ?? current.kind;
  const transportLabel =
    patch.transportLabel !== undefined
      ? patch.transportLabel.trim().slice(0, 64)
      : current.transportLabel;
  const logoUrl =
    patch.logoUrl !== undefined
      ? normalizeConnectorLogoForSave(patch.logoUrl) || null
      : current.logoUrl;
  const keyApplyUrl =
    patch.keyApplyUrl !== undefined
      ? normalizeKeyApplyUrl(patch.keyApplyUrl)
      : current.keyApplyUrl;
  const category =
    patch.category !== undefined
      ? normalizeConnectorCategory(patch.category)
      : current.category;
  const provider =
    patch.provider !== undefined
      ? normalizeConnectorProvider(patch.provider)
      : current.provider;
  const authFields = patch.authFields ?? current.authFields;
  const isPublished =
    patch.isPublished !== undefined ? patch.isPublished : current.isPublished;
  const sortOrder =
    patch.sortOrder !== undefined ? Number(patch.sortOrder) || 0 : current.sortOrder;

  const conn = await getMysqlConnection();
  try {
    await conn.execute(
      `UPDATE ox_connector_catalog
       SET name = ?, summary = ?, kind = ?, transport_label = ?, logo_url = ?, endpoint_url = ?,
           key_apply_url = ?, category = ?, provider = ?, auth_fields_json = ?, is_published = ?, sort_order = ?
       WHERE id = ?`,
      [
        name,
        summary,
        kind,
        transportLabel,
        logoUrl,
        endpointUrl,
        keyApplyUrl,
        category,
        provider,
        JSON.stringify(authFields),
        isPublished ? 1 : 0,
        sortOrder,
        id,
      ]
    );
  } finally {
    conn.release();
  }
  const updated = await getConnectorCatalog(id);
  if (!updated) throw new Error('更新失败');
  return updated;
}

/** 删除工具页分类：将该分类下所有连接器的 category 置空 */
export async function clearConnectorCatalogCategory(
  category: string
): Promise<{ cleared: number }> {
  await ensureConnectorCatalogTables();
  const label = normalizeConnectorCategory(category);
  if (!label) throw new Error('请指定要删除的分类');
  const conn = await getMysqlConnection();
  try {
    const [result] = await conn.execute<ResultSetHeader>(
      `UPDATE ox_connector_catalog SET category = NULL WHERE category = ?`,
      [label]
    );
    return { cleared: Number(result.affectedRows) || 0 };
  } finally {
    conn.release();
  }
}

/** 重命名工具页分类：批量改写连接器 category */
export async function renameConnectorCatalogCategory(
  fromRaw: string,
  toRaw: string
): Promise<{ renamed: number }> {
  await ensureConnectorCatalogTables();
  const from = normalizeConnectorCategory(fromRaw);
  const to = normalizeConnectorCategory(toRaw);
  if (!from || !to) throw new Error('分类名称无效');
  if (from === to) return { renamed: 0 };
  const conn = await getMysqlConnection();
  try {
    const [exists] = await conn.execute<RowDataPacket[]>(
      `SELECT id FROM ox_connector_catalog WHERE category = ? LIMIT 1`,
      [to]
    );
    if (exists?.length) {
      throw new Error(`分类「${to}」已有连接器占用，请先合并或换名`);
    }
    const [result] = await conn.execute<ResultSetHeader>(
      `UPDATE ox_connector_catalog SET category = ? WHERE category = ?`,
      [to, from]
    );
    return { renamed: Number(result.affectedRows) || 0 };
  } finally {
    conn.release();
  }
}

/** 当前已挂载的分类名（去重） */
export async function listUsedConnectorCategories(): Promise<string[]> {
  const counts = await countUsedConnectorCategories();
  return [...counts.keys()].sort((a, b) => a.localeCompare(b, 'zh-CN'));
}

/** 各分类挂载数量 */
export async function countUsedConnectorCategories(): Promise<
  Map<string, number>
> {
  await ensureConnectorCatalogTables();
  const conn = await getMysqlConnection();
  try {
    const [rows] = await conn.execute<RowDataPacket[]>(
      `SELECT category, COUNT(*) AS cnt FROM ox_connector_catalog
       WHERE category IS NOT NULL AND category <> ''
       GROUP BY category`
    );
    const map = new Map<string, number>();
    for (const row of rows || []) {
      const name = normalizeConnectorCategory(String(row.category || ''));
      if (!name) continue;
      map.set(name, Number(row.cnt) || 0);
    }
    return map;
  } finally {
    conn.release();
  }
}

export async function deleteConnectorCatalog(id: string): Promise<void> {
  const current = await getConnectorCatalog(id);
  if (!current) throw new Error('连接器不存在');
  // 系统预置也可移除：写墓碑，避免 seedIfEmpty 再次种回
  await markConnectorRemoved(id);
  const conn = await getMysqlConnection();
  try {
    await conn.execute('DELETE FROM ox_connector_catalog WHERE id = ?', [id]);
  } finally {
    conn.release();
  }
}

/** 代码种子里可恢复、且当前已在墓碑中的预置连接器 */
export async function listRestorableConnectorSeeds(): Promise<
  Array<{ id: string; name: string }>
> {
  await ensureConnectorCatalogTables();
  const removed = await loadConnectorRemovedIds();
  if (removed.length === 0) return [];
  const removedSet = new Set(removed);
  return SEEDS.filter((seed) => removedSet.has(seed.id)).map((seed) => ({
    id: seed.id,
    name: seed.name,
  }));
}

/** 从代码种子恢复已移除的连接器（清墓碑并 INSERT） */
export async function restoreConnectorCatalogSeed(id: string): Promise<ConnectorCatalogRecord> {
  if (!isConnectorId(id)) throw new Error('未知连接器');
  const seed = SEEDS.find((row) => row.id === id);
  if (!seed) throw new Error('该 id 不是系统预置连接器，无法从种子恢复');

  await ensureConnectorCatalogTables();
  await clearConnectorRemoved(id);

  const existing = await getConnectorCatalog(id);
  if (existing) return existing;

  const conn = await getMysqlConnection();
  try {
    await conn.execute(
      `INSERT INTO ox_connector_catalog
       (id, name, summary, kind, adapter, transport_label, endpoint_url, key_apply_url, category, provider, stdio_json,
        auth_fields_json, default_capabilities_json, is_system, is_published, sort_order)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      seedInsertParams(seed)
    );
  } finally {
    conn.release();
  }
  const restored = await getConnectorCatalog(id);
  if (!restored) throw new Error('恢复失败');
  return restored;
}

export function secretKeysOf(record: ConnectorCatalogRecord): string[] {
  return record.authFields.filter((field) => field.secret).map((field) => field.key);
}

export function requiredKeysOf(record: ConnectorCatalogRecord): string[] {
  return record.authFields
    .filter((field) => field.required !== false)
    .map((field) => field.key);
}
