import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { requireAdmin, handleAuthError } from '@/lib/auth-middleware';
import { checkRateLimit, rateLimitExceededResponse } from '@/lib/rate-limit';
import { fetchUrlAsKnowledge } from '@/lib/rag/url-fetch';

const schema = z.object({
  url: z.string().trim().url('请输入有效的 http/https 链接').max(2000),
});

/** POST：解析在线链接正文（不入库） */
export async function POST(request: NextRequest) {
  try {
    await requireAdmin();
  } catch (error) {
    return handleAuthError(error);
  }

  const rate = checkRateLimit({
    request,
    key: 'api:rag:fetch-url',
    limit: 10,
    windowMs: 60 * 1000,
  });
  if (!rate.allowed) {
    return rateLimitExceededResponse(rate.retryAfterSeconds);
  }

  try {
    const body = await request.json();
    const validation = schema.safeParse(body);
    if (!validation.success) {
      return NextResponse.json(
        { success: false, message: validation.error.issues[0]?.message || '参数无效' },
        { status: 400 }
      );
    }

    const result = await fetchUrlAsKnowledge(validation.data.url);
    return NextResponse.json({
      success: true,
      message: '已解析页面正文（保存为 1 条知识）',
      data: {
        url: result.url,
        title: result.title,
        content: result.content,
        chunk_count: 1,
        content_length: result.content.length,
        chunks: [
          {
            title: result.title,
            content_preview: result.content.slice(0, 240),
          },
        ],
      },
    });
  } catch (error) {
    console.error('[rag/fetch-url]', error);
    return NextResponse.json(
      {
        success: false,
        message: error instanceof Error ? error.message : '解析链接失败',
      },
      { status: 400 }
    );
  }
}
