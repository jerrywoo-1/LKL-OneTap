import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { requireAuth, handleAuthError } from '@/lib/auth-middleware';
import { getSkillAppById } from '@/lib/skills/skill-apps-store';
import {
  confirmPublishedSkill,
  invokePublishedSkill,
} from '@/lib/skills/invoke-skill-open';
import {
  checkRateLimit,
  rateLimitExceededResponse,
} from '@/lib/rate-limit';

type Ctx = { params: Promise<{ id: string }> };

const bodySchema = z.object({
  action: z.enum(['invoke', 'confirm']).optional(),
  skill_id: z.string().min(1).optional(),
  tool_id: z.string().min(1).optional(),
  input: z.string().optional(),
  params: z.record(z.string(), z.unknown()).optional(),
  context: z.record(z.string(), z.unknown()).optional(),
  dry_run: z.boolean().optional(),
  confirm_token: z.string().min(1).optional(),
});

/**
 * 登录态模拟调用：用「我的应用」身份发起 Invoke/Confirm，无需客户端持有明文 API Key。
 */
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
      key: `skill-app-try:${user.userId}`,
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
        { success: false, message: '参数无效', issues: parsed.error.issues },
        { status: 400 }
      );
    }

    const action = parsed.data.action ?? 'invoke';
    if (action === 'confirm') {
      if (!parsed.data.confirm_token) {
        return NextResponse.json(
          { success: false, message: '请提供 confirm_token' },
          { status: 400 }
        );
      }
      const result = await confirmPublishedSkill({
        app,
        skillId: parsed.data.skill_id,
        confirmToken: parsed.data.confirm_token,
        via: 'console',
      });
      return NextResponse.json(result);
    }

    if (!parsed.data.skill_id) {
      return NextResponse.json(
        { success: false, message: '请提供 skill_id' },
        { status: 400 }
      );
    }

    const result = await invokePublishedSkill({
      app,
      skillId: parsed.data.skill_id,
      body: {
        tool_id: parsed.data.tool_id,
        input: parsed.data.input,
        params: parsed.data.params,
        context: parsed.data.context as never,
        dry_run: parsed.data.dry_run,
      },
      via: 'console',
    });
    return NextResponse.json(result);
  } catch (error) {
    return handleAuthError(error);
  }
}
