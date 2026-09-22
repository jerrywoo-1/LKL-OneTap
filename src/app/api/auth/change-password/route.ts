import { NextRequest, NextResponse } from 'next/server';
import { getUserById, updateUser } from '@/data/users';
import {
  hashPassword,
  isPasswordHashed,
  validatePasswordStrength,
  verifyPassword,
} from '@/lib/password-utils';
import { requireAuth, handleAuthError } from '@/lib/auth-middleware';
import { generateJWT, setAuthCookie } from '@/lib/jwt-utils';
import { z } from 'zod';
import { formatValidationErrors, passwordSchema } from '@/lib/validation-schemas';
import {
  getLoginSecurityByUserId,
  insertSecurityAuditLog,
  markPasswordChanged,
} from '@/lib/login-security';
import { checkRateLimit, rateLimitExceededResponse, getClientIp } from '@/lib/rate-limit';

const changePasswordSchema = z.object({
  currentPassword: z.string().min(1, '请输入当前密码'),
  newPassword: passwordSchema,
});

function getClientIP(request: NextRequest): string | undefined {
  const ip = getClientIp(request);
  return ip === 'unknown' ? undefined : ip;
}

/** 已登录用户修改密码（支持强制改密场景） */
export async function POST(request: NextRequest) {
  try {
    const authUser = await requireAuth({ allowPendingPasswordChange: true });

    const rateLimit = checkRateLimit({
      request,
      key: `api:auth:change-password:${authUser.userId}`,
      limit: 10,
      windowMs: 60 * 1000,
    });
    if (!rateLimit.allowed) {
      return rateLimitExceededResponse(rateLimit.retryAfterSeconds);
    }

    const body = await request.json();
    const validation = changePasswordSchema.safeParse(body);
    if (!validation.success) {
      return NextResponse.json(
        {
          success: false,
          message: '输入验证失败: ' + formatValidationErrors(validation.error),
        },
        { status: 400 }
      );
    }

    const { currentPassword, newPassword } = validation.data;
    const strength = validatePasswordStrength(newPassword);
    if (!strength.valid) {
      return NextResponse.json(
        { success: false, message: strength.message },
        { status: 400 }
      );
    }

    const user = await getUserById(authUser.userId);
    if (!user?.password) {
      return NextResponse.json(
        { success: false, message: '用户不存在或无法改密' },
        { status: 400 }
      );
    }

    let currentOk = false;
    if (isPasswordHashed(user.password)) {
      currentOk = await verifyPassword(currentPassword, user.password);
    } else {
      currentOk = user.password === currentPassword;
    }

    if (!currentOk) {
      await insertSecurityAuditLog({
        userId: user.id,
        userName: user.username,
        activityType: 'password_change',
        apiName: '修改密码',
        success: false,
        ip: getClientIP(request),
        userAgent: request.headers.get('user-agent') || undefined,
        errorMessage: '当前密码不正确',
      });
      return NextResponse.json(
        { success: false, message: '当前密码不正确' },
        { status: 401 }
      );
    }

    if (currentPassword === newPassword) {
      return NextResponse.json(
        { success: false, message: '新密码不能与当前密码相同' },
        { status: 400 }
      );
    }

    const hashed = await hashPassword(newPassword);
    await updateUser(user.id, { password: hashed });
    await markPasswordChanged(user.id);

    const security = await getLoginSecurityByUserId(user.id);
    const token = await generateJWT(user, {
      passwordChangedAt: security?.password_changed_at,
    });
    await setAuthCookie(token, request);

    await insertSecurityAuditLog({
      userId: user.id,
      userName: user.username,
      activityType: 'password_change',
      apiName: '修改密码',
      success: true,
      ip: getClientIP(request),
      userAgent: request.headers.get('user-agent') || undefined,
    });

    return NextResponse.json({
      success: true,
      message: '密码已更新，请妥善保管',
      mustChangePassword: false,
    });
  } catch (error) {
    return handleAuthError(error);
  }
}
