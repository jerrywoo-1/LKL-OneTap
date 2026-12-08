/**
 * 凭证 Asset + Profile 持久化
 */
import { getMysqlConnection } from '@/storage/database/mysql-client';
import type { ResultSetHeader, RowDataPacket } from 'mysql2';
import {
  type CredentialFieldDefinition,
  getDefaultFieldSchema,
  mergeFieldSchemaWithDefaults,
  normalizeFieldsBySchema,
  sanitizeFieldSchema,
} from '@/lib/credentials/field-schema';
import { normalizePemPrivateKey } from '@/lib/pem-private-key';
import {
  type CredentialAssetPublic,
  type CredentialCategory,
  type CredentialAssetCategory,
  type CredentialProfilePublic,
  type DeveloperCredentialFields,
  type MerchantCredentialFields,
  CREDENTIAL_CATEGORY_META,
  isCredentialCategory,
  normalizeCredentialGatewayEnv,
} from '@/lib/credentials/types';

type AssetRow = RowDataPacket & {
  id: number;
  owner_user_id: string;
  category: string;
  name: string;
  fields_json: string;
  is_enabled: number | boolean;
  remark: string | null;
  created_at?: string;
  updated_at?: string;
};

type ProfileRow = RowDataPacket & {
  id: number;
  owner_user_id: string;
  name: string;
  merchant_asset_id: number | null;
  org_asset_id: number | null;
  developer_asset_id: number | null;
  is_default: number | boolean;
  is_enabled: number | boolean;
  remark: string | null;
  created_at?: string;
  updated_at?: string;
  merchant_asset_name?: string | null;
  org_asset_name?: string | null;
  developer_asset_name?: string | null;
  developer_fields_json?: string | null;
};

let ensurePromise: Promise<void> | null = null;

function maskSecret(raw: string | null | undefined): string | null {
  const s = (raw || '').trim();
  if (!s) return null;
  if (s.length <= 8) return '****';
  return `${s.slice(0, 4)}…${s.slice(-4)}`;
}

function parseFieldsJson(raw: string | null | undefined): Record<string, string> {
  if (!raw) return {};
  try {
    const o = JSON.parse(raw) as Record<string, unknown>;
    const out: Record<string, string> = {};
    for (const [k, v] of Object.entries(o)) {
      if (v != null) out[k] = String(v);
    }
    return out;
  } catch {
    return {};
  }
}

function sanitizeFieldsForPublic(
  fields: Record<string, string>,
  secretKeys: string[],
  opts?: { includeSecretMeta?: boolean }
): Record<string, string> {
  const out: Record<string, string> = { ...fields };
  for (const key of secretKeys) {
    if (!out[key]) continue;
    if (opts?.includeSecretMeta) {
      out[key] = maskSecret(out[key]) || '****';
    } else {
      delete out[key];
    }
  }
  return out;
}

function secretKeysFromSchema(schema: CredentialFieldDefinition[]): string[] {
  return schema.filter((d) => d.secret).map((d) => d.key);
}

function mapAsset(
  row: AssetRow,
  secretKeys: string[],
  opts?: { includeSecretMeta?: boolean }
): CredentialAssetPublic {
  const category = row.category as CredentialCategory;
  const fields = parseFieldsJson(row.fields_json);
  const raw = parseFieldsJson(row.fields_json);
  const base: CredentialAssetPublic = {
    id: Number(row.id),
    category,
    name: String(row.name || ''),
    fields: sanitizeFieldsForPublic(fields, secretKeys, opts),
    is_enabled: Boolean(row.is_enabled),
    remark: row.remark != null ? String(row.remark) : null,
    created_at: row.created_at,
    updated_at: row.updated_at,
  };
  if (category === 'developer' && opts?.includeSecretMeta) {
    base.has_private_key = Boolean(String(raw.private_key || '').trim());
    base.has_sm4_key = Boolean(String(raw.sm4_key || '').trim());
  }
  return base;
}

