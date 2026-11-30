/**
 * 用户连接器账号：开通状态 + 鉴权字段。开放平台凭证仍走凭证组合。
 */
import type { ResultSetHeader, RowDataPacket } from 'mysql2';
import { getMysqlConnection } from '@/storage/database/mysql-client';
import { listCredentialProfiles } from '@/lib/credentials/credential-store';
import {
  ensureConnectorCatalogTables,
  getConnectorCatalog,
  listConnectorCatalog,
  requiredKeysOf,
  secretKeysOf,
} from '@/lib/connectors/catalog-store';
import type {
  ConnectorAccountPublic,
  ConnectorCapability,
  ConnectorCatalogRecord,
  LakalaProfileSnapshot,
} from '@/lib/connectors/types';
import {
  LAKALA_OPEN_ID,
  resolveLakalaConnectorGatewayEnv,
  type LakalaGatewayEnv,
} from '@/lib/connectors/lakala-open';

/** 存于 ox_connector_accounts.fields_json，仅 lakala-open 使用 */
const PREFERRED_GATEWAY_ENV_KEY = '_preferred_gateway_env';

function preferredGatewayEnvFromFields(
  fields: Record<string, string>
): LakalaGatewayEnv | null {
  const raw = String(fields[PREFERRED_GATEWAY_ENV_KEY] || '')
    .trim()
    .toLowerCase();
  if (raw === 'prod' || raw === 'test') return raw;
  return null;
}

export async function getLakalaPreferredGatewayEnv(
  ownerUserId: string
): Promise<LakalaGatewayEnv | null> {
  await ensureConnectorTables();
  const conn = await getMysqlConnection();
  try {
    const [rows] = await conn.execute<AccountRow[]>(
      `SELECT fields_json FROM ox_connector_accounts
       WHERE owner_user_id = ? AND connector_id = ? LIMIT 1`,
      [ownerUserId, LAKALA_OPEN_ID]
    );
    if (!rows?.[0]) return null;
    return preferredGatewayEnvFromFields(parseObject(rows[0].fields_json));
  } finally {
    conn.release();
  }
}

/** 连接器详情切换测试/生产时写入，供对话出站默认环境 */
export async function setLakalaPreferredGatewayEnv(
  ownerUserId: string,
  env: LakalaGatewayEnv
): Promise<void> {
  await ensureConnectorTables();
  const conn = await getMysqlConnection();
  try {
    const [rows] = await conn.execute<AccountRow[]>(
      `SELECT fields_json, is_enabled FROM ox_connector_accounts
       WHERE owner_user_id = ? AND connector_id = ? LIMIT 1`,
      [ownerUserId, LAKALA_OPEN_ID]
    );
    const prev = rows?.[0] ? parseObject(rows[0].fields_json) : {};
    const next = { ...prev, [PREFERRED_GATEWAY_ENV_KEY]: env };
    const enabled = rows?.[0]?.is_enabled ? 1 : 1;
    await conn.execute<ResultSetHeader>(
      `INSERT INTO ox_connector_accounts (owner_user_id, connector_id, fields_json, is_enabled)
       VALUES (?, ?, ?, ?)
       ON DUPLICATE KEY UPDATE fields_json = VALUES(fields_json)`,
      [ownerUserId, LAKALA_OPEN_ID, JSON.stringify(next), enabled]
    );
  } finally {
    conn.release();
  }
}

type AccountRow = RowDataPacket & {
  owner_user_id: string;
  connector_id: string;
  fields_json: string;
  capabilities_json: string | null;
  probe_status: string | null;
  probe_message: string | null;
  probed_at: Date | string | null;
  is_enabled: number;
};

let ensurePromise: Promise<void> | null = null;

