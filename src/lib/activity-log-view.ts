/** 用户使用记录 — 按操作类型切换列表列定义 */

export type ActivityLogView = 'all' | 'api_debug' | 'ai_consultation' | 'sign_tool';

export interface ActivityLogPresented {
  id: number;
  user_id: string | null;
  user_name: string | null;
  user_ip: string | null;
  activity_type: string;
  activity_data: Record<string, unknown> | null;
  api_id: string | null;
  api_name: string | null;
  debug_result: string | null;
  response_status: number | null;
  response_time: number | null;
  error_message: string | null;
  chat_message: string | null;
  chat_response_length: number | null;
  service_channel: string | null;
  user_agent: string | null;
  client_env_summary?: string | null;
  is_wechat?: boolean;
  user_feedback?: string | null;
  feedback_content?: string | null;
  created_at: string;
}

export function resolveActivityLogView(actionType: string): ActivityLogView {
  if (
    actionType === 'api_debug' ||
    actionType === 'ai_consultation' ||
    actionType === 'sign_tool'
  ) {
    return actionType;
  }
  return 'all';
}

export function getKeywordPlaceholder(view: ActivityLogView): string {
  switch (view) {
    case 'api_debug':
      return '搜索 API 名称';
    case 'ai_consultation':
      return '搜索咨询内容';
    case 'sign_tool':
      return '搜索工具名 / 操作 / 摘要';
    default:
      return '搜索 API 名称 / 咨询内容 / 工具';
  }
}

/** 咨询内容展示：去掉发给模型的内部参考块（历史脏数据兼容） */
export function formatConsultationContentForDisplay(raw: string | null | undefined): string {
  if (!raw) return '';
  const marker = '【内部参考';
  const idx = raw.indexOf(marker);
  const text = idx >= 0 ? raw.slice(0, idx) : raw;
  return text.replace(/\s+/g, ' ').trim();
}

/** 全部视图下的单行摘要 */
export function getActivityLogSummary(log: ActivityLogPresented): string {
  if (log.activity_type === 'api_debug') {
    return log.api_name || log.api_id || '-';
  }
  if (log.activity_type === 'sign_tool') {
    const tool = log.api_name || '开发工具';
    const action = log.service_channel;
    return action ? `${tool} · ${action}` : tool;
  }
  if (
    log.activity_type === 'ai_consultation' ||
    log.activity_type === 'ai_chat_home' ||
    log.activity_type === 'ai_chat_docs'
  ) {
    return formatConsultationContentForDisplay(log.chat_message) || '-';
  }
  return formatConsultationContentForDisplay(log.chat_message) || log.api_name || '-';
}

export function getSignToolVerifyMode(log: ActivityLogPresented): string | null {
  const mode = log.activity_data?.mode;
  if (mode === 'notify') return '异步通知';
  if (mode === 'gateway') return '同步响应';
  return null;
}

/** 列表不单独展示 IP；仅当可识别为有效公网/外网地址时在环境 Tooltip 中附带 */
export function getMeaningfulClientIp(ip: string | null | undefined): string | null {
  const raw = ip?.trim();
  if (!raw || raw === 'unknown' || raw === '-') return null;
  if (raw === '127.0.0.1' || raw === '::1') return null;
  if (/^10\./.test(raw)) return null;
  if (/^192\.168\./.test(raw)) return null;
  if (/^172\.(1[6-9]|2\d|3[0-1])\./.test(raw)) return null;
  return raw;
}
