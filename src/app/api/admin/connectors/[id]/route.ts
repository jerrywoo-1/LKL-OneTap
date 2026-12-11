import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { handleAuthError, requireAdmin } from '@/lib/auth-middleware';
import { publicErrorMessage } from '@/lib/api-error-response';
import {
  deleteConnectorCatalog,
  getConnectorCatalog,
  normalizeAuthFields,
  updateConnectorCatalog,
} from '@/lib/connectors/catalog-store';
import { isConnectorId } from '@/lib/connectors/types';

export const runtime = 'nodejs';

const patchSchema = z.object({
  name: z.string().trim().min(1).max(128).optional(),
  summary: z.string().trim().max(1000).optional(),
  kind: z.enum(['action', 'query']).optional(),
  transport_label: z.string().trim().max(64).optional(),
  logo_url: z.string().trim().max(512).optional().nullable(),
  endpoint_url: z.string().trim().url().optional().nullable(),
  key_apply_url: z.string().trim().max(512).optional().nullable(),
  category: z.string().trim().max(32).optional().nullable(),
  provider: z.string().trim().max(64).optional().nullable(),
  auth_fields: z.array(z.unknown()).optional(),
  is_published: z.boolean().optional(),
  sort_order: z.number().int().optional(),
});

export async function GET(
  _request: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  try {
    await requireAdmin();
  } catch (error) {
    return handleAuthError(error);
  }
  try {
    const { id } = await context.params;
    if (!isConnectorId(id)) {
      return NextResponse.json({ success: false, message: '未知连接器' }, { status: 404 });
    }
    const data = await getConnectorCatalog(id);
    if (!data) {
      return NextResponse.json({ success: false, message: '未知连接器' }, { status: 404 });
    }
    return NextResponse.json({ success: true, data });
  } catch (error) {
    console.error('[admin/connectors/id GET]', error);
    return NextResponse.json(
      { success: false, message: publicErrorMessage(error, '加载失败') },
      { status: 500 }
    );
  }
}

export async function PUT(
  request: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  try {
    await requireAdmin();
  } catch (error) {
    return handleAuthError(error);
  }
  try {
    const { id } = await context.params;
    if (!isConnectorId(id)) {
      return NextResponse.json({ success: false, message: '未知连接器' }, { status: 404 });
    }
    const body = await request.json();
    const parsed = patchSchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json({ success: false, message: '参数无效' }, { status: 400 });
    }
    let authFields;
    if (parsed.data.auth_fields) {
      const normalized = normalizeAuthFields(parsed.data.auth_fields);
      if (!normalized.ok) {
        return NextResponse.json(
          { success: false, message: normalized.message },
          { status: 400 }
        );
      }
      authFields = normalized.fields;
    }
    const data = await updateConnectorCatalog(id, {
      name: parsed.data.name,
      summary: parsed.data.summary,
      kind: parsed.data.kind,
      transportLabel: parsed.data.transport_label,
      logoUrl: parsed.data.logo_url,
      endpointUrl: parsed.data.endpoint_url,
      keyApplyUrl: parsed.data.key_apply_url,
      category: parsed.data.category,
      provider: parsed.data.provider,
      authFields,
      isPublished: parsed.data.is_published,
      sortOrder: parsed.data.sort_order,
    });
    return NextResponse.json({ success: true, data, message: '已保存' });
  } catch (error) {
    console.error('[admin/connectors/id PUT]', error);
    return NextResponse.json(
      { success: false, message: publicErrorMessage(error, '保存失败') },
      { status: 400 }
    );
  }
}

export async function DELETE(
  _request: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  try {
    await requireAdmin();
  } catch (error) {
    return handleAuthError(error);
  }
  try {
    const { id } = await context.params;
    if (!isConnectorId(id)) {
      return NextResponse.json({ success: false, message: '未知连接器' }, { status: 404 });
    }
    await deleteConnectorCatalog(id);
    return NextResponse.json({
      success: true,
      message: '已移除（不会自动种回；系统预置可稍后恢复）',
    });
  } catch (error) {
    console.error('[admin/connectors/id DELETE]', error);
    return NextResponse.json(
      { success: false, message: publicErrorMessage(error, '移除失败') },
      { status: 400 }
    );
  }
}
