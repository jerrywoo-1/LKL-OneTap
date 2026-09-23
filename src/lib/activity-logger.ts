import { apiPath } from '@/lib/app-base-path';
/**
 * 用户活动日志记录工具
 */

export type ActivityType = 'api_debug' | 'ai_consultation' | 'sign_tool';
export type UserFeedbackValue = '有用' | '无用';

export interface ActivityLogParams {
  activity_type: ActivityType;
  activity_data?: Record<string, unknown>;
  api_id?: string;
  api_name?: string;
  debug_result?: 'success' | 'failed' | Record<string, unknown>;
  chat_message?: string;
  chat_response_length?: number;
  service_channel?: string;
  user_id?: string;
  user_name?: string;
}

/**
 * 记录用户活动日志，成功时返回新建记录 ID
 */
export async function logActivity(params: ActivityLogParams): Promise<number | null> {
  try {
    const response = await fetch(apiPath('/api/activity-logs'), {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      credentials: 'include',
      body: JSON.stringify(params),
    });

    const result = await response.json();
    if (!result.success) return null;
    const id = result.data?.id;
    return typeof id === 'number' ? id : Number(id) || null;
  } catch (error) {
    console.error('记录活动日志失败:', error);
    return null;
  }
}

/**
 * 记录 API 调试
 */
export function logApiDebug(
  apiId: string,
  apiName: string,
  result: 'success' | 'failed',
  userId?: string,
  userName?: string,
  extraData?: Record<string, unknown>
): Promise<number | null> {
  return logActivity({
    activity_type: 'api_debug',
    api_id: apiId,
    api_name: apiName,
    debug_result: result,
    user_id: userId,
    user_name: userName,
    activity_data: extraData,
  });
}

/**
 * AI 咨询日志参数
 */
export interface AiConsultationParams {
  userQuery: string;
  aiResponse: string;
  success: boolean;
  /** Agent 展示名称（写入活动日志的 service_channel） */
  serviceChannel?: string;
  userId?: string;
  userName?: string;
}

/**
 * 记录 AI 咨询日志
 */
export async function logAiConsultation(params: AiConsultationParams): Promise<number | null> {
  return logActivity({
    activity_type: 'ai_consultation',
    chat_message: params.userQuery,
    chat_response_length: params.aiResponse?.length || 0,
    service_channel: params.serviceChannel,
    activity_data: {
      ai_response: params.aiResponse,
      success: params.success,
    },
    user_id: params.userId,
    user_name: params.userName,
  });
}

/** 开发工具（证书密钥 / 报文组装 / 验签等）使用记录 */
export function logSignToolUsage(params: {
  /** 工具名称，如「证书密钥生成」 */
  toolName: string;
  /** 具体操作，如「生成密钥」「组装报文」 */
  action: string;
  result: 'success' | 'failed';
  /** 列表「咨询内容」列展示与关键词检索 */
  summary?: string;
  extra?: Record<string, unknown>;
  userId?: string;
  userName?: string;
}): Promise<number | null> {
  return logActivity({
    activity_type: 'sign_tool',
    api_name: params.toolName,
    service_channel: params.action,
    debug_result: params.result,
    chat_message: params.summary,
    activity_data: params.extra,
    user_id: params.userId,
    user_name: params.userName,
  });
}

/**
 * 更新 AI 咨询的用户反馈
 */
export async function submitActivityFeedback(
  logId: number,
  userFeedback: UserFeedbackValue,
  feedbackContent?: string | null
): Promise<boolean> {
  try {
    const response = await fetch(apiPath(`/api/activity-logs/${logId}`), {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      credentials: 'include',
      body: JSON.stringify({
        user_feedback: userFeedback,
        feedback_content: feedbackContent ?? null,
      }),
    });
    const result = await response.json();
    return !!result.success;
  } catch (error) {
    console.error('提交反馈失败:', error);
    return false;
  }
}
