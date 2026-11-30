import { NextRequest, NextResponse } from 'next/server';
import { getCurrentUser } from '@/lib/auth-middleware';
import { resolveChatOwner } from '@/lib/chat-owner';
import { ensureVisitorOnResponse } from '@/lib/ensure-visitor-user';
import { getAiChannelByCode, getDefaultAiChannel } from '@/lib/ai-channel-db';
import { assertAgentAllowedForRole } from '@/lib/ai-agent-access';
import type { UserRole } from '@/types/auth';
import {
  createAiChatSession,
  listAiChatSessions,
} from '@/storage/repositories/ai-chat-session';
import type { ChatSessionChannel } from '@/types/chat-session';
import { publicErrorMessage } from '@/lib/api-error-response';

export const dynamic = 'force-dynamic';

/** 存量会话数据中的 channel 值，不可改 */
const ONETAP_CHANNEL: ChatSessionChannel = 'labao';

function noStoreJson(body: unknown, init?: { status?: number }) {
  const response = NextResponse.json(body, init);
  response.headers.set('Cache-Control', 'no-store');
  return response;
}

export async function GET(request: NextRequest) {
  try {
    const owner = await resolveChatOwner(request);
    if (!owner) {
      return noStoreJson({ success: false, message: '无法识别访客身份' }, { status: 401 });
    }

    const channel =
      (request.nextUrl.searchParams.get('channel') as ChatSessionChannel | null) ||
      ONETAP_CHANNEL;
    const sessions = await listAiChatSessions(owner, channel);

    const response = noStoreJson({ success: true, data: sessions });
    await ensureVisitorOnResponse(request, response);
    return response;
  } catch (error) {
    const err = error as { code?: string };
    if (err?.code === 'ER_NO_SUCH_TABLE') {
      const response = noStoreJson({ success: true, data: [] });
      await ensureVisitorOnResponse(request, response);
      return response;
    }
    console.error('[ai-chat-sessions GET]', error);
    return noStoreJson(
      { success: false, message: publicErrorMessage(error, '获取会话列表失败') },
      { status: 500 }
    );
  }
}

export async function POST(request: NextRequest) {
  try {
    const owner = await resolveChatOwner(request);
    if (!owner) {
      return NextResponse.json({ success: false, message: '无法识别访客身份' }, { status: 401 });
    }

    const body = await request.json();
    const channel = (body.channel || ONETAP_CHANNEL) as ChatSessionChannel;
    const title = typeof body.title === 'string' ? body.title : '新任务';
    const sourceApiId =
      typeof body.sourceApiId === 'string' && body.sourceApiId.trim()
        ? body.sourceApiId.trim()
        : null;
    const externalSessionId =
      typeof body.externalSessionId === 'string' ? body.externalSessionId : undefined;
    const authUser = await getCurrentUser();
    const role = (authUser?.role ?? 'visitor') as UserRole;
    let aiChannelCode: string | null = null;

    const requestedCode =
      typeof body.aiChannelCode === 'string' && body.aiChannelCode.trim()
        ? body.aiChannelCode.trim()
        : null;

    const def = await getDefaultAiChannel('home_ai', role);

    if (requestedCode) {
      const agent = await getAiChannelByCode(requestedCode);
      if (!agent) {
        return NextResponse.json(
          { success: false, message: '所选 Agent 不存在' },
          { status: 400 }
        );
      }
      if (agent.channel_type !== 'home_ai') {
        return NextResponse.json(
          { success: false, message: '所选 Agent 类型不匹配' },
          { status: 400 }
        );
      }
      try {
        assertAgentAllowedForRole(agent, role);
      } catch (e) {
        return NextResponse.json(
          { success: false, message: e instanceof Error ? e.message : '无权使用该 Agent' },
          { status: 403 }
        );
      }
      aiChannelCode = agent.channel_code;
    } else {
      aiChannelCode = def?.channel_code ?? null;
    }

    const session = await createAiChatSession(owner, {
      title,
      channel,
      externalSessionId,
      aiChannelCode,
      sourceApiId,
    });

    const response = NextResponse.json({ success: true, data: session });
    await ensureVisitorOnResponse(request, response);
    return response;
  } catch (error) {
    const err = error as { code?: string };
    if (err?.code === 'ER_NO_SUCH_TABLE') {
      return NextResponse.json(
        {
          success: false,
          message:
            'OneTap 会话表未初始化，请执行 scripts/migrations/add-ai-chat-sessions.sql',
        },
        { status: 503 }
      );
    }
    console.error('[ai-chat-sessions POST]', error);
    return NextResponse.json(
      { success: false, message: publicErrorMessage(error, '创建会话失败') },
      { status: 500 }
    );
  }
}
