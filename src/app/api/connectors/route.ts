import { NextResponse } from 'next/server';
import { handleAuthError, requireAuth } from '@/lib/auth-middleware';
import { publicErrorMessage } from '@/lib/api-error-response';
import { listConnectorAccounts } from '@/lib/connectors/store';
import { resolveTaxonomyCategories } from '@/storage/repositories/taxonomy-category-config';

export const runtime = 'nodejs';

export async function GET() {
  let user;
  try {
    user = await requireAuth();
  } catch (error) {
    return handleAuthError(error);
  }
  try {
    const data = await listConnectorAccounts(user.userId);
    const usedNames = [
      ...new Set(
        data
          .map((item) => String(item.category || '').trim())
          .filter(Boolean)
      ),
    ];
    const taxonomy = await resolveTaxonomyCategories({
      kind: 'connector',
      usedNames,
    });
    return NextResponse.json({
      success: true,
      data,
      categoryOrder: taxonomy.map((row) => row.name),
    });
  } catch (error) {
    console.error('[connectors GET]', error);
    return NextResponse.json(
      { success: false, message: publicErrorMessage(error, '加载连接器失败') },
      { status: 500 }
    );
  }
}
