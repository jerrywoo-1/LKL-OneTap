import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import {
  checkRateLimit,
  rateLimitExceededResponse,
} from '@/lib/rate-limit';
import {
  requireAgentApiKey,
  agentApiKeyErrorResponse,
} from '@/lib/agents/agent-api-key-auth';
import { startOpenAgentChat } from '@/lib/agents/chat-agent-open';

const bodySchema = z.object({
  message: z.string().min(1),
  session_id: z.string().min(1).optional(),
  agent_id: z.string().min(1).optional(),
  skill_id: z.string().min(1).optional(),
  model_provider_id: z.string().min(1).optional(),
  history: z
    .array(
      z.object({
        role: z.enum(['user', 'assistant']),
        content: z.string(),
      })
    )
    .optional(),
});

/** POST /api/v1/agents/chat — OxAgent 会话式调用（SSE） */
export async function POST(request: NextRequest) {
  let auth;
  try {
    auth = await requireAgentApiKey(request);
  } catch (error) {
    return agentApiKeyErrorResponse(error);
  }

  const limited = checkRateLimit({
    request,
    key: `v1-agents-chat:${auth.app.id}`,
    limit: 60,
    windowMs: 60_000,
  });
  if (!limited.allowed) {
    return rateLimitExceededResponse(limited.retryAfterSeconds);
  }

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json(
      { success: false, code: 'INVALID_JSON', message: '请求体须为 JSON' },
      { status: 400 }
    );
  }

  const parsed = bodySchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      {
        success: false,
        code: 'INVALID_PARAMS',
        message: '请提供 message',
        issues: parsed.error.issues,
      },
      { status: 400 }
    );
  }

  const started = await startOpenAgentChat({
    app: auth.app,
    body: parsed.data,
    via: 'http',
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
}
