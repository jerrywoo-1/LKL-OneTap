import { NextRequest, NextResponse } from 'next/server';
import { clearAuthCookie } from '@/lib/jwt-utils';

/**
 * POST - 用户登出
 * 清除 httpOnly cookie
 */
export async function POST(request: NextRequest) {
  try {
    await clearAuthCookie(request);
    
    return NextResponse.json({
      success: true,
      message: '已退出登录',
    });
  } catch (error) {
    console.error('Logout error:', error);
    return NextResponse.json({
      success: false,
      message: '退出登录失败',
    }, { status: 500 });
  }
}
