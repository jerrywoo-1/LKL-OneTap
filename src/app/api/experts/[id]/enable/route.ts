import { NextRequest, NextResponse } from 'next/server';
import { handleAuthError, requireAuth } from '@/lib/auth-middleware';
import { publicErrorMessage } from '@/lib/api-error-response';
import { getPublishedOxAgent } from '@/lib/agents/list-open-agents';
import {
  getUserExpertAccount,
  setUserExpertEnabled,
} from '@/lib/agents/user-enable-store';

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
    const published = await getPublishedOxAgent(id);
    if (!published) {
      return NextResponse.json(
        { success: false, message: '专家不存在或未上架' },
        { status: 404 }
      );
    }
    await setUserExpertEnabled(user.userId, published.id, true);
    const data = await getUserExpertAccount(user.userId, published.id);
    return NextResponse.json({ success: true, data, message: '已开通' });
  } catch (error) {
    console.error('[experts/enable POST]', error);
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
    await setUserExpertEnabled(user.userId, id, false);
    const data = await getUserExpertAccount(user.userId, id);
    return NextResponse.json({ success: true, data, message: '已取消开通' });
  } catch (error) {
    console.error('[experts/enable DELETE]', error);
    return NextResponse.json(
      { success: false, message: publicErrorMessage(error, '取消开通失败') },
      { status: 500 }
    );
  }
}
