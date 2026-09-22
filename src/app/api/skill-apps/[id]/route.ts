import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { requireAuth, handleAuthError } from '@/lib/auth-middleware';
import {
  deleteSkillApp,
  getSkillAppById,
  listKeysForApp,
  updateSkillApp,
} from '@/lib/skills/skill-apps-store';

type Ctx = { params: Promise<{ id: string }> };

const patchSchema = z.object({
  name: z.string().min(1).max(128).optional(),
  bound_debug_config_id: z.number().int().positive().nullable().optional(),
  default_credential_profile_id: z.number().int().positive().nullable().optional(),
  status: z.enum(['active', 'disabled']).optional(),
});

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
    const keys = await listKeysForApp(app.id);
    return NextResponse.json({ success: true, data: { ...app, keys } });
  } catch (error) {
    return handleAuthError(error);
  }
}

export async function PATCH(request: NextRequest, context: Ctx) {
  try {
    const user = await requireAuth();
    const { id } = await context.params;
    const appId = Number(id);
    if (!Number.isFinite(appId)) {
      return NextResponse.json({ success: false, message: '无效应用 id' }, { status: 400 });
    }
    const body = await request.json();
    const parsed = patchSchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json(
        { success: false, message: '参数无效', issues: parsed.error.issues },
        { status: 400 }
      );
    }
    const updated = await updateSkillApp(appId, user.userId, {
      name: parsed.data.name,
      boundDebugConfigId: parsed.data.bound_debug_config_id,
      defaultCredentialProfileId: parsed.data.default_credential_profile_id,
      status: parsed.data.status,
    });
    if (!updated) {
      return NextResponse.json({ success: false, message: '应用不存在' }, { status: 404 });
    }
    return NextResponse.json({ success: true, data: updated });
  } catch (error) {
    return handleAuthError(error);
  }
}

export async function DELETE(_request: NextRequest, context: Ctx) {
  try {
    const user = await requireAuth();
    const { id } = await context.params;
    const appId = Number(id);
    if (!Number.isFinite(appId)) {
      return NextResponse.json({ success: false, message: '无效应用 id' }, { status: 400 });
    }
    const ok = await deleteSkillApp(appId, user.userId);
    if (!ok) {
      return NextResponse.json({ success: false, message: '应用不存在' }, { status: 404 });
    }
    return NextResponse.json({ success: true, message: '已停用' });
  } catch (error) {
    return handleAuthError(error);
  }
}
