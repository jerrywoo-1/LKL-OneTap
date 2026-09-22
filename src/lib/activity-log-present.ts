import { resolveClientEnvFromLog } from '@/lib/parse-user-agent';

export interface ActivityLogRowLike {
  id: number;
  user_id: string | null;
  username: string | null;
  activity_type: string;
  api_id: string | null;
  api_name: string | null;
  service_channel: string | null;
  request_params?: string | Record<string, unknown> | null;
  response_status?: number | null;
  response_time?: number | null;
  error_message?: string | null;
  is_success: number | null;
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

/** 将数据库行转为管理端列表/导出使用的结构 */
export function presentActivityLogRow(
  row: ActivityLogRowLike,
  channelLabelMap: Record<string, string>
) {
  let activityData: Record<string, unknown> | null = null;
  if (row.request_params != null) {
    if (typeof row.request_params === 'string') {
      try {
        activityData = JSON.parse(row.request_params) as Record<string, unknown>;
      } catch {
        activityData = null;
      }
    } else if (typeof row.request_params === 'object') {
      activityData = row.request_params as Record<string, unknown>;
    }
  }

  const isOk = row.is_success;
  const debugResult = isOk === 1 ? 'success' : isOk === 0 ? 'failed' : null;

  let chatLen: number | null = null;
  if (row.ai_response != null && String(row.ai_response).trim() !== '') {
    const n = parseInt(String(row.ai_response), 10);
    chatLen = Number.isFinite(n) ? n : null;
  }

  const clientEnv = resolveClientEnvFromLog(row);

  return {
    id: Number(row.id),
    user_id: row.user_id,
    user_name: row.username,
    user_ip: row.ip_address ?? null,
    activity_type: row.activity_type,
    activity_data: activityData,
    api_id: row.api_id,
    api_name: row.api_name,
    debug_result: debugResult,
    response_status: row.response_status ?? null,
    response_time: row.response_time ?? null,
    error_message: row.error_message ?? null,
    chat_message: row.consultation_content,
    chat_response_length: chatLen,
    user_feedback: row.user_feedback ?? null,
    feedback_content: row.feedback_content ?? null,
    service_channel: row.service_channel
      ? channelLabelMap[row.service_channel] ?? row.service_channel
      : null,
    user_agent: row.user_agent,
    client_env_summary: clientEnv.summary,
    client_browser: clientEnv.browser,
    client_os: clientEnv.os,
    client_device: clientEnv.device,
    is_wechat: clientEnv.isWechat,
    created_at: row.created_at,
  };
}
