import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { handleAuthError, requireAdmin } from '@/lib/auth-middleware';
import { publicErrorMessage } from '@/lib/api-error-response';
import { deleteIsv, getIsv, updateIsv } from '@/lib/isv/store';

export const runtime = 'nodejs';

type RouteContext = { params: Promise<{ id: string }> };

const patchSchema = z.object({
  name: z.string().trim().min(1).max(128).optional(),
  short_name: z.string().trim().min(1).max(64).optional(),
  logo_url: z.string().trim().max(512).optional().nullable(),
  site_url: z.string().trim().max(512).optional().nullable(),
  remark: z.string().trim().max(512).optional().nullable(),
  sort_order: z.number().int().optional(),
  is_enabled: z.boolean().optional(),
});

export async function GET(_request: NextRequest, context: RouteContext) {
  try {
    await requireAdmin();
  } catch (error) {
    return handleAuthError(error);
  }
  try {
    const { id } = await context.params;
    const data = await getIsv(id);
    if (!data) {
      return NextResponse.json(
        { success: false, message: 'ISV 不存在' },
        { status: 404 }
      );
    }
    return NextResponse.json({ success: true, data });
  } catch (error) {
    console.error('[admin/isvs/[id] GET]', error);
    return NextResponse.json(
      { success: false, message: publicErrorMessage(error, '加载失败') },
      { status: 500 }
    );
  }
}

export async function PATCH(request: NextRequest, context: RouteContext) {
  try {
    await requireAdmin();
  } catch (error) {
    return handleAuthError(error);
  }
  try {
    const { id } = await context.params;
    const body = await request.json();
    const parsed = patchSchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json(
        { success: false, message: '参数无效' },
        { status: 400 }
      );
    }
    const data = await updateIsv(id, {
      name: parsed.data.name,
      shortName: parsed.data.short_name,
      logoUrl: parsed.data.logo_url,
      siteUrl: parsed.data.site_url,
      remark: parsed.data.remark,
      sortOrder: parsed.data.sort_order,
      isEnabled: parsed.data.is_enabled,
    });
    if (!data) {
      return NextResponse.json(
        { success: false, message: 'ISV 不存在' },
        { status: 404 }
      );
    }
    return NextResponse.json({ success: true, data, message: '已保存' });
  } catch (error) {
    console.error('[admin/isvs/[id] PATCH]', error);
    return NextResponse.json(
      { success: false, message: publicErrorMessage(error, '保存失败') },
      { status: 400 }
    );
  }
}

export async function DELETE(_request: NextRequest, context: RouteContext) {
  try {
    await requireAdmin();
  } catch (error) {
    return handleAuthError(error);
  }
  try {
    const { id } = await context.params;
    const ok = await deleteIsv(id);
    if (!ok) {
      return NextResponse.json(
        { success: false, message: 'ISV 不存在' },
        { status: 404 }
      );
    }
    return NextResponse.json({ success: true, message: '已删除' });
  } catch (error) {
    console.error('[admin/isvs/[id] DELETE]', error);
    return NextResponse.json(
      { success: false, message: publicErrorMessage(error, '删除失败') },
      { status: 500 }
    );
  }
}
