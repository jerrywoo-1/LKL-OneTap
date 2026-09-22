/**
 * 对客 Open API 统一入口的请求处理（invoke / confirm）
 */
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
import {
  confirmPublishedSkill,
  invokePublishedSkill,
} from '@/lib/skills/invoke-skill-open';
import type { SkillApp } from '@/lib/skills/skill-apps-store';

export const openInvokeBodySchema = z.object({
  skill_id: z.string().min(1),
  tool_id: z.string().min(1).optional(),
  input: z.string().optional(),
  params: z.record(z.string(), z.unknown()).optional(),
  context: z.record(z.string(), z.unknown()).optional(),
  dry_run: z.boolean().optional(),
  session_id: z.string().optional(),
});

export const openConfirmBodySchema = z.object({
  confirm_token: z.string().min(1),
  /** 可选；不传则从 confirm_token 解析 */
  skill_id: z.string().min(1).optional(),
  session_id: z.string().optional(),
});

function jsonStatus(result: {
  success: boolean;
  status: string;
  code?: string;
}): number {
  if (result.code === 'SKILL_NOT_FOUND') return 404;
  if (result.code === 'UNAUTHORIZED') return 401;
  if (result.status === 'error' && !result.success) return 400;
  if (result.code === 'CONFIRM_INVALID') return 400;
  return 200;
}

async function parseJsonBody(request: NextRequest): Promise<
  { ok: true; body: unknown } | { ok: false; response: NextResponse }
> {
  try {
    return { ok: true, body: await request.json() };
  } catch {
    return {
      ok: false,
      response: NextResponse.json(
        { success: false, code: 'INVALID_JSON', message: '请求体须为 JSON' },
        { status: 400 }
      ),
    };
  }
}

export async function handleOpenInvokeHttp(
  request: NextRequest,
  skillIdFromPath?: string
): Promise<NextResponse> {
  let auth: { app: SkillApp };
  try {
    auth = await requireSkillApiKey(request);
  } catch (error) {
    return skillApiKeyErrorResponse(error);
  }

  const limited = checkRateLimit({
    request,
    key: `v1-skills-invoke:${auth.app.id}`,
    limit: 60,
    windowMs: 60_000,
  });
  if (!limited.allowed) {
    return rateLimitExceededResponse(limited.retryAfterSeconds);
  }

  const parsedBody = await parseJsonBody(request);
  if (!parsedBody.ok) return parsedBody.response;

  const raw =
    skillIdFromPath &&
    parsedBody.body &&
    typeof parsedBody.body === 'object' &&
    parsedBody.body !== null &&
    !('skill_id' in (parsedBody.body as object))
      ? { ...(parsedBody.body as object), skill_id: skillIdFromPath }
      : parsedBody.body;

  const parsed = openInvokeBodySchema.safeParse(raw);
  if (!parsed.success) {
    return NextResponse.json(
      {
        success: false,
        code: 'INVALID_PARAMS',
        message: skillIdFromPath
          ? '参数无效'
          : '参数无效，请提供 skill_id',
        issues: parsed.error.issues,
      },
      { status: 400 }
    );
  }

  const skillId = skillIdFromPath || parsed.data.skill_id;
  if (skillIdFromPath && parsed.data.skill_id !== skillIdFromPath) {
    return NextResponse.json(
      {
        success: false,
        code: 'INVALID_PARAMS',
        message: '路径 skill_id 与请求体 skill_id 不一致',
      },
      { status: 400 }
    );
  }

  try {
    const result = await invokePublishedSkill({
      app: auth.app,
      skillId,
      body: {
        tool_id: parsed.data.tool_id,
        input: parsed.data.input,
        params: parsed.data.params,
        context: parsed.data.context as never,
        dry_run: parsed.data.dry_run,
        session_id: parsed.data.session_id,
      },
      via: 'http',
    });
    return NextResponse.json(result, { status: jsonStatus(result) });
  } catch (error) {
    const msg = error instanceof Error ? error.message : '调用失败';
    return NextResponse.json(
      { success: false, code: 'INTERNAL', message: msg },
      { status: 500 }
    );
  }
}

export async function handleOpenConfirmHttp(
  request: NextRequest,
  skillIdFromPath?: string
): Promise<NextResponse> {
  let auth: { app: SkillApp };
  try {
    auth = await requireSkillApiKey(request);
  } catch (error) {
    return skillApiKeyErrorResponse(error);
  }

  const limited = checkRateLimit({
    request,
    key: `v1-skills-confirm:${auth.app.id}`,
    limit: 60,
    windowMs: 60_000,
  });
  if (!limited.allowed) {
    return rateLimitExceededResponse(limited.retryAfterSeconds);
  }

  const parsedBody = await parseJsonBody(request);
  if (!parsedBody.ok) return parsedBody.response;

  const parsed = openConfirmBodySchema.safeParse(parsedBody.body);
  if (!parsed.success) {
    return NextResponse.json(
      { success: false, code: 'INVALID_PARAMS', message: '请提供 confirm_token' },
      { status: 400 }
    );
  }

  const skillId = skillIdFromPath || parsed.data.skill_id;
  if (
    skillIdFromPath &&
    parsed.data.skill_id &&
    parsed.data.skill_id !== skillIdFromPath
  ) {
    return NextResponse.json(
      {
        success: false,
        code: 'INVALID_PARAMS',
        message: '路径 skill_id 与请求体 skill_id 不一致',
      },
      { status: 400 }
    );
  }

  try {
    const result = await confirmPublishedSkill({
      app: auth.app,
      skillId,
      confirmToken: parsed.data.confirm_token,
      via: 'http',
    });
    return NextResponse.json(result, { status: jsonStatus(result) });
  } catch (error) {
    const msg = error instanceof Error ? error.message : '确认失败';
    return NextResponse.json(
      { success: false, code: 'INTERNAL', message: msg },
      { status: 500 }
    );
  }
}
