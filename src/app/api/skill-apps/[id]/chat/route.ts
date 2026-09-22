import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { requireAuth, handleAuthError } from '@/lib/auth-middleware';
import { getSkillAppById } from '@/lib/skills/skill-apps-store';
import { chatPublishedSkill } from '@/lib/skills/chat-skill-open';
import {
  checkRateLimit,
  rateLimitExceededResponse,
} from '@/lib/rate-limit';

type Ctx = { params: Promise<{ id: string }> };

const bodySchema = z.object({
  message: z.string().min(1),
  session_id: z.string().min(1).optional(),
  skill_id: z.string().min(1).optional(),
  dry_run: z.boolean().optional(),
  confirm_token: z.string().min(1).optional(),
});

/** 登录态会话式试跑：无需明文 API Key */
export async function POST(request: NextRequest, context: Ctx) {
  try {
    const user = await requireAuth();
    const { id } = await context.params;
    const appId = Number(id);
    if (!Number.isFinite(appId)) {
      return NextResponse.json({ success: false, message: '无效应用 id' }, { status: 400 });
    }

    const app = await getSkillAppById(appId);
    if (!app || app.owner_user_id !== user.userId) {
      return NextResponse.json({ success: false, message: '应用不存在' }, { status: 404 });
    }
    if (app.status !== 'active') {
      return NextResponse.json({ success: false, message: '应用已停用' }, { status: 400 });
    }

    const limited = checkRateLimit({
      request,
      key: `skill-app-chat:${user.userId}`,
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
        { success: false, message: '请求体须为 JSON' },
        { status: 400 }
      );
    }

    const parsed = bodySchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json(
        { success: false, message: '请提供 message' },
        { status: 400 }
      );
    }

    const result = await chatPublishedSkill({
      app,
      body: {
        message: parsed.data.message,
        session_id: parsed.data.session_id,
        skill_id: parsed.data.skill_id,
        dry_run: parsed.data.dry_run,
        confirm_token: parsed.data.confirm_token,
      },
      via: 'console',
    });
    return NextResponse.json(result);
  } catch (error) {
    return handleAuthError(error);
  }
}
