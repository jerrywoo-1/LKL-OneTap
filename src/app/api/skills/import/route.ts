import { NextRequest, NextResponse } from 'next/server';
import { requireAdmin, handleAuthError } from '@/lib/auth-middleware';
import { publicErrorMessage } from '@/lib/api-error-response';
import {
  commitSkillPackage,
  previewSkillPackage,
} from '@/lib/skills/skill-package-import';

export const runtime = 'nodejs';

/**
 * 运营：上传三方 Skill 包（zip）
 * - dryRun=1 / mode=preview：仅校验预览
 * - 默认 commit：校验通过后入库（覆盖同 id 的 assembled）
 */
export async function POST(request: NextRequest) {
  try {
    await requireAdmin();
  } catch (error) {
    return handleAuthError(error);
  }

  try {
    const form = await request.formData();
    const file = form.get('file');
    if (!(file instanceof File)) {
      return NextResponse.json(
        { success: false, message: '请上传 Skill 包（zip）' },
        { status: 400 }
      );
    }
    const name = (file.name || '').toLowerCase();
    if (!name.endsWith('.zip')) {
      return NextResponse.json(
        { success: false, message: '仅支持 .zip 包' },
        { status: 400 }
      );
    }

    const dryRun =
      form.get('dryRun') === '1' ||
      form.get('dryRun') === 'true' ||
      form.get('mode') === 'preview';

    const buffer = Buffer.from(await file.arrayBuffer());
    if (dryRun) {
      const preview = await previewSkillPackage(buffer);
      return NextResponse.json({
        success: preview.ok,
        message: preview.ok
          ? preview.exists
            ? '校验通过（将覆盖已有 Skill）'
            : '校验通过'
          : '校验未通过',
        data: preview,
      });
    }

    const result = await commitSkillPackage(buffer);
    if (!result.ok || !result.saved) {
      return NextResponse.json(
        {
          success: false,
          message: '导入失败：请先修复校验错误',
          data: result,
        },
        { status: 400 }
      );
    }

    return NextResponse.json({
      success: true,
      message: result.exists ? '已覆盖导入' : '导入成功',
      data: result,
    });
  } catch (error) {
    console.error('[skills/import]', error);
    return NextResponse.json(
      {
        success: false,
        message: publicErrorMessage(error, 'Skill 包导入失败'),
      },
      { status: 500 }
    );
  }
}
