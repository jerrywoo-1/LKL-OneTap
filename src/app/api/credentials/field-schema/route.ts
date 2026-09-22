import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { requireAdmin, requireAuth, handleAuthError } from '@/lib/auth-middleware';
import { publicErrorMessage } from '@/lib/api-error-response';
import {
  getCredentialFieldSchema,
  updateCredentialFieldSchema,
} from '@/lib/credentials/credential-store';
import { isCredentialAssetCategory } from '@/lib/credentials/types';
import { sanitizeFieldSchema, getDefaultFieldSchema } from '@/lib/credentials/field-schema';

const fieldDefSchema = z.object({
  key: z.string().min(1).max(64),
  label: z.string().min(1).max(64),
  aliases: z.array(z.string().max(64)).optional().default([]),
  required: z.boolean().optional(),
  secret: z.boolean().optional(),
  description: z.string().max(256).optional(),
});

const putSchema = z.object({
  category: z.enum(['merchant', 'org', 'developer']),
  fields: z.array(fieldDefSchema).min(1),
});

/** GET ?category=merchant|org|developer — 登录可读；缺省返回内置 schema */
export async function GET(request: NextRequest) {
  try {
    await requireAuth();
    const categoryRaw = request.nextUrl.searchParams.get('category');
    if (!categoryRaw || !isCredentialAssetCategory(categoryRaw)) {
      return NextResponse.json(
        { success: false, message: '请指定 category=merchant|org|developer' },
        { status: 400 }
      );
    }
    const data = await getCredentialFieldSchema(categoryRaw);
    return NextResponse.json({ success: true, data });
  } catch (error) {
    return handleAuthError(error);
  }
}

/** PUT — 管理员更新类别字段定义 */
export async function PUT(request: NextRequest) {
  try {
    await requireAdmin();
    const body = await request.json();
    const parsed = putSchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json(
        {
          success: false,
          message: parsed.error.issues[0]?.message || '参数无效',
        },
        { status: 400 }
      );
    }
    const fallback = getDefaultFieldSchema(parsed.data.category);
    const fields = sanitizeFieldSchema(parsed.data.fields, fallback);
    await updateCredentialFieldSchema(parsed.data.category, fields);
    return NextResponse.json({ success: true, data: fields, message: '字段定义已保存' });
  } catch (error) {
    console.error('[credentials/field-schema PUT]', error);
    return NextResponse.json(
      {
        success: false,
        message: publicErrorMessage(error, '保存失败'),
      },
      { status: 500 }
    );
  }
}
