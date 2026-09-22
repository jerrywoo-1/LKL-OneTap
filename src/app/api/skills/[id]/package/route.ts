import { NextRequest, NextResponse } from 'next/server';
import { requireAdmin, handleAuthError } from '@/lib/auth-middleware';
import { publicErrorMessage } from '@/lib/api-error-response';
import { getSkillDefinition } from '@/lib/skills/skill-definition-store';
import {
  listStoredPackageTree,
  skillPackageExists,
} from '@/lib/skills/skill-package-storage';

export const runtime = 'nodejs';

/** 运营：列出已入库 Skills 包的文件树 */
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
    const skillId = decodeURIComponent(id || '').trim();
    if (!skillId) {
      return NextResponse.json(
        { success: false, message: '缺少 skill id' },
        { status: 400 }
      );
    }

    const def = await getSkillDefinition(skillId);
    if (!def) {
      return NextResponse.json(
        { success: false, message: 'Skills 不存在' },
        { status: 404 }
      );
    }

    const hasPackage = await skillPackageExists(skillId);
    if (!hasPackage) {
      return NextResponse.json({
        success: true,
        data: {
          skill_id: skillId,
          package_hash: def.package_hash || null,
          has_package: false,
          files: [],
        },
      });
    }

    const files = (await listStoredPackageTree(skillId)) || [];
    return NextResponse.json({
      success: true,
      data: {
        skill_id: skillId,
        package_hash: def.package_hash || null,
        has_package: true,
        files,
      },
    });
  } catch (error) {
    console.error('[skills/package]', error);
    return NextResponse.json(
      {
        success: false,
        message: publicErrorMessage(error, '读取 Skills 包失败'),
      },
      { status: 500 }
    );
  }
}
