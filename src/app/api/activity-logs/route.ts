import { NextRequest, NextResponse } from 'next/server';
import { getMysqlConnection } from '@/storage/database/mysql-client';
import type { RowDataPacket, ResultSetHeader } from 'mysql2';
import { publicErrorMessage } from '@/lib/api-error-response';
import { requireAdmin, handleAuthError, getCurrentUser } from '@/lib/auth-middleware';
import { getVisitorIdFromRequest } from '@/lib/visitor-id';
import { upsertVisitorUser, getUserById } from '@/data/users';
import {
  ensureActivityLogFeedbackColumns,
  ensureActivityLogClientEnvColumns,
  feedbackSelectSql,
  clientEnvSelectSql,
} from '@/lib/activity-logs-db';
import { presentActivityLogRow } from '@/lib/activity-log-present';
import { clientEnvToDbFields, parseUserAgent } from '@/lib/parse-user-agent';
import { resolveServiceChannelDisplayNames } from '@/lib/ai-channel-db';
import { getClientIp } from '@/lib/rate-limit';

function getClientIP(request: NextRequest): string {
  return getClientIp(request);
}

interface ActivityLogRow extends RowDataPacket {
  id: number;
  user_id: string | null;
  username: string | null;
  activity_type: string;
  api_id: string | null;
  api_name: string | null;
  service_channel: string | null;
  request_params: string | Record<string, unknown> | null;
  response_status: number | null;
  response_time: number | null;
  is_success: number | null;
  error_message: string | null;
  consultation_content: string | null;
  ai_response: string | null;
  user_feedback?: string | null;
  feedback_content?: string | null;
  ip_address: string;
  user_agent: string;
  client_browser?: string | null;
  client_os?: string | null;
  client_device?: string | null;
  is_wechat?: number | null;
  created_at: string;
}

interface CountRow extends RowDataPacket {
  count: number;
}

export async function POST(request: NextRequest) {
  try {
    const body = await request.json();
    const {
      activity_type,
      activity_data,
      api_id,
      api_name,
      debug_result,
      chat_message,
      chat_response_length,
      service_channel,
    } = body;

    if (!activity_type) {
      return NextResponse.json({ success: false, message: '缺少操作类型' }, { status: 400 });
    }

    const user_ip = getClientIP(request);
    const user_agent = request.headers.get('user-agent') || '';

    // 归属仅信任服务端身份（JWT / 访客 Cookie），忽略请求体中的 user_id / user_name
    const authUser = await getCurrentUser();
    const visitorId = getVisitorIdFromRequest(request);
    let resolvedUserId = authUser?.userId || visitorId || 'anonymous';
    let resolvedUserName =
      authUser?.username || (visitorId && !authUser ? '访客' : null);

    if (visitorId && !authUser) {
      try {
        const visitor = await upsertVisitorUser(
          visitorId,
          {
            userAgent: user_agent,
            ipAddress: user_ip !== 'unknown' ? user_ip : undefined,
          },
          { request }
        );
        if (visitor) {
          resolvedUserId = visitor.id;
          resolvedUserName = visitor.username;
        }
      } catch (e) {
        console.warn('[activity-logs] 同步访客用户失败:', e);
        const cached = await getUserById(visitorId);
        if (cached) resolvedUserName = cached.username;
      }
    }

    let hasFeedback = false;
    let hasClientEnv = false;
    try {
      hasFeedback = await ensureActivityLogFeedbackColumns();
    } catch {
      // 写入时无反馈列则走旧版 INSERT
    }
    try {
      hasClientEnv = await ensureActivityLogClientEnvColumns();
    } catch {
      // 无解析列时仅保存原始 user_agent
    }

    const envDb = clientEnvToDbFields(parseUserAgent(user_agent));

    const columns = [
      'user_id',
      'username',
      'activity_type',
      'api_id',
      'api_name',
      'service_channel',
      'request_params',
      'response_status',
      'response_time',
      'is_success',
      'error_message',
      'consultation_content',
      'ai_response',
    ];
    let isSuccess: number | null = null;
    let responseStatus: number | null = null;
    let responseTime: number | null = null;
    let errorMessage: string | null = null;
    if (typeof debug_result === 'string') {
      if (debug_result === 'success') isSuccess = 1;
      else if (debug_result === 'failed') isSuccess = 0;
    } else if (debug_result && typeof debug_result === 'object') {
      const dr = debug_result as Record<string, unknown>;
      if (dr.is_success === true) isSuccess = 1;
      else if (dr.is_success === false) isSuccess = 0;
      responseStatus =
        typeof dr.response_status === 'number' ? dr.response_status : null;
      responseTime = typeof dr.response_time === 'number' ? dr.response_time : null;
      errorMessage = typeof dr.error_message === 'string' ? dr.error_message : null;
    }

    const values: Array<string | number | null> = [
      resolvedUserId,
      resolvedUserName,
      activity_type,
      api_id || null,
      api_name || null,
      service_channel || null,
      activity_data ? JSON.stringify(activity_data) : null,
      responseStatus,
      responseTime,
      isSuccess,
      errorMessage,
      chat_message || null,
      chat_response_length ? String(chat_response_length) : null,
    ];

    if (hasFeedback) {
      columns.push('user_feedback', 'feedback_content');
      values.push(null, null);
    }
    columns.push('ip_address', 'user_agent');
    values.push(user_ip, user_agent);
    if (hasClientEnv) {
      columns.push('client_browser', 'client_os', 'client_device', 'is_wechat');
      values.push(
        envDb.client_browser,
        envDb.client_os,
        envDb.client_device,
        envDb.is_wechat
      );
    }

    const placeholders = columns.map(() => '?').join(', ');
    const conn = await getMysqlConnection();
    let insertId = 0;
    try {
      const [result] = await conn.execute<ResultSetHeader>(
        `INSERT INTO user_activity_logs (${columns.join(', ')}) VALUES (${placeholders})`,
        values
      );
      insertId = result.insertId;
    } finally {
      conn.release();
    }

    return NextResponse.json({ success: true, data: { id: insertId } });
  } catch (error) {
    console.error('Activity log error:', error);
    return NextResponse.json(
      { success: false, message: publicErrorMessage(error, '服务器错误') },
      { status: 500 }
    );
  }
}