function mapProfile(row: ProfileRow): CredentialProfilePublic {
  const developerFields = parseFieldsJson(row.developer_fields_json);
  return {
    id: Number(row.id),
    name: String(row.name || ''),
    merchant_asset_id:
      row.merchant_asset_id != null ? Number(row.merchant_asset_id) : null,
    org_asset_id: row.org_asset_id != null ? Number(row.org_asset_id) : null,
    developer_asset_id:
      row.developer_asset_id != null ? Number(row.developer_asset_id) : null,
    merchant_asset_name: row.merchant_asset_name ?? null,
    org_asset_name: row.org_asset_name ?? null,
    developer_asset_name: row.developer_asset_name ?? null,
    gateway_env: normalizeCredentialGatewayEnv(developerFields.env),
    is_default: Boolean(row.is_default),
    is_enabled: Boolean(row.is_enabled),
    remark: row.remark != null ? String(row.remark) : null,
    created_at: row.created_at,
    updated_at: row.updated_at,
  };
}

export async function ensureCredentialTables(): Promise<void> {
  if (ensurePromise) return ensurePromise;
  ensurePromise = (async () => {
    const conn = await getMysqlConnection();
    try {
      await conn.execute(`
        CREATE TABLE IF NOT EXISTS ox_credential_assets (
          id BIGINT AUTO_INCREMENT PRIMARY KEY,
          owner_user_id VARCHAR(36) NOT NULL,
          category VARCHAR(32) NOT NULL,
          name VARCHAR(128) NOT NULL,
          fields_json MEDIUMTEXT NOT NULL,
          is_enabled TINYINT(1) NOT NULL DEFAULT 1,
          remark VARCHAR(512) NULL,
          created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
          updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
          INDEX idx_owner_category (owner_user_id, category),
          INDEX idx_owner_enabled (owner_user_id, is_enabled)
        ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
      `);
      await conn.execute(`
        CREATE TABLE IF NOT EXISTS ox_credential_profiles (
          id BIGINT AUTO_INCREMENT PRIMARY KEY,
          owner_user_id VARCHAR(36) NOT NULL,
          name VARCHAR(128) NOT NULL,
          merchant_asset_id BIGINT NULL,
          org_asset_id BIGINT NULL,
          developer_asset_id BIGINT NULL,
          is_default TINYINT(1) NOT NULL DEFAULT 0,
          is_enabled TINYINT(1) NOT NULL DEFAULT 1,
          remark VARCHAR(512) NULL,
          created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
          updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
          INDEX idx_owner (owner_user_id),
          INDEX idx_owner_default (owner_user_id, is_default)
        ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
      `);
      await conn.execute(`
        CREATE TABLE IF NOT EXISTS ox_credential_field_schemas (
          category VARCHAR(32) NOT NULL PRIMARY KEY,
          schema_json MEDIUMTEXT NOT NULL,
          updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP
        ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
      `);
      try {
        await conn.execute(`
          ALTER TABLE ox_credential_profiles
          ADD COLUMN org_asset_id BIGINT NULL
        `);
      } catch {
        /* exists */
      }
      try {
        await conn.execute(`
          ALTER TABLE ox_skill_apps
          ADD COLUMN default_credential_profile_id BIGINT NULL
        `);
      } catch {
        /* exists */
      }
    } finally {
      conn.release();
    }
  })().catch((err) => {
    ensurePromise = null;
    throw err;
  });
  return ensurePromise;
}

export async function getCredentialFieldSchema(
  category: CredentialAssetCategory
): Promise<CredentialFieldDefinition[]> {
  await ensureCredentialTables();
  const fallback = getDefaultFieldSchema(category);
  const conn = await getMysqlConnection();
  try {
    const [rows] = await conn.execute<RowDataPacket[]>(
      `SELECT schema_json FROM ox_credential_field_schemas WHERE category = ? LIMIT 1`,
      [category]
    );
    const row = rows[0];
    if (!row?.schema_json) return fallback;
    try {
      const saved = sanitizeFieldSchema(
        JSON.parse(String(row.schema_json)),
        fallback
      );
      // 运营已改 schema 时仍并入默认新字段/别名（如 merIds），避免 Skill 配置失效
      return mergeFieldSchemaWithDefaults(saved, fallback);
    } catch {
      return fallback;
    }
  } finally {
    conn.release();
  }
}

