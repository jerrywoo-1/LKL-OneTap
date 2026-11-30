import type { ChatOwner } from '@/lib/chat-owner';
import type { ChatWorkspace } from '@/lib/chat-workspace';
import {
  getSessionAiChannelCode,
  getSessionExternalSessionId,
  getSessionSourceApiId,
  getChatSessionForOwner,
  updateChatSessionMeta,
} from '@/storage/repositories/chat-session';
import {
  getAiSessionAiChannelCode,
  getAiSessionExternalSessionId,
  getAiSessionSourceApiId,
  getAiSessionSkillState,
  getAiChatSessionForOwner,
  updateAiChatSessionMeta,
} from '@/storage/repositories/ai-chat-session';
import type { ChatSessionDetail } from '@/types/chat-session';

export async function resolveSessionAiChannelCode(
  workspace: ChatWorkspace,
  sessionId: string,
  owner: ChatOwner
): Promise<string | null> {
  return workspace === 'onetap'
    ? getAiSessionAiChannelCode(sessionId, owner)
    : getSessionAiChannelCode(sessionId, owner);
}

export async function resolveSessionExternalSessionId(
  workspace: ChatWorkspace,
  sessionId: string,
  owner: ChatOwner
): Promise<string | null> {
  return workspace === 'onetap'
    ? getAiSessionExternalSessionId(sessionId, owner)
    : getSessionExternalSessionId(sessionId, owner);
}

export async function resolveSessionSourceApiId(
  workspace: ChatWorkspace,
  sessionId: string,
  owner: ChatOwner
): Promise<string | null> {
  return workspace === 'onetap'
    ? getAiSessionSourceApiId(sessionId, owner)
    : getSessionSourceApiId(sessionId, owner);
}

export async function resolveUpdateSessionMeta(
  workspace: ChatWorkspace,
  sessionId: string,
  owner: ChatOwner,
  patch: {
    title?: string;
    externalSessionId?: string;
    skillContext?: Record<string, unknown> | null;
    selectedSkillId?: string | null;
    pinned?: boolean;
  }
): Promise<boolean> {
  return workspace === 'onetap'
    ? updateAiChatSessionMeta(sessionId, owner, patch)
    : updateChatSessionMeta(sessionId, owner, patch);
}

export async function resolveSessionSkillState(
  workspace: ChatWorkspace,
  sessionId: string,
  owner: ChatOwner
): Promise<{ skillContext: Record<string, unknown> | null; selectedSkillId: string | null } | null> {
  if (workspace !== 'onetap') return null;
  return getAiSessionSkillState(sessionId, owner);
}

export async function resolveChatSessionForOwner(
  workspace: ChatWorkspace,
  sessionId: string,
  owner: ChatOwner
): Promise<ChatSessionDetail | null> {
  return workspace === 'onetap'
    ? getAiChatSessionForOwner(sessionId, owner)
    : getChatSessionForOwner(sessionId, owner);
}

/** 质检等场景：会话可能落在任一工作台表 */
export async function resolveChatSessionInAnyWorkspace(
  sessionId: string,
  owner: ChatOwner
): Promise<{ workspace: ChatWorkspace; detail: ChatSessionDetail } | null> {
  const onetapSession = await getAiChatSessionForOwner(sessionId, owner);
  if (onetapSession) return { workspace: 'onetap', detail: onetapSession };
  const developer = await getChatSessionForOwner(sessionId, owner);
  if (developer) return { workspace: 'developer', detail: developer };
  return null;
}
