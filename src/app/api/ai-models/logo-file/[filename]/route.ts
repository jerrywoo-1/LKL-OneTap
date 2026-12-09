import { NextRequest, NextResponse } from 'next/server';
import { readFile } from 'fs/promises';
import { resolveModelLogoFile } from '@/lib/model-logo-file';

/** 读取磁盘上的会话模型 Logo */
export async function GET(
  _request: NextRequest,
  context: { params: Promise<{ filename: string }> }
) {
  const { filename } = await context.params;
  const resolved = resolveModelLogoFile(filename);
  if (!resolved) {
    return NextResponse.json(
      { success: false, message: '无效的文件名' },
      { status: 400 }
    );
  }

  try {
    const buffer = await readFile(resolved.filePath);
    return new NextResponse(buffer, {
      status: 200,
      headers: {
        'Content-Type': resolved.mime,
        'Cache-Control': 'public, max-age=86400',
      },
    });
  } catch {
    return NextResponse.json(
      { success: false, message: '文件不存在' },
      { status: 404 }
    );
  }
}
