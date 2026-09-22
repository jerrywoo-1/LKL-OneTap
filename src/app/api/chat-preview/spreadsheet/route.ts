/**
 * 右侧预览：对账等表格文件（仅 public/uploads/recon）
 */
import { NextRequest, NextResponse } from 'next/server';
import { requireAuth } from '@/lib/auth-middleware';
import {
  loadSpreadsheetPreviewFromFile,
  resolveReconUploadAbs,
} from '@/lib/chat-preview-spreadsheet';

export async function GET(request: NextRequest) {
  try {
    await requireAuth();
  } catch {
    return NextResponse.json(
      { success: false, message: '未登录' },
      { status: 401 }
    );
  }

  const urlParam = request.nextUrl.searchParams.get('url')?.trim() || '';
  const title = request.nextUrl.searchParams.get('title')?.trim() || undefined;
  if (!urlParam) {
    return NextResponse.json(
      { success: false, message: '缺少 url' },
      { status: 400 }
    );
  }

  const abs = resolveReconUploadAbs(urlParam);
  if (!abs) {
    return NextResponse.json(
      { success: false, message: '仅支持 /uploads/recon/ 下的对账文件' },
      { status: 400 }
    );
  }

  try {
    const data = await loadSpreadsheetPreviewFromFile(abs, title);
    return NextResponse.json({ success: true, data });
  } catch (e) {
    const message = e instanceof Error ? e.message : '解析失败';
    return NextResponse.json({ success: false, message }, { status: 400 });
  }
}
