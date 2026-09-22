'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { useAuth } from '@/contexts/auth-context';
import {
  appendChatMessagesApi,
  buildDebugAiSessionTitle,
  buildSessionTitle,
  createChatSessionApi,
  deleteChatSessionApi,
  fetchChatSessionDetail,
  fetchChatSessions,
  readLocalSessionCache,
  removeLocalSession,
  toUiMessages,
  updateChatSessionTitle,
  upsertLocalSession,
  writeLocalSessionCache,
} from '@/lib/chat-session-client';
import type { ChatSessionChannel, ChatSessionSummary } from '@/types/chat-session';
import {
  serializeAttachmentsForDb,
  type ChatAttachment,
} from '@/lib/chat-attachments';
import type { ChatWorkspace } from '@/lib/chat-workspace';

export const QUICK_START_CHANNEL: ChatSessionChannel = 'quick-start';
export const SMART_ASSISTANT_CHANNEL: ChatSessionChannel = 'smart';
export const LABAO_CHANNEL: ChatSessionChannel = 'labao';

interface UiMessage {
  id: string;
  role: 'user' | 'assistant';
  content: string;
  attachments?: ChatAttachment[];
}

export type LoadedChatSession = {
  messages: UiMessage[];
  skillContext?: Record<string, unknown> | null;
  selectedSkillId?: string | null;
};

