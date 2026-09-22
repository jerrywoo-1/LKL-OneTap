import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { requireAuth, handleAuthError } from '@/lib/auth-middleware';
import {
  deleteAgentApp,
  getAgentAppById,
  listKeysForAgentApp,
  updateAgentApp,
} from '@/lib/agents/agent-apps-store';

type Ctx = { params: Promise<{ id: string }> };

const patchSchema = z.object({
  name: z.string().min(1).max(128).optional(),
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
    const app = await getAgentAppById(appId);
    if (!app || app.owner_user_id !== user.userId) {
      return NextResponse.json({ success: false, message: '应用不存在' }, { status: 404 });
    }
    const keys = await listKeysForAgentApp(app.id);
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
    const updated = await updateAgentApp(appId, user.userId, {
      name: parsed.data.name,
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
    const ok = await deleteAgentApp(appId, user.userId);
    if (!ok) {
      return NextResponse.json({ success: false, message: '应用不存在' }, { status: 404 });
    }
    return NextResponse.json({ success: true, message: '已停用' });
  } catch (error) {
    return handleAuthError(error);
  }
}
