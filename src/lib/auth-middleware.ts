/**
 * API 授权中间件
 * 用于验证用户登录状态和权限
 */

import { NextResponse } from 'next/server';
import { getAuthCookie, verifyJWT, type JWTPayload } from './jwt-utils';
import { getLoginSecurityByUserId } from './login-security';

export type AuthOptions = {
  /** 允许处于强制改密状态的用户（仅 me / change-password 等白名单接口） */
  allowPendingPasswordChange?: boolean;
};

// 错误类型
export class AuthError extends Error {
  constructor(message: string, public statusCode: number = 401) {
    super(message);
    this.name = 'AuthError';
  }
}

export class ForbiddenError extends Error {
  constructor(message: string = '权限不足') {
    super(message);
    this.name = 'ForbiddenError';
  }
}

/** 需先修改密码后方可访问其他接口 */
export class PasswordChangeRequiredError extends Error {
  readonly code = 'PASSWORD_CHANGE_REQUIRED';
  constructor(message: string = '请先修改密码后再继续使用') {
    super(message);
    this.name = 'PasswordChangeRequiredError';
  }
}

function toUnixSeconds(value: Date | string | null | undefined): number {
  if (!value) return 0;
  const t = value instanceof Date ? value : new Date(value);
  if (Number.isNaN(t.getTime())) return 0;
  return Math.floor(t.getTime() / 1000);
}

/**
 * 校验 JWT 并核对 password_changed_at（改密后旧会话失效）
 */
async function loadValidSession(): Promise<JWTPayload | null> {
  const token = await getAuthCookie();
  if (!token) return null;

  const payload = await verifyJWT(token);
  if (!payload) return null;

  try {
    const security = await getLoginSecurityByUserId(payload.userId);
    if (security?.password_changed_at) {
      const dbPwdAt = toUnixSeconds(security.password_changed_at);
      if (dbPwdAt > (payload.pwdAt ?? 0)) {
        return null;
      }
    }
  } catch {
    // 安全列尚未就绪时，不阻断已签发会话
  }

  return payload;
}

async function assertPasswordChangeAllowed(
  user: JWTPayload,
  options?: AuthOptions
): Promise<void> {
  if (options?.allowPendingPasswordChange) return;
  try {
    const security = await getLoginSecurityByUserId(user.userId);
    if (security?.must_change_password) {
      throw new PasswordChangeRequiredError();
    }
  } catch (error) {
    if (error instanceof PasswordChangeRequiredError) throw error;
    // 旧库无列时忽略
  }
}

/**
 * 获取当前登录用户
 * @returns 用户信息或 null（未登录 / 会话已因改密失效 / 需强制改密且未放行）
 */
export async function getCurrentUser(options?: AuthOptions): Promise<JWTPayload | null> {
  const user = await loadValidSession();
  if (!user) return null;

  if (!options?.allowPendingPasswordChange) {
    try {
      const security = await getLoginSecurityByUserId(user.userId);
      if (security?.must_change_password) {
        return null;
      }
    } catch {
      // 旧库无列时忽略
    }
  }

  return user;
}

/**
 * 要求用户已登录
 * @returns 用户信息
 * @throws AuthError 如果未登录
 * @throws PasswordChangeRequiredError 如果需强制改密且未放行
 */
export async function requireAuth(options?: AuthOptions): Promise<JWTPayload> {
  const user = await loadValidSession();

  if (!user) {
    throw new AuthError('请先登录');
  }

  await assertPasswordChangeAllowed(user, options);

  return user;
}

/**
 * 要求用户是管理员
 * @returns 用户信息
 * @throws ForbiddenError 如果不是管理员
 */
export async function requireAdmin(options?: AuthOptions): Promise<JWTPayload> {
  const user = await requireAuth(options);

  if (user.role !== 'admin') {
    throw new ForbiddenError('需要管理员权限');
  }

  return user;
}

/**
 * 要求用户具有指定角色
 * @param roles 允许的角色列表
 * @returns 用户信息
 */
export async function requireRole(roles: string[], options?: AuthOptions): Promise<JWTPayload> {
  const user = await requireAuth(options);

  if (!roles.includes(user.role)) {
    throw new ForbiddenError('权限不足');
  }

  return user;
}

/**
 * 处理授权错误的响应
 */
export function handleAuthError(error: unknown): NextResponse {
  if (error instanceof PasswordChangeRequiredError) {
    return NextResponse.json(
      {
        success: false,
        error: error.message,
        message: error.message,
        code: error.code,
      },
      { status: 403 }
    );
  }

  if (error instanceof AuthError) {
    return NextResponse.json(
      { success: false, error: error.message, message: error.message },
      { status: error.statusCode }
    );
  }

  if (error instanceof ForbiddenError) {
    return NextResponse.json(
      { success: false, error: error.message, message: error.message },
      { status: 403 }
    );
  }

  // 未知错误
  console.error('Auth error:', error);
  return NextResponse.json(
    { success: false, error: '服务器错误', message: '服务器错误' },
    { status: 500 }
  );
}

/**
 * 包装 API 处理函数，自动处理授权错误
 */
export function withAuth<T>(
  handler: (user: JWTPayload) => Promise<T>
): () => Promise<T | NextResponse> {
  return async () => {
    try {
      const user = await requireAuth();
      return handler(user);
    } catch (error) {
      return handleAuthError(error);
    }
  };
}

/**
 * 包装 API 处理函数，要求管理员权限
 */
export function withAdmin<T>(
  handler: (user: JWTPayload) => Promise<T>
): () => Promise<T | NextResponse> {
  return async () => {
    try {
      const user = await requireAdmin();
      return handler(user);
    } catch (error) {
      return handleAuthError(error);
    }
  };
}
