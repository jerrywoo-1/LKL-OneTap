/**
 * 右侧预览：对账等表格文件（仅 public/uploads/recon）
 */
import { NextRequest, NextResponse } from 'next/server';
import { requireAuth } from '@/lib/auth-middleware';
import {
  loadSpreadsheetPreviewFromFile,
  resolveReconUploadAbs,
} from '@/lib/chat-preview-spreadsheet';
import {
  recoverReconFileName,
  recoverReconSpreadsheetUrl,
} from '@/lib/skills/recon-file-url';
import { existsSync } from 'fs';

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
  const titleRaw = request.nextUrl.searchParams.get('title')?.trim() || undefined;
  if (!urlParam) {
    return NextResponse.json(
      { success: false, message: '缺少 url' },
      { status: 400 }
    );
  }

  // 模型常把 xlsx 改写成 *_report.html；优先纠偏后再读盘
  const recovered = recoverReconSpreadsheetUrl(urlParam) || urlParam;
  const title = titleRaw ? recoverReconFileName(titleRaw) || titleRaw : undefined;
  let abs = resolveReconUploadAbs(recovered);
  if (abs && !existsSync(abs) && recovered !== urlParam) {
    abs = resolveReconUploadAbs(urlParam);
  }
  if (!abs) {
    return NextResponse.json(
      { success: false, message: '仅支持 /uploads/recon/ 下的对账文件' },
      { status: 400 }
    );
  }
  if (!existsSync(abs)) {
    return NextResponse.json(
      {
        success: false,
        message:
          '对账文件不存在。若链接被改写成 *_report.html，请重新预览原 xlsx，或再生成 HTML 报告。',
      },
      { status: 404 }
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