export async function updateCredentialFieldSchema(
  category: CredentialAssetCategory,
  fields: CredentialFieldDefinition[]
): Promise<void> {
  await ensureCredentialTables();
  const conn = await getMysqlConnection();
  try {
    await conn.execute(
      `INSERT INTO ox_credential_field_schemas (category, schema_json)
       VALUES (?, ?)
       ON DUPLICATE KEY UPDATE schema_json = VALUES(schema_json)`,
      [category, JSON.stringify(fields)]
    );
  } finally {
    conn.release();
  }
}

export async function normalizeAssetFields(
  category: CredentialAssetCategory,
  raw: Record<string, unknown> | null | undefined
): Promise<Record<string, string>> {
  const schema = await getCredentialFieldSchema(category);
  return normalizeFieldsBySchema(raw, schema);
}

export async function listCredentialAssets(options: {
  ownerUserId: string;
  category?: CredentialCategory;
  enabledOnly?: boolean;
}): Promise<CredentialAssetPublic[]> {
  await ensureCredentialTables();
  const [merchantSchema, orgSchema, developerSchema] = await Promise.all([
    getCredentialFieldSchema('merchant'),
    getCredentialFieldSchema('org'),
    getCredentialFieldSchema('developer'),
  ]);
  const schemaByCategory: Partial<Record<CredentialCategory, CredentialFieldDefinition[]>> = {
    merchant: merchantSchema,
    org: orgSchema,
    developer: developerSchema,
  };
  const conn = await getMysqlConnection();
  try {
    const clauses = ['owner_user_id = ?'];
    const params: (string | number)[] = [options.ownerUserId];
    if (options.category) {
      clauses.push('category = ?');
      params.push(options.category);
    }
    if (options.enabledOnly) {
      clauses.push('is_enabled = 1');
    }
    const [rows] = await conn.execute<AssetRow[]>(
      `SELECT * FROM ox_credential_assets
       WHERE ${clauses.join(' AND ')}
       ORDER BY id DESC`,
      params as string[]
    );
    return (rows || []).map((r) => {
      const cat = r.category as CredentialCategory;
      const schema = schemaByCategory[cat] || [];
      return mapAsset(r, secretKeysFromSchema(schema), { includeSecretMeta: true });
    });
  } finally {
    conn.release();
  }
}

export async function getCredentialAssetRaw(
  id: number,
  ownerUserId: string
): Promise<{ category: CredentialCategory; fields: Record<string, string> } | null> {
  await ensureCredentialTables();
  const conn = await getMysqlConnection();
  try {
    const [rows] = await conn.execute<AssetRow[]>(
      `SELECT * FROM ox_credential_assets
       WHERE id = ? AND owner_user_id = ? AND is_enabled = 1 LIMIT 1`,
      [id, ownerUserId]
    );
    const row = rows[0];
    if (!row || !isCredentialCategory(row.category)) return null;
    return {
      category: row.category,
      fields: parseFieldsJson(row.fields_json),
    };
  } finally {
    conn.release();
  }
}

function withNormalizedPrivateKey(
  fields: Record<string, string>
): Record<string, string> {
  const raw = fields.private_key;
  if (!raw || !String(raw).trim()) return fields;
  const normalized = normalizePemPrivateKey(raw);
  if (normalized === raw) return fields;
  return { ...fields, private_key: normalized };
}

export async function createCredentialAsset(input: {
  ownerUserId: string;
  category: CredentialCategory;
  name: string;
  fields: Record<string, string>;
  remark?: string;
  is_enabled?: boolean;
}): Promise<number> {
  await ensureCredentialTables();
  const conn = await getMysqlConnection();
  try {
    const [result] = await conn.execute<ResultSetHeader>(
      `INSERT INTO ox_credential_assets
       (owner_user_id, category, name, fields_json, is_enabled, remark)
       VALUES (?, ?, ?, ?, ?, ?)`,
      [
        input.ownerUserId,
        input.category,
        input.name.trim().slice(0, 128),
        JSON.stringify(withNormalizedPrivateKey(input.fields)),
        input.is_enabled === false ? 0 : 1,
        (input.remark || '').trim().slice(0, 512) || null,
      ]
    );
    return Number(result.insertId);
  } finally {
    conn.release();
  }
}

