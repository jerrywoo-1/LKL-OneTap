'use client';

import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
  type ReactNode,
} from 'react';
import type { ChatPreviewItem } from '@/lib/chat-preview-types';
import { resolveSkillPackagePreview } from '@/lib/chat-preview-skill-asset';
import { resolveChatPreview as resolveGenericChatPreview } from '@/lib/chat-preview-resolve';
import {
  setChatPreviewCloseListener,
  setChatPreviewOpenListener,
  syncChatPreviewPresence,
} from '@/lib/chat-preview-bus';

type ChatPreviewContextValue = {
  item: ChatPreviewItem | null;
  /** 当前对话选中的 Skill（用于 skill:// 包内资源预览） */
  activeSkillId: string | null;
  open: (item: ChatPreviewItem) => void;
  close: () => void;
  tryOpenUrl: (href: string) => boolean;
};

const ChatPreviewContext = createContext<ChatPreviewContextValue | null>(null);

export function ChatPreviewProvider({
  children,
  activeSkillId = null,
}: {
  children: ReactNode;
  activeSkillId?: string | null;
}) {
  const [item, setItem] = useState<ChatPreviewItem | null>(null);

  const open = useCallback((next: ChatPreviewItem) => {
    setItem(next);
    syncChatPreviewPresence(true);
  }, []);

  const close = useCallback(() => {
    setItem(null);
    syncChatPreviewPresence(false);
  }, []);

  useEffect(() => {
    setChatPreviewOpenListener(open);
    setChatPreviewCloseListener(close);
    return () => {
      setChatPreviewOpenListener(null);
      setChatPreviewCloseListener(null);
      syncChatPreviewPresence(false);
    };
  }, [open, close]);

  const tryOpenUrl = useCallback(
    (href: string) => {
      if (typeof window === 'undefined') return false;
      const skillId = activeSkillId?.trim() || '';
      if (skillId && (href.startsWith('skill://') || href.includes('/package/asset'))) {
        const skillItem = resolveSkillPackagePreview(skillId, href);
        if (skillItem) {
          setItem(skillItem);
          return true;
        }
      }
      const resolved = resolveGenericChatPreview(href, window.location.origin);
      if (!resolved) return false;
      setItem(resolved);
      return true;
    },
    [activeSkillId]
  );

  const value = useMemo(
    () => ({ item, activeSkillId: activeSkillId?.trim() || null, open, close, tryOpenUrl }),
    [item, activeSkillId, open, close, tryOpenUrl]
  );

  return (
    <ChatPreviewContext.Provider value={value}>{children}</ChatPreviewContext.Provider>
  );
}

export function useChatPreview(): ChatPreviewContextValue {
  const ctx = useContext(ChatPreviewContext);
  if (!ctx) {
    throw new Error('useChatPreview must be used within ChatPreviewProvider');
  }
  return ctx;
}

/** 可选：Markdown 等子组件在无 Provider 时降级为新开标签 */
export function useChatPreviewOptional(): ChatPreviewContextValue | null {
  return useContext(ChatPreviewContext);
}
