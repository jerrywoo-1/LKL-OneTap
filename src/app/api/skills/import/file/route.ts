import { NextRequest, NextResponse } from 'next/server';
import { requireAdmin, handleAuthError } from '@/lib/auth-middleware';
import { publicErrorMessage } from '@/lib/api-error-response';
import { readFileFromZipBuffer } from '@/lib/skills/skill-package-storage';

export const runtime = 'nodejs';

const MAX_ZIP_BYTES = 2 * 1024 * 1024;

/** 运营：上传预览阶段读取 zip 内单个文件（未入库） */
export async function POST(request: NextRequest) {
  try {
    await requireAdmin();
  } catch (error) {
    return handleAuthError(error);
  }

  try {
    const form = await request.formData();
    const file = form.get('file');
    const innerPath = String(form.get('path') || '').trim();
    if (!(file instanceof File)) {
      return NextResponse.json(
        { success: false, message: '请上传 zip 包' },
        { status: 400 }
      );
    }
    if (!innerPath) {
      return NextResponse.json(
        { success: false, message: '缺少 path' },
        { status: 400 }
      );
    }

    const buffer = Buffer.from(await file.arrayBuffer());
    if (buffer.byteLength > MAX_ZIP_BYTES) {
      return NextResponse.json(
        { success: false, message: '包大小超过 2MB 限制' },
        { status: 400 }
      );
    }

    const preview = await readFileFromZipBuffer(buffer, innerPath);
    return NextResponse.json({ success: true, data: preview });
  } catch (error) {
    console.error('[skills/import/file]', error);
    return NextResponse.json(
      {
        success: false,
        message: publicErrorMessage(error, '预览文件失败'),
      },
      { status: 500 }
    );
  }
}
