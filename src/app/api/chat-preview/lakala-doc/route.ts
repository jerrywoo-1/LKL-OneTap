import { NextRequest, NextResponse } from 'next/server';
import { fetchOpenDocumentByContentId } from '@/lib/lakala-open-doc-fetch';
import { publicErrorMessage } from '@/lib/api-error-response';

/** 简单脱敏：去掉 script / 内联事件，供右侧预览渲染 */
function sanitizePreviewHtml(html: string): string {
  return html
    .replace(/<script[\s\S]*?<\/script>/gi, '')
    .replace(/<style[\s\S]*?<\/style>/gi, '')
    .replace(/\son\w+\s*=\s*("[^"]*"|'[^']*'|[^\s>]+)/gi, '');
}

export async function GET(request: NextRequest) {
  try {
    const contentId = request.nextUrl.searchParams.get('contentId')?.trim() || '';
    if (!/^\d+$/.test(contentId)) {
      return NextResponse.json(
        { success: false, message: '无效的 contentId' },
        { status: 400 }
      );
    }

    const doc = await fetchOpenDocumentByContentId(contentId);
    if (!doc?.rawHtml) {
      return NextResponse.json(
        { success: false, message: '未获取到文档正文' },
        { status: 404 }
      );
    }

    return NextResponse.json({
      success: true,
      data: {
        title: doc.title,
        contentId,
        sourceUrl: `https://o.lakala.com/open/document/${contentId}`,
        html: sanitizePreviewHtml(doc.rawHtml),
      },
    });
  } catch (error) {
    console.error('[chat-preview/lakala-doc]', error);
    return NextResponse.json(
      {
        success: false,
        message: publicErrorMessage(error, '拉卡拉文档加载失败'),
      },
      { status: 502 }
    );
  }
}
