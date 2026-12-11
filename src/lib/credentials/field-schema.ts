/**
 * 凭证类别字段定义：中文标签 + 主字段名（key）+ 多别名（对接不同 API 参数名）
 */
import type { CredentialCategory } from '@/lib/credentials/types';

export type CredentialFieldDefinition = {
  /** 存储与展示用的主字段名（英文 snake_case 推荐） */
  key: string;
  /** 中文标签 */
  label: string;
  /** 对接 API 时可能出现的其他参数名 */
  aliases: string[];
  required?: boolean;
  secret?: boolean;
  description?: string;
};

export const DEFAULT_MERCHANT_FIELD_SCHEMA: CredentialFieldDefinition[] = [
  {
    key: 'merchant_no',
    label: '商户号',
    aliases: ['mch_id', 'merchantNo', 'merchant_id', 'mch_no', 'merIds', 'mer_ids'],
    required: true,
    description: '拉卡拉商户号（下载中心等接口可用 merIds 别名注入）',
  },
  {
    key: 'term_no',
    label: '终端号',
    aliases: ['term_id', 'termNo', 'device_id', 'terminal_no'],
    description: '终端/设备号',
  },
  {
    key: 'user_id',
    label: '下载中心用户 Id',
    aliases: ['userId', 'nbill_user_id'],
    description: '下载中心 / 账单类接口的 userId；可按环境配置',
  },
  {
    key: 'env',
    label: '环境',
    aliases: ['environment', 'env_type'],
    description: 'test / prod：切换测/产时过滤商户列表；新建默认跟当前环境',
  },
];

export const DEFAULT_ORG_FIELD_SCHEMA: CredentialFieldDefinition[] = [
  {
    key: 'org_no',
    label: '渠道号',
    aliases: [
      'channel_no',
      'channel_id',
      'channelNo',
      'chnl_no',
      'orgNo',
      'orgCode',
      'orgNos',
      'org_nos',
    ],
    description: '机构/渠道接入标识（下载中心可用 orgNos 别名注入）',
  },
  {
    key: 'env',
    label: '环境',
    aliases: ['environment', 'env_type'],
    description: 'test / prod：切换测/产时过滤渠道列表；新建默认跟当前环境',
  },
];

export const DEFAULT_DEVELOPER_FIELD_SCHEMA: CredentialFieldDefinition[] = [
  {
    key: 'appid',
    label: 'AppID',
    aliases: ['app_id', 'client_id'],
    required: true,
  },
  {
    key: 'serial_no',
    label: '证书序列号',
    aliases: ['serialNo', 'cert_serial_no', 'certificate_serial'],
    required: true,
  },
  {
    key: 'private_key',
    label: '私钥',
    aliases: [],
    required: true,
    secret: true,
  },
  {
    key: 'sm4_key',
    label: 'SM4 密钥',
    aliases: ['sm4Key', 'sm4'],
    secret: true,
  },
  {
    key: 'env',
    label: '环境',
    aliases: ['environment', 'env_type'],
    description:
      'test / prod：决定 Skill 真实调用档案的测试或生产网关（与开发参数中的证书、AppID 配套）',
  },
  {
    key: 'user_id',
    label: '下载中心用户 Id',
    aliases: ['userId', 'nbill_user_id'],
    description:
      '下载中心 / 账单类接口的 userId；可与商户信息二选一填写，开发参数优先',
  },
];

const DEFAULT_SCHEMAS: Partial<Record<CredentialCategory, CredentialFieldDefinition[]>> = {
  merchant: DEFAULT_MERCHANT_FIELD_SCHEMA,
  org: DEFAULT_ORG_FIELD_SCHEMA,
  developer: DEFAULT_DEVELOPER_FIELD_SCHEMA,
};

export function getDefaultFieldSchema(
  category: CredentialCategory
): CredentialFieldDefinition[] {
  const base = DEFAULT_SCHEMAS[category];
  if (!base) return [];
  return base.map((f) => ({
    ...f,
    aliases: [...(f.aliases || [])],
  }));
}

function normalizeKey(raw: string): string {
  return String(raw || '')
    .trim()
    .replace(/[\s-]+/g, '_')
    .replace(/[^a-zA-Z0-9_]/g, '')
    .toLowerCase();
}

export function sanitizeFieldSchema(
  raw: unknown,
  fallback: CredentialFieldDefinition[]
): CredentialFieldDefinition[] {
  if (!Array.isArray(raw) || raw.length === 0) return fallback;

  const seen = new Set<string>();
  const out: CredentialFieldDefinition[] = [];

  for (const item of raw) {
    if (!item || typeof item !== 'object') continue;
    const o = item as Record<string, unknown>;
    const key = normalizeKey(String(o.key || ''));
    if (!key || seen.has(key)) continue;
    seen.add(key);

    const aliasesRaw = Array.isArray(o.aliases) ? o.aliases : [];
    const aliases = [
      ...new Set(
        aliasesRaw
          .map((a) => normalizeKey(String(a)))
          .filter((a) => a && a !== key)
      ),
    ];

    out.push({
      key,
      label: String(o.label || key).trim().slice(0, 64) || key,
      aliases,
      required: Boolean(o.required),
      secret: Boolean(o.secret),
      description: o.description != null ? String(o.description).slice(0, 256) : undefined,
    });
  }

  return out.length > 0 ? out : fallback;
}