export async function GET(request: NextRequest) {
  try {
    await requireAdmin();
  } catch (error) {
    return handleAuthError(error);
  }

  try {
    const { searchParams } = new URL(request.url);
    const parsedPage = Number.parseInt(searchParams.get('page') || '1', 10);
    const parsedPageSize = Number.parseInt(searchParams.get('pageSize') || '50', 10);
    const page = Number.isFinite(parsedPage) && parsedPage > 0 ? parsedPage : 1;
    const pageSizeRaw = Number.isFinite(parsedPageSize) && parsedPageSize > 0 ? parsedPageSize : 50;
    const pageSize = Math.min(pageSizeRaw, 200);
    const activity_type = searchParams.get('activity_type') || '';
    const date_from = searchParams.get('date_from') || '';
    const date_to = searchParams.get('date_to') || '';
    const keyword = searchParams.get('keyword') || '';

    let hasFeedback = false;
    let hasClientEnv = false;
    try {
      hasFeedback = await ensureActivityLogFeedbackColumns();
    } catch (e) {
      console.warn('[activity-logs GET] ensureFeedbackColumns:', e);
    }
    try {
      hasClientEnv = await ensureActivityLogClientEnvColumns();
    } catch (e) {
      console.warn('[activity-logs GET] ensureClientEnvColumns:', e);
    }

    const feedbackCols = feedbackSelectSql(hasFeedback);
    const clientEnvCols = clientEnvSelectSql(hasClientEnv);

    const conditions: string[] = [];
    const params: (string | number)[] = [];

    if (activity_type) {
      conditions.push('activity_type = ?');
      params.push(activity_type);
    }
    if (date_from) {
      conditions.push('DATE(created_at) >= ?');
      params.push(date_from);
    }
    if (date_to) {
      conditions.push('DATE(created_at) <= ?');
      params.push(date_to);
    }
    if (keyword) {
      conditions.push(
        '(username LIKE ? OR api_name LIKE ? OR consultation_content LIKE ? OR service_channel LIKE ?)'
      );
      const kw = `%${keyword}%`;
      params.push(kw, kw, kw, kw);
    }

    const whereClause = conditions.length > 0 ? `WHERE ${conditions.join(' AND ')}` : '';
    const offset = (page - 1) * pageSize;

    const conn = await getMysqlConnection();
    let count = 0;
    let rows: ActivityLogRow[] = [];
    try {
      const [countRows] = await conn.execute<CountRow[]>(
        `SELECT COUNT(*) as count FROM user_activity_logs ${whereClause}`,
        params
      );
      count = Number(countRows[0]?.count ?? 0);

      const [listRows] = await conn.execute<ActivityLogRow[]>(
        `SELECT
          id, user_id, username, activity_type, api_id, api_name, service_channel,
          request_params, response_status, response_time, is_success, error_message,
          consultation_content, ai_response, ${feedbackCols}, ip_address, user_agent,
          ${clientEnvCols},
          DATE_FORMAT(user_activity_logs.created_at, '%Y-%m-%d %H:%i:%s') as created_at
        FROM user_activity_logs ${whereClause}
        ORDER BY user_activity_logs.created_at DESC
        LIMIT ${pageSize} OFFSET ${offset}`,
        params
      );
      rows = listRows;
    } finally {
      conn.release();
    }

    const channelLabelMap = await resolveServiceChannelDisplayNames(
      rows.map((row) => row.service_channel)
    );

    const list = rows.map((row) => presentActivityLogRow(row, channelLabelMap));

    return NextResponse.json({
      success: true,
      data: {
        list,
        total: count,
        page,
        pageSize,
        totalPages: Math.ceil(count / pageSize) || 1,
      },
    });
  } catch (error) {
    console.error('Query activity logs error:', error);
    return NextResponse.json(
      { success: false, message: publicErrorMessage(error, '查询使用记录失败') },
      { status: 500 }
    );
  }
}
