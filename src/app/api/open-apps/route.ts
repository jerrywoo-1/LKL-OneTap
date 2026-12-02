import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { requireAuth, handleAuthError } from '@/lib/auth-middleware';
import {
  createOpenAppBundle,
  listOpenAppBundles,
} from '@/lib/open-api/open-apps-store';

const createSchema = z.object({
  name: z.string().min(1).max(128),
  default_credential_profile_id: z.number().int().positive().nullable().optional(),
  create_keys: z.boolean().optional(),
});

/** 统一开放应用：列表 / 创建（同时挂 Skill + OxAgent 运行时） */
export async function GET() {
  try {
    const user = await requireAuth();
    const data = await listOpenAppBundles(user.userId);
    return NextResponse.json({ success: true, data });
  } catch (error) {
    return handleAuthError(error);
  }
}

export async function POST(request: NextRequest) {
  try {
    const user = await requireAuth();
    const body = await request.json();
    const parsed = createSchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json(
        { success: false, message: '参数无效', issues: parsed.error.issues },
        { status: 400 }
      );
    }

    const created = await createOpenAppBundle({
      ownerUserId: user.userId,
      name: parsed.data.name,
      defaultCredentialProfileId:
        parsed.data.default_credential_profile_id ?? null,
      createKeys: parsed.data.create_keys !== false,
    });

    return NextResponse.json({
      success: true,
      data: {
        bundle: created.bundle,
        skill_api_key: created.skill_api_key,
        agent_api_key: created.agent_api_key,
        warning:
          created.skill_api_key || created.agent_api_key
            ? '请立即保存 API Key（Skill 用 oxsk_，专家用 oxak_），关闭后无法再查看明文'
            : undefined,
      },
    });
  } catch (error) {
    const auth = handleAuthError(error);
    if (auth.status !== 500) return auth;
    const msg = error instanceof Error ? error.message : '创建失败';
    return NextResponse.json({ success: false, message: msg }, { status: 500 });
  }
}
