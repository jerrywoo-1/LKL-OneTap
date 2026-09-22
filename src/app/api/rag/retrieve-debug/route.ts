import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { requireAdmin, handleAuthError } from '@/lib/auth-middleware';
import { runRagRetrieveDebug } from '@/lib/rag/agent-facade';
import { checkRateLimit, rateLimitExceededResponse } from '@/lib/rate-limit';

const bodySchema = z.object({
  question: z.string().trim().min(1, '问句不能为空').max(2000),
  channel_code: z.string().trim().max(64).optional().nullable(),
});

/** POST /api/rag/retrieve-debug — 只检索不生成（admin） */
export async function POST(request: NextRequest) {
  try {
    await requireAdmin();
  } catch (error) {
    return handleAuthError(error);
  }

  const rate = checkRateLimit({
    request,
    key: 'api:rag:retrieve-debug',
    limit: 30,
    windowMs: 60 * 1000,
  });
  if (!rate.allowed) {
    return rateLimitExceededResponse(rate.retryAfterSeconds);
  }

  try {
    const json = await request.json();
    const parsed = bodySchema.safeParse(json);
    if (!parsed.success) {
      return NextResponse.json(
        {
          success: false,
          message: parsed.error.issues[0]?.message || '参数无效',
        },
        { status: 400 }
      );
    }

    const result = await runRagRetrieveDebug({
      question: parsed.data.question,
      channelCode: parsed.data.channel_code || null,
    });

    // 不回传 hits 全文，避免管理面板一次拉过大内容
    const { hits: _hits, ...rest } = result;
    return NextResponse.json({
      success: true,
      data: {
        ...rest,
        hitTitles: result.hits.map((h) => ({
          title: h.title,
          apiId: h.source_id,
          score: Number(h.score.toFixed(4)),
          documentId: h.documentId,
          sourceType: h.sourceType,
        })),
      },
    });
  } catch (error) {
    console.error('[rag/retrieve-debug]', error);
    return NextResponse.json(
      {
        success: false,
        message: error instanceof Error ? error.message : '调试检索失败',
      },
      { status: 500 }
    );
  }
}
