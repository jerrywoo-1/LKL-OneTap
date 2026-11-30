import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { requireAdmin, handleAuthError } from '@/lib/auth-middleware';
import { upsertOxQualityTurn, listOxQualityTurns } from '@/lib/rag/ox-quality-store';
import { resolveChatOwner } from '@/lib/chat-owner';
import { resolveChatSessionInAnyWorkspace } from '@/lib/chat-session-access';
import { checkRateLimit, rateLimitExceededResponse } from '@/lib/rate-limit';

const createSchema = z.object({
  session_id: z.string().trim().min(1).max(64),
  user_message_id: z.string().trim().min(1).max(64),
  assistant_message_id: z.string().trim().min(1).max(64),
  ai_channel_code: z.string().trim().max(64).optional().nullable(),
  question: z.string().min(1).max(50000),
  answer: z.string().min(1).max(50000),
  trace: z
    .object({
      steps: z.array(z.string()).optional(),
      retrievalQuery: z.string().optional(),
      queryRewritten: z.boolean().optional(),
      reranked: z.boolean().optional(),
      followupResolved: z.boolean().optional(),
      answerMode: z.string().optional(),
      routedSkillId: z.string().optional(),
      connectors: z.array(z.string()).optional(),
      toolsUsed: z.array(z.string()).optional(),
      kind: z.enum(['rag', 'task']).optional(),
      durationSec: z.number().optional(),
      citations: z
        .array(
          z.object({
            apiId: z.string(),
            title: z.string(),
            score: z.number(),
            documentId: z.number().optional(),
            sourceType: z.string().optional(),
          })
        )
        .optional(),
    })
    .optional()
    .nullable(),
});

/** GET /api/ox-agent/quality — 管理端列表（admin） */
export async function GET(request: NextRequest) {
  try {
    await requireAdmin();
  } catch (error) {
    return handleAuthError(error);
  }

  try {
    const { searchParams } = new URL(request.url);
    const statusRaw = searchParams.get('status') || 'all';
    const status =
      statusRaw === 'pending' || statusRaw === 'reviewed' || statusRaw === 'all'
        ? statusRaw
        : 'all';
    const q = searchParams.get('q') || undefined;
    const limit = Number(searchParams.get('limit') || 20);
    const offset = Number(searchParams.get('offset') || 0);
    const data = await listOxQualityTurns({ status, q, limit, offset });
    return NextResponse.json({ success: true, data });
  } catch (error) {
    console.error('[ox-agent/quality GET]', error);
    return NextResponse.json(
      { success: false, message: error instanceof Error ? error.message : '加载失败' },
      { status: 500 }
    );
  }
}

/** POST /api/ox-agent/quality — 会话方写入 OxAgent 回合轨迹（访客/登录均可，校验会话归属） */
export async function POST(request: NextRequest) {
  const rate = checkRateLimit({
    request,
    key: 'api:ox-quality:create',
    limit: 60,
    windowMs: 60 * 1000,
  });
  if (!rate.allowed) {
    return rateLimitExceededResponse(rate.retryAfterSeconds);
  }

  try {
    const owner = await resolveChatOwner(request);
    if (!owner) {
      return NextResponse.json({ success: false, message: '无法识别会话身份' }, { status: 401 });
    }

    const json = await request.json();
    const parsed = createSchema.safeParse(json);
    if (!parsed.success) {
      return NextResponse.json(
        { success: false, message: parsed.error.issues[0]?.message || '参数无效' },
        { status: 400 }
      );
    }

    if (parsed.data.session_id.startsWith('local_')) {
      return NextResponse.json({ success: true, data: { id: 0, skipped: true } });
    }

    const found = await resolveChatSessionInAnyWorkspace(
      parsed.data.session_id,
      owner
    );
    if (!found) {
      return NextResponse.json({ success: false, message: '会话不存在' }, { status: 404 });
    }
    const detail = found.detail;

    const id = await upsertOxQualityTurn({
      sessionId: parsed.data.session_id,
      userMessageId: parsed.data.user_message_id,
      assistantMessageId: parsed.data.assistant_message_id,
      aiChannelCode: parsed.data.ai_channel_code || detail.aiChannelCode,
      question: parsed.data.question,
      answer: parsed.data.answer,
      trace: parsed.data.trace || null,
    });

    return NextResponse.json({ success: true, data: { id } });
  } catch (error) {
    console.error('[ox-agent/quality POST]', error);
    return NextResponse.json(
      { success: false, message: error instanceof Error ? error.message : '写入失败' },
      { status: 500 }
    );
  }
}
