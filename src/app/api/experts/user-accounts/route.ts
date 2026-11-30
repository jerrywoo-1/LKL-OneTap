import { NextResponse } from 'next/server';
import { handleAuthError, requireAuth } from '@/lib/auth-middleware';
import { publicErrorMessage } from '@/lib/api-error-response';
import { listUserExpertAccounts } from '@/lib/agents/user-enable-store';

export const runtime = 'nodejs';

/** 工具版块：已上架专家 + 当前用户开通状态 */
export async function GET() {
  let user;
  try {
    user = await requireAuth();
  } catch (error) {
    return handleAuthError(error);
  }
  try {
    const data = await listUserExpertAccounts(user.userId);
    return NextResponse.json({ success: true, data });
  } catch (error) {
    console.error('[experts/user-accounts GET]', error);
    return NextResponse.json(
      { success: false, message: publicErrorMessage(error, '加载失败') },
      { status: 500 }
    );
  }
}
