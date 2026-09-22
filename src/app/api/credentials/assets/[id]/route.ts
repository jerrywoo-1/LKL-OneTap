import { NextRequest, NextResponse } from 'next/server';
import { requireAuth, handleAuthError } from '@/lib/auth-middleware';
import { publicErrorMessage } from '@/lib/api-error-response';
import { deleteCredentialAsset } from '@/lib/credentials/credential-store';

type Ctx = { params: Promise<{ id: string }> };

export async function DELETE(_request: NextRequest, context: Ctx) {
  try {
    const user = await requireAuth();
    const { id } = await context.params;
    const assetId = Number(id);
    if (!Number.isFinite(assetId) || assetId <= 0) {
      return NextResponse.json(
        { success: false, message: '无效 id' },
        { status: 400 }
      );
    }
    await deleteCredentialAsset(assetId, user.userId);
    return NextResponse.json({ success: true, message: '已删除' });
  } catch (error) {
    const auth = handleAuthError(error);
    if (auth.status !== 500) return auth;
    console.error('[credentials/assets DELETE]', error);
    return NextResponse.json(
      {
        success: false,
        message: publicErrorMessage(error, '删除失败'),
      },
      { status: 500 }
    );
  }
}
