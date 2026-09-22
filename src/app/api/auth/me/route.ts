import { NextRequest, NextResponse } from 'next/server';
import { getCurrentUser } from '@/lib/auth-middleware';
import { getUserById, touchPlatformUserLastSeen } from '@/data/users';
import { getLoginSecurityByUserId } from '@/lib/login-security';
import { getClientIp } from '@/lib/rate-limit';

function getClientIP(request: NextRequest): string | undefined {
  const ip = getClientIp(request);
  return ip === 'unknown' ? undefined : ip;
}

/**
 * GET - 获取当前登录用户信息
 * 从 httpOnly cookie 中读取 JWT 并验证；节流更新平台用户最后活跃时间
 */
export async function GET(request: NextRequest) {
  try {
    const jwtUser = await getCurrentUser({ allowPendingPasswordChange: true });

    if (!jwtUser) {
      return NextResponse.json(
        {
          success: false,
          message: '未登录',
        },
        { status: 401 }
      );
    }

    try {
      await touchPlatformUserLastSeen(jwtUser.userId, {
        userAgent: request.headers.get('user-agent') || undefined,
        ipAddress: getClientIP(request),
      });
    } catch (e) {
      console.warn('[auth/me] 更新最后活跃时间失败:', e);
    }

    const dbUser = await getUserById(jwtUser.userId);
    let mustChangePassword = false;
    try {
      const security = await getLoginSecurityByUserId(jwtUser.userId);
      mustChangePassword = Boolean(security?.must_change_password);
    } catch {
      // 旧库无列时忽略
    }

    const user = dbUser
      ? (({ password: _pw, ...rest }) => ({
          ...rest,
          mustChangePassword,
        }))(dbUser)
      : {
          id: jwtUser.userId,
          username: jwtUser.username,
          email: jwtUser.email,
          role: jwtUser.role,
          mustChangePassword,
        };

    return NextResponse.json({
      success: true,
      user,
    });
  } catch (error) {
    console.error('Get current user error:', error);
    return NextResponse.json(
      {
        success: false,
        message: '获取用户信息失败',
      },
      { status: 500 }
    );
  }
}
