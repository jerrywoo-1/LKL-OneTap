import { NextRequest, NextResponse } from 'next/server';
import { requireAuth, handleAuthError } from '@/lib/auth-middleware';
import { listOpenInvocationsForOwner } from '@/lib/skills/skill-apps-store';

/** 当前用户的对客 Skill 调用记录 */
export async function GET(request: NextRequest) {
  try {
    const user = await requireAuth();
    const page = Number(request.nextUrl.searchParams.get('page') || '1');
    const pageSize = Number(request.nextUrl.searchParams.get('pageSize') || '20');
    const appIdRaw = request.nextUrl.searchParams.get('appId');
    const appId = appIdRaw ? Number(appIdRaw) : undefined;

    const data = await listOpenInvocationsForOwner({
      ownerUserId: user.userId,
      appId: Number.isFinite(appId) ? appId : undefined,
      page: Number.isFinite(page) ? page : 1,
      pageSize: Number.isFinite(pageSize) ? pageSize : 20,
    });
    return NextResponse.json({ success: true, data });
  } catch (error) {
    return handleAuthError(error);
  }
}
