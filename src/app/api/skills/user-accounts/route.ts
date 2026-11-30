import { NextResponse } from 'next/server';
import { handleAuthError, requireAuth } from '@/lib/auth-middleware';
import { publicErrorMessage } from '@/lib/api-error-response';
import { normalizeSkillCategory } from '@/lib/skills/skill-category';
import { listUserSkillAccounts } from '@/lib/skills/user-enable-store';
import { resolveTaxonomyCategories } from '@/storage/repositories/taxonomy-category-config';

export const runtime = 'nodejs';

/** 工具版块：已上架技能 + 当前用户开通状态 */
export async function GET() {
  let user;
  try {
    user = await requireAuth();
  } catch (error) {
    return handleAuthError(error);
  }
  try {
    const data = await listUserSkillAccounts(user.userId);
    const usedNames = [
      ...new Set(
        data
          .map((item) => normalizeSkillCategory(item.category) || '')
          .filter(Boolean)
      ),
    ];
    const taxonomy = await resolveTaxonomyCategories({
      kind: 'skill',
      usedNames,
    });
    return NextResponse.json({
      success: true,
      data,
      categoryOrder: taxonomy.map((row) => row.name),
    });
  } catch (error) {
    console.error('[skills/user-accounts GET]', error);
    return NextResponse.json(
      { success: false, message: publicErrorMessage(error, '加载失败') },
      { status: 500 }
    );
  }
}