export async function updateCredentialAsset(
  id: number,
  ownerUserId: string,
  input: {
    name: string;
    fields: Record<string, string>;
    mergeFields?: boolean;
    remark?: string;
    is_enabled?: boolean;
  }
): Promise<void> {
  await ensureCredentialTables();
  const conn = await getMysqlConnection();
  try {
    const [existing] = await conn.execute<AssetRow[]>(
      `SELECT * FROM ox_credential_assets WHERE id = ? AND owner_user_id = ? LIMIT 1`,
      [id, ownerUserId]
    );
    const row = existing[0];
    if (!row) throw new Error('凭证不存在');

    let fields = input.fields;
    if (input.mergeFields) {
      const prev = parseFieldsJson(row.fields_json);
      fields = { ...prev, ...input.fields };
      const category = row.category as CredentialCategory;
      if (category === 'merchant' || category === 'org' || category === 'developer') {
        const schema = await getCredentialFieldSchema(category);
        for (const def of schema) {
          if (def.secret && !String(input.fields[def.key] || '').trim()) {
            fields[def.key] = prev[def.key] || '';
          }
        }
      }
    }

    await conn.execute(
      `UPDATE ox_credential_assets
       SET name = ?, fields_json = ?, is_enabled = ?, remark = ?
       WHERE id = ? AND owner_user_id = ?`,
      [
        input.name.trim().slice(0, 128),
        JSON.stringify(withNormalizedPrivateKey(fields)),
        input.is_enabled === false ? 0 : 1,
        (input.remark || '').trim().slice(0, 512) || null,
        id,
        ownerUserId,
      ]
    );
  } finally {
    conn.release();
  }
}

export async function deleteCredentialAsset(
  id: number,
  ownerUserId: string
): Promise<void> {
  await ensureCredentialTables();
  const conn = await getMysqlConnection();
  try {
    await conn.execute(
      `DELETE FROM ox_credential_assets WHERE id = ? AND owner_user_id = ?`,
      [id, ownerUserId]
    );
  } finally {
    conn.release();
  }
}

export async function listCredentialProfiles(options: {
  ownerUserId: string;
  enabledOnly?: boolean;
}): Promise<CredentialProfilePublic[]> {
  await ensureCredentialTables();
  const conn = await getMysqlConnection();
  try {
    const enabledClause = options.enabledOnly ? 'AND p.is_enabled = 1' : '';
    const [rows] = await conn.execute<ProfileRow[]>(
      `SELECT p.*,
              m.name AS merchant_asset_name,
              o.name AS org_asset_name,
              d.name AS developer_asset_name,
              d.fields_json AS developer_fields_json
       FROM ox_credential_profiles p
       LEFT JOIN ox_credential_assets m ON m.id = p.merchant_asset_id
       LEFT JOIN ox_credential_assets o ON o.id = p.org_asset_id
       LEFT JOIN ox_credential_assets d ON d.id = p.developer_asset_id
       WHERE p.owner_user_id = ? ${enabledClause}
       ORDER BY p.is_default DESC, p.id DESC`,
      [options.ownerUserId]
    );
    return (rows || []).map(mapProfile);
  } finally {
    conn.release();
  }
}

export async function getCredentialProfileById(
  id: number,
  ownerUserId: string
): Promise<CredentialProfilePublic | null> {
  await ensureCredentialTables();
  const conn = await getMysqlConnection();
  try {
    const [rows] = await conn.execute<ProfileRow[]>(
      `SELECT p.*,
              m.name AS merchant_asset_name,
              o.name AS org_asset_name,
              d.name AS developer_asset_name,
              d.fields_json AS developer_fields_json
       FROM ox_credential_profiles p
       LEFT JOIN ox_credential_assets m ON m.id = p.merchant_asset_id
       LEFT JOIN ox_credential_assets o ON o.id = p.org_asset_id
       LEFT JOIN ox_credential_assets d ON d.id = p.developer_asset_id
       WHERE p.id = ? AND p.owner_user_id = ? LIMIT 1`,
      [id, ownerUserId]
    );
    return rows[0] ? mapProfile(rows[0]) : null;
  } finally {
    conn.release();
  }
}

