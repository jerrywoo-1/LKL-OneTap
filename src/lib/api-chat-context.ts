/**
 * 单 API 会话：为发往模型的用户消息补充接口上下文（UI / 落库仍保留用户原文）
 */

export interface ApiChatContext {
  apiId?: string;
  apiName: string;
  apiDescription?: string;
  method?: string;
  path?: string;
}

const API_SCOPE_MARKER = '【咨询范围】';

/** 是否已包含接口上下文（调试分析 prompt 或已包装过的消息） */
export function isApiScopedPrompt(message: string): boolean {
  return message.includes(API_SCOPE_MARKER) || message.includes('**API**:');
}

/** 将用户原文包装为带 API 上下文的模型输入 */
export function buildApiScopedUserMessage(
  userMessage: string,
  context: ApiChatContext
): string {
  let header = `${API_SCOPE_MARKER}「${context.apiName}」`;
  if (context.method && context.path) {
    header += `（${context.method} ${context.path}）`;
  }

  const lines = [header];
  const desc = context.apiDescription?.trim();
  if (desc) {
    lines.push(`说明：${desc}`);
  }
  lines.push('', '请围绕以上拉卡拉开放平台接口回答下列问题：', '', userMessage.trim());
  return lines.join('\n');
}

/** 按需包装；已含上下文或缺少 context 时返回原文 */
export function maybeWrapWithApiContext(
  userMessage: string,
  context: ApiChatContext | null | undefined
): string {
  if (!context || isApiScopedPrompt(userMessage)) {
    return userMessage;
  }
  return buildApiScopedUserMessage(userMessage, context);
}
