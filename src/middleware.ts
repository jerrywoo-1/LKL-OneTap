import { NextResponse } from 'next/server';
import type { NextRequest } from 'next/server';
import { checkRateLimit, rateLimitExceededResponse } from '@/lib/rate-limit';
import { ensureVisitorCookie } from '@/lib/visitor-id';

/**
 * 全站 visitor_id Cookie + API 粗粒度限流。
 */
export function middleware(request: NextRequest) {
  if (request.nextUrl.pathname.startsWith('/api/')) {
    const rl = checkRateLimit({
      request,
      key: 'global:api',
      limit: 300,
      windowMs: 60 * 1000,
    });
    if (!rl.allowed) {
      return rateLimitExceededResponse(rl.retryAfterSeconds);
    }
  }

  const response = NextResponse.next();
  ensureVisitorCookie(response, request);
  return response;
}

export const config = {
  matcher: [
    '/((?!_next/static|_next/image|favicon.ico|.*\\.(?:svg|png|jpg|jpeg|gif|webp|ico)$).*)',
  ],
};
