/** 开发者平台 vs AI 开放平台（OneTap）会话域 */
export type ChatWorkspace = 'developer' | 'onetap';

export function normalizeChatWorkspace(
  value: string | null | undefined
): ChatWorkspace {
  // 'labao' 为旧版前端传值，发布切换期间仍可能收到
  return value === 'onetap' || value === 'labao' ? 'onetap' : 'developer';
}

export function chatSessionsApiBase(workspace: ChatWorkspace): string {
  return workspace === 'onetap' ? '/api/ai-chat-sessions' : '/api/chat-sessions';
}
