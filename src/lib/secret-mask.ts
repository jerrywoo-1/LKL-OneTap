/**
 * 敏感凭证脱敏（API 响应与表单占位）
 */

const MASK_PLACEHOLDER = '******';

/** schema 中 password 类型及常见密钥字段 */
export const SECRET_CONFIG_KEYS = new Set([
  'access_token',
  'app_secret',
  'api_key',
  'private_key',
  'sm4_key',
  'password',
  'secret',
  'token',
]);

export function isSecretConfigKey(key: string): boolean {
  const k = key.toLowerCase();
  if (SECRET_CONFIG_KEYS.has(k)) return true;
  return k.includes('secret') || k.includes('token') || k.endsWith('_key');
}

export function maskSecret(value: string | null | undefined): string | null {
  if (value == null) return null;
  const s = String(value).trim();
  if (!s) return null;
  if (s.length <= 8) return MASK_PLACEHOLDER;
  // 保留 oxak_ / oxsk_ 前缀，避免脱敏后变成 oxak****… 导致前端误判「不以 oxak_ 开头」
  const known = s.match(/^(oxak_|oxsk_)/i);
  if (known) {
    const prefix = known[1];
    return `${prefix}****${s.slice(-4)}`;
  }
  return `${s.slice(0, 4)}****${s.slice(-4)}`;
}

/** 是否为脱敏占位（前端回传时不得覆盖库内真值） */
export function isMaskedSecretPlaceholder(value: unknown): boolean {
  if (typeof value !== 'string') return false;
  const s = value.trim();
  if (!s) return false;
  if (s === MASK_PLACEHOLDER || s === '****') return true;
  // 前4****后4
  if (/^.{1,8}\*{4,}.{1,8}$/.test(s) && s.includes('****')) return true;
  if (/^\*+$/.test(s)) return true;
  return false;
}

export function maskConfigValues(
  values: Record<string, string | number | boolean> | null | undefined,
  options?: { secretKeys?: string[] }
): Record<string, string | number | boolean> {
  if (!values || typeof values !== 'object') return {};
  const secretKeys = new Set(
    (options?.secretKeys || []).map((k) => k.toLowerCase())
  );
  const out: Record<string, string | number | boolean> = {};
  for (const [key, raw] of Object.entries(values)) {
    const treatAsSecret =
      secretKeys.has(key.toLowerCase()) || isSecretConfigKey(key);
    if (treatAsSecret && typeof raw === 'string' && raw.trim()) {
      out[key] = maskSecret(raw) || MASK_PLACEHOLDER;
    } else {
      out[key] = raw;
    }
  }
  return out;
}

/** 合并更新：传入脱敏占位则保留原值 */
export function mergeConfigValuesPreservingSecrets(
  existing: Record<string, string | number | boolean> | null | undefined,
  incoming: Record<string, string | number | boolean>
): Record<string, string | number | boolean> {
  const base = { ...(existing || {}) };
  for (const [key, value] of Object.entries(incoming)) {
    if (isSecretConfigKey(key) && isMaskedSecretPlaceholder(value)) {
      continue;
    }
    if (
      isSecretConfigKey(key) &&
      typeof value === 'string' &&
      value.trim() === '' &&
      base[key]
    ) {
      // 空串表示不修改已有密钥
      continue;
    }
    base[key] = value;
  }
  return base;
}

export function secretPresenceFlags(
  values: Record<string, string | number | boolean> | null | undefined
): Record<string, boolean> {
  const flags: Record<string, boolean> = {};
  if (!values) return flags;
  for (const [key, raw] of Object.entries(values)) {
    if (!isSecretConfigKey(key)) continue;
    flags[`has_${key}`] = typeof raw === 'string' ? Boolean(raw.trim()) : raw != null;
  }
  return flags;
}
