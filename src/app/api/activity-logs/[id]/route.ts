import { NextRequest, NextResponse } from 'next/server';
import { getMysqlConnection } from '@/storage/database/mysql-client';
import type { RowDataPacket, ResultSetHeader } from 'mysql2';
import { publicErrorMessage } from '@/lib/api-error-response';
import { getCurrentUser } from '@/lib/auth-middleware';
import { getVisitorIdFromRequest } from '@/lib/visitor-id';

const FEEDBACK_VALUES = new Set(['有用', '无用']);

type RouteContext = { params: Promise<{ id: string }> };

/** 更新单条使用记录的用户反馈 */
export async function PATCH(request: NextRequest, context: RouteContext) {
  try {
    const { id } = await context.params;
    const logId = Number.parseInt(id, 10);
    if (!Number.isFinite(logId) || logId <= 0) {
      return NextResponse.json({ success: false, message: '无效的记录 ID' }, { status: 400 });
    }

    const body = await request.json();
    const userFeedback = typeof body.user_feedback === 'string' ? body.user_feedback.trim() : '';
    const feedbackContent =
      typeof body.feedback_content === 'string' ? body.feedback_content.trim().slice(0, 500) : null;

    if (!FEEDBACK_VALUES.has(userFeedback)) {
      return NextResponse.json(
        { success: false, message: '用户反馈须为「有用」或「无用」' },
        { status: 400 }
      );
    }

    if (userFeedback === '无用' && !feedbackContent) {
      return NextResponse.json(
        { success: false, message: '请填写反馈内容' },
        { status: 400 }
      );
    }

    const authUser = await getCurrentUser();
    const visitorId = getVisitorIdFromRequest(request);
    const requesterId = authUser?.userId || visitorId || null;

    // 匿名且无访客 Cookie：拒绝（避免归属校验被短路）
    if (!requesterId) {
      return NextResponse.json(
        { success: false, message: '请刷新页面后重试（缺少访客标识）' },
        { status: 401 }
      );
    }

    const isAdmin = authUser?.role === 'admin';

    const conn = await getMysqlConnection();
    try {
      const [rows] = await conn.execute<RowDataPacket[]>(
        'SELECT user_id FROM user_activity_logs WHERE id = ? LIMIT 1',
        [logId]
      );

      if (!rows[0]) {
        return NextResponse.json({ success: false, message: '记录不存在' }, { status: 404 });
      }

      const ownerId = (rows[0].user_id as string | null) || null;
      if (!isAdmin) {
        if (!ownerId || ownerId !== requesterId) {
          return NextResponse.json({ success: false, message: '无权修改此记录' }, { status: 403 });
        }
      }

      // 纵深防御：非管理员 UPDATE 带上 user_id 条件
      const [result] = await conn.execute<ResultSetHeader>(
        isAdmin
          ? `UPDATE user_activity_logs
             SET user_feedback = ?, feedback_content = ?
             WHERE id = ?`
          : `UPDATE user_activity_logs
             SET user_feedback = ?, feedback_content = ?
             WHERE id = ? AND user_id = ?`,
        isAdmin
          ? [userFeedback, userFeedback === '无用' ? feedbackContent : null, logId]
          : [userFeedback, userFeedback === '无用' ? feedbackContent : null, logId, requesterId]
      );

      if (result.affectedRows === 0) {
        return NextResponse.json({ success: false, message: '记录不存在或无权修改' }, { status: 404 });
      }

      return NextResponse.json({ success: true, message: '反馈已保存' });
    } finally {
      conn.release();
    }
  } catch (error) {
    console.error('[activity-logs PATCH]', error);
    return NextResponse.json(
      { success: false, message: publicErrorMessage(error, '保存反馈失败') },
      { status: 500 }
    );
  }
}