function parseObject(raw: string | null | undefined): Record<string, string> {
  if (!raw) return {};
  try {
    const value = JSON.parse(raw) as Record<string, unknown>;
    const out: Record<string, string> = {};
    for (const [key, item] of Object.entries(value)) {
      if (item != null) out[key] = String(item);
    }
    return out;
  } catch {
    return {};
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

export async function ensureConnectorTables(): Promise<void> {
  if (ensurePromise) return ensurePromise;
  ensurePromise = (async () => {
    await ensureConnectorCatalogTables();
    const conn = await getMysqlConnection();
    try {
      await conn.execute(`
        CREATE TABLE IF NOT EXISTS ox_connector_accounts (
          id BIGINT AUTO_INCREMENT PRIMARY KEY,
          owner_user_id VARCHAR(36) NOT NULL,
          connector_id VARCHAR(64) NOT NULL,
          fields_json MEDIUMTEXT NOT NULL,
          capabilities_json MEDIUMTEXT NULL,
          probe_status VARCHAR(32) NULL,
          probe_message VARCHAR(512) NULL,
          probed_at TIMESTAMP NULL,
          is_enabled TINYINT(1) NOT NULL DEFAULT 1,
          created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
          updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
          UNIQUE KEY uk_owner_connector (owner_user_id, connector_id)
        ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
      `);
    } finally {
      conn.release();
    }
  })();
  return ensurePromise;
}

export async function readConnectorFields(
  ownerUserId: string,
  connectorId: string
): Promise<Record<string, string> | null> {
  const catalog = await getConnectorCatalog(connectorId);
  if (!catalog || catalog.adapter === 'lakala_credentials') return null;
  await ensureConnectorTables();
  const conn = await getMysqlConnection();
  try {
    const [rows] = await conn.execute<AccountRow[]>(
      `SELECT fields_json FROM ox_connector_accounts
       WHERE owner_user_id = ? AND connector_id = ? LIMIT 1`,
      [ownerUserId, connectorId]
    );
    if (!rows?.[0]) return null;
    return parseObject(rows[0].fields_json);
  } finally {
    conn.release();
  }
}

function publicFields(
  catalog: ConnectorCatalogRecord,
  fields: Record<string, string>
) {
  const secrets = new Set(secretKeysOf(catalog));
  const visible: Record<string, string> = {};
  const secretFlags: Record<string, boolean> = {};
  for (const [key, value] of Object.entries(fields)) {
    if (secrets.has(key)) {
      secretFlags[key] = Boolean(value.trim());
      continue;
    }
    visible[key] = value;
  }
  for (const key of secrets) {
    if (!(key in secretFlags)) secretFlags[key] = false;
  }
  return { fields: visible, secretFlags };
}

function isBlankSecret(value: string): boolean {
  const text = value.trim();
  return !text || text === '****' || text.includes('…');
}

export function mergeConnectorFields(
  catalog: ConnectorCatalogRecord,
  previous: Record<string, string>,
  incoming: Record<string, string>
): Record<string, string> {
  const secrets = new Set(secretKeysOf(catalog));
  const allowed = new Set(catalog.authFields.map((field) => field.key));
  const next = { ...previous };
  for (const [key, value] of Object.entries(incoming)) {
    if (!allowed.has(key)) continue;
    if (secrets.has(key) && isBlankSecret(value)) continue;
    next[key] = value;
  }
  return next;
}

export function isConnectorConfigured(
  catalog: ConnectorCatalogRecord,
  fields: Record<string, string>
): boolean {
  if (catalog.adapter === 'lakala_credentials') return false;
  for (const key of requiredKeysOf(catalog)) {
    if (!fields[key]?.trim()) return false;
  }
  return requiredKeysOf(catalog).length > 0 || Object.keys(fields).length > 0;
}

export async function saveConnectorFields(
  ownerUserId: string,
  connectorId: string,
  fields: Record<string, string>
): Promise<void> {
  await ensureConnectorTables();
  const conn = await getMysqlConnection();
  try {
    await conn.execute<ResultSetHeader>(
      `INSERT INTO ox_connector_accounts (owner_user_id, connector_id, fields_json, is_enabled)
       VALUES (?, ?, ?, 1)
       ON DUPLICATE KEY UPDATE fields_json = VALUES(fields_json), is_enabled = 1`,
      [ownerUserId, connectorId, JSON.stringify(fields)]
    );
  } finally {
    conn.release();
  }
}

export async function setConnectorEnabled(
  ownerUserId: string,
  connectorId: string,
  enabled: boolean
): Promise<void> {
  await ensureConnectorTables();
  const conn = await getMysqlConnection();
  try {
    if (enabled) {
      await conn.execute<ResultSetHeader>(
        `INSERT INTO ox_connector_accounts (owner_user_id, connector_id, fields_json, is_enabled)
         VALUES (?, ?, '{}', 1)
         ON DUPLICATE KEY UPDATE is_enabled = 1`,
        [ownerUserId, connectorId]
      );
      return;
    }
    const [rows] = await conn.execute<AccountRow[]>(
      `SELECT fields_json FROM ox_connector_accounts
       WHERE owner_user_id = ? AND connector_id = ? LIMIT 1`,
      [ownerUserId, connectorId]
    );
    if (!rows?.[0]) return;
    await conn.execute(
      `UPDATE ox_connector_accounts SET is_enabled = 0
       WHERE owner_user_id = ? AND connector_id = ?`,
      [ownerUserId, connectorId]
    );
  } finally {
    conn.release();
  }
}

export async function deleteConnectorAccount(
  ownerUserId: string,
  connectorId: string
): Promise<void> {
  await ensureConnectorTables();
  const conn = await getMysqlConnection();
  try {
    await conn.execute(
      `DELETE FROM ox_connector_accounts WHERE owner_user_id = ? AND connector_id = ?`,
      [ownerUserId, connectorId]
    );
  } finally {
    conn.release();
  }
}

export async function writeConnectorProbe(
  ownerUserId: string,
  connectorId: string,
  probe: {
    status: 'ready' | 'incomplete' | 'error';
    message: string;
    capabilities?: ConnectorCapability[];
  }
): Promise<void> {
  await ensureConnectorTables();
  const conn = await getMysqlConnection();
  try {
    await conn.execute(
      `UPDATE ox_connector_accounts
       SET probe_status = ?, probe_message = ?, probed_at = CURRENT_TIMESTAMP,
           capabilities_json = COALESCE(?, capabilities_json)
       WHERE owner_user_id = ? AND connector_id = ?`,
      [
        probe.status,
        probe.message.slice(0, 500),
        probe.capabilities ? JSON.stringify(probe.capabilities) : null,
        ownerUserId,
        connectorId,
      ]
    );
  } finally {
    conn.release();
  }
}

async function lakalaSnapshot(
  ownerUserId: string,
  gatewayEnv?: 'test' | 'prod' | null
): Promise<{
  configured: boolean;
  probeStatus: ConnectorAccountPublic['probeStatus'];
  probeMessage: string;
  profiles: LakalaProfileSnapshot[];
}> {
  const profiles = await listCredentialProfiles({ ownerUserId });
  const allSnapshots: LakalaProfileSnapshot[] = profiles.map((profile) => ({
    id: profile.id,
    name: profile.name,
    is_default: profile.is_default,
    gateway_env: profile.gateway_env,
    ready: Boolean(
      profile.is_enabled && profile.merchant_asset_id && profile.developer_asset_id
    ),
  }));
  const snapshots = gatewayEnv
    ? allSnapshots.filter((profile) => profile.gateway_env === gatewayEnv)
    : allSnapshots;
  const envLabel = gatewayEnv === 'prod' ? '生产' : gatewayEnv === 'test' ? '测试' : null;
  const readyPreferred =
    snapshots.find((profile) => profile.is_default && profile.ready) ||
    snapshots.find((profile) => profile.ready);
  if (readyPreferred) {
    return {
      configured: true,
      probeStatus: 'ready',
      probeMessage: envLabel
        ? `已有可用的${envLabel}凭证组合「${readyPreferred.name}」。`
        : `默认/可用组合「${readyPreferred.name}」已绑定商户和开发参数，环境 ${readyPreferred.gateway_env}。`,
      profiles: snapshots,
    };
  }
  if (!snapshots.length) {
    return {
      configured: false,
      probeStatus: 'incomplete',
      probeMessage: envLabel
        ? `还没有 ${gatewayEnv} 环境的凭证组合。请在商户信息 / 开发参数中创建，开发参数 env 设为 ${gatewayEnv}。`
        : '还没有凭证组合。到本连接器的商户信息 / 开发参数里创建，并设一个默认组合。',
      profiles: snapshots,
    };
  }
  return {
    configured: true,
    probeStatus: 'incomplete',
    probeMessage: envLabel
      ? `已有 ${gatewayEnv} 组合，但尚未同时绑上商户和开发参数。`
      : '已有凭证组合，但默认组合还没同时绑上商户和开发参数。',
    profiles: snapshots,
  };
}

function toPublic(
  catalog: ConnectorCatalogRecord,
  row: AccountRow | undefined,
  lakala?: Awaited<ReturnType<typeof lakalaSnapshot>>
): ConnectorAccountPublic {
  if (catalog.adapter === 'lakala_credentials') {
    const snap = lakala || {
      configured: false,
      probeStatus: 'incomplete' as const,
      probeMessage: '',
      profiles: [],
    };
    // 已有凭证的老用户视为已开通，避免升级后还要再点一次
    const enabled = Boolean(row?.is_enabled) || snap.configured;
    const metaFields = parseObject(row?.fields_json);
    return {
      id: catalog.id,
      name: catalog.name,
      kind: catalog.kind,
      adapter: catalog.adapter,
      transport: catalog.transportLabel,
      summary: catalog.summary,
      logoUrl: catalog.logoUrl,
      keyApplyUrl: catalog.keyApplyUrl,
      category: catalog.category,
      provider: catalog.provider,
      authFields: catalog.authFields,
      enabled,
      configured: snap.configured,
      probeStatus: snap.probeStatus,
      probeMessage: snap.probeMessage,
      probedAt: null,
      capabilities: [],
      fields: {},
      secretFlags: {},
      lakalaProfiles: snap.profiles,
      preferredGatewayEnv: preferredGatewayEnvFromFields(metaFields),
    };
  }

  const fields = parseObject(row?.fields_json);
  const visible = publicFields(catalog, fields);
  const storedCaps = parseCapabilities(row?.capabilities_json);
  const capabilities =
    storedCaps.length > 0 ? storedCaps : catalog.defaultCapabilities;
  const noAuthRequired = requiredKeysOf(catalog).length === 0;
  const fieldConfigured = isConnectorConfigured(catalog, fields);
  // 无必填鉴权（如易宝 YOP 文档 MCP）：开通即视为已配置，且不因「配置完成」自动开通
  const configured = noAuthRequired ? Boolean(row) : fieldConfigured;
  const enabled =
    Boolean(row?.is_enabled) || (!noAuthRequired && fieldConfigured);
  return {
    id: catalog.id,
    name: catalog.name,
    kind: catalog.kind,
    adapter: catalog.adapter,
    transport: catalog.transportLabel,
    summary: catalog.summary,
    logoUrl: catalog.logoUrl,
    keyApplyUrl: catalog.keyApplyUrl,
    category: catalog.category,
    provider: catalog.provider,
    authFields: catalog.authFields,
    enabled,
    configured,
    probeStatus: (row?.probe_status as ConnectorAccountPublic['probeStatus']) || null,
    probeMessage: row?.probe_message ? String(row.probe_message) : null,
    probedAt: row?.probed_at ? new Date(row.probed_at).toISOString() : null,
    capabilities,
    ...visible,
  };
}

export async function listConnectorAccounts(
  ownerUserId: string,
  options?: { includeUnpublished?: boolean }
): Promise<ConnectorAccountPublic[]> {
  await ensureConnectorTables();
  const catalog = await listConnectorCatalog({
    publishedOnly: !options?.includeUnpublished,
  });
  const conn = await getMysqlConnection();
  let rows: AccountRow[] = [];
  try {
    const [found] = await conn.execute<AccountRow[]>(
      `SELECT owner_user_id, connector_id, fields_json, capabilities_json,
              probe_status, probe_message, probed_at, is_enabled
       FROM ox_connector_accounts
       WHERE owner_user_id = ?`,
      [ownerUserId]
    );
    rows = found || [];
  } finally {
    conn.release();
  }

  const byId = new Map(rows.map((row) => [row.connector_id, row]));
  const lakalaByEnv = new Map<
    string,
    Awaited<ReturnType<typeof lakalaSnapshot>>
  >();
  const getLakalaSnap = async (connectorId: string) => {
    const env = resolveLakalaConnectorGatewayEnv(connectorId);
    const key = env || 'any';
    let snap = lakalaByEnv.get(key);
    if (!snap) {
      snap = await lakalaSnapshot(ownerUserId, env);
      lakalaByEnv.set(key, snap);
    }
    return snap;
  };

  const out: ConnectorAccountPublic[] = [];
  for (const item of catalog) {
    if (item.adapter === 'lakala_credentials') {
      out.push(toPublic(item, byId.get(item.id), await getLakalaSnap(item.id)));
    } else {
      out.push(toPublic(item, byId.get(item.id)));
    }
  }
  return out;
}

export async function getConnectorAccount(
  ownerUserId: string,
  connectorId: string
): Promise<ConnectorAccountPublic | null> {
  const catalog = await getConnectorCatalog(connectorId);
  if (!catalog || !catalog.isPublished) return null;
  const all = await listConnectorAccounts(ownerUserId);
  return all.find((item) => item.id === connectorId) || null;
}
