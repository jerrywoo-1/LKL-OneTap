import type { ChatMessageRecord, ChatSessionChannel, ChatSessionDetail, ChatSessionSummary } from '@/types/chat-session';
import { parsePersistedAttachments, type ChatAttachment } from '@/lib/chat-attachments';
import {
  chatSessionsApiBase,
  type ChatWorkspace,
} from '@/lib/chat-workspace';
import { apiPath } from '@/lib/app-base-path';
import { hydrateAssistantDeliveryContent } from '@/lib/skills/skill-delivery-persist';

const LOCAL_CACHE_KEYS: Record<ChatSessionChannel, string> = {
  'quick-start': 'lkl_quick_start_sessions',
  smart: 'lkl_smart_sessions',
  lakala: 'lkl_lakala_sessions',
  moss: 'lkl_moss_sessions',
  labao: 'lkl_labao_sessions',
};

function localCacheKey(channel: ChatSessionChannel): string {
  return LOCAL_CACHE_KEYS[channel] ?? `lkl_chat_sessions_${channel}`;
}

async function apiFetch<T>(url: string, init?: RequestInit): Promise<T> {
  const res = await fetch(apiPath(url), {
    credentials: 'include',
    cache: 'no-store',
    ...init,
  });
  const json = await res.json();
  if (!json.success) {
    throw new Error(json.message || '请求失败');
  }
  return json.data as T;
}

/** 未登录时在 localStorage 备份会话（按 channel 分桶） */
export function readLocalSessionCache(channel: ChatSessionChannel = 'quick-start'): ChatSessionDetail[] {
  if (typeof window === 'undefined') return [];
  try {
    const raw = localStorage.getItem(localCacheKey(channel));
    if (!raw) return [];
    const parsed = JSON.parse(raw) as ChatSessionDetail[];
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

export function writeLocalSessionCache(
  sessions: ChatSessionDetail[],
  channel: ChatSessionChannel = 'quick-start'
): void {
  if (typeof window === 'undefined') return;
  try {
    localStorage.setItem(localCacheKey(channel), JSON.stringify(sessions.slice(0, 30)));
  } catch {
    // 存储满时忽略
  }
}

export function upsertLocalSession(session: ChatSessionDetail): void {
  const channel = session.channel;
  const list = readLocalSessionCache(channel).filter((s) => s.id !== session.id);
  list.unshift(session);
  writeLocalSessionCache(list, channel);
}

export function removeLocalSession(sessionId: string, channel: ChatSessionChannel = 'quick-start'): void {
  writeLocalSessionCache(
    readLocalSessionCache(channel).filter((s) => s.id !== sessionId),
    channel
  );
}

export async function fetchChatSessions(
  channel: ChatSessionChannel,
  workspace: ChatWorkspace = 'developer'
): Promise<ChatSessionSummary[]> {
  const base = chatSessionsApiBase(workspace);
  return apiFetch<ChatSessionSummary[]>(`${base}?channel=${channel}`);
}

export type AiAgentOption = {
  channel_code: string;
  channel_name: string;
  tag_color?: string;
  /** 自定义头像 URL；空则前端用默认 Bot */
  avatar_url?: string;
  provider: string;
  provider_label: string;
  channel_type: string;
  is_default: boolean;
  remark: string;
  /** OxAgent：会话可选模型白名单 */
  models?: Array<{
    id: string;
    name: string;
    chat_model: string;
    vendor?: string;
    logo_url?: string;
  }>;
  default_model_provider_id?: string | null;
};

export async function fetchAiAgentOptions(channelType = 'home_ai'): Promise<{
  options: AiAgentOption[];
  defaultCode: string | null;
}> {
  const res = await fetch(apiPath(`/api/ai-channel/options?channel_type=${channelType}`), {
    credentials: 'include',
  });
  const json = await res.json();
  if (!json.success) {
    throw new Error(json.message || '获取 Agent 列表失败');
  }
  return {
    options: (json.data || []) as AiAgentOption[],
    defaultCode: json.defaultCode ?? null,
  };
}

export async function createChatSessionApi(
  channel: ChatSessionChannel,
  title?: string,
  aiChannelCode?: string,
  sourceApiId?: string,
  workspace: ChatWorkspace = 'developer'
): Promise<ChatSessionSummary> {
  const base = chatSessionsApiBase(workspace);
  return apiFetch<ChatSessionSummary>(base, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      channel,
      title: title || '新任务',
      ...(aiChannelCode ? { aiChannelCode } : {}),
      ...(sourceApiId ? { sourceApiId } : {}),
    }),
  });
}

export async function fetchChatSessionDetail(
  sessionId: string,
  workspace: ChatWorkspace = 'developer'
): Promise<ChatSessionDetail> {
  const base = chatSessionsApiBase(workspace);
  return apiFetch<ChatSessionDetail>(`${base}/${sessionId}`);
}

export async function appendChatMessagesApi(
  sessionId: string,
  messages: Array<{ role: string; content: string; images?: string[] | null }>,
  workspace: ChatWorkspace = 'developer'
): Promise<{ messageIds: string[] }> {
  const base = chatSessionsApiBase(workspace);
  const data = await apiFetch<{ messageIds: string[] } | null>(
    `${base}/${sessionId}/messages`,
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ messages }),
    }
  );
  return { messageIds: data?.messageIds ?? [] };
}

/** 重新生成后覆盖最后一条 AI 回复 */
export async function replaceLastAssistantMessageApi(
  sessionId: string,
  content: string,
  workspace: ChatWorkspace = 'developer'
): Promise<void> {
  const base = chatSessionsApiBase(workspace);
  await apiFetch<null>(`${base}/${sessionId}/messages`, {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ content }),
  });
}

