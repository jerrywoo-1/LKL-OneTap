/**
 * 远程 MCP 鉴权：把目录 authFields + 用户填写值 → HTTP Headers。
 * 兼容主流形态：Bearer Token、自定义 Header（如合合 x-ti-*）。
 */
import type { ConnectorAuthField } from '@/lib/connectors/types';

export type RemoteMcpAuthBuildResult =
  | { ok: true; headers: Record<string, string> }
  | { ok: false; missing: string[]; message: string };

function resolveInject(
  field: ConnectorAuthField
): 'bearer' | 'header' | 'none' {
  if (field.inject === 'bearer' || field.inject === 'header' || field.inject === 'none') {
    return field.inject;
  }
  // 兼容旧数据：有 headerName → header；密钥字段默认 Bearer；其余不注入
  if (field.headerName?.trim()) return 'header';
  if (field.secret || field.key === 'api_key' || field.key === 'authorization') {
    return 'bearer';
  }
  return 'none';
}

/** 校验必填鉴权字段是否齐 */
export function missingRequiredAuthFields(
  authFields: ConnectorAuthField[],
  fields: Record<string, string>
): string[] {
  const missing: string[] = [];
  for (const field of authFields) {
    if (field.required === false) continue;
    if (resolveInject(field) === 'none' && !field.secret) continue;
    if (!String(fields[field.key] || '').trim()) {
      missing.push(field.label || field.key);
    }
  }
  return missing;
}

/**
 * 组装远程 MCP 请求头（不含 Content-Type / Accept / Session）。
 * - inject=bearer → Authorization: Bearer <value>（多个时取第一个非空）
 * - inject=header → 自定义头名
 */
export function buildRemoteMcpAuthHeaders(
  authFields: ConnectorAuthField[],
  fields: Record<string, string>
): RemoteMcpAuthBuildResult {
  const missing = missingRequiredAuthFields(authFields, fields);
  if (missing.length) {
    return {
      ok: false,
      missing,
      message: `还缺少：${missing.join('、')}`,
    };
  }

  const headers: Record<string, string> = {};
  let bearerSet = false;

  for (const field of authFields) {
    const value = String(fields[field.key] || '').trim();
    if (!value) continue;
    const inject = resolveInject(field);
    if (inject === 'none') continue;
    if (inject === 'bearer') {
      if (!bearerSet) {
        // 已含 Bearer / 官方要求原样 Authorization 时不再重复加前缀
        headers.Authorization = /^(Bearer|Basic)\s+/i.test(value)
          ? value
          : `Bearer ${value}`;
        bearerSet = true;
      }
      continue;
    }
    const headerName = String(field.headerName || '').trim();
    if (!headerName) {
      return {
        ok: false,
        missing: [field.label || field.key],
        message: `字段 ${field.key} 声明为自定义 Header，但未配置 headerName`,
      };
    }
    headers[headerName] = value;
  }

  // 无任何注入且无声明字段：允许无鉴权 MCP（少见）
  if (
    authFields.length > 0 &&
    Object.keys(headers).length === 0 &&
    authFields.some((f) => resolveInject(f) !== 'none')
  ) {
    return {
      ok: false,
      missing: authFields.map((f) => f.label || f.key),
      message: '还没有可用的鉴权信息',
    };
  }

  return { ok: true, headers };
}

/** 兼容旧调用：从 headers 或 fields 取一个可用于日志脱敏的密钥样本 */
export function pickAuthSecretSample(
  authFields: ConnectorAuthField[],
  fields: Record<string, string>
): string {
  for (const field of authFields) {
    if (!field.secret) continue;
    const value = String(fields[field.key] || '').trim();
    if (value) return value;
  }
  for (const key of ['api_key', 'authorization', 'token', 'access_token', 'secret_code']) {
    const value = String(fields[key] || '').trim();
    if (value) return value;
  }
  return '';
}
