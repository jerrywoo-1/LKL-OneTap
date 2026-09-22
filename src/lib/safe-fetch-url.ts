/**
 * 文档/URL 抓取 SSRF 防护：仅允许拉卡拉开放平台官方文档域名。
 * 可通过环境变量 DOC_FETCH_ALLOWED_HOSTS 追加（逗号分隔）。
 */

const DEFAULT_ALLOWED_HOSTS = ['o.lakala.com', 'open.lakala.com'] as const;

function resolveAllowedHosts(): Set<string> {
  const fromEnv = (process.env.DOC_FETCH_ALLOWED_HOSTS || '')
    .split(',')
    .map((h) => h.trim().toLowerCase())
    .filter(Boolean);
  return new Set<string>([...DEFAULT_ALLOWED_HOSTS, ...fromEnv]);
}

export function getDocFetchAllowedHosts(): string[] {
  return Array.from(resolveAllowedHosts()).sort();
}

export class UnsafeFetchUrlError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'UnsafeFetchUrlError';
  }
}

/**
 * 校验 URL 是否允许由服务端发起抓取。
 * 通过则返回规范化后的 URL 字符串；失败抛出 UnsafeFetchUrlError。
 */
export function assertAllowedDocFetchUrl(rawUrl: string): string {
  const trimmed = typeof rawUrl === 'string' ? rawUrl.trim() : '';
  if (!trimmed) {
    throw new UnsafeFetchUrlError('请提供有效的文档链接');
  }

  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    throw new UnsafeFetchUrlError('文档链接格式无效，请输入完整的 http(s) 链接');
  }

  const protocol = parsed.protocol.toLowerCase();
  if (protocol !== 'https:' && protocol !== 'http:') {
    throw new UnsafeFetchUrlError('仅支持 http/https 文档链接');
  }

  if (parsed.username || parsed.password) {
    throw new UnsafeFetchUrlError('文档链接不允许包含用户名或密码');
  }

  const host = parsed.hostname.toLowerCase();
  if (!host || host === 'localhost' || host.endsWith('.localhost')) {
    throw new UnsafeFetchUrlError('不允许访问本地或内网地址');
  }

  // 拒绝字面量 IP（含 IPv6），避免直连内网/元数据
  if (/^\d{1,3}(\.\d{1,3}){3}$/.test(host) || host.includes(':')) {
    throw new UnsafeFetchUrlError('不允许使用 IP 地址作为文档链接主机');
  }

  const allowed = resolveAllowedHosts();
  if (!allowed.has(host)) {
    throw new UnsafeFetchUrlError(
      `仅支持拉卡拉开放平台文档域名（${getDocFetchAllowedHosts().join('、')}）`
    );
  }

  const port = parsed.port;
  if (port && port !== '80' && port !== '443') {
    throw new UnsafeFetchUrlError('文档链接仅允许使用标准端口');
  }

  return parsed.toString();
}
