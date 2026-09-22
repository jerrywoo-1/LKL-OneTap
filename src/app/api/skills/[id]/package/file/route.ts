import { NextRequest, NextResponse } from 'next/server';
import { requireAdmin, handleAuthError } from '@/lib/auth-middleware';
import { publicErrorMessage } from '@/lib/api-error-response';
import { getSkillDefinition } from '@/lib/skills/skill-definition-store';
import { readStoredPackageFile } from '@/lib/skills/skill-package-storage';

export const runtime = 'nodejs';

/** 运营：预览已入库 Skills 包内单个文件 */
export async function GET(
  request: NextRequest,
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
    const innerPath = request.nextUrl.searchParams.get('path')?.trim() || '';
    if (!skillId || !innerPath) {
      return NextResponse.json(
        { success: false, message: '缺少 skill id 或 path' },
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

    const preview = await readStoredPackageFile(skillId, innerPath);
    if (!preview) {
      return NextResponse.json(
        { success: false, message: '包不存在或无法读取' },
        { status: 404 }
      );
    }

    return NextResponse.json({ success: true, data: preview });
  } catch (error) {
    console.error('[skills/package/file]', error);
    return NextResponse.json(
      {
        success: false,
        message: publicErrorMessage(error, '预览文件失败'),
      },
      { status: 500 }
    );
  }
}