async function assertAssetOwned(
  assetId: number | null | undefined,
  ownerUserId: string,
  category: CredentialAssetCategory
): Promise<void> {
  if (assetId == null) return;
  const asset = await getCredentialAssetRaw(assetId, ownerUserId);
  if (!asset || asset.category !== category) {
    throw new Error(`无效的${CREDENTIAL_CATEGORY_META[category].label}引用`);
  }
}

/** 仅清除同一网关环境下的默认标记（测/产可各有一个默认） */
async function clearDefaultProfilesForGatewayEnv(
  ownerUserId: string,
  gatewayEnv: 'test' | 'prod',
  exceptId?: number | null
): Promise<void> {
  const profiles = await listCredentialProfiles({ ownerUserId });
  const ids = profiles
    .filter(
      (p) =>
        p.gateway_env === gatewayEnv &&
        p.is_default &&
        (exceptId == null || p.id !== exceptId)
    )
    .map((p) => p.id);
  if (!ids.length) return;
  const conn = await getMysqlConnection();
  try {
    await conn.execute(
      `UPDATE ox_credential_profiles
       SET is_default = 0
       WHERE owner_user_id = ? AND id IN (${ids.map(() => '?').join(',')})`,
      [ownerUserId, ...ids]
    );
  } finally {
    conn.release();
  }
}

async function resolveProfileGatewayEnv(
  ownerUserId: string,
  developerAssetId?: number | null,
  fallbackProfileId?: number | null
): Promise<'test' | 'prod'> {
  if (developerAssetId != null) {
    const asset = await getCredentialAssetRaw(developerAssetId, ownerUserId);
    if (asset?.category === 'developer') {
      return normalizeCredentialGatewayEnv(asset.fields?.env);
    }
  }
  if (fallbackProfileId != null) {
    const cur = await getCredentialProfileById(fallbackProfileId, ownerUserId);
    if (cur) return cur.gateway_env || 'test';
  }
  return 'test';
}

