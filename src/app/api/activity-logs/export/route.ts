import { NextRequest, NextResponse } from 'next/server';
import { getMysqlConnection } from '@/storage/database/mysql-client';
import type { RowDataPacket } from 'mysql2';
import { publicErrorMessage } from '@/lib/api-error-response';
import { requireAdmin, handleAuthError } from '@/lib/auth-middleware';
import {
  ensureActivityLogFeedbackColumns,
  ensureActivityLogClientEnvColumns,
  feedbackSelectSql,
  clientEnvSelectSql,
} from '@/lib/activity-logs-db';
import { presentActivityLogRow } from '@/lib/activity-log-present';
import { resolveServiceChannelDisplayNames } from '@/lib/ai-channel-db';
import { getActivityTypeLabel } from '@/lib/activity-type-styles';

// MySQL 结果类型
interface ActivityLogRow extends RowDataPacket {
  id: number;
  user_id: string | null;
  username: string | null;
  activity_type: string;
  api_id: string | null;
  api_name: string | null;
  service_channel: string | null;
  request_params: string | null;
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
  created_at: string;
}

/** 将 mysql2 返回的时间格式化为 CSV 用字符串（东八区 yyyy-mm-dd HH:mm:ss），避免 new Date('YYYY-MM-DD HH:mm:ss') 等非 ISO 串解析失败 */
function formatCreatedAtForCsv(raw: unknown): string {
  if (raw == null || raw === '') return '';
  const shanghaiFmt = (d: Date) =>
    new Intl.DateTimeFormat('sv-SE', {
      timeZone: 'Asia/Shanghai',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
      hour12: false,
    })
      .format(d)
      .replace('T', ' ');

  if (typeof raw === 'string') {
    const s = raw.trim();
    if (/^\d{4}-\d{2}-\d{2}[\sT]\d{2}:\d{2}:\d{2}/.test(s)) {
      return s.replace('T', ' ').slice(0, 19);
    }
    const d = new Date(s);
    if (!Number.isNaN(d.getTime())) return shanghaiFmt(d);
    return s;
  }
  if (raw instanceof Date && !Number.isNaN(raw.getTime())) {
    return shanghaiFmt(raw);
  }
  return String(raw);
}

/**
 * Excel/WPS 会把纯日期时间当成日期序列；列宽不足时显示为 #######。
 * 前置单引号可强制按文本显示，且打开后用户仍能看到完整时间字符串。
 */
function excelTextDateCell(display: string): string {
  if (!display) return '';
  return `'${display.replace(/'/g, "''")}`;
}

