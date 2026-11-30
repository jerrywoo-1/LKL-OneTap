import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { handleAuthError, requireAdmin } from '@/lib/auth-middleware';
import { publicErrorMessage } from '@/lib/api-error-response';
import { createIsv, listIsvs } from '@/lib/isv/store';

export const runtime = 'nodejs';

const createSchema = z.object({
  id: z.string().trim().min(2).max(64),
  name: z.string().trim().min(1).max(128),
  short_name: z.string().trim().min(1).max(64),
  logo_url: z.string().trim().max(512).optional().nullable(),
  site_url: z.string().trim().max(512).optional().nullable(),
  remark: z.string().trim().max(512).optional().nullable(),
  sort_order: z.number().int().optional(),
  is_enabled: z.boolean().optional(),
});

export async function GET() {
  try {
    await requireAdmin();
  } catch (error) {
    return handleAuthError(error);
  }
  try {
    const data = await listIsvs();
    return NextResponse.json({ success: true, data });
  } catch (error) {
    console.error('[admin/isvs GET]', error);
    return NextResponse.json(
      { success: false, message: publicErrorMessage(error, '加载 ISV 失败') },
      { status: 500 }
    );
  }
}

export async function POST(request: NextRequest) {
  try {
    await requireAdmin();
  } catch (error) {
    return handleAuthError(error);
  }
  try {
    const body = await request.json();
    const parsed = createSchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json(
        { success: false, message: '参数无效：需要 id、名称与简称' },
        { status: 400 }
      );
    }
    const data = await createIsv({
      id: parsed.data.id,
      name: parsed.data.name,
      shortName: parsed.data.short_name,
      logoUrl: parsed.data.logo_url,
      siteUrl: parsed.data.site_url,
      remark: parsed.data.remark,
      sortOrder: parsed.data.sort_order,
      isEnabled: parsed.data.is_enabled,
    });
    return NextResponse.json({ success: true, data, message: '已创建' });
  } catch (error) {
    console.error('[admin/isvs POST]', error);
    return NextResponse.json(
      {
        success: false,
        message: publicErrorMessage(error, '创建失败'),
      },
      { status: 400 }
    );
  }
}
