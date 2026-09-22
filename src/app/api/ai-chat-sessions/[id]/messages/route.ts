import { NextRequest, NextResponse } from 'next/server';
import { resolveChatOwner } from '@/lib/chat-owner';
import { ensureVisitorOnResponse } from '@/lib/ensure-visitor-user';
import {
  appendAiChatMessages,
  replaceAiLastAssistantMessage,
} from '@/storage/repositories/ai-chat-session';
import { publicErrorMessage } from '@/lib/api-error-response';

type RouteContext = { params: Promise<{ id: string }> };

export async function POST(request: NextRequest, context: RouteContext) {
  try {
    const { id } = await context.params;
    const owner = await resolveChatOwner(request);
    if (!owner) {
      return NextResponse.json({ success: false, message: '无法识别访客身份' }, { status: 401 });
    }

    const body = await request.json();
    const messages = Array.isArray(body.messages) ? body.messages : [];
    if (messages.length === 0) {
      return NextResponse.json({ success: false, message: '消息不能为空' }, { status: 400 });
    }

    const normalized = messages
      .filter((m: { role?: string; content?: string }) => m.role && m.content)
      .map((m: { role: string; content: string; images?: string[] }) => ({
        role: m.role,
        content: String(m.content).slice(0, 50000),
        images: Array.isArray(m.images) ? m.images.slice(0, 3) : undefined,
      }));

    const result = await appendAiChatMessages(id, owner, normalized);
    if (!result.ok) {
      return NextResponse.json({ success: false, message: '会话不存在' }, { status: 404 });
    }

    const response = NextResponse.json({
      success: true,
      data: { messageIds: result.messageIds },
    });
    await ensureVisitorOnResponse(request, response);
    return response;
  } catch (error) {
    console.error('[ai-chat-sessions/[id]/messages POST]', error);
    return NextResponse.json(
      { success: false, message: publicErrorMessage(error, '保存消息失败') },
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
    const content = typeof body.content === 'string' ? body.content.trim() : '';
    if (!content) {
      return NextResponse.json({ success: false, message: '回复内容不能为空' }, { status: 400 });
    }

    const ok = await replaceAiLastAssistantMessage(id, owner, content);
    if (!ok) {
      return NextResponse.json({ success: false, message: '会话或消息不存在' }, { status: 404 });
    }

    const response = NextResponse.json({ success: true });
    await ensureVisitorOnResponse(request, response);
    return response;
  } catch (error) {
    console.error('[ai-chat-sessions/[id]/messages PATCH]', error);
    return NextResponse.json(
      { success: false, message: publicErrorMessage(error, '更新消息失败') },
      { status: 500 }
    );
  }
}
