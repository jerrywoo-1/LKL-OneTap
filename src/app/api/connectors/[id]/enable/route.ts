import { NextRequest, NextResponse } from 'next/server';
import { handleAuthError, requireAuth } from '@/lib/auth-middleware';
import { publicErrorMessage } from '@/lib/api-error-response';
import { getConnectorCatalog } from '@/lib/connectors/catalog-store';
import {
  getConnectorAccount,
  setConnectorEnabled,
} from '@/lib/connectors/store';
import { isConnectorId } from '@/lib/connectors/types';

export const runtime = 'nodejs';

export async function POST(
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
    if (!catalog || !catalog.isPublished) {
      return NextResponse.json(
        { success: false, message: '连接器不存在或未上架' },
        { status: 404 }
      );
    }
    await setConnectorEnabled(user.userId, id, true);
    const data = await getConnectorAccount(user.userId, id);
    return NextResponse.json({ success: true, data, message: '已开通' });
  } catch (error) {
    console.error('[connectors/enable POST]', error);
    return NextResponse.json(
      { success: false, message: publicErrorMessage(error, '开通失败') },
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
    await setConnectorEnabled(user.userId, id, false);
    const data = await getConnectorAccount(user.userId, id);
    return NextResponse.json({ success: true, data, message: '已取消开通' });
  } catch (error) {
    console.error('[connectors/enable DELETE]', error);
    return NextResponse.json(
      { success: false, message: publicErrorMessage(error, '取消开通失败') },
      { status: 500 }
    );
  }
}