/** 按 schema 规范化资产字段值（仅保留 schema 中定义的 key） */
export function normalizeFieldsBySchema(
  raw: Record<string, unknown> | null | undefined,
  schema: CredentialFieldDefinition[]
): Record<string, string> {
  const r = raw || {};
  const out: Record<string, string> = {};
  for (const def of schema) {
    const direct = r[def.key];
    let val = direct != null ? String(direct).trim() : '';
    if (!val) {
      for (const alias of def.aliases) {
        const av = r[alias];
        if (av != null && String(av).trim()) {
          val = String(av).trim();
          break;
        }
      }
    }
    out[def.key] = val;
  }
  return out;
}

export function validateFieldsBySchema(
  fields: Record<string, string>,
  schema: CredentialFieldDefinition[]
): string | null {
  const missing = schema
    .filter((d) => d.required)
    .filter((d) => !String(fields[d.key] || '').trim())
    .map((d) => d.label);
  if (missing.length > 0) {
    return `请填写必填项：${missing.join('、')}`;
  }
  return null;
}

/**
 * 将库内/运营已保存的 schema 与默认 schema 合并：
 * 补全新字段，并为同 key 并入默认别名（不覆盖运营已改的 label/required）。
 */
export function mergeFieldSchemaWithDefaults(
  current: CredentialFieldDefinition[],
  defaults: CredentialFieldDefinition[]
): CredentialFieldDefinition[] {
  const byKey = new Map<string, CredentialFieldDefinition>();
  for (const f of current) {
    const k = normalizeKey(f.key);
    if (!k) continue;
    byKey.set(k, {
      ...f,
      key: f.key || k,
      aliases: [...(f.aliases || [])],
    });
  }
  for (const d of defaults) {
    const k = normalizeKey(d.key);
    if (!k) continue;
    const existing = byKey.get(k);
    if (!existing) {
      byKey.set(k, {
        ...d,
        aliases: [...(d.aliases || [])].map((a) => normalizeKey(a)).filter(Boolean),
      });
      continue;
    }
    const aliasSet = new Set<string>([
      ...existing.aliases.map((a) => normalizeKey(a)).filter(Boolean),
      ...(d.aliases || []).map((a) => normalizeKey(a)).filter(Boolean),
    ]);
    aliasSet.delete(k);
    existing.aliases = [...aliasSet];
    if (!existing.description && d.description) {
      existing.description = d.description;
    }
  }
  const out: CredentialFieldDefinition[] = [];
  const seen = new Set<string>();
  for (const d of defaults) {
    const k = normalizeKey(d.key);
    const f = byKey.get(k);
    if (f && !seen.has(k)) {
      out.push(f);
      seen.add(k);
    }
  }
  for (const [k, f] of byKey) {
    if (!seen.has(k)) out.push(f);
  }
  return out;
}

/** 构建「参数名 → 值」映射，供 Skill / API 按任意别名注入 */
export function buildCredentialParamMap(
  fields: Record<string, string>,
  schema: CredentialFieldDefinition[]
): Record<string, string> {
  const map: Record<string, string> = {};
  for (const def of schema) {
    const val = String(fields[def.key] || '').trim();
    if (!val) continue;
    const primary = normalizeKey(def.key);
    if (primary) map[primary] = val;
    // 兼容未规范化的直接查找
    map[def.key] = val;
    for (const alias of def.aliases) {
      if (!alias) continue;
      map[alias] = val;
      const nk = normalizeKey(alias);
      if (nk) map[nk] = val;
    }
  }
  return map;
}

/** 根据 API 参数名从 paramMap 取值（已含别名） */
export function resolveCredentialParamValue(
  paramName: string,
  paramMap: Record<string, string>
): string | undefined {
  const key = normalizeKey(paramName);
  if (!key) return undefined;
  const val = paramMap[key];
  return val != null && String(val).trim() ? String(val).trim() : undefined;
}

export function fieldLabelWithKey(def: CredentialFieldDefinition): string {
  const aliasHint =
    def.aliases.length > 0 ? ` · 别名 ${def.aliases.join(', ')}` : '';
  return `${def.label} (${def.key})${aliasHint}`;
}

export function mergeFieldSchemas(
  merchant: CredentialFieldDefinition[],
  developer: CredentialFieldDefinition[]
): CredentialFieldDefinition[] {
  return [...merchant, ...developer];
}
