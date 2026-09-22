import { NextRequest, NextResponse } from 'next/server';
import {
  getUsersSafe,
  listUsersPaginated,
  createUser,
  getUserStats,
  getUserByUsername,
  getUserByEmail,
  type UserListScope,
} from '@/data/users';
import { hashPassword, validatePasswordStrength } from '@/lib/password-utils';
import { requireAdmin, handleAuthError, AuthError, ForbiddenError } from '@/lib/auth-middleware';
import { registerSchema, formatValidationErrors } from '@/lib/validation-schemas';
import { checkRateLimit, rateLimitExceededResponse } from '@/lib/rate-limit';

// GET - 获取用户列表（需要管理员权限）
export async function GET(request: NextRequest) {
  try {
    const rateLimit = checkRateLimit({
      request,
      key: 'api:users:get',
      limit: 60,
      windowMs: 60 * 1000,
    });
    if (!rateLimit.allowed) {
      return rateLimitExceededResponse(rateLimit.retryAfterSeconds);
    }

    // 验证管理员权限
    await requireAdmin();
    
    const searchParams = request.nextUrl.searchParams;
    const action = searchParams.get('action');
    
    // 获取统计信息
    if (action === 'stats') {
      const stats = await getUserStats();
      return NextResponse.json({
        success: true,
        data: stats,
      });
    }
    
    const scope = searchParams.get('scope') as UserListScope | null;
    if (scope === 'members' || scope === 'visitors' || scope === 'all') {
      const parsedPage = Number.parseInt(searchParams.get('page') || '1', 10);
      const parsedPageSize = Number.parseInt(searchParams.get('pageSize') || '', 10);
      const page = Number.isFinite(parsedPage) && parsedPage > 0 ? parsedPage : 1;
      const defaultPageSize = scope === 'members' ? 10 : 20;
      const pageSize =
        Number.isFinite(parsedPageSize) && parsedPageSize > 0 ? parsedPageSize : defaultPageSize;
      const search = searchParams.get('q') || searchParams.get('search') || '';

      const data = await listUsersPaginated({
        scope,
        page,
        pageSize,
        search,
      });

      return NextResponse.json({
        success: true,
        data,
      });
    }

    // 兼容旧调用：返回全量列表（管理台已改用 scope 分页）
    const users = await getUsersSafe();

    return NextResponse.json({
      success: true,
      data: users,
    });
  } catch (error) {
    return handleAuthError(error);
  }
}

// POST - 创建用户（需要管理员权限）
export async function POST(request: NextRequest) {
  try {
    const rateLimit = checkRateLimit({
      request,
      key: 'api:users:create',
      limit: 20,
      windowMs: 60 * 1000,
    });
    if (!rateLimit.allowed) {
      return rateLimitExceededResponse(rateLimit.retryAfterSeconds);
    }

    // 验证管理员权限
    await requireAdmin();
    
    const body = await request.json();
    const validation = registerSchema.safeParse(body);
    if (!validation.success) {
      return NextResponse.json({
        success: false,
        message: '输入验证失败: ' + formatValidationErrors(validation.error),
      }, { status: 400 });
    }
    const { username, email, password, role } = validation.data;
    
    // 验证密码强度
    const passwordValidation = validatePasswordStrength(password);
    if (!passwordValidation.valid) {
      return NextResponse.json({
        success: false,
        message: passwordValidation.message,
      }, { status: 400 });
    }
    
    // 检查用户名是否已存在
    const existingUsername = await getUserByUsername(username);
    if (existingUsername) {
      return NextResponse.json({
        success: false,
        message: '用户名已存在',
      }, { status: 400 });
    }
    
    // 检查邮箱是否已存在
    const existingEmail = await getUserByEmail(email);
    if (existingEmail) {
      return NextResponse.json({
        success: false,
        message: '邮箱已被注册',
      }, { status: 400 });
    }
    
    // 哈希密码
    const hashedPassword = await hashPassword(password);
    
    // 创建用户
    const newUser = await createUser({
      username,
      email,
      password: hashedPassword,
      role: role || 'developer',
    });
    
    return NextResponse.json({
      success: true,
      data: newUser,
      message: '用户创建成功',
    });
  } catch (error) {
    const err = error as { code?: string; message?: string };
    if (err?.code === 'ER_DUP_ENTRY') {
      return NextResponse.json(
        { success: false, message: '用户名或邮箱已存在' },
        { status: 400 }
      );
    }
    console.error('Create user error:', error);
    if (error instanceof AuthError || error instanceof ForbiddenError) {
      return handleAuthError(error);
    }
    return NextResponse.json(
      { success: false, message: err?.message || '创建用户失败' },
      { status: 500 }
    );
  }
}
