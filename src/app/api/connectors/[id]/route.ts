import { NextRequest, NextResponse } from 'next/server';
import { handleAuthError, requireAuth } from '@/lib/auth-middleware';
import { publicErrorMessage } from '@/lib/api-error-response';
import { getConnectorCatalog } from '@/lib/connectors/catalog-store';
import { isLakalaOpenConnectorId } from '@/lib/connectors/lakala-open';
import {
  deleteConnectorAccount,
  getConnectorAccount,
  mergeConnectorFields,
  readConnectorFields,
  saveConnectorFields,
  setLakalaPreferredGatewayEnv,
} from '@/lib/connectors/store';
import { isConnectorId } from '@/lib/connectors/types';

export const runtime = 'nodejs';

export async function GET(
  _request: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  let user;
  try {
    user = await requireAuth();
  } catch (error) {
    return handleAuthError(error);
  }
  try {
    const { id } = await context.params;
    if (!isConnectorId(id)) {
      return NextResponse.json({ success: false, message: '未知连接器' }, { status: 404 });
    }
    const data = await getConnectorAccount(user.userId, id);
    if (!data) {
      return NextResponse.json(
        { success: false, message: '连接器不存在或未上架' },
        { status: 404 }
      );
    }
    return NextResponse.json({ success: true, data });
  } catch (error) {
    console.error('[connectors/id GET]', error);
    return NextResponse.json(
      { success: false, message: publicErrorMessage(error, '加载连接器失败') },
      { status: 500 }
    );
  }
}

export async function PATCH(
  request: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  let user;
  try {
    user = await requireAuth();
  } catch (error) {
    return handleAuthError(error);
  }
  try {
    const { id } = await context.params;
    if (!isConnectorId(id) || !isLakalaOpenConnectorId(id)) {
      return NextResponse.json({ success: false, message: '未知连接器' }, { status: 404 });
    }
    const body = (await request.json()) as { preferredGatewayEnv?: string };
    const env = String(body.preferredGatewayEnv || '')
      .trim()
      .toLowerCase();
    if (env !== 'test' && env !== 'prod') {
      return NextResponse.json(
        { success: false, message: 'preferredGatewayEnv 须为 test 或 prod' },
        { status: 400 }
      );
    }
    await setLakalaPreferredGatewayEnv(user.userId, env);
    const data = await getConnectorAccount(user.userId, id);
    return NextResponse.json({
      success: true,
      data,
      message: env === 'prod' ? '已切换为生产出站默认' : '已切换为测试出站默认',
    });
  } catch (error) {
    console.error('[connectors/id PATCH]', error);
    return NextResponse.json(
      { success: false, message: publicErrorMessage(error, '切换环境失败') },
      { status: 500 }
    );
  }
}

export async function PUT(
  request: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  let user;
  try {
    user = await requireAuth();
  } catch (error) {
    return handleAuthError(error);
  }
  try {
    const { id } = await context.params;
    if (!isConnectorId(id)) {
      return NextResponse.json({ success: false, message: '未知连接器' }, { status: 404 });
    }
    const catalog = await getConnectorCatalog(id);
    if (!catalog || !catalog.isPublished) {
      return NextResponse.json(
        { success: false, message: '连接器不存在或未上架' },
        { status: 404 }
      );
    }
    if (catalog.adapter === 'lakala_credentials') {
      return NextResponse.json(
        {
          success: false,
          message: '开放平台账号请在本连接器的商户信息 / 凭证组合里维护',
        },
        { status: 400 }
      );
    }
    const body = (await request.json()) as Record<string, unknown>;
    const incoming: Record<string, string> = {};
    for (const field of catalog.authFields) {
      if (body[field.key] == null) continue;
      incoming[field.key] = String(body[field.key]);
    }
    const previous = (await readConnectorFields(user.userId, id)) || {};
    const fields = mergeConnectorFields(catalog, previous, incoming);
    for (const field of catalog.authFields) {
      if (field.required === false) continue;
      if (!fields[field.key]?.trim()) {
        return NextResponse.json(
          { success: false, message: `请填写${field.label}` },
          { status: 400 }
        );
      }
    }
    await saveConnectorFields(user.userId, id, fields);
    const data = await getConnectorAccount(user.userId, id);
    return NextResponse.json({ success: true, data, message: '已保存' });
  } catch (error) {
    console.error('[connectors/id PUT]', error);
    return NextResponse.json(
      { success: false, message: publicErrorMessage(error, '保存失败') },
      { status: 500 }
    );
  }
}

export async function DELETE(
  _request: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  let user;
  try {
    user = await requireAuth();
  } catch (error) {
    return handleAuthError(error);
  }
  try {
    const { id } = await context.params;
    if (!isConnectorId(id)) {
      return NextResponse.json({ success: false, message: '未知连接器' }, { status: 404 });
    }
    const catalog = await getConnectorCatalog(id);
    if (!catalog || catalog.adapter === 'lakala_credentials') {
      return NextResponse.json(
        {
          success: false,
          message: '开放平台账号请在本连接器的凭证页维护',
        },
        { status: 400 }
      );
    }
    await deleteConnectorAccount(user.userId, id);
    const data = await getConnectorAccount(user.userId, id);
    return NextResponse.json({ success: true, data, message: '已清除' });
  } catch (error) {
    console.error('[connectors/id DELETE]', error);
    return NextResponse.json(
      { success: false, message: publicErrorMessage(error, '清除失败') },
      { status: 500 }
    );
  }
}
