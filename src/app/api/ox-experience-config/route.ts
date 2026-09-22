import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { requireAdmin, requireAuth, handleAuthError } from '@/lib/auth-middleware';
import { publicErrorMessage } from '@/lib/api-error-response';
import {
  createOxExperienceConfig,
  deleteOxExperienceConfig,
  listEnabledOxExperienceConfigsPublic,
  listOxExperienceConfigsAdmin,
  setOxExperienceConfigDefault,
  setOxExperienceConfigEnabled,
  updateOxExperienceConfig,
} from '@/lib/ox-experience-config';

const upsertSchema = z.object({
  name: z.string().trim().min(1).max(128),
  appid: z.string().trim().min(1).max(64),
  serial_no: z.string().trim().min(1).max(128),
  merchant_no: z.string().trim().min(1).max(64),
  term_no: z.string().trim().max(64).optional().default(''),
  private_key: z.string().optional(),
  sm4_key: z.string().optional(),
  clear_private_key: z.boolean().optional(),
  clear_sm4_key: z.boolean().optional(),
  is_default: z.boolean().optional(),
  is_enabled: z.boolean().optional(),
  remark: z.string().max(512).optional(),
});

/** GET：admin=完整列表；scope=public 已启用列表（登录用户，无密钥） */
export async function GET(request: NextRequest) {
  const scope = request.nextUrl.searchParams.get('scope');
  try {
    if (scope === 'public') {
      await requireAuth();
      const data = await listEnabledOxExperienceConfigsPublic();
      return NextResponse.json({ success: true, data });
    }
    await requireAdmin();
    const data = await listOxExperienceConfigsAdmin();
    return NextResponse.json({ success: true, data });
  } catch (error) {
    return handleAuthError(error);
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
    const parsed = upsertSchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json(
        {
          success: false,
          message: parsed.error.issues[0]?.message || '参数无效',
        },
        { status: 400 }
      );
    }
    const id = await createOxExperienceConfig(parsed.data);
    return NextResponse.json({ success: true, data: { id }, message: '已创建' });
  } catch (error) {
    console.error('[ox-experience-config POST]', error);
    return NextResponse.json(
      {
        success: false,
        message: publicErrorMessage(error, '创建失败'),
      },
      { status: 500 }
    );
  }
}

export async function PUT(request: NextRequest) {
  try {
    await requireAdmin();
  } catch (error) {
    return handleAuthError(error);
  }
  try {
    const body = await request.json();
    const id = Number(body.id);
    if (!Number.isFinite(id) || id <= 0) {
      return NextResponse.json(
        { success: false, message: '缺少 id' },
        { status: 400 }
      );
    }
    const parsed = upsertSchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json(
        {
          success: false,
          message: parsed.error.issues[0]?.message || '参数无效',
        },
        { status: 400 }
      );
    }
    await updateOxExperienceConfig(id, parsed.data);
    return NextResponse.json({ success: true, message: '已保存' });
  } catch (error) {
    console.error('[ox-experience-config PUT]', error);
    return NextResponse.json(
      {
        success: false,
        message: publicErrorMessage(error, '保存失败'),
      },
      { status: 500 }
    );
  }
}

export async function PATCH(request: NextRequest) {
  try {
    await requireAdmin();
  } catch (error) {
    return handleAuthError(error);
  }
  try {
    const body = await request.json();
    const id = Number(body.id);
    if (!Number.isFinite(id) || id <= 0) {
      return NextResponse.json(
        { success: false, message: '缺少 id' },
        { status: 400 }
      );
    }
    if (typeof body.is_enabled === 'boolean') {
      await setOxExperienceConfigEnabled(id, body.is_enabled);
      return NextResponse.json({
        success: true,
        message: body.is_enabled ? '已启用' : '已禁用',
      });
    }
    await setOxExperienceConfigDefault(id);
    return NextResponse.json({ success: true, message: '已设为默认' });
  } catch (error) {
    console.error('[ox-experience-config PATCH]', error);
    return NextResponse.json(
      {
        success: false,
        message: publicErrorMessage(error, '操作失败'),
      },
      { status: 500 }
    );
  }
}

export async function DELETE(request: NextRequest) {
  try {
    await requireAdmin();
  } catch (error) {
    return handleAuthError(error);
  }
  try {
    const id = Number(request.nextUrl.searchParams.get('id'));
    if (!Number.isFinite(id) || id <= 0) {
      return NextResponse.json(
        { success: false, message: '缺少 id' },
        { status: 400 }
      );
    }
    await deleteOxExperienceConfig(id);
    return NextResponse.json({ success: true, message: '已删除' });
  } catch (error) {
    console.error('[ox-experience-config DELETE]', error);
    return NextResponse.json(
      {
        success: false,
        message: publicErrorMessage(error, '删除失败'),
      },
      { status: 500 }
    );
  }
}
