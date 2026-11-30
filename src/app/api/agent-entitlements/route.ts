import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { requireAuth, handleAuthError } from '@/lib/auth-middleware';
import {
  getAgentAppById,
  listEntitlementsForAgentApp,
  upsertAgentEntitlement,
} from '@/lib/agents/agent-apps-store';
import {
  getPublishedOxAgent,
  listPublishedOxAgents,
} from '@/lib/agents/list-open-agents';
import { isUserExpertEnabled } from '@/lib/agents/user-enable-store';

const postSchema = z.object({
  appId: z.number().int().positive(),
  channel_code: z.string().min(1),
  status: z.enum(['active', 'disabled']).optional(),
});

/** GET ?appId= — 某应用已开通；无 appId 返回可开通目录 */
export async function GET(request: NextRequest) {
  try {
    const user = await requireAuth();
    const appIdRaw = request.nextUrl.searchParams.get('appId');
    if (!appIdRaw) {
      const catalog = await listPublishedOxAgents();
      return NextResponse.json({ success: true, data: catalog });
    }
    const appId = Number(appIdRaw);
    if (!Number.isFinite(appId)) {
      return NextResponse.json({ success: false, message: '无效 appId' }, { status: 400 });
    }
    const app = await getAgentAppById(appId);
    if (!app || app.owner_user_id !== user.userId) {
      return NextResponse.json({ success: false, message: '应用不存在' }, { status: 404 });
    }
    const ents = await listEntitlementsForAgentApp(appId);
    return NextResponse.json({ success: true, data: ents });
  } catch (error) {
    return handleAuthError(error);
  }
}

/** POST — 开通 / 停用某 OxAgent */
export async function POST(request: NextRequest) {
  try {
    const user = await requireAuth();
    const body = await request.json();
    const parsed = postSchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json({ success: false, message: '参数无效' }, { status: 400 });
    }
    const app = await getAgentAppById(parsed.data.appId);
    if (!app || app.owner_user_id !== user.userId) {
      return NextResponse.json({ success: false, message: '应用不存在' }, { status: 404 });
    }
    const published = await getPublishedOxAgent(parsed.data.channel_code);
    if (!published) {
      return NextResponse.json(
        { success: false, message: 'Agent 不存在或未上架为 OxAgent' },
        { status: 404 }
      );
    }
    const nextStatus = parsed.data.status || 'active';
    if (
      nextStatus === 'active' &&
      !(await isUserExpertEnabled(user.userId, published.id))
    ) {
      return NextResponse.json(
        {
          success: false,
          message: '请先在「工具 → 专家」为当前账号开通该专家，再授权给应用',
        },
        { status: 400 }
      );
    }
    await upsertAgentEntitlement({
      appId: app.id,
      channelCode: parsed.data.channel_code,
      status: nextStatus,
    });
    return NextResponse.json({ success: true, message: '已更新应用授权' });
  } catch (error) {
    return handleAuthError(error);
  }
}
