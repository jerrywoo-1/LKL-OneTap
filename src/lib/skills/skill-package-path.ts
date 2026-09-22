/** 规范化包内路径，禁止 ..（客户端/服务端均可使用） */
export function normalizePackageInnerPath(raw: string): string | null {
  const normalized = raw.replace(/\\/g, '/').replace(/^\/+/, '').trim();
  if (!normalized || normalized.includes('..')) return null;
  return normalized;
}

/**
 * 在 zip 条目路径列表中解析用户请求的路径。
 * 支持：精确匹配 → 后缀匹配（包内常有根目录前缀）→ 文件名唯一匹配。
 */
export function resolvePackageInnerPath(
  zipPaths: string[],
  innerPath: string
): string | null {
  const normalized = normalizePackageInnerPath(innerPath);
  if (!normalized) return null;

  const normalizedPaths = zipPaths
    .map((p) => normalizePackageInnerPath(p))
    .filter((p): p is string => !!p);

  if (normalizedPaths.includes(normalized)) return normalized;

  const suffixHits = normalizedPaths.filter(
    (p) => p === normalized || p.endsWith(`/${normalized}`)
  );
  if (suffixHits.length === 1) return suffixHits[0];

  const base = normalized.split('/').pop() || normalized;
  const baseHits = normalizedPaths.filter(
    (p) => (p.split('/').pop() || p) === base
  );
  if (baseHits.length === 1) return baseHits[0];

  return null;
}
