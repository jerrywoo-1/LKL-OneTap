import { NextRequest, NextResponse } from 'next/server';
import { resolveChatOwner } from '@/lib/chat-owner';
import { ensureVisitorOnResponse } from '@/lib/ensure-visitor-user';
import {
  deleteAiChatSession,
  getAiChatSessionForOwner,
  updateAiChatSessionMeta,
} from '@/storage/repositories/ai-chat-session';
import { publicErrorMessage } from '@/lib/api-error-response';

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
    const ok = await updateAiChatSessionMeta(id, owner, {
      title: typeof body.title === 'string' ? body.title : undefined,
      externalSessionId:
        typeof body.externalSessionId === 'string' ? body.externalSessionId : undefined,
      skillContext:
        body.skillContext === null
          ? null
          : body.skillContext && typeof body.skillContext === 'object'
            ? (body.skillContext as Record<string, unknown>)
            : undefined,
      selectedSkillId:
        body.selectedSkillId === null
          ? null
          : typeof body.selectedSkillId === 'string'
            ? body.selectedSkillId
            : undefined,
    });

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