// 将数据转换为 CSV 格式
function convertToCSV(data: any[]): string {
  if (data.length === 0) return '';
  
  const columns = [
    { key: 'created_at', label: '操作时间' },
    { key: 'activity_type', label: '操作类型' },
    { key: 'service_channel', label: 'Agent' },
    { key: 'user_name', label: '用户名' },
    { key: 'user_id', label: '用户ID' },
    { key: 'user_ip', label: '访问IP' },
    { key: 'client_env_summary', label: '访问环境' },
    { key: 'is_wechat', label: '微信内' },
    { key: 'api_name', label: 'API名称' },
    { key: 'debug_result', label: '调试结果' },
    { key: 'chat_message', label: '咨询内容' },
    { key: 'chat_response_length', label: '响应长度' },
    { key: 'user_feedback', label: '用户反馈' },
    { key: 'feedback_content', label: '反馈内容' },
  ];
  
  const header = columns.map(col => col.label).join(',');
  
  const rows = data.map(item => {
    return columns.map(col => {
      let value: string =
        col.key === 'debug_result'
          ? item.debug_result != null && item.debug_result !== ''
            ? String(item.debug_result)
            : item.is_success === 1
              ? 'success'
              : item.is_success === 0
                ? 'failed'
                : ''
          : col.key === 'chat_response_length'
            ? item.chat_response_length != null && item.chat_response_length !== ''
              ? String(item.chat_response_length)
              : item.ai_response != null
                ? String(String(item.ai_response).length)
                : ''
            : String(item[col.key] ?? '');

      if (col.key === 'created_at') {
        value = excelTextDateCell(formatCreatedAtForCsv(item.created_at));
      }
      
      if (col.key === 'activity_type') {
        value = getActivityTypeLabel(value);
      }
      
      if (col.key === 'debug_result') {
        const resultMap: Record<string, string> = { 'success': '成功', 'failed': '失败' };
        value = resultMap[value] || value || '-';
      }

      if (col.key === 'is_wechat') {
        value = item.is_wechat ? '是' : '否';
      }
      
      if (
        typeof value === 'string' &&
        (value.includes(',') ||
          value.includes('\n') ||
          value.includes('"') ||
          value.startsWith("'"))
      ) {
        value = '"' + value.replace(/"/g, '""') + '"';
      }
      
      return value;
    }).join(',');
  });
  
  return header + '\n' + rows.join('\n');
}

// 导出用户活动日志（仅管理员）
export async function GET(request: NextRequest) {
  try {
    await requireAdmin();
  } catch (error) {
    return handleAuthError(error);
  }

  try {
    const { searchParams } = new URL(request.url);
    const activity_type = searchParams.get('activity_type') || '';
    const date_from = searchParams.get('date_from') || '';
    const date_to = searchParams.get('date_to') || '';
    const keyword = searchParams.get('keyword') || '';

    let hasFeedback = false;
    let hasClientEnv = false;
    try {
      hasFeedback = await ensureActivityLogFeedbackColumns();
    } catch {
      // 导出时字段缺失则用 NULL 占位
    }
    try {
      hasClientEnv = await ensureActivityLogClientEnvColumns();
    } catch {
      // 无解析列时导出仍可从 user_agent 现场解析
    }
    const feedbackCols = feedbackSelectSql(hasFeedback);
    const clientEnvCols = clientEnvSelectSql(hasClientEnv);

    const conditions: string[] = [];
    const params: string[] = [];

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

    const conn = await getMysqlConnection();
    let rows: ActivityLogRow[] = [];
    try {
      const [listRows] = await conn.execute<ActivityLogRow[]>(
        `SELECT
          id, user_id, username, activity_type, api_id, api_name, service_channel,
          request_params, response_status, response_time, is_success, error_message,
          consultation_content, ai_response, ${feedbackCols}, ip_address, user_agent,
          ${clientEnvCols},
          DATE_FORMAT(created_at, '%Y-%m-%d %H:%i:%s') as created_at
        FROM user_activity_logs ${whereClause}
        ORDER BY user_activity_logs.created_at DESC
        LIMIT 10000`,
        params
      );
      rows = listRows;
    } finally {
      conn.release();
    }

    const channelLabelMap = await resolveServiceChannelDisplayNames(
      rows.map((row) => row.service_channel)
    );

    const data = rows.map((row) => {
      const presented = presentActivityLogRow(
        { ...row, username: row.username },
        channelLabelMap
      );
      return {
        ...presented,
        chat_message: presented.chat_message ?? '',
        user_feedback: presented.user_feedback ?? '',
        feedback_content: presented.feedback_content ?? '',
        service_channel: presented.service_channel ?? '',
        is_wechat: presented.is_wechat,
      };
    });

    const csv = convertToCSV(data);
    const bom = '\uFEFF';
    const csvContent = bom + csv;

    const now = new Date();
    const filename = `使用记录_${now.getFullYear()}${String(now.getMonth() + 1).padStart(2, '0')}${String(now.getDate()).padStart(2, '0')}.csv`;

    return new NextResponse(csvContent, {
      headers: {
        'Content-Type': 'text/csv; charset=utf-8',
        'Content-Disposition': `attachment; filename="${encodeURIComponent(filename)}"`,
      },
    });
  } catch (error) {
    console.error('Export activity logs error:', error);
    return NextResponse.json({ success: false, message: '服务器错误' }, { status: 500 });
  }
}
