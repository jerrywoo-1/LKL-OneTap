import { NextRequest, NextResponse } from 'next/server';
import { handleAuthError, requireAuth } from '@/lib/auth-middleware';
import { publicErrorMessage } from '@/lib/api-error-response';
import { getConnectorCatalog } from '@/lib/connectors/catalog-store';
import { probeConnectorAccount } from '@/lib/connectors/probe';
import {
  getConnectorAccount,
  listConnectorAccounts,
} from '@/lib/connectors/store';
import { isConnectorId } from '@/lib/connectors/types';

export const runtime = 'nodejs';
export const maxDuration = 30;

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
    if (catalog.adapter === 'lakala_credentials') {
      return NextResponse.json(
        { success: false, message: '这个连接器不需要在这里探测' },
        { status: 400 }
      );
    }
    const account = await getConnectorAccount(user.userId, id);
    if (!account?.enabled) {
      return NextResponse.json(
        { success: false, message: '请先开通该连接器' },
        { status: 400 }
      );
    }
    const probe = await probeConnectorAccount(user.userId, id);
    const all = await listConnectorAccounts(user.userId);
    const data = all.find((item) => item.id === id) || null;
    return NextResponse.json({
      success: probe.status !== 'error',
      data,
      probe,
      message: probe.message,
    });
  } catch (error) {
    console.error('[connectors/probe POST]', error);
    return NextResponse.json(
      { success: false, message: publicErrorMessage(error, '探测失败') },
      { status: 500 }
    );
  }
}
