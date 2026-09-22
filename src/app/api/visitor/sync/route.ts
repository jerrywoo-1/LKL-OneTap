import { NextRequest, NextResponse } from 'next/server';
import { getCurrentUser } from '@/lib/auth-middleware';
import { ensureVisitorOnResponse } from '@/lib/ensure-visitor-user';
import { checkRateLimit, rateLimitExceededResponse } from '@/lib/rate-limit';

/** 未登录访客首次访问时同步 users 表，并返回系统分配的访客用户名 */
export async function GET(request: NextRequest) {
  try {
    const rateLimit = checkRateLimit({
      request,
      key: 'api:visitor:sync',
      limit: 60,
      windowMs: 60 * 1000,
    });
    if (!rateLimit.allowed) {
      return rateLimitExceededResponse(rateLimit.retryAfterSeconds);
    }

    const authUser = await getCurrentUser();
    if (authUser) {
      return NextResponse.json({ success: true, data: { user: null } });
    }

    const draft = NextResponse.json({ success: true, data: { user: null } });
    const user = await ensureVisitorOnResponse(request, draft);

    const response = NextResponse.json({ success: true, data: { user } });
    draft.cookies.getAll().forEach((cookie) => {
      response.cookies.set(cookie);
    });
    return response;
  } catch (error) {
    console.error('[visitor/sync]', error);
    return NextResponse.json({ success: false, message: '访客同步失败' }, { status: 500 });
  }
}
