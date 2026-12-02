import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { requireAuth, handleAuthError } from '@/lib/auth-middleware';
import {
  disableOpenAppBundle,
  getOpenAppBundle,
  updateOpenAppBundle,
} from '@/lib/open-api/open-apps-store';

const patchSchema = z.object({
  name: z.string().min(1).max(128).optional(),
  status: z.enum(['active', 'disabled']).optional(),
  default_credential_profile_id: z.number().int().positive().nullable().optional(),
});

export async function GET(
  _request: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  try {
    const user = await requireAuth();
    const { id: raw } = await context.params;
    const id = Number(raw);
    if (!Number.isFinite(id)) {
      return NextResponse.json({ success: false, message: '无效 id' }, { status: 400 });
    }
    const bundle = await getOpenAppBundle(id, user.userId);
    if (!bundle) {
      return NextResponse.json({ success: false, message: '应用不存在' }, { status: 404 });
    }
    return NextResponse.json({ success: true, data: bundle });
  } catch (error) {
    return handleAuthError(error);
  }
}

export async function PATCH(
  request: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  try {
    const user = await requireAuth();
    const { id: raw } = await context.params;
    const id = Number(raw);
    if (!Number.isFinite(id)) {
      return NextResponse.json({ success: false, message: '无效 id' }, { status: 400 });
    }
    const body = await request.json();
    const parsed = patchSchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json({ success: false, message: '参数无效' }, { status: 400 });
    }
    const bundle = await updateOpenAppBundle(id, user.userId, {
      name: parsed.data.name,
      status: parsed.data.status,
      defaultCredentialProfileId: parsed.data.default_credential_profile_id,
    });
    if (!bundle) {
      return NextResponse.json({ success: false, message: '应用不存在' }, { status: 404 });
    }
    return NextResponse.json({ success: true, data: bundle });
  } catch (error) {
    return handleAuthError(error);
  }
}

export async function DELETE(
  _request: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  try {
    const user = await requireAuth();
    const { id: raw } = await context.params;
    const id = Number(raw);
    if (!Number.isFinite(id)) {
      return NextResponse.json({ success: false, message: '无效 id' }, { status: 400 });
    }
    const ok = await disableOpenAppBundle(id, user.userId);
    if (!ok) {
      return NextResponse.json({ success: false, message: '应用不存在' }, { status: 404 });
    }
    return NextResponse.json({ success: true, message: '已停用' });
  } catch (error) {
    return handleAuthError(error);
  }
}
