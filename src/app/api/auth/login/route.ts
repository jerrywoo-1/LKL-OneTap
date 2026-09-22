import { NextRequest, NextResponse } from 'next/server';
import {
  getUserByEmail,
  getUserById,
  updateUser,
  deleteVisitorUser,
  isVisitorUser,
  touchPlatformUserLastSeen,
} from '@/data/users';
import { verifyPassword, isPasswordHashed, hashPassword } from '@/lib/password-utils';
import { generateJWT, setAuthCookie } from '@/lib/jwt-utils';
import { loginSchema, formatValidationErrors } from '@/lib/validation-schemas';
import { checkRateLimit, rateLimitExceededResponse, getClientIp } from '@/lib/rate-limit';
import { getVisitorIdFromRequest } from '@/lib/visitor-id';
import { mergeVisitorSessionsToUser } from '@/storage/repositories/chat-session';
import { mergeVisitorAiSessionsToUser } from '@/storage/repositories/ai-chat-session';
import {
  clearLoginFailures,
  ensureLoginSecuritySchema,
  getLoginSecurityByUserId,
  insertSecurityAuditLog,
  isIpScopedAccountLocked,
  ipScopedLockRemainingSeconds,
  LOCKOUT_MINUTES,
  MAX_FAILED_LOGIN_ATTEMPTS,
  recordLoginFailure,
} from '@/lib/login-security';

function getClientIP(request: NextRequest): string | undefined {
  const ip = getClientIp(request);
  return ip === 'unknown' ? undefined : ip;
}

export async function POST(request: NextRequest) {
  try {
    const rateLimit = checkRateLimit({
      request,
      key: 'api:auth:login',
      limit: 10,
      windowMs: 60 * 1000,
    });
    if (!rateLimit.allowed) {
      return rateLimitExceededResponse(rateLimit.retryAfterSeconds);
    }

    const body = await request.json();
    const validation = loginSchema.safeParse(body);
    if (!validation.success) {
      return NextResponse.json(
        {
          success: false,
          message: '输入验证失败: ' + formatValidationErrors(validation.error),
        },
        { status: 400 }
      );
    }

    const { email, password } = validation.data;
    const normalizedEmail = email.trim().toLowerCase();
    const clientIp = getClientIP(request);
    const userAgent = request.headers.get('user-agent') || undefined;

    await ensureLoginSecuritySchema();

    const user = await getUserByEmail(normalizedEmail);

    if (!user) {
      await insertSecurityAuditLog({
        userName: normalizedEmail,
        activityType: 'login_failed',
        apiName: '登录',
        success: false,
        ip: clientIp,
        userAgent,
        errorMessage: '用户不存在',
      });
      return NextResponse.json(
        { success: false, message: '邮箱或密码错误' },
        { status: 401 }
      );
    }

    if (isVisitorUser(user) || !user.password) {
      return NextResponse.json(
        {
          success: false,
          message: '访客账号无法登录，请先注册或联系管理员',
        },
        { status: 401 }
      );
    }

    // 仅按 (账号, IP) 锁定，避免攻击者锁死合法用户其他网络
    if (isIpScopedAccountLocked(user.id, clientIp)) {
      const secs = ipScopedLockRemainingSeconds(user.id, clientIp);
      const mins = Math.max(1, Math.ceil(secs / 60));
      await insertSecurityAuditLog({
        userId: user.id,
        userName: user.username,
        activityType: 'account_locked',
        apiName: '登录',
        success: false,
        ip: clientIp,
        userAgent,
        errorMessage: '当前 IP 账户已锁定',
      });
      return NextResponse.json(
        {
          success: false,
          message: `当前网络登录失败过多，请 ${mins} 分钟后再试（连续失败 ${MAX_FAILED_LOGIN_ATTEMPTS} 次）`,
          code: 'ACCOUNT_LOCKED',
          lockedMinutes: mins,
        },
        { status: 423 }
      );
    }

    let passwordValid = false;

    if (isPasswordHashed(user.password)) {
      passwordValid = await verifyPassword(password, user.password);
    } else {
      passwordValid = user.password === password;
      if (passwordValid) {
        try {
          const hashed = await hashPassword(password);
          await updateUser(user.id, { password: hashed });
        } catch (e) {
          console.error('明文密码迁移为哈希失败:', e);
        }
      }
    }

    if (!passwordValid) {
      const fail = await recordLoginFailure(user.id, clientIp);
      await insertSecurityAuditLog({
        userId: user.id,
        userName: user.username,
        activityType: fail.locked ? 'account_locked' : 'login_failed',
        apiName: '登录',
        success: false,
        ip: clientIp,
        userAgent,
        activityData: { attempts: fail.attempts },
        errorMessage: fail.locked ? '触发当前 IP 账户锁定' : '密码错误',
      });

      if (fail.locked) {
        return NextResponse.json(
          {
            success: false,
            message: `连续失败 ${MAX_FAILED_LOGIN_ATTEMPTS} 次，当前网络已暂时锁定 ${LOCKOUT_MINUTES} 分钟`,
            code: 'ACCOUNT_LOCKED',
            lockedMinutes: LOCKOUT_MINUTES,
          },
          { status: 423 }
        );
      }

      return NextResponse.json(
        {
          success: false,
          message: `邮箱或密码错误（还可尝试 ${MAX_FAILED_LOGIN_ATTEMPTS - fail.attempts} 次）`,
        },
        { status: 401 }
      );
    }

    await clearLoginFailures(user.id, clientIp);

    const securityAfter = await getLoginSecurityByUserId(user.id);
    const token = await generateJWT(user, {
      passwordChangedAt: securityAfter?.password_changed_at,
    });
    await setAuthCookie(token, request);

    const visitorId = getVisitorIdFromRequest(request);
    if (visitorId) {
      try {
        await mergeVisitorSessionsToUser(visitorId, user.id);
        await mergeVisitorAiSessionsToUser(visitorId, user.id);
        await deleteVisitorUser(visitorId);
      } catch (e) {
        console.warn('[login] 合并访客会话失败:', e);
      }
    }

    try {
      await touchPlatformUserLastSeen(
        user.id,
        {
          userAgent,
          ipAddress: clientIp,
        },
        { force: true }
      );
    } catch (e) {
      console.warn('[login] 更新最后活跃时间失败:', e);
    }

    const refreshed = await getUserById(user.id);
    const userForResponse = refreshed ?? user;
    const { password: _, ...userWithoutPassword } = userForResponse;
    const mustChange = Boolean(securityAfter?.must_change_password);

    await insertSecurityAuditLog({
      userId: user.id,
      userName: user.username,
      activityType: 'login_success',
      apiName: '登录',
      success: true,
      ip: clientIp,
      userAgent,
      activityData: { must_change_password: mustChange },
    });

    return NextResponse.json({
      success: true,
      user: {
        ...userWithoutPassword,
        mustChangePassword: mustChange,
      },
      mustChangePassword: mustChange,
      message: mustChange ? '登录成功，请立即修改密码' : '登录成功',
      code: mustChange ? 'PASSWORD_CHANGE_REQUIRED' : undefined,
    });
  } catch (error) {
    console.error('Login error:', error);
    return NextResponse.json(
      {
        success: false,
        message: '登录失败',
      },
      { status: 500 }
    );
  }
}