export async function updateChatSessionTitle(
  sessionId: string,
  title: string,
  workspace: ChatWorkspace = 'developer'
): Promise<void> {
  const base = chatSessionsApiBase(workspace);
  await apiFetch<null>(`${base}/${sessionId}`, {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ title }),
  });
}

export async function updateChatSessionPinned(
  sessionId: string,
  pinned: boolean,
  workspace: ChatWorkspace = 'developer'
): Promise<void> {
  const base = chatSessionsApiBase(workspace);
  await apiFetch<null>(`${base}/${sessionId}`, {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ pinned }),
  });
}

/** 本地列表：置顶优先，再按更新时间倒序 */
export function sortChatSessionSummaries(
  sessions: ChatSessionSummary[]
): ChatSessionSummary[] {
  return [...sessions].sort((a, b) => {
    const pin = Number(Boolean(b.pinned)) - Number(Boolean(a.pinned));
    if (pin !== 0) return pin;
    return String(b.updatedAt).localeCompare(String(a.updatedAt));
  });
}

/** 写入扣子会话 ID（与 PATCH externalSessionId 一致） */
export async function updateChatSessionCozeConversationApi(
  sessionId: string,
  cozeConversationId: string,
  workspace: ChatWorkspace = 'developer'
): Promise<void> {
  const base = chatSessionsApiBase(workspace);
  await apiFetch<null>(`${base}/${sessionId}`, {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ externalSessionId: cozeConversationId }),
  });
}

/** OneTap：持久化 Skill 上下文与选中 Skill（含 pending 待确认） */
export async function updateChatSessionSkillStateApi(
  sessionId: string,
  skillContext: Record<string, unknown> | null,
  selectedSkillId: string | null | undefined,
  workspace: ChatWorkspace = 'developer'
): Promise<void> {
  if (workspace !== 'onetap') return;
  const base = chatSessionsApiBase(workspace);
  await apiFetch<null>(`${base}/${sessionId}`, {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      skillContext,
      selectedSkillId: selectedSkillId ?? null,
    }),
  });
}

export function patchLocalSessionSkillState(
  sessionId: string,
  skillContext: Record<string, unknown> | null,
  selectedSkillId: string | null | undefined
): void {
  for (const channel of Object.keys(LOCAL_CACHE_KEYS) as ChatSessionChannel[]) {
    const existing = readLocalSessionCache(channel).find((s) => s.id === sessionId);
    if (existing) {
      upsertLocalSession({
        ...existing,
        skillContext,
        selectedSkillId: selectedSkillId ?? null,
      });
      return;
    }
  }
}

/** 未登录本地会话：仅更新 localStorage 中的 externalSessionId */
export function patchLocalSessionCozeConversation(sessionId: string, cozeConversationId: string): void {
  for (const channel of Object.keys(LOCAL_CACHE_KEYS) as ChatSessionChannel[]) {
    const existing = readLocalSessionCache(channel).find((s) => s.id === sessionId);
    if (existing) {
      upsertLocalSession({ ...existing, externalSessionId: cozeConversationId });
      return;
    }
  }
}

export async function deleteChatSessionApi(
  sessionId: string,
  workspace: ChatWorkspace = 'developer'
): Promise<void> {
  const base = chatSessionsApiBase(workspace);
  await apiFetch<null>(`${base}/${sessionId}`, { method: 'DELETE' });
}

export function sortChatMessages(records: ChatMessageRecord[]): ChatMessageRecord[] {
  return [...records].sort((a, b) => {
    const sortDiff = (a.sortOrder ?? 0) - (b.sortOrder ?? 0);
    if (sortDiff !== 0) return sortDiff;
    const timeDiff = a.createdAt.localeCompare(b.createdAt);
    if (timeDiff !== 0) return timeDiff;
    return a.id.localeCompare(b.id);
  });
}

export function toUiMessages(records: ChatMessageRecord[]) {
  return sortChatMessages(records).map((m) => {
    const attachments = parsePersistedAttachments(m.images ?? null);
    const base = {
      id: m.id,
      role: m.role as 'user' | 'assistant',
      content: m.content,
      attachments: attachments.length > 0 ? attachments : undefined,
      /** @deprecated 仅兼容旧数据展示 */
      images: attachments.filter((a) => a.kind === 'image').map((a) => a.dataUrl),
    };
    if (m.role !== 'assistant') return base;
    const hydrated = hydrateAssistantDeliveryContent(m.content);
    const nextSuggestions = Array.isArray(
      (hydrated.deliveryContext as { nextSuggestions?: unknown } | null)
        ?.nextSuggestions
    )
      ? (
          hydrated.deliveryContext as { nextSuggestions: string[] }
        ).nextSuggestions
      : undefined;
    return {
      ...base,
      content: hydrated.content,
      ...(hydrated.deliveryContext
        ? { deliveryContext: hydrated.deliveryContext }
        : {}),
      ...(nextSuggestions?.length ? { suggestions: nextSuggestions } : {}),
    };
  });
}

export function isPlaceholderSessionTitle(title: string | null | undefined): boolean {
  return !title || title === '新对话' || title === '新任务';
}

export function buildSessionTitle(text: string): string {
  const trimmed = text.trim().replace(/\s+/g, ' ');
  if (!trimmed) return '新任务';
  return trimmed.length > 30 ? `${trimmed.slice(0, 30)}…` : trimmed;
}

/** 调试侧 AI 会话标题：仅使用 API 名称 */
export function buildDebugAiSessionTitle(apiName: string): string {
  const trimmed = apiName.trim();
  if (!trimmed) return '调试咨询';
  return trimmed.slice(0, 200);
}
