/** 开发者平台 vs AI 开放平台（拉宝）会话域 */
export type ChatWorkspace = 'developer' | 'labao';

export function normalizeChatWorkspace(
  value: string | null | undefined
): ChatWorkspace {
  return value === 'labao' ? 'labao' : 'developer';
}

export function chatSessionsApiBase(workspace: ChatWorkspace): string {
  return workspace === 'labao' ? '/api/ai-chat-sessions' : '/api/chat-sessions';
}
