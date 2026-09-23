import type { NextRequest } from 'next/server';
import type { NextResponse } from 'next/server';
import { resolveAuthCookieSecure } from '@/lib/jwt-utils';
import { appCookiePath } from '@/lib/app-base-path';
import {
  VISITOR_ID_LENGTH,
  VISITOR_ID_REGEX,
  generateRandomAlphanumericId,
} from '@/lib/user-id';

export const VISITOR_COOKIE_NAME = 'lkl_visitor_id';
export const VISITOR_COOKIE_MAX_AGE = 60 * 60 * 24 * 365;

/** 历史访客 Cookie（迁移前），仍接受以保证会话不断 */
const LEGACY_VISITOR_UUID_REGEX =
  /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

export function isLegacyVisitorUuid(id: string): boolean {
  return LEGACY_VISITOR_UUID_REGEX.test(id);
}

export function isValidVisitorId(id: string): boolean {
  return VISITOR_ID_REGEX.test(id) || isLegacyVisitorUuid(id);
}

export function generateVisitorId(): string {
  return generateRandomAlphanumericId(VISITOR_ID_LENGTH);
}

export function getVisitorIdFromRequest(request: NextRequest): string | null {
  const raw = request.cookies.get(VISITOR_COOKIE_NAME)?.value;
  if (!raw || !isValidVisitorId(raw)) return null;
  return raw;
}

/** 在响应上写入 visitor Cookie（缺失或无效时生成新 ID） */
export function ensureVisitorCookie(response: NextResponse, request: NextRequest): string {
  const existing = getVisitorIdFromRequest(request);
  if (existing) return existing;

  const visitorId = generateVisitorId();
  response.cookies.set(VISITOR_COOKIE_NAME, visitorId, {
    httpOnly: true,
    secure: resolveAuthCookieSecure(request),
    sameSite: 'lax',
    maxAge: VISITOR_COOKIE_MAX_AGE,
    path: appCookiePath(),
  });
  return visitorId;
}
