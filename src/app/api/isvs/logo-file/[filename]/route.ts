import { NextRequest, NextResponse } from 'next/server';
import { readFile } from 'fs/promises';
import path from 'path';
import {
  ISV_LOGO_MIME,
  ISV_LOGO_UPLOAD_DIR,
  parseIsvLogoFilename,
} from '@/lib/isv/logo-storage';

export const runtime = 'nodejs';

/** GET /api/isvs/logo-file/:filename — 读取上传的 ISV Logo */
export async function GET(
  _request: NextRequest,
  context: { params: Promise<{ filename: string }> }
) {
  const { filename: raw } = await context.params;
  const filename = decodeURIComponent(raw || '');
  const parsed = parseIsvLogoFilename(filename);
  if (!parsed) {
    return NextResponse.json({ success: false, message: '无效文件' }, { status: 400 });
  }
  try {
    const buffer = await readFile(
      path.join(ISV_LOGO_UPLOAD_DIR, `${parsed.isvId}.${parsed.ext}`)
    );
    return new NextResponse(buffer, {
      headers: {
        'Content-Type': ISV_LOGO_MIME[parsed.ext],
        'Cache-Control': 'public, max-age=86400',
      },
    });
  } catch {
    return NextResponse.json({ success: false, message: '文件不存在' }, { status: 404 });
  }
}
