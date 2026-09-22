import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { requireAdmin, handleAuthError, getCurrentUser } from '@/lib/auth-middleware';
import {
  getOxQualityTurnById,
  getChatMessagePair,
  updateOxQualityReview,
} from '@/lib/rag/ox-quality-store';
import { getAiChatMessagePair } from '@/storage/repositories/ai-chat-session';

type RouteContext = { params: Promise<{ id: string }> };

const QC_LABELS = [
  '事实错误',
  '漏检/未召回',
  '串题/答非所问',
  '话术差',
  '路径/字段错误',
  '其他',
] as const;

const patchSchema = z.object({
  qc_status: z.enum(['pending', 'reviewed']).optional(),
  qc_score: z.number().int().min(1).max(5).nullable().optional(),
  qc_labels: z.array(z.string().max(32)).max(8).optional(),
  qc_note: z.string().max(1000).nullable().optional(),
});

/** GET /api/ox-agent/quality/[id] — 详情（含完整问答） */
export async function GET(_request: NextRequest, context: RouteContext) {
  try {
    await requireAdmin();
  } catch (error) {
    return handleAuthError(error);
  }

  try {
    const { id: idRaw } = await context.params;
    const id = Number(idRaw);
    if (!Number.isFinite(id) || id <= 0) {
      return NextResponse.json({ success: false, message: '无效 ID' }, { status: 400 });
    }

    const turn = await getOxQualityTurnById(id);
    if (!turn) {
      return NextResponse.json({ success: false, message: '记录不存在' }, { status: 404 });
    }

    const pair =
      (await getChatMessagePair({
        sessionId: turn.session_id,
        userMessageId: turn.user_message_id,
        assistantMessageId: turn.assistant_message_id,
      })) ||
      (await getAiChatMessagePair({
        sessionId: turn.session_id,
        userMessageId: turn.user_message_id,
        assistantMessageId: turn.assistant_message_id,
      }));

    return NextResponse.json({
      success: true,
      data: {
        turn,
        question: pair?.question ?? turn.question_preview,
        answer: pair?.answer ?? turn.answer_preview,
        labelOptions: QC_LABELS,
      },
    });
  } catch (error) {
    console.error('[ox-agent/quality/[id] GET]', error);
    return NextResponse.json(
      { success: false, message: error instanceof Error ? error.message : '加载失败' },
      { status: 500 }
    );
  }
}

/** PATCH /api/ox-agent/quality/[id] — 提交质检标注 */
export async function PATCH(request: NextRequest, context: RouteContext) {
  try {
    await requireAdmin();
  } catch (error) {
    return handleAuthError(error);
  }

  try {
    const { id: idRaw } = await context.params;
    const id = Number(idRaw);
    if (!Number.isFinite(id) || id <= 0) {
      return NextResponse.json({ success: false, message: '无效 ID' }, { status: 400 });
    }

    const json = await request.json();
    const parsed = patchSchema.safeParse(json);
    if (!parsed.success) {
      return NextResponse.json(
        { success: false, message: parsed.error.issues[0]?.message || '参数无效' },
        { status: 400 }
      );
    }

    const user = await getCurrentUser();
    const ok = await updateOxQualityReview(id, {
      ...parsed.data,
      reviewed_by: user?.username || user?.userId || null,
      qc_status: parsed.data.qc_status ?? 'reviewed',
    });
    if (!ok) {
      return NextResponse.json({ success: false, message: '更新失败' }, { status: 404 });
    }

    const turn = await getOxQualityTurnById(id);
    return NextResponse.json({ success: true, data: { turn } });
  } catch (error) {
    console.error('[ox-agent/quality/[id] PATCH]', error);
    return NextResponse.json(
      { success: false, message: error instanceof Error ? error.message : '更新失败' },
      { status: 500 }
    );
  }
}
