/**
 * 应用挂载前缀。默认 /onetap，与同域名下的其他项目（开发者平台 /developer、八爪鱼
 * /connector）按路径分开。若要改成别的前缀或挂在根路径，设置 NEXT_PUBLIC_BASE_PATH
 * （必须以 / 开头，根路径设为 /）后重新构建。
 */
function resolveAppBasePath(): string {
  const raw = (process.env.NEXT_PUBLIC_BASE_PATH ?? '').trim().replace(/\/+$/, '');
  if (raw === '/') return '';
  return raw || '/onetap';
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
  let path = pathname;
  // 兼容误写的双重前缀（/onetap/onetap/…）
  while (path === APP_BASE_PATH || path.startsWith(`${APP_BASE_PATH}/`)) {
    if (path === APP_BASE_PATH) return '/';
    path = path.slice(APP_BASE_PATH.length) || '/';
  }
  return path;
}

/** Cookie Path：限定在本系统前缀下，避免同域名其他项目带上登录态。 */
export function appCookiePath(): string {
  return APP_BASE_PATH || '/';
}

/**
 * 对外 Open API / MCP / curl 用的站点根 = Origin + 挂载前缀。
 * 开发者平台渠道「OneTap API 根地址」应填这个值（例如 https://host/onetap），
 * 再拼接 /api/v1/agents/chat。
 */
export function publicSiteBase(origin?: string): string {
  const o = String(origin || '')
    .trim()
    .replace(/\/+$/, '');
  if (!o) return APP_BASE_PATH || '';
  return `${o}${APP_BASE_PATH}`;
}

/** 浏览器当前页面对外 API 根（含 /onetap）。SSR 回退占位。 */
export function browserPublicSiteBase(): string {
  if (typeof window === 'undefined') {
    return publicSiteBase('https://<host>');
  }
  return publicSiteBase(window.location.origin);
}

/**
 * 是否像「只填了 Origin、漏了默认挂载前缀」。
 * 用于测连/报错提示；不在跨仓客户端里自动改写对方 base（对方 APP_BASE_PATH 可能不同）。
 */
export function looksMissingAppBasePath(baseUrl: string): boolean {
  if (!APP_BASE_PATH) return false;
  const u = String(baseUrl || '')
    .trim()
    .replace(/\/+$/, '');
  if (!u) return false;
  if (u.endsWith(APP_BASE_PATH) || u.includes(`${APP_BASE_PATH}/`)) {
    return false;
  }
  try {
    const parsed = new URL(u);
    return parsed.pathname === '' || parsed.pathname === '/';
  } catch {
    return !u.includes(APP_BASE_PATH);
  }
}
