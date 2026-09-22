import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { requireAuth, handleAuthError } from '@/lib/auth-middleware';
import { publicErrorMessage } from '@/lib/api-error-response';
import {
  createCredentialAsset,
  getCredentialFieldSchema,
  listCredentialAssets,
  normalizeAssetFields,
  updateCredentialAsset,
} from '@/lib/credentials/credential-store';
import { validateFieldsBySchema } from '@/lib/credentials/field-schema';
import { isCredentialCategory } from '@/lib/credentials/types';

const upsertSchema = z.object({
  category: z.enum(['merchant', 'org', 'developer']),
  name: z.string().trim().min(1).max(128),
  fields: z.record(z.string(), z.unknown()).optional().default({}),
  remark: z.string().max(512).optional(),
  is_enabled: z.boolean().optional(),
  merge_fields: z.boolean().optional(),
});

/** GET ?category=merchant|org|developer */
export async function GET(request: NextRequest) {
  try {
    const user = await requireAuth();
    const categoryRaw = request.nextUrl.searchParams.get('category');
    const category =
      categoryRaw && isCredentialCategory(categoryRaw) ? categoryRaw : undefined;
    if (categoryRaw && category !== categoryRaw) {
      return NextResponse.json(
        { success: false, message: '无效的 category' },
        { status: 400 }
      );
    }
    const data = await listCredentialAssets({
      ownerUserId: user.userId,
      category,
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
    const fields = await normalizeAssetFields(parsed.data.category, parsed.data.fields);
    const schema = await getCredentialFieldSchema(parsed.data.category);
    const validationError = validateFieldsBySchema(fields, schema);
    if (validationError) {
      return NextResponse.json({ success: false, message: validationError }, { status: 400 });
    }

    const id = await createCredentialAsset({
      ownerUserId: user.userId,
      category: parsed.data.category,
      name: parsed.data.name,
      fields,
      remark: parsed.data.remark,
      is_enabled: parsed.data.is_enabled,
    });
    return NextResponse.json({ success: true, data: { id }, message: '已创建' });
  } catch (error) {
    console.error('[credentials/assets POST]', error);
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
    const fields = await normalizeAssetFields(parsed.data.category, parsed.data.fields);
    const schema = await getCredentialFieldSchema(parsed.data.category);
    if (!parsed.data.merge_fields) {
      const validationError = validateFieldsBySchema(fields, schema);
      if (validationError) {
        return NextResponse.json({ success: false, message: validationError }, { status: 400 });
      }
    }

    await updateCredentialAsset(id, user.userId, {
      name: parsed.data.name,
      fields,
      mergeFields: parsed.data.merge_fields,
      remark: parsed.data.remark,
      is_enabled: parsed.data.is_enabled,
    });
    return NextResponse.json({ success: true, message: '已保存' });
  } catch (error) {
    console.error('[credentials/assets PUT]', error);
    return NextResponse.json(
      {
        success: false,
        message: publicErrorMessage(error, '保存失败'),
      },
      { status: 500 }
    );
  }
}
