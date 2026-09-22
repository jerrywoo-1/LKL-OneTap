import { NextRequest } from 'next/server';
import { callLakalaRealtimeChat } from '@/lib/lakala-ai-realtime';
import { getCurrentUser } from '@/lib/auth-middleware';
import { getAiChannelByCode, getDefaultAiChannel } from '@/lib/ai-channel-db';
import { assertAgentAllowedForRole } from '@/lib/ai-agent-access';
import { checkRateLimit, rateLimitExceededResponse } from '@/lib/rate-limit';
import type { UserRole } from '@/types/auth';

/**
 * 拉卡拉AI 对话接口（与 smart-chat 共用全站默认 Agent 配置）
 * 访客可用，但须通过渠道 allowed_roles 校验，禁止客户端随意指定付费渠道。
 */
export async function POST(request: NextRequest) {
  try {
    const rateLimit = checkRateLimit({
      request,
      key: 'api:ai-chat',
      limit: 30,
      windowMs: 60 * 1000,
    });
    if (!rateLimit.allowed) {
      return rateLimitExceededResponse(rateLimit.retryAfterSeconds);
    }

    const body = await request.json();
    const { message, assistId, sessionId, channelCode } = body;

    if (!message) {
      return Response.json({ error: '消息内容不能为空' }, { status: 400 });
    }

    const authUser = await getCurrentUser();
    const role: UserRole = authUser?.role ?? 'visitor';

    let resolvedChannelCode: string | null =
      typeof channelCode === 'string' && channelCode.trim() ? channelCode.trim() : null;

    if (resolvedChannelCode) {
      const row = await getAiChannelByCode(resolvedChannelCode);
      if (!row) {
        return Response.json({ error: '指定的 AI 渠道不存在' }, { status: 400 });
      }
      try {
        assertAgentAllowedForRole(row, role);
      } catch (e) {
        return Response.json(
          { error: e instanceof Error ? e.message : '无权使用该 AI 渠道' },
          { status: 403 }
        );
      }
    } else {
      const def = await getDefaultAiChannel('home_ai', role);
      if (!def) {
        return Response.json(
          { error: '当前没有可用的 AI Agent，请在系统设置中配置并对访客开放' },
          { status: 503 }
        );
      }
      resolvedChannelCode = def.channel_code;
    }

    const response = await callLakalaRealtimeChat({
      message,
      sessionId,
      channelCode: resolvedChannelCode,
      channelType: 'home_ai',
      assistId,
    });

    if (!response.ok) {
      const errorText = await response.text();
      console.error('[AI Chat] Error response:', response.status, errorText);
      return Response.json(
        { error: `AI服务请求失败: ${response.status}`, detail: errorText },
        { status: response.status }
      );
    }

    const contentType = response.headers.get('content-type') || '';
    if (contentType.includes('text/event-stream') || contentType.includes('application/octet-stream')) {
      const { transformLakalaRealtimeSseStream } = await import('@/lib/lakala-sse-transform');
      const streamBody = response.body
        ? transformLakalaRealtimeSseStream(response.body)
        : null;
      return new Response(streamBody, {
        headers: {
          'Content-Type': 'text/event-stream',
          'Cache-Control': 'no-cache',
          Connection: 'keep-alive',
        },
      });
    }

    const result = await response.json();
    return Response.json(result);
  } catch (error) {
    console.error('[AI Chat] Error:', error);
    return Response.json(
      { error: `服务异常: ${error instanceof Error ? error.message : '未知错误'}` },
      { status: 500 }
    );
  }
}
