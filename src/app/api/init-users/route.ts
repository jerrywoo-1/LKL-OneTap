import { NextRequest, NextResponse } from 'next/server';
import { initializeDefaultUsers, getUserStats } from '@/data/users';
import { requireAdmin, handleAuthError } from '@/lib/auth-middleware';
import { checkRateLimit, rateLimitExceededResponse } from '@/lib/rate-limit';
import { publicErrorMessage } from '@/lib/api-error-response';

// POST - 初始化默认用户（仅管理员，防滥用限流）
export async function POST(request: NextRequest) {
  try {
    const rateLimit = checkRateLimit({
      request,
      key: 'api:init-users',
      limit: 10,
      windowMs: 60 * 60 * 1000,
    });
    if (!rateLimit.allowed) {
      return rateLimitExceededResponse(rateLimit.retryAfterSeconds);
    }

    await requireAdmin();
    await initializeDefaultUsers();
    const stats = await getUserStats();

    return NextResponse.json({
      success: true,
      message: '用户数据初始化完成',
      data: stats,
    });
  } catch (error) {
    if (error instanceof Error && (error.name === 'AuthError' || error.name === 'ForbiddenError')) {
      return handleAuthError(error);
    }
    console.error('init-users error:', error);
    return NextResponse.json(
      {
        success: false,
        message: publicErrorMessage(error, '初始化用户数据失败'),
      },
      { status: 500 }
    );
  }
}
