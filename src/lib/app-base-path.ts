/**
 * 应用挂载前缀。默认 /ai-open-platform，便于与同域名其他项目按路径分开。
 * 可通过 NEXT_PUBLIC_BASE_PATH 覆盖（必须以 / 开头），修改后须重新构建。
 */
function resolveAppBasePath(): string {
  const raw = (process.env.NEXT_PUBLIC_BASE_PATH ?? '').trim().replace(/\/$/, '');
  return raw || '/ai-open-platform';
}

export const APP_BASE_PATH = resolveAppBasePath();

/** 给站内绝对路径加上挂载前缀。已带前缀时原样返回。 */
export function withAppBasePath(path: string): string {
  const normalized = path.startsWith('/') ? path : `/${path}`;
  if (!APP_BASE_PATH) return normalized;
  if (normalized === APP_BASE_PATH || normalized.startsWith(`${APP_BASE_PATH}/`)) {
    return normalized;
  }
  return `${APP_BASE_PATH}${normalized}`;
}

/** 浏览器请求本系统 API 时使用。path 以 /api 开头。 */
export function apiPath(path: string): string {
  return withAppBasePath(path);
}

/** 从地址栏路径去掉挂载前缀，得到站内路由。 */
export function stripAppBasePath(pathname: string): string {
  if (!pathname) return '/';
  if (!APP_BASE_PATH) return pathname;
  if (pathname === APP_BASE_PATH) return '/';
  if (pathname.startsWith(`${APP_BASE_PATH}/`)) {
    return pathname.slice(APP_BASE_PATH.length) || '/';
  }
  return pathname;
}

/** Cookie Path：限定在本系统前缀下，避免同域名其他项目带上登录态。 */
export function appCookiePath(): string {
  return APP_BASE_PATH || '/';
}
