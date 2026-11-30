import { NextRequest, NextResponse } from 'next/server';
import { resolveChatOwner } from '@/lib/chat-owner';
import { ensureVisitorOnResponse } from '@/lib/ensure-visitor-user';
import {
  deleteAiChatSession,
  getAiChatSessionForOwner,
  updateAiChatSessionMeta,
} from '@/storage/repositories/ai-chat-session';
import { publicErrorMessage } from '@/lib/api-error-response';

export const dynamic = 'force-dynamic';

type RouteContext = { params: Promise<{ id: string }> };

export async function GET(request: NextRequest, context: RouteContext) {
  try {
    const { id } = await context.params;
    const owner = await resolveChatOwner(request);
    if (!owner) {
      return NextResponse.json({ success: false, message: '无法识别访客身份' }, { status: 401 });
    }

    const session = await getAiChatSessionForOwner(id, owner);
    if (!session) {
      return NextResponse.json({ success: false, message: '会话不存在' }, { status: 404 });
    }

    const response = NextResponse.json({ success: true, data: session });
    await ensureVisitorOnResponse(request, response);
    return response;
  } catch (error) {
    console.error('[ai-chat-sessions/[id] GET]', error);
    return NextResponse.json(
      { success: false, message: publicErrorMessage(error, '获取会话详情失败') },
      { status: 500 }
    );
  }
}

export async function PATCH(request: NextRequest, context: RouteContext) {
  try {
    const { id } = await context.params;
    const owner = await resolveChatOwner(request);
    if (!owner) {
      return NextResponse.json({ success: false, message: '无法识别访客身份' }, { status: 401 });
    }

    const body = await request.json();
    // 只写入请求里真正带的字段。若始终带 pinned: undefined，hasOwnProperty 仍为 true，
    // 会把 is_pinned 误写成 0（改标题 / 写 skillContext / 记 conversationId 时冲掉置顶）。
    const patch: {
      title?: string;
      externalSessionId?: string;
      skillContext?: Record<string, unknown> | null;
      selectedSkillId?: string | null;
      pinned?: boolean;
    } = {};
    if (typeof body.title === 'string') patch.title = body.title;
    if (typeof body.externalSessionId === 'string') {
      patch.externalSessionId = body.externalSessionId;
    }
    if (body.skillContext === null) {
      patch.skillContext = null;
    } else if (body.skillContext && typeof body.skillContext === 'object') {
      patch.skillContext = body.skillContext as Record<string, unknown>;
    }
    if (body.selectedSkillId === null) {
      patch.selectedSkillId = null;
    } else if (typeof body.selectedSkillId === 'string') {
      patch.selectedSkillId = body.selectedSkillId;
    }
    if (typeof body.pinned === 'boolean') patch.pinned = body.pinned;

    const ok = await updateAiChatSessionMeta(id, owner, patch);

    if (!ok) {
      return NextResponse.json({ success: false, message: '会话不存在' }, { status: 404 });
    }

    const response = NextResponse.json({ success: true });
    await ensureVisitorOnResponse(request, response);
    return response;
  } catch (error) {
    console.error('[ai-chat-sessions/[id] PATCH]', error);
    return NextResponse.json(
      { success: false, message: publicErrorMessage(error, '更新会话失败') },
      { status: 500 }
    );
  }
}

export async function DELETE(request: NextRequest, context: RouteContext) {
  try {
    const { id } = await context.params;
    const owner = await resolveChatOwner(request);
    if (!owner) {
      return NextResponse.json({ success: false, message: '无法识别访客身份' }, { status: 401 });
    }

    const ok = await deleteAiChatSession(id, owner);
    if (!ok) {
      return NextResponse.json({ success: false, message: '会话不存在' }, { status: 404 });
    }

    const response = NextResponse.json({ success: true });
    await ensureVisitorOnResponse(request, response);
    return response;
  } catch (error) {
    console.error('[ai-chat-sessions/[id] DELETE]', error);
    return NextResponse.json(
      { success: false, message: publicErrorMessage(error, '删除会话失败') },
      { status: 500 }
    );
  }
}
