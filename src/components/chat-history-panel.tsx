'use client';

import {
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from 'react';
import {
  Search,
  Trash2,
  Loader2,
  X,
  MoreHorizontal,
  Pencil,
  Pin,
  PinOff,
} from 'lucide-react';
import { AgentAvatar } from '@/components/chat/agent-avatar';
import { Button } from '@/components/ui/button';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import { Separator } from '@/components/ui/separator';
import { cn } from '@/lib/utils';
import type { ChatSessionSummary } from '@/types/chat-session';

interface ChatHistoryPanelProps {
  sessions: ChatSessionSummary[];
  activeSessionId: string | null;
  loading?: boolean;
  isLoggedIn?: boolean;
  /** 嵌入 page 二级栏时由外层 aside 提供宽度与边框 */
  embedded?: boolean;
  /** @deprecated 已改为头像展示，参数忽略 */
  showAgentTag?: boolean;
  agentNameByCode?: Record<string, string>;
  /** channel_code → 头像 URL */
  agentAvatarByCode?: Record<string, string | undefined>;
  /** @deprecated 列表已改为头像，参数忽略 */
  agentTagColorByCode?: Record<string, string>;
  onSelect: (sessionId: string) => void;
  onDelete: (sessionId: string) => void;
  onRename?: (sessionId: string, title: string) => Promise<boolean> | boolean;
  onPin?: (sessionId: string, pinned: boolean) => Promise<boolean> | boolean;
}

function formatRelativeTime(dateStr: string): string {
  const date = new Date(dateStr.replace(' ', 'T'));
  if (Number.isNaN(date.getTime())) return dateStr.slice(0, 10);
  const diff = Date.now() - date.getTime();
  const mins = Math.floor(diff / 60000);
  if (mins < 1) return '刚刚';
  if (mins < 60) return `${mins}分钟前`;
  const hours = Math.floor(mins / 60);
  if (hours < 24) return `${hours}小时前`;
  const days = Math.floor(hours / 24);
  if (days < 7) return `${days}天前`;
  if (date.getFullYear() === new Date().getFullYear()) {
    return `${date.getMonth() + 1}月${date.getDate()}日`;
  }
  return `${date.getFullYear()}年${date.getMonth() + 1}月${date.getDate()}日`;
}

function SectionLabel({ children }: { children: ReactNode }) {
  return (
    <p className="px-2 pb-1 pt-2 text-[11px] font-medium leading-none text-muted-foreground">
      {children}
    </p>
  );
}

/** 超长标题默认省略；悬停时横向滚出完整内容 */
function HoverScrollText({
  text,
  className,
}: {
  text: string;
  className?: string;
}) {
  const containerRef = useRef<HTMLSpanElement>(null);
  const textRef = useRef<HTMLSpanElement>(null);
  const [overflow, setOverflow] = useState(0);
  const [scrolling, setScrolling] = useState(false);
  const [durationSec, setDurationSec] = useState(0);

  function measureOverflow() {
    const container = containerRef.current;
    const label = textRef.current;
    if (!container || !label) return 0;
    return Math.max(0, label.scrollWidth - container.clientWidth);
  }

  function handleEnter() {
    const amount = measureOverflow();
    if (amount <= 1) {
      setOverflow(0);
      setScrolling(false);
      return;
    }
    // ~36px/s，最短 1.2s、最长 6s
    setDurationSec(Math.min(6, Math.max(1.2, amount / 36)));
    setOverflow(amount);
    setScrolling(true);
  }

  function handleLeave() {
    setScrolling(false);
    setOverflow(0);
    setDurationSec(0.25);
  }

  return (
    <span
      ref={containerRef}
      className={cn(
        'flex h-5 min-w-0 flex-1 items-center overflow-hidden',
        className
      )}
      onMouseEnter={handleEnter}
      onMouseLeave={handleLeave}
    >
      <span
        ref={textRef}
        className={cn(
          'whitespace-nowrap leading-5 will-change-transform',
          scrolling ? 'inline-block max-w-none' : 'block w-full truncate'
        )}
        style={{
          transform: scrolling && overflow > 0 ? `translateX(-${overflow}px)` : 'translateX(0)',
          transition: `transform ${durationSec}s ${scrolling ? 'linear' : 'ease-out'}`,
        }}
      >
        {text}
      </span>
    </span>
  );
}

export function ChatHistoryPanel({
  sessions,
  activeSessionId,
  loading,
  isLoggedIn,
  embedded,
  agentNameByCode = {},
  agentAvatarByCode = {},
  onSelect,
  onDelete,
  onRename,
  onPin,
}: ChatHistoryPanelProps) {
  const [searchQuery, setSearchQuery] = useState('');
  const [renamingId, setRenamingId] = useState<string | null>(null);
  const [renameValue, setRenameValue] = useState('');
  const [busyId, setBusyId] = useState<string | null>(null);
  const renameInputRef = useRef<HTMLInputElement>(null);
  const Root = embedded ? 'div' : 'aside';

  const filteredSessions = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    if (!q) return sessions;
    return sessions.filter((s) => s.title.toLowerCase().includes(q));
  }, [sessions, searchQuery]);

  const pinnedSessions = useMemo(
    () => filteredSessions.filter((s) => Boolean(s.pinned)),
    [filteredSessions]
  );
  const recentSessions = useMemo(
    () => filteredSessions.filter((s) => !s.pinned),
    [filteredSessions]
  );
  const showSectionHeaders = pinnedSessions.length > 0;

  useEffect(() => {
    if (!renamingId) return;
    const el = renameInputRef.current;
    if (!el) return;
    el.focus();
    el.select();
  }, [renamingId]);

  async function commitRename(sessionId: string) {
    if (!onRename) {
      setRenamingId(null);
      return;
    }
    const next = renameValue.trim();
    const current = sessions.find((s) => s.id === sessionId);
    if (!next || next === current?.title) {
      setRenamingId(null);
      return;
    }
    setBusyId(sessionId);
    try {
      const ok = await onRename(sessionId, next);
      if (ok) setRenamingId(null);
    } finally {
      setBusyId(null);
    }
  }

  async function togglePin(sessionId: string, pinned: boolean) {
    if (!onPin) return;
    setBusyId(sessionId);
    try {
      await onPin(sessionId, pinned);
    } finally {
      setBusyId(null);
    }
  }

  function renderSessionRow(session: ChatSessionSummary, opts: { pinnedZone: boolean }) {
    const channelCode = session.aiChannelCode;
    const agentLabel = channelCode
      ? session.aiChannelName ?? agentNameByCode[channelCode] ?? channelCode
      : undefined;
    const avatarUrl = channelCode ? agentAvatarByCode[channelCode] : undefined;
    const timeLabel = formatRelativeTime(session.updatedAt);
    const isRenaming = renamingId === session.id;
    const isPinned = Boolean(session.pinned);
    const isBusy = busyId === session.id;
    const isActive = activeSessionId === session.id;

    return (
      <div
        key={session.id}
        className={cn(
          'group relative rounded-lg text-left transition-colors',
          isActive
            ? 'border border-primary/20 bg-primary/10'
            : opts.pinnedZone
              ? 'border border-transparent bg-muted/70 hover:bg-muted'
              : 'border border-transparent hover:bg-muted/60'
        )}
      >
        {isRenaming ? (
          <div className="flex items-center gap-2 px-2.5 py-1.5">
            <AgentAvatar
              avatarUrl={avatarUrl}
              size="xs"
              alt={agentLabel || ''}
              className="shrink-0"
            />
            <input
              ref={renameInputRef}
              value={renameValue}
              disabled={isBusy}
              onChange={(e) => setRenameValue(e.target.value)}
              onBlur={() => void commitRename(session.id)}
              onKeyDown={(e) => {
                if (e.key === 'Enter') {
                  e.preventDefault();
                  void commitRename(session.id);
                } else if (e.key === 'Escape') {
                  e.preventDefault();
                  setRenamingId(null);
                }
              }}
              className="min-w-0 flex-1 rounded border border-border bg-background px-1.5 py-0.5 text-[13px] outline-none focus:ring-1 focus:ring-primary/40"
              aria-label="重命名任务"
            />
          </div>
        ) : (
          <button
            type="button"
            onClick={() => onSelect(session.id)}
            className="flex w-full items-center gap-2 px-2.5 py-1.5 text-left"
            title={agentLabel ? `${session.title} · ${agentLabel}` : session.title}
          >
            <AgentAvatar
              avatarUrl={avatarUrl}
              size="xs"
              alt={agentLabel || ''}
              className="shrink-0"
            />
            <HoverScrollText
              text={session.title}
              className="text-[13px] leading-5 text-foreground"
            />
            <span className="shrink-0 text-[10px] leading-none text-muted-foreground group-hover:invisible">
              {timeLabel}
            </span>
          </button>
        )}

        {!isRenaming ? (
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <Button
                variant="ghost"
                size="icon"
                className="absolute right-1 top-1/2 h-6 w-6 -translate-y-1/2 opacity-0 group-hover:opacity-100 data-[state=open]:opacity-100 text-muted-foreground"
                onClick={(e) => e.stopPropagation()}
                disabled={isBusy}
                aria-label="任务操作"
              >
                {isBusy ? (
                  <Loader2 className="h-3.5 w-3.5 animate-spin" />
                ) : (
                  <MoreHorizontal className="h-3.5 w-3.5" />
                )}
              </Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end" className="w-36">
              {onRename ? (
                <DropdownMenuItem
                  onSelect={() => {
                    setRenamingId(session.id);
                    setRenameValue(session.title);
                  }}
                >
                  <Pencil className="h-3.5 w-3.5" />
                  重命名
                </DropdownMenuItem>
              ) : null}
              {onPin ? (
                <DropdownMenuItem
                  onSelect={() => {
                    void togglePin(session.id, !isPinned);
                  }}
                >
                  {isPinned ? (
                    <PinOff className="h-3.5 w-3.5" />
                  ) : (
                    <Pin className="h-3.5 w-3.5" />
                  )}
                  {isPinned ? '取消置顶' : '置顶'}
                </DropdownMenuItem>
              ) : null}
              {(onRename || onPin) && <DropdownMenuSeparator />}
              <DropdownMenuItem
                variant="destructive"
                onSelect={() => onDelete(session.id)}
              >
                <Trash2 className="h-3.5 w-3.5" />
                删除
              </DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>
        ) : null}
      </div>
    );
  }

  return (
    <Root
      className={cn(
        'flex min-h-0 flex-col overflow-hidden bg-card',
        embedded ? 'min-h-0 flex-1' : 'h-full w-72 shrink-0 border-r border-border'
      )}
    >
      <div className="shrink-0 bg-card px-2.5 py-2">
        <div className="relative">
          <Search className="absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-muted-foreground" />
          <input
            type="text"
            placeholder="搜索任务"
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            className="w-full rounded-lg border border-border/50 bg-muted/50 py-1.5 pl-8 pr-8 text-sm transition-all focus:border-primary/30 focus:bg-card focus:outline-none focus:ring-2 focus:ring-primary/30"
          />
          {searchQuery && (
            <button
              type="button"
              onClick={() => setSearchQuery('')}
              className="absolute right-2.5 top-1/2 -translate-y-1/2 text-muted-foreground transition-colors hover:text-foreground"
              aria-label="清除搜索"
            >
              <X className="h-3.5 w-3.5" />
            </button>
          )}
        </div>
      </div>
      <Separator className="shrink-0" />

      <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain">
        <div className="px-1.5 pb-2 pt-2">
          {loading && sessions.length === 0 && (
            <div className="flex items-center justify-center py-8 text-muted-foreground">
              <Loader2 className="h-4 w-4 animate-spin" />
            </div>
          )}

          {!loading && sessions.length === 0 && (
            <p className="px-2 py-8 text-center text-xs text-muted-foreground">
              还没有任务
              {!isLoggedIn && (
                <>
                  <br />
                  未登录时将按浏览器标识保存
                </>
              )}
            </p>
          )}

          {!loading && sessions.length > 0 && filteredSessions.length === 0 && (
            <p className="px-2 py-8 text-center text-xs text-muted-foreground">
              未找到匹配的任务
            </p>
          )}

          {pinnedSessions.length > 0 ? (
            <div className="mb-1">
              <SectionLabel>置顶</SectionLabel>
              <div className="space-y-1">
                {pinnedSessions.map((session) =>
                  renderSessionRow(session, { pinnedZone: true })
                )}
              </div>
            </div>
          ) : null}

          {recentSessions.length > 0 ? (
            <div>
              {showSectionHeaders ? <SectionLabel>最近</SectionLabel> : null}
              <div className="space-y-px">
                {recentSessions.map((session) =>
                  renderSessionRow(session, { pinnedZone: false })
                )}
              </div>
            </div>
          ) : null}
        </div>
      </div>
    </Root>
  );
}
