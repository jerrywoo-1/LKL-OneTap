'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { useAuth } from '@/contexts/auth-context';
import {
  appendChatMessagesApi,
  buildDebugAiSessionTitle,
  buildSessionTitle,
  isPlaceholderSessionTitle,
  createChatSessionApi,
  deleteChatSessionApi,
  fetchChatSessionDetail,
  fetchChatSessions,
  readLocalSessionCache,
  removeLocalSession,
  toUiMessages,
  updateChatSessionTitle,
  updateChatSessionPinned,
  sortChatSessionSummaries,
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
/** 存量会话数据中的 channel 值，不可改 */
export const ONETAP_CHANNEL: ChatSessionChannel = 'labao';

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
  /** 列表刷新代数：忽略过期的全量拉取，避免冲掉刚置顶的本地态 */
  const refreshGenRef = useRef(0);
  /** 进行中的置顶意图（id → pinned），刷新时优先采用，防止与 PATCH 竞态 */
  const pendingPinRef = useRef<Map<string, boolean>>(new Map());
  const activeSessionIdRef = useRef<string | null>(null);
  /** 并发 ensureSession 共用一个创建 Promise，避免双开未置顶会话 */
  const ensureSessionInflightRef = useRef<Promise<string> | null>(null);
  /** 取消过期的 ensureSession 创建（新建任务 / 点进已有任务后不应再落到空壳会话） */
  const ensureSessionGenRef = useRef(0);

  useEffect(() => {
    activeSessionIdRef.current = activeSessionId;
  }, [activeSessionId]);

  const applySessionList = useCallback((list: ChatSessionSummary[]) => {
    const pending = pendingPinRef.current;
    const merged = list.map((s) => {
      if (pending.has(s.id)) {
        return { ...s, pinned: pending.get(s.id) };
      }
      return s;
    });
    // 必须对照「服务端原值」再清 pending；若对照 merge 后的值会在 PATCH 未完成时误删，下一轮刷新就把置顶冲掉
    for (const [id, pinned] of [...pending.entries()]) {
      const serverRow = list.find((s) => s.id === id);
      if (serverRow && Boolean(serverRow.pinned) === pinned) {
        pending.delete(id);
      }
    }
    setSessions(sortChatSessionSummaries(merged));
  }, []);

  const refreshSessions = useCallback(async () => {
    if (!enabled) return;
    const gen = ++refreshGenRef.current;
    setLoading(true);
    try {
      const list = await fetchChatSessions(channel, workspace);
      if (gen !== refreshGenRef.current) return;
      applySessionList(list);
      setUseLocalFallback(false);
    } catch {
      if (gen !== refreshGenRef.current) return;
      if (!user) {
        const cached = readLocalSessionCache(channel);
        applySessionList(
          cached.map((s) => ({
            id: s.id,
            title: s.title,
            channel: s.channel,
            aiChannelCode: s.aiChannelCode ?? null,
            externalSessionId: s.externalSessionId,
            pinned: s.pinned,
            messageCount: s.messages.length,
            createdAt: s.createdAt,
            updatedAt: s.updatedAt,
          }))
        );
        setUseLocalFallback(true);
      }
    } finally {
      if (gen === refreshGenRef.current) {
        setLoading(false);
      }
    }
  }, [applySessionList, channel, enabled, user, workspace]);

  useEffect(() => {
    if (!enabled || authLoading) return;
    refreshSessions();
  }, [enabled, authLoading, user?.id, refreshSessions]);

  const loadSession = useCallback(
    async (sessionId: string): Promise<LoadedChatSession> => {
      const gen = ++sessionLoadGenRef.current;
      // 点进已有任务时作废进行中的 ensureSession 创建，避免空壳会话覆盖当前 id
      ensureSessionGenRef.current += 1;
      activeSessionIdRef.current = sessionId;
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
    ensureSessionGenRef.current += 1;
    ensureSessionInflightRef.current = null;
    activeSessionIdRef.current = null;
    setActiveSessionId(null);
    setDraftAiChannelCode(null);
  }, []);

  const ensureSession = useCallback(
    async (
      firstUserMessage: string,
      aiChannelCode?: string | null,
      options?: { title?: string; sourceApiId?: string }
    ): Promise<string> => {
      if (activeSessionIdRef.current) return activeSessionIdRef.current;
      if (ensureSessionInflightRef.current) {
        const id = await ensureSessionInflightRef.current;
        // 等待期间用户可能已点进已有任务：优先复用当前会话，勿落成新任务
        return activeSessionIdRef.current || id;
      }

      const explicitTitle = options?.title?.trim();
      const title = explicitTitle
        ? explicitTitle.slice(0, 200)
        : buildSessionTitle(firstUserMessage);
      const bindCode = aiChannelCode ?? draftAiChannelCode ?? undefined;
      const gen = ensureSessionGenRef.current;

      let inflight: Promise<string> | null = null;
      inflight = (async () => {
        try {
          const created = await createChatSessionApi(
            channel,
            title,
            bindCode,
            options?.sourceApiId?.trim() || undefined,
            workspace
          );
          // 创建返回前用户已新建/点进其他任务：丢掉空壳，复用当前会话
          if (gen !== ensureSessionGenRef.current) {
            void deleteChatSessionApi(created.id, workspace).catch(() => undefined);
            return activeSessionIdRef.current || created.id;
          }
          const already = activeSessionIdRef.current;
          if (already && already !== created.id) {
            void deleteChatSessionApi(created.id, workspace).catch(() => undefined);
            return already;
          }
          activeSessionIdRef.current = created.id;
          setActiveSessionId(created.id);
          setSessions((prev) =>
            sortChatSessionSummaries([
              { ...created, pinned: Boolean(created.pinned) },
              ...prev.filter((s) => s.id !== created.id),
            ])
          );
          setUseLocalFallback(false);
          if (created.aiChannelCode) {
            setDraftAiChannelCode(created.aiChannelCode);
          }
          return created.id;
        } catch {
          if (gen !== ensureSessionGenRef.current && activeSessionIdRef.current) {
            return activeSessionIdRef.current;
          }
          if (activeSessionIdRef.current) return activeSessionIdRef.current;
          const localId = `local_${Date.now()}`;
          const now = new Date().toISOString().slice(0, 19).replace('T', ' ');
          const summary: ChatSessionSummary = {
            id: localId,
            title,
            channel,
            sourceApiId: options?.sourceApiId?.trim() || null,
            aiChannelCode: bindCode ?? null,
            externalSessionId: null,
            pinned: false,
            messageCount: 0,
            createdAt: now,
            updatedAt: now,
          };
          activeSessionIdRef.current = localId;
          setActiveSessionId(localId);
          setSessions((prev) => sortChatSessionSummaries([summary, ...prev]));
          setUseLocalFallback(true);
          upsertLocalSession({ ...summary, messages: [] });
          if (bindCode) setDraftAiChannelCode(bindCode);
          return localId;
        } finally {
          if (ensureSessionInflightRef.current === inflight) {
            ensureSessionInflightRef.current = null;
          }
        }
      })();

      ensureSessionInflightRef.current = inflight;
      return inflight;
    },
    [channel, draftAiChannelCode, workspace]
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
          pinned: existing?.pinned,
          messageCount: (existing?.messages.length || 0) + messages.length,
          createdAt: existing?.createdAt || now,
          updatedAt: now,
          messages: [...(existing?.messages || []), ...newMsgs],
        });
        setSessions((prev) =>
          sortChatSessionSummaries(
            prev.map((s) =>
              s.id === sessionId
                ? {
                    ...s,
                    pinned: s.pinned,
                    messageCount: s.messageCount + messages.length,
                    updatedAt: now,
                    title:
                      !omitUser && isPlaceholderSessionTitle(s.title)
                        ? buildSessionTitle(userMessage.content)
                        : s.title,
                  }
                : s
            )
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
        let nextTitle: string | null = null;
        if (isFirstMessage && !omitUser) {
          const existingSession = sessions.find((s) => s.id === sessionId);
          if (!existingSession || isPlaceholderSessionTitle(existingSession.title)) {
            nextTitle = buildSessionTitle(userMessage.content);
            await updateChatSessionTitle(sessionId, nextTitle, workspace);
          }
        }
        // 本地增量更新，避免全量 refresh 与置顶 PATCH 竞态把 pin 冲掉
        const now = new Date().toISOString().slice(0, 19).replace('T', ' ');
        setSessions((prev) =>
          sortChatSessionSummaries(
            prev.map((s) => {
              if (s.id !== sessionId) return s;
              const pendingPin = pendingPinRef.current.get(sessionId);
              return {
                ...s,
                pinned: pendingPin !== undefined ? pendingPin : s.pinned,
                messageCount: s.messageCount + messages.length,
                updatedAt: now,
                title: nextTitle || s.title,
              };
            })
          )
        );
        const userMessageId = omitUser ? '' : messageIds[0];
        const assistantMessageId = omitUser ? messageIds[0] : messageIds[1];
        if (!userMessageId || !assistantMessageId) return null;
        return { userMessageId, assistantMessageId };
      } catch (err) {
        console.error('保存会话失败:', err);
        return null;
      }
    },
    [channel, sessions, workspace]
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

  const renameSession = useCallback(
    async (sessionId: string, title: string) => {
      const nextTitle = title.trim().slice(0, 200);
      if (!nextTitle) return false;

      if (sessionId.startsWith('local_')) {
        const cached = readLocalSessionCache(channel).find((s) => s.id === sessionId);
        if (cached) {
          upsertLocalSession({ ...cached, title: nextTitle });
        }
      } else {
        try {
          await updateChatSessionTitle(sessionId, nextTitle, workspace);
        } catch (err) {
          console.error('重命名会话失败:', err);
          return false;
        }
      }

      setSessions((prev) =>
        sortChatSessionSummaries(
          prev.map((s) => (s.id === sessionId ? { ...s, title: nextTitle } : s))
        )
      );
      return true;
    },
    [channel, workspace]
  );

  const setSessionPinned = useCallback(
    async (sessionId: string, pinned: boolean) => {
      const previous = sessions.find((s) => s.id === sessionId)?.pinned;
      pendingPinRef.current.set(sessionId, pinned);
      // 乐观更新：先改本地分区，再等服务端
      setSessions((prev) =>
        sortChatSessionSummaries(
          prev.map((s) => (s.id === sessionId ? { ...s, pinned } : s))
        )
      );

      if (sessionId.startsWith('local_')) {
        const cached = readLocalSessionCache(channel).find((s) => s.id === sessionId);
        if (cached) {
          upsertLocalSession({ ...cached, pinned });
        }
        pendingPinRef.current.delete(sessionId);
        return true;
      }

      try {
        await updateChatSessionPinned(sessionId, pinned, workspace);
        return true;
      } catch (err) {
        console.error('置顶会话失败:', err);
        pendingPinRef.current.delete(sessionId);
        setSessions((prev) =>
          sortChatSessionSummaries(
            prev.map((s) =>
              s.id === sessionId ? { ...s, pinned: Boolean(previous) } : s
            )
          )
        );
        return false;
      }
    },
    [channel, sessions, workspace]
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
    renameSession,
    setSessionPinned,
    clearLocalCache,
    setActiveSessionId,
    setSessionExternalId,
  };
}
