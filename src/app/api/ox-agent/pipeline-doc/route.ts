import { NextResponse } from 'next/server';
import { readFile } from 'fs/promises';
import path from 'path';
import { requireAdmin, handleAuthError } from '@/lib/auth-middleware';

const DOC_RELATIVE = path.join('docs', 'oxagent-pipeline.md');

/**
 * 管理端只读：OxAgent 检索/回复/路由原理说明
 */
export async function GET() {
  try {
    await requireAdmin();
  } catch (error) {
    return handleAuthError(error);
  }

  try {
    const filePath = path.join(process.cwd(), DOC_RELATIVE);
    const markdown = await readFile(filePath, 'utf8');
    return NextResponse.json({
      success: true,
      data: {
        title: 'OxAgent 检索原理说明',
        path: DOC_RELATIVE,
        markdown,
        updatedHint: '源文件：docs/oxagent-pipeline.md（改文档后刷新本页即可）',
      },
    });
  } catch (error) {
    return NextResponse.json(
      {
        success: false,
        message:
          error instanceof Error
            ? `读取检索原理文档失败：${error.message}`
            : '读取检索原理文档失败',
      },
      { status: 500 }
    );
  }
}
