import { NextRequest, NextResponse } from 'next/server';
import { readFile } from 'fs/promises';
import { resolveAgentAvatarFile } from '@/lib/agent-avatar-file';

/** 读取磁盘上的 Agent 头像（供 rewrite 或直接访问） */
export async function GET(
  _request: NextRequest,
  context: { params: Promise<{ filename: string }> }
) {
  const { filename } = await context.params;
  const resolved = resolveAgentAvatarFile(filename);
  if (!resolved) {
    return NextResponse.json({ success: false, message: '无效的文件名' }, { status: 400 });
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
    return NextResponse.json({ success: false, message: '文件不存在' }, { status: 404 });
  }
}
