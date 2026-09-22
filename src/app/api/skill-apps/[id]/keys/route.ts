import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { requireAuth, handleAuthError } from '@/lib/auth-middleware';
import {
  createSkillAppKey,
  getSkillAppById,
  listKeysForApp,
  revokeSkillAppKey,
} from '@/lib/skills/skill-apps-store';

type Ctx = { params: Promise<{ id: string }> };

const createKeySchema = z.object({
  name: z.string().min(1).max(64),
});

/** 为应用创建 API Key（明文仅返回一次） */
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

    const body = await request.json().catch(() => ({}));
    const parsed = createKeySchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json(
        { success: false, message: '请填写 Key 名称/备注' },
        { status: 400 }
      );
    }

    const created = await createSkillAppKey({
      appId,
      name: parsed.data.name.trim(),
    });
    return NextResponse.json({
      success: true,
      data: {
        key: created.key,
        api_key: created.plaintext,
        warning: '请立即保存 API Key，关闭后将无法再次查看明文',
      },
    });
  } catch (error) {
    return handleAuthError(error);
  }
}

export async function GET(_request: NextRequest, context: Ctx) {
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
    const keys = await listKeysForApp(appId);
    return NextResponse.json({ success: true, data: keys });
  } catch (error) {
    return handleAuthError(error);
  }
}

/** DELETE /api/skill-apps/:id/keys?keyId= */
export async function DELETE(request: NextRequest, context: Ctx) {
  try {
    const user = await requireAuth();
    const { id } = await context.params;
    const appId = Number(id);
    const keyId = Number(request.nextUrl.searchParams.get('keyId'));
    if (!Number.isFinite(appId) || !Number.isFinite(keyId)) {
      return NextResponse.json({ success: false, message: '参数无效' }, { status: 400 });
    }
    const app = await getSkillAppById(appId);
    if (!app || app.owner_user_id !== user.userId) {
      return NextResponse.json({ success: false, message: '应用不存在' }, { status: 404 });
    }
    const ok = await revokeSkillAppKey(keyId, appId);
    if (!ok) {
      return NextResponse.json(
        { success: false, message: 'Key 不存在或已撤销' },
        { status: 404 }
      );
    }
    return NextResponse.json({ success: true, message: '已撤销' });
  } catch (error) {
    return handleAuthError(error);
  }
}
