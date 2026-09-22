import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import {
  checkRateLimit,
  rateLimitExceededResponse,
} from '@/lib/rate-limit';
import {
  requireSkillApiKey,
  skillApiKeyErrorResponse,
} from '@/lib/skills/skill-api-key-auth';
import { chatPublishedSkill } from '@/lib/skills/chat-skill-open';

const bodySchema = z.object({
  message: z.string().min(1),
  session_id: z.string().min(1).optional(),
  skill_id: z.string().min(1).optional(),
  dry_run: z.boolean().optional(),
  confirm_token: z.string().min(1).optional(),
});

/** POST /api/v1/skills/chat — 会话式调用（自然语言为主） */
export async function POST(request: NextRequest) {
  let auth;
  try {
    auth = await requireSkillApiKey(request);
  } catch (error) {
    return skillApiKeyErrorResponse(error);
  }

  const limited = checkRateLimit({
    request,
    key: `v1-skills-chat:${auth.app.id}`,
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

  try {
    const result = await chatPublishedSkill({
      app: auth.app,
      body: {
        message: parsed.data.message,
        session_id: parsed.data.session_id,
        skill_id: parsed.data.skill_id,
        dry_run: parsed.data.dry_run,
        confirm_token: parsed.data.confirm_token,
      },
      via: 'http',
    });
    const status =
      result.code === 'SKILL_NOT_FOUND'
        ? 404
        : result.status === 'error' && !result.success
          ? 400
          : 200;
    return NextResponse.json(result, { status });
  } catch (error) {
    const msg = error instanceof Error ? error.message : '调用失败';
    return NextResponse.json(
      { success: false, code: 'INTERNAL', message: msg },
      { status: 500 }
    );
  }
}
