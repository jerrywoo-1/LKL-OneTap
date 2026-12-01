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
import {
  isWorkbuddyHostedUrl,
  resolveSkillHtmlFromCatalog,
  type SkillHtmlCatalogEntry,
} from '@/lib/skills/package-html-link';
import { resolveChatPreview as resolveGenericChatPreview } from '@/lib/chat-preview-resolve';
import {
  setChatPreviewCloseListener,
  setChatPreviewOpenListener,
  syncChatPreviewPresence,
} from '@/lib/chat-preview-bus';
import { toast } from 'sonner';

type ChatPreviewContextValue = {
  item: ChatPreviewItem | null;
  /** 当前对话选中的 Skill（用于 skill:// 包内资源预览） */
  activeSkillId: string | null;
  /** 当前 Skill 包内主 HTML，用于把 WorkBuddy 在线链接改成本地预览 */
  packageHtmlPath: string | null;
  /** 已开通 Skill 的包内 HTML 目录（Auto 时按文件名反查） */
  skillHtmlCatalog: SkillHtmlCatalogEntry[];
  open: (item: ChatPreviewItem) => void;
  close: () => void;
  tryOpenUrl: (href: string) => boolean;
};

const ChatPreviewContext = createContext<ChatPreviewContextValue | null>(null);

export function ChatPreviewProvider({
  children,
  activeSkillId = null,
  packageHtmlPath = null,
  skillHtmlCatalog = [],
}: {
  children: ReactNode;
  activeSkillId?: string | null;
  packageHtmlPath?: string | null;
  skillHtmlCatalog?: SkillHtmlCatalogEntry[];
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
      const raw = String(href || '').trim();
      if (!raw) return false;

      const skillId = activeSkillId?.trim() || '';
      const localHtml = packageHtmlPath?.trim() || '';
      const catalog = skillHtmlCatalog || [];

      let previewHref = raw;
      if (skillId && localHtml && isWorkbuddyHostedUrl(raw)) {
        previewHref = `skill://${localHtml}`;
      }

      const fromCatalog = resolveSkillHtmlFromCatalog(
        catalog,
        previewHref,
        skillId || null
      );
      if (fromCatalog) {
        const skillItem = resolveSkillPackagePreview(
          fromCatalog.skillId,
          `skill://${fromCatalog.path}`
        );
        if (skillItem) {
          setItem(skillItem);
          syncChatPreviewPresence(true);
          return true;
        }
      }

      if (
        skillId &&
        (previewHref.startsWith('skill://') ||
          previewHref.includes('/package/asset'))
      ) {
        const skillItem = resolveSkillPackagePreview(skillId, previewHref);
        if (skillItem) {
          setItem(skillItem);
          syncChatPreviewPresence(true);
          return true;
        }
      }

      // 先解析 /uploads/reports 等本地产物（含 basePath），再处理包内 skill://
      const resolved = resolveGenericChatPreview(raw, window.location.origin);
      if (resolved) {
        setItem(resolved);
        syncChatPreviewPresence(true);
        return true;
      }

      // skill:// 或裸 .html：没有匹配包时也吞掉导航，避免系统「无法打开 URL」
      if (
        /^skill:\/\//i.test(raw) ||
        /\.html?(?:\?.*)?$/i.test(raw.split('/').pop() || '')
      ) {
        toast.message('无法预览该页面', {
          description:
            '本地报告请确认文件仍在 /uploads/reports；包内页请确认已选择含此 HTML 的 Skill。',
        });
        return true;
      }

      return false;
    },
    [activeSkillId, packageHtmlPath, skillHtmlCatalog]
  );

  const value = useMemo(
    () => ({
      item,
      activeSkillId: activeSkillId?.trim() || null,
      packageHtmlPath: packageHtmlPath?.trim() || null,
      skillHtmlCatalog: skillHtmlCatalog || [],
      open,
      close,
      tryOpenUrl,
    }),
    [item, activeSkillId, packageHtmlPath, skillHtmlCatalog, open, close, tryOpenUrl]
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
