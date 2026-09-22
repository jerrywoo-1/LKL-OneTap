import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { requireAuth, handleAuthError } from '@/lib/auth-middleware';
import { publicErrorMessage } from '@/lib/api-error-response';
import {
  createCredentialProfile,
  deleteCredentialProfile,
  getCredentialProfileById,
  listCredentialProfiles,
  setCredentialProfileDefault,
  updateCredentialProfile,
} from '@/lib/credentials/credential-store';

const upsertSchema = z.object({
  name: z.string().trim().min(1).max(128),
  merchant_asset_id: z.number().int().positive().nullable().optional(),
  org_asset_id: z.number().int().positive().nullable().optional(),
  developer_asset_id: z.number().int().positive().nullable().optional(),
  remark: z.string().max(512).optional(),
  is_default: z.boolean().optional(),
  is_enabled: z.boolean().optional(),
});

export async function GET(request: NextRequest) {
  try {
    const user = await requireAuth();
    const enabledOnly = request.nextUrl.searchParams.get('enabled') === '1';
    const data = await listCredentialProfiles({
      ownerUserId: user.userId,
      enabledOnly,
    });
    return NextResponse.json({ success: true, data });
  } catch (error) {
    return handleAuthError(error);
  }
}

export async function POST(request: NextRequest) {
  try {
    const user = await requireAuth();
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
    const id = await createCredentialProfile({
      ownerUserId: user.userId,
      name: parsed.data.name,
      merchantAssetId: parsed.data.merchant_asset_id ?? null,
      orgAssetId: parsed.data.org_asset_id ?? null,
      developerAssetId: parsed.data.developer_asset_id ?? null,
      remark: parsed.data.remark,
      is_default: parsed.data.is_default,
      is_enabled: parsed.data.is_enabled,
    });
    return NextResponse.json({ success: true, data: { id }, message: '已创建' });
  } catch (error) {
    console.error('[credentials/profiles POST]', error);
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
    const user = await requireAuth();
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
    await updateCredentialProfile(id, user.userId, {
      name: parsed.data.name,
      merchantAssetId: parsed.data.merchant_asset_id ?? null,
      orgAssetId: parsed.data.org_asset_id ?? null,
      developerAssetId: parsed.data.developer_asset_id ?? null,
      remark: parsed.data.remark,
      is_default: parsed.data.is_default,
      is_enabled: parsed.data.is_enabled,
    });
    return NextResponse.json({ success: true, message: '已保存' });
  } catch (error) {
    console.error('[credentials/profiles PUT]', error);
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
    const user = await requireAuth();
    const body = await request.json();
    const id = Number(body.id);
    if (!Number.isFinite(id) || id <= 0) {
      return NextResponse.json(
        { success: false, message: '缺少 id' },
        { status: 400 }
      );
    }
    if (typeof body.is_enabled === 'boolean') {
      const existing = await getCredentialProfileById(id, user.userId);
      if (!existing) {
        return NextResponse.json(
          { success: false, message: '组合不存在' },
          { status: 404 }
        );
      }
      await updateCredentialProfile(id, user.userId, {
        name: existing.name,
        merchantAssetId: existing.merchant_asset_id,
        orgAssetId: existing.org_asset_id,
        developerAssetId: existing.developer_asset_id,
        remark: existing.remark || undefined,
        is_default: existing.is_default,
        is_enabled: body.is_enabled,
      });
      return NextResponse.json({
        success: true,
        message: body.is_enabled ? '已启用' : '已禁用',
      });
    }
    await setCredentialProfileDefault(id, user.userId);
    return NextResponse.json({ success: true, message: '已设为默认' });
  } catch (error) {
    console.error('[credentials/profiles PATCH]', error);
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
    const user = await requireAuth();
    const id = Number(request.nextUrl.searchParams.get('id'));
    if (!Number.isFinite(id) || id <= 0) {
      return NextResponse.json(
        { success: false, message: '缺少 id' },
        { status: 400 }
      );
    }
    await deleteCredentialProfile(id, user.userId);
    return NextResponse.json({ success: true, message: '已删除' });
  } catch (error) {
    console.error('[credentials/profiles DELETE]', error);
    return NextResponse.json(
      {
        success: false,
        message: publicErrorMessage(error, '删除失败'),
      },
      { status: 500 }
    );
  }
}
