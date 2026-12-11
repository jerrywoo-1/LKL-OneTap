import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { handleAuthError, requireAdmin } from '@/lib/auth-middleware';
import { publicErrorMessage } from '@/lib/api-error-response';
import {
  createRemoteMcpConnector,
  listConnectorCatalog,
  listRestorableConnectorSeeds,
  normalizeAuthFields,
  restoreConnectorCatalogSeed,
} from '@/lib/connectors/catalog-store';

export const runtime = 'nodejs';

const createSchema = z.object({
  id: z.string().trim().min(2).max(64),
  name: z.string().trim().min(1).max(128),
  summary: z.string().trim().max(1000).optional(),
  kind: z.enum(['action', 'query']).optional(),
  endpoint_url: z.string().trim().url(),
  logo_url: z.string().trim().max(512).optional().nullable(),
  key_apply_url: z.string().trim().max(512).optional().nullable(),
  category: z.string().trim().max(32).optional().nullable(),
  provider: z.string().trim().max(64).optional().nullable(),
  auth_fields: z.array(z.unknown()).optional(),
  is_published: z.boolean().optional(),
  sort_order: z.number().int().optional(),
});

const restoreSchema = z.object({
  action: z.literal('restore'),
  id: z.string().trim().min(2).max(64),
});

export async function GET() {
  try {
    await requireAdmin();
  } catch (error) {
    return handleAuthError(error);
  }
  try {
    const [data, restorable] = await Promise.all([
      listConnectorCatalog(),
      listRestorableConnectorSeeds(),
    ]);
    return NextResponse.json({ success: true, data, restorable });
  } catch (error) {
    console.error('[admin/connectors GET]', error);
    return NextResponse.json(
      { success: false, message: publicErrorMessage(error, '加载目录失败') },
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
    const restoreParsed = restoreSchema.safeParse(body);
    if (restoreParsed.success) {
      const data = await restoreConnectorCatalogSeed(restoreParsed.data.id);
      return NextResponse.json({
        success: true,
        data,
        message: '已从预置恢复',
      });
    }
    const parsed = createSchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json(
        { success: false, message: '参数无效：需要 id、名称和 https 端点' },
        { status: 400 }
      );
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
    const data = await createRemoteMcpConnector({
      id: parsed.data.id,
      name: parsed.data.name,
      summary: parsed.data.summary || '',
      kind: parsed.data.kind,
      endpointUrl: parsed.data.endpoint_url,
      logoUrl: parsed.data.logo_url,
      keyApplyUrl: parsed.data.key_apply_url,
      category: parsed.data.category,
      provider: parsed.data.provider,
      authFields,
      isPublished: parsed.data.is_published,
      sortOrder: parsed.data.sort_order,
    });
    return NextResponse.json({ success: true, data, message: '已创建' });
  } catch (error) {
    console.error('[admin/connectors POST]', error);
    return NextResponse.json(
      {
        success: false,
        message: publicErrorMessage(error, '创建失败'),
      },
      { status: 400 }
    );
  }
}