export async function createCredentialProfile(input: {
  ownerUserId: string;
  name: string;
  merchantAssetId?: number | null;
  orgAssetId?: number | null;
  developerAssetId?: number | null;
  remark?: string;
  is_default?: boolean;
  is_enabled?: boolean;
}): Promise<number> {
  await ensureCredentialTables();
  await assertAssetOwned(input.merchantAssetId, input.ownerUserId, 'merchant');
  await assertAssetOwned(input.orgAssetId, input.ownerUserId, 'org');
  await assertAssetOwned(input.developerAssetId, input.ownerUserId, 'developer');

  if (input.is_default) {
    const env = await resolveProfileGatewayEnv(
      input.ownerUserId,
      input.developerAssetId
    );
    await clearDefaultProfilesForGatewayEnv(input.ownerUserId, env);
  }

  const conn = await getMysqlConnection();
  try {
    const [result] = await conn.execute<ResultSetHeader>(
      `INSERT INTO ox_credential_profiles
       (owner_user_id, name, merchant_asset_id, org_asset_id, developer_asset_id, is_default, is_enabled, remark)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        input.ownerUserId,
        input.name.trim().slice(0, 128),
        input.merchantAssetId ?? null,
        input.orgAssetId ?? null,
        input.developerAssetId ?? null,
        input.is_default ? 1 : 0,
        input.is_enabled === false ? 0 : 1,
        (input.remark || '').trim().slice(0, 512) || null,
      ]
    );
    return Number(result.insertId);
  } finally {
    conn.release();
  }
}

export async function updateCredentialProfile(
  id: number,
  ownerUserId: string,
  input: {
    name: string;
    merchantAssetId?: number | null;
    orgAssetId?: number | null;
    developerAssetId?: number | null;
    remark?: string;
    is_default?: boolean;
    is_enabled?: boolean;
  }
): Promise<void> {
  await ensureCredentialTables();
  await assertAssetOwned(input.merchantAssetId, ownerUserId, 'merchant');
  await assertAssetOwned(input.orgAssetId, ownerUserId, 'org');
  await assertAssetOwned(input.developerAssetId, ownerUserId, 'developer');

  if (input.is_default) {
    const env = await resolveProfileGatewayEnv(
      ownerUserId,
      input.developerAssetId,
      id
    );
    await clearDefaultProfilesForGatewayEnv(ownerUserId, env, id);
  }

  const conn = await getMysqlConnection();
  try {
    await conn.execute(
      `UPDATE ox_credential_profiles
       SET name = ?, merchant_asset_id = ?, org_asset_id = ?, developer_asset_id = ?,
           is_default = ?, is_enabled = ?, remark = ?
       WHERE id = ? AND owner_user_id = ?`,
      [
        input.name.trim().slice(0, 128),
        input.merchantAssetId ?? null,
        input.orgAssetId ?? null,
        input.developerAssetId ?? null,
        input.is_default ? 1 : 0,
        input.is_enabled === false ? 0 : 1,
        (input.remark || '').trim().slice(0, 512) || null,
        id,
        ownerUserId,
      ]
    );
  } finally {
    conn.release();
  }
}

export async function deleteCredentialProfile(
  id: number,
  ownerUserId: string
): Promise<void> {
  await ensureCredentialTables();
  const conn = await getMysqlConnection();
  try {
    await conn.execute(
      `DELETE FROM ox_credential_profiles WHERE id = ? AND owner_user_id = ?`,
      [id, ownerUserId]
    );
  } finally {
    conn.release();
  }
}

/** 当前用户启用中的默认凭证组合 id；无则 null */
export async function getDefaultCredentialProfileId(
  ownerUserId: string
): Promise<number | null> {
  await ensureCredentialTables();
  const conn = await getMysqlConnection();
  try {
    const [rows] = await conn.execute<RowDataPacket[]>(
      `SELECT id FROM ox_credential_profiles
       WHERE owner_user_id = ? AND is_default = 1 AND is_enabled = 1
       LIMIT 1`,
      [ownerUserId]
    );
    const id = rows[0]?.id;
    return id != null ? Number(id) : null;
  } finally {
    conn.release();
  }
}

/**
 * 按网关环境选凭证组合：优先该环境下的默认组合，否则任一已启用且绑齐商户+开发参数的组合。
 */
export async function getCredentialProfileIdForGatewayEnv(
  ownerUserId: string,
  gatewayEnv: 'test' | 'prod'
): Promise<number | null> {
  const profiles = await listCredentialProfiles({
    ownerUserId,
    enabledOnly: true,
  });
  const matched = profiles.filter((p) => p.gateway_env === gatewayEnv);
  const preferred =
    matched.find(
      (p) => p.is_default && p.merchant_asset_id && p.developer_asset_id
    ) ||
    matched.find((p) => p.merchant_asset_id && p.developer_asset_id);
  return preferred?.id ?? null;
}

export async function setCredentialProfileDefault(
  id: number,
  ownerUserId: string
): Promise<void> {
  await ensureCredentialTables();
  const profile = await getCredentialProfileById(id, ownerUserId);
  if (!profile) throw new Error('组合不存在');
  if (!profile.is_enabled) throw new Error('已禁用的组合不能设为默认');
  const env = profile.gateway_env || 'test';
  await clearDefaultProfilesForGatewayEnv(ownerUserId, env, id);
  const conn = await getMysqlConnection();
  try {
    await conn.execute(
      `UPDATE ox_credential_profiles SET is_default = 1 WHERE id = ? AND owner_user_id = ?`,
      [id, ownerUserId]
    );
  } finally {
    conn.release();
  }
}

export function normalizeMerchantFields(
  raw: Record<string, unknown> | null | undefined
): MerchantCredentialFields {
  return normalizeFieldsBySchema(raw, getDefaultFieldSchema('merchant')) as MerchantCredentialFields;
}

export function normalizeDeveloperFields(
  raw: Record<string, unknown> | null | undefined
): DeveloperCredentialFields {
  const fields = normalizeFieldsBySchema(raw, getDefaultFieldSchema('developer'));
  return {
    appid: fields.appid || '',
    serial_no: fields.serial_no || '',
    private_key: fields.private_key || '',
    sm4_key: fields.sm4_key || '',
    env: fields.env || 'test',
  };
}
