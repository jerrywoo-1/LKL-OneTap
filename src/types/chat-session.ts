export type ChatSessionChannel = 'smart' | 'quick-start' | 'lakala' | 'moss' | 'labao';

export interface ChatSessionSummary {
  id: string;
  title: string;
  channel: ChatSessionChannel;
  /** 调试 AI：绑定的 API ID（同 API 复用同一会话） */
  sourceApiId?: string | null;
  /** 绑定的 AI Agent（ai_channel_config.channel_code） */
  aiChannelCode: string | null;
  /** Agent 展示名称（来自 ai_channel_config） */
  aiChannelName?: string | null;
  /** 会话列表标签色模版 id（来自 ai_channel_config.tag_color） */
  aiChannelTagColor?: string | null;
  externalSessionId: string | null;
  /** OneTap Skill 会话上下文（含 pending 待确认） */
  skillContext?: Record<string, unknown> | null;
  /** OneTap 当前选中的 Skill id */
  selectedSkillId?: string | null;
  /** 是否置顶 */
  pinned?: boolean;
  messageCount: number;
  createdAt: string;
  updatedAt: string;
}

export interface ChatMessageRecord {
  id: string;
  sortOrder?: number;
  role: 'user' | 'assistant' | 'system';
  content: string;
  images?: string[] | null;
  createdAt: string;
}

export interface ChatSessionDetail extends ChatSessionSummary {
  messages: ChatMessageRecord[];
}
