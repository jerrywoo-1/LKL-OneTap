import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { requireAuth, handleAuthError } from '@/lib/auth-middleware';
import { getAgentAppById } from '@/lib/agents/agent-apps-store';
import { startOpenAgentChat } from '@/lib/agents/chat-agent-open';

type Ctx = { params: Promise<{ id: string }> };

const bodySchema = z.object({
  message: z.string().min(1),
  session_id: z.string().min(1).optional(),
  agent_id: z.string().min(1).optional(),
  skill_id: z.string().min(1).optional(),
});

/** 站内试跑：登录态，不暴露明文 Key */
export async function POST(request: NextRequest, context: Ctx) {
  try {
    const user = await requireAuth();
    const { id } = await context.params;
    const appId = Number(id);
    if (!Number.isFinite(appId)) {
      return NextResponse.json({ success: false, message: '无效应用 id' }, { status: 400 });
    }
    const app = await getAgentAppById(appId);
    if (!app || app.owner_user_id !== user.userId) {
      return NextResponse.json({ success: false, message: '应用不存在' }, { status: 404 });
    }
    if (app.status !== 'active') {
      return NextResponse.json({ success: false, message: '应用已停用' }, { status: 400 });
    }

    const body = await request.json();
    const parsed = bodySchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json(
        { success: false, message: '请提供 message' },
        { status: 400 }
      );
    }

    const started = await startOpenAgentChat({
      app,
      body: parsed.data,
      via: 'console',
    });
    if (!started.ok) {
      return NextResponse.json(started.body, { status: started.status });
    }

    return new Response(started.data.stream, {
      headers: {
        'Content-Type': 'text/event-stream; charset=utf-8',
        'Cache-Control': 'no-cache, no-transform',
        Connection: 'keep-alive',
        'X-Request-Id': started.data.requestId,
        'X-Session-Id': started.data.sessionId,
        'X-Agent-Id': started.data.channelCode,
      },
    });
  } catch (error) {
    return handleAuthError(error);
  }
}
