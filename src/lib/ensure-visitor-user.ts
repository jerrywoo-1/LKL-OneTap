import type { NextRequest } from 'next/server';
import type { NextResponse } from 'next/server';
import { getCurrentUser } from '@/lib/auth-middleware';
import { ensureVisitorCookie } from '@/lib/visitor-id';
import { upsertVisitorUser } from '@/data/users';
import { VisitorCreateBlockedError } from '@/lib/visitor-create-guard';
import type { User } from '@/types/auth';
import { getClientIp } from '@/lib/rate-limit';

function getClientIP(request: NextRequest): string | undefined {
  const ip = getClientIp(request);
  return ip === 'unknown' ? undefined : ip;
}

/** 确保 visitor Cookie 存在；仅未登录访客才同步 users 表。返回访客用户（已登录 JWT 时返回 null） */
export async function ensureVisitorOnResponse(
  request: NextRequest,
  response: NextResponse
): Promise<User | null> {
  const visitorId = ensureVisitorCookie(response, request);

  const authUser = await getCurrentUser();
  if (authUser) {
    return null;
  }

  if (!visitorId) {
    return null;
  }

  try {
    return await upsertVisitorUser(
      visitorId,
      {
        userAgent: request.headers.get('user-agent') || undefined,
        ipAddress: getClientIP(request),
      },
      { request }
    );
  } catch (err) {
    if (err instanceof VisitorCreateBlockedError) {
      return null;
    }
    console.warn('[ensureVisitorOnResponse] 同步访客用户失败:', err);
    return null;
  }
}
