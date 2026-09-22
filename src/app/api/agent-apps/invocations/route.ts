import { NextRequest, NextResponse } from 'next/server';
import { requireAuth, handleAuthError } from '@/lib/auth-middleware';
import { listAgentOpenInvocationsForOwner } from '@/lib/agents/agent-apps-store';

/** GET /api/agent-apps/invocations — 我的 OxAgent Open 请求日志 */
export async function GET(request: NextRequest) {
  try {
    const user = await requireAuth();
    const page = Number(request.nextUrl.searchParams.get('page') || '1');
    const pageSize = Number(request.nextUrl.searchParams.get('pageSize') || '20');
    const appIdRaw = request.nextUrl.searchParams.get('appId');
    const appId = appIdRaw ? Number(appIdRaw) : undefined;
    const data = await listAgentOpenInvocationsForOwner({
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
