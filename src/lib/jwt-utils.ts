/**
 * JWT 工具函数
 * 用于生成和验证认证令牌
 */

import { SignJWT, jwtVerify } from 'jose';
import type { NextRequest } from 'next/server';
import { cookies } from 'next/headers';
import { appCookiePath } from '@/lib/app-base-path';
import type { User, UserRole } from '@/types/auth';

// JWT 密钥（从环境变量获取，必须配置）
const getJwtSecret = () => {
  const secret = process.env.JWT_SECRET;
  if (!secret) {
    throw new Error('缺少 JWT_SECRET 环境变量，无法进行认证签发');
  }
  return new TextEncoder().encode(secret);
};

// Token 有效期（7天）
const TOKEN_EXPIRY = '7d';

// Cookie 名称
export const AUTH_COOKIE_NAME = 'auth_token';

/**
 * 是否对认证 Cookie 使用 Secure（仅 HTTPS 传输）。
 * - 显式设置 AUTH_COOKIE_SECURE 时优先采用。
 * - 传入 request 时：根据 X-Forwarded-Proto / URL 协议判断（HTTP 直连测试环境无需再配环境变量）。
 * - 未传 request 时：与旧行为一致，生产环境默认 Secure（兼容脚本等非请求场景）。
 */
export function resolveAuthCookieSecure(request?: NextRequest): boolean {
  const v = process.env.AUTH_COOKIE_SECURE?.trim().toLowerCase();
  if (v === 'false' || v === '0' || v === 'no') return false;
  if (v === 'true' || v === '1' || v === 'yes') return true;
  if (request) {
    const forwarded = request.headers.get('x-forwarded-proto')?.split(',')[0]?.trim().toLowerCase();
    if (forwarded === 'https') return true;
    if (forwarded === 'http') return false;
    const proto = request.nextUrl.protocol.replace(':', '').toLowerCase();
    return proto === 'https';
  }
  return process.env.NODE_ENV === 'production';
}

// JWT Payload 类型
export interface JWTPayload {
  userId: string;
  username: string;
  email: string;
  role: UserRole;
  /** 签发时的 password_changed_at（unix 秒）；用于改密后使旧会话失效 */
  pwdAt: number;
  iat: number;
  exp: number;
}

function toUnixSeconds(value: Date | string | null | undefined): number {
  if (!value) return 0;
  const t = value instanceof Date ? value : new Date(value);
  if (Number.isNaN(t.getTime())) return 0;
  return Math.floor(t.getTime() / 1000);
}

/**
 * 生成 JWT Token
 * @param passwordChangedAt 当前 password_changed_at，写入 pwdAt 声明供会话失效校验
 */
export async function generateJWT(
  user: Pick<User, 'id' | 'username' | 'email' | 'role'>,
  options?: { passwordChangedAt?: Date | string | null }
): Promise<string> {
  const secret = getJwtSecret();

  const token = await new SignJWT({
    userId: user.id,
    username: user.username,
    email: user.email ?? '',
    role: user.role,
    pwdAt: toUnixSeconds(options?.passwordChangedAt),
  })
    .setProtectedHeader({ alg: 'HS256' })
    .setIssuedAt()
    .setExpirationTime(TOKEN_EXPIRY)
    .sign(secret);

  return token;
}

/**
 * 验证 JWT Token（不校验会话版本；会话失效见 auth-middleware）
 */
export async function verifyJWT(token: string): Promise<JWTPayload | null> {
  try {
    const secret = getJwtSecret();
    const { payload } = await jwtVerify(token, secret);

    return {
      userId: payload.userId as string,
      username: payload.username as string,
      email: payload.email as string,
      role: payload.role as UserRole,
      pwdAt: typeof payload.pwdAt === 'number' ? payload.pwdAt : 0,
      iat: payload.iat as number,
      exp: payload.exp as number,
    };
  } catch {
    return null;
  }
}

/**
 * 设置认证 Cookie（登录时传入 request，以便 HTTP 内网与 HTTPS 自动选用正确的 Secure）
 */
export async function setAuthCookie(token: string, request?: NextRequest): Promise<void> {
  const cookieStore = await cookies();
  
  cookieStore.set(AUTH_COOKIE_NAME, token, {
    httpOnly: true,  // 防止 JavaScript 访问（XSS 防护）
    secure: resolveAuthCookieSecure(request),
    sameSite: 'strict', // CSRF 防护
    maxAge: 60 * 60 * 24 * 7, // 7天
    path: appCookiePath(),
  });
}

/**
 * 获取认证 Cookie
 */
export async function getAuthCookie(): Promise<string | undefined> {
  const cookieStore = await cookies();
  return cookieStore.get(AUTH_COOKIE_NAME)?.value;
}

/**
 * 清除认证 Cookie（须与登录时使用相同的 Secure 判定，否则浏览器可能无法清除）
 */
export async function clearAuthCookie(request?: NextRequest): Promise<void> {
  const cookieStore = await cookies();
  // 通过设置过期时间为过去来清除 cookie
  cookieStore.set(AUTH_COOKIE_NAME, '', {
    httpOnly: true,
    secure: resolveAuthCookieSecure(request),
    sameSite: 'strict',
    maxAge: 0, // 立即过期
    expires: new Date(0), // 设置过期日期为过去
    path: appCookiePath(),
  });
}