export function useChatSessions(
  channel: ChatSessionChannel,
  enabled: boolean,
  workspace: ChatWorkspace = 'developer'
) {
  const { user, isLoading: authLoading } = useAuth();
  const [sessions, setSessions] = useState<ChatSessionSummary[]>([]);
  const [activeSessionId, setActiveSessionId] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [useLocalFallback, setUseLocalFallback] = useState(false);
  /** 新对话选定、尚未落库的 Agent（管理员/代运营，首次发消息前可改） */
  const [draftAiChannelCode, setDraftAiChannelCode] = useState<string | null>(null);
  /** 防止异步 loadSession 在「新对话」后回写旧会话消息 */
  const sessionLoadGenRef = useRef(0);

  const refreshSessions = useCallback(async () => {
    if (!enabled) return;
    setLoading(true);
    try {
      const list = await fetchChatSessions(channel, workspace);
      setSessions(list);
      setUseLocalFallback(false);
    } catch {
      if (!user) {
        const cached = readLocalSessionCache(channel);
        setSessions(
          cached.map((s) => ({
            id: s.id,
            title: s.title,
            channel: s.channel,
            aiChannelCode: s.aiChannelCode ?? null,
            externalSessionId: s.externalSessionId,
            messageCount: s.messages.length,
            createdAt: s.createdAt,
            updatedAt: s.updatedAt,
          }))
        );
        setUseLocalFallback(true);
      }
    } finally {
      setLoading(false);
    }
  }, [channel, enabled, user, workspace]);

  useEffect(() => {
    if (!enabled || authLoading) return;
    refreshSessions();
  }, [enabled, authLoading, user?.id, refreshSessions]);

  const loadSession = useCallback(
    async (sessionId: string): Promise<LoadedChatSession> => {
      const gen = ++sessionLoadGenRef.current;
      setActiveSessionId(sessionId);
      try {
        const detail = await fetchChatSessionDetail(sessionId, workspace);
        if (gen !== sessionLoadGenRef.current) {
          return { messages: [] };
        }
        if (!user) upsertLocalSession(detail);
        return {
          messages: toUiMessages(detail.messages),
          skillContext: detail.skillContext ?? null,
          selectedSkillId: detail.selectedSkillId ?? null,
        };
      } catch (err) {
        console.error('加载会话详情失败:', sessionId, err);
        if (gen !== sessionLoadGenRef.current) return { messages: [] };
        if (!user) {
          const cached = readLocalSessionCache(channel).find((s) => s.id === sessionId);
          if (cached) {
            return {
              messages: toUiMessages(cached.messages),
              skillContext: cached.skillContext ?? null,
              selectedSkillId: cached.selectedSkillId ?? null,
            };
          }
        }
        return { messages: [] };
      }
    },
    [user, channel, workspace]
  );

  const startNewSession = useCallback(() => {
    sessionLoadGenRef.current += 1;
    setActiveSessionId(null);
    setDraftAiChannelCode(null);
  }, []);

  const ensureSession = useCallback(
    async (
      firstUserMessage: string,
      aiChannelCode?: string | null,
      options?: { title?: string; sourceApiId?: string }
    ): Promise<string> => {
      if (activeSessionId) return activeSessionId;

      const explicitTitle = options?.title?.trim();
      const title = explicitTitle
        ? explicitTitle.slice(0, 200)
        : buildSessionTitle(firstUserMessage);
      const bindCode = aiChannelCode ?? draftAiChannelCode ?? undefined;
      try {
        const created = await createChatSessionApi(
          channel,
          title,
          bindCode,
          options?.sourceApiId?.trim() || undefined,
          workspace
        );
        setActiveSessionId(created.id);
        setSessions((prev) => [created, ...prev.filter((s) => s.id !== created.id)]);
        setUseLocalFallback(false);
        if (created.aiChannelCode) {
          setDraftAiChannelCode(created.aiChannelCode);
        }
        return created.id;
      } catch {
        const localId = `local_${Date.now()}`;
        const now = new Date().toISOString().slice(0, 19).replace('T', ' ');
        const summary: ChatSessionSummary = {
          id: localId,
          title,
          channel,
          sourceApiId: options?.sourceApiId?.trim() || null,
          aiChannelCode: bindCode ?? null,
          externalSessionId: null,
          messageCount: 0,
          createdAt: now,
          updatedAt: now,
        };
        setActiveSessionId(localId);
        setSessions((prev) => [summary, ...prev]);
        setUseLocalFallback(true);
        upsertLocalSession({ ...summary, messages: [] });
        if (bindCode) setDraftAiChannelCode(bindCode);
        return localId;
      }
    },
    [activeSessionId, channel, draftAiChannelCode, workspace]
  );

  /** 调试 AI：同一 API 复用一条 smart 会话（服务端按 sourceApiId 去重） */
  const ensureSmartSessionForApi = useCallback(
    async (apiId: string, apiName: string): Promise<string> => {
      const normalizedApiId = apiId.trim();
      const title = buildDebugAiSessionTitle(apiName);

      try {
        const session = await createChatSessionApi(
          SMART_ASSISTANT_CHANNEL,
          title,
          undefined,
          normalizedApiId,
          'developer'
        );
        setActiveSessionId(session.id);
        setSessions((prev) => [session, ...prev.filter((s) => s.id !== session.id)]);
        setUseLocalFallback(false);
        return session.id;
      } catch {
        const cached = readLocalSessionCache(SMART_ASSISTANT_CHANNEL);
        const existing = cached.find((s) => s.sourceApiId === normalizedApiId);
        if (existing) {
          setActiveSessionId(existing.id);
          setSessions((prev) => [
            {
              id: existing.id,
              title: existing.title,
              channel: existing.channel,
              sourceApiId: existing.sourceApiId ?? null,
              aiChannelCode: existing.aiChannelCode ?? null,
              externalSessionId: existing.externalSessionId,
              messageCount: existing.messages.length,
              createdAt: existing.createdAt,
              updatedAt: existing.updatedAt,
            },
            ...prev.filter((s) => s.id !== existing.id),
          ]);
          setUseLocalFallback(true);
          return existing.id;
        }

        const localId = `local_${Date.now()}`;
        const now = new Date().toISOString().slice(0, 19).replace('T', ' ');
        const summary: ChatSessionSummary = {
          id: localId,
          title,
          channel: SMART_ASSISTANT_CHANNEL,
          sourceApiId: normalizedApiId,
          aiChannelCode: null,
          externalSessionId: null,
          messageCount: 0,
          createdAt: now,
          updatedAt: now,
        };
        setActiveSessionId(localId);
        setSessions((prev) => [summary, ...prev]);
        setUseLocalFallback(true);
        upsertLocalSession({ ...summary, messages: [] });
        return localId;
      }
    },
    []
  );

  const persistExchange = useCallback(
    async (
      sessionId: string,
      userMessage: { content: string; attachments?: ChatAttachment[] },
      assistantContent: string,
      isFirstMessage: boolean,
      options?: { omitUserMessage?: boolean }
    ): Promise<{ userMessageId: string; assistantMessageId: string } | null> => {
      const omitUser = options?.omitUserMessage === true;
      const messages = omitUser
        ? [{ role: 'assistant', content: assistantContent, images: null }]
        : [
            {
              role: 'user',
              content: userMessage.content,
              images: serializeAttachmentsForDb(userMessage.attachments ?? []),
            },
            { role: 'assistant', content: assistantContent, images: null },
          ];

      if (sessionId.startsWith('local_')) {
        const cached = readLocalSessionCache(channel);
        const existing = cached.find((s) => s.id === sessionId);
        const now = new Date().toISOString().slice(0, 19).replace('T', ' ');
        const baseSort = existing?.messages.length || 0;
        const newMsgs = messages.map((m, i) => ({
          id: `${sessionId}_${Date.now()}_${i}`,
          sortOrder: baseSort + i,
          role: m.role as 'user' | 'assistant',
          content: m.content,
          images: m.images ?? null,
          createdAt: now,
        }));
        upsertLocalSession({
          id: sessionId,
          title: existing?.title || buildSessionTitle(userMessage.content),
          channel,
          sourceApiId: existing?.sourceApiId ?? null,
          aiChannelCode: existing?.aiChannelCode ?? null,
          externalSessionId: existing?.externalSessionId ?? null,
          messageCount: (existing?.messages.length || 0) + messages.length,
          createdAt: existing?.createdAt || now,
          updatedAt: now,
          messages: [...(existing?.messages || []), ...newMsgs],
        });
        setSessions((prev) =>
          prev.map((s) =>
            s.id === sessionId
              ? {
                  ...s,
                  messageCount: s.messageCount + messages.length,
                  updatedAt: now,
                  title:
                    !omitUser && s.title === '新对话'
                      ? buildSessionTitle(userMessage.content)
                      : s.title,
                }
              : s
          )
        );
        return {
          userMessageId: omitUser ? '' : newMsgs[0]?.id || '',
          assistantMessageId: omitUser
            ? newMsgs[0]?.id || ''
            : newMsgs[1]?.id || '',
        };
      }

      try {
        const { messageIds } = await appendChatMessagesApi(
          sessionId,
          messages,
          workspace
        );
        if (isFirstMessage && !omitUser) {
          const existingSession = sessions.find((s) => s.id === sessionId);
          if (!existingSession || existingSession.title === '新对话') {
            await updateChatSessionTitle(
              sessionId,
              buildSessionTitle(userMessage.content),
              workspace
            );
          }
        }
        await refreshSessions();
        const userMessageId = omitUser ? '' : messageIds[0];
        const assistantMessageId = omitUser ? messageIds[0] : messageIds[1];
        if (!userMessageId || !assistantMessageId) return null;
        return { userMessageId, assistantMessageId };
      } catch (err) {
        console.error('保存会话失败:', err);
        return null;
      }
    },
    [channel, refreshSessions, sessions, workspace]
  );

  const deleteSession = useCallback(
    async (sessionId: string) => {
      if (sessionId.startsWith('local_')) {
        removeLocalSession(sessionId, channel);
      } else {
        try {
          await deleteChatSessionApi(sessionId, workspace);
        } catch (err) {
          console.error('删除会话失败:', err);
        }
      }
      setSessions((prev) => prev.filter((s) => s.id !== sessionId));
      if (activeSessionId === sessionId) {
        setActiveSessionId(null);
      }
    },
    [activeSessionId, channel, workspace]
  );

  const clearLocalCache = useCallback(() => {
    writeLocalSessionCache([], channel);
  }, [channel]);

  const setSessionExternalId = useCallback((sessionId: string, externalSessionId: string) => {
    setSessions((prev) =>
      prev.map((s) => (s.id === sessionId ? { ...s, externalSessionId } : s))
    );
  }, []);

  return {
    sessions,
    activeSessionId,
    loading,
    useLocalFallback,
    isLoggedIn: !!user && user.role !== 'visitor',
    workspace,
    draftAiChannelCode,
    setDraftAiChannelCode,
    refreshSessions,
    loadSession,
    startNewSession,
    ensureSession,
    ensureSmartSessionForApi,
    persistExchange,
    deleteSession,
    clearLocalCache,
    setActiveSessionId,
    setSessionExternalId,
  };
}
