'use client';

import { useMemo, useState } from 'react';
import { Search, Trash2, Loader2, X } from 'lucide-react';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Separator } from '@/components/ui/separator';
import { getAgentTagColorClass } from '@/lib/agent-tag-colors';
import { cn } from '@/lib/utils';
import type { ChatSessionSummary } from '@/types/chat-session';

interface ChatHistoryPanelProps {
  sessions: ChatSessionSummary[];
  activeSessionId: string | null;
  loading?: boolean;
  isLoggedIn?: boolean;
  /** 嵌入 page 二级栏时由外层 aside 提供宽度与边框 */
  embedded?: boolean;
  /** @deprecated 列表项 Agent 标签对所有用户默认展示，该参数已忽略 */
  showAgentTag?: boolean;
  agentNameByCode?: Record<string, string>;
  /** channel_code → tag_color 模版 id（可选，会话行未带色时使用） */
  agentTagColorByCode?: Record<string, string>;
  onSelect: (sessionId: string) => void;
  onDelete: (sessionId: string) => void;
}

function formatRelativeTime(dateStr: string): string {
  const date = new Date(dateStr.replace(' ', 'T'));
  const diff = Date.now() - date.getTime();
  const mins = Math.floor(diff / 60000);
  if (mins < 1) return '刚刚';
  if (mins < 60) return `${mins} 分钟前`;
  const hours = Math.floor(mins / 60);
  if (hours < 24) return `${hours} 小时前`;
  const days = Math.floor(hours / 24);
  if (days < 7) return `${days} 天前`;
  return dateStr.slice(0, 10);
}

export function ChatHistoryPanel({
  sessions,
  activeSessionId,
  loading,
  isLoggedIn,
  embedded,
  showAgentTag = false,
  agentNameByCode = {},
  agentTagColorByCode = {},
  onSelect,
  onDelete,
}: ChatHistoryPanelProps) {
  const [searchQuery, setSearchQuery] = useState('');
  const Root = embedded ? 'div' : 'aside';

  const filteredSessions = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    if (!q) return sessions;
    return sessions.filter((s) => s.title.toLowerCase().includes(q));
  }, [sessions, searchQuery]);

  return (
    <Root
      className={cn(
        'flex min-h-0 flex-col overflow-hidden bg-card',
        embedded ? 'min-h-0 flex-1' : 'h-full w-72 shrink-0 border-r border-border'
      )}
    >
      <div className="shrink-0 bg-card px-3 py-3">
        <div className="relative">
          <Search className="absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
          <input
            type="text"
            placeholder="搜索会话标题..."
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            className="w-full rounded-xl border border-border/50 bg-muted/50 py-2 pl-9 pr-3 text-sm transition-all focus:border-primary/30 focus:bg-card focus:outline-none focus:ring-2 focus:ring-primary/30"
          />
          {searchQuery && (
            <button
              type="button"
              onClick={() => setSearchQuery('')}
              className="absolute right-3 top-1/2 -translate-y-1/2 text-muted-foreground transition-colors hover:text-foreground"
              aria-label="清除搜索"
            >
              <X className="h-4 w-4" />
            </button>
          )}
        </div>
      </div>
      <Separator className="shrink-0" />

      <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain">
        <div className="space-y-0.5 p-2">
          {loading && sessions.length === 0 && (
            <div className="flex items-center justify-center py-8 text-muted-foreground">
              <Loader2 className="h-4 w-4 animate-spin" />
            </div>
          )}

          {!loading && sessions.length === 0 && (
            <p className="text-xs text-muted-foreground text-center py-8 px-2">
              暂无历史记录
              {!isLoggedIn && (
                <>
                  <br />
                  未登录时将按浏览器标识保存
                </>
              )}
            </p>
          )}

          {!loading && sessions.length > 0 && filteredSessions.length === 0 && (
            <p className="text-xs text-muted-foreground text-center py-8 px-2">
              未找到匹配的会话
            </p>
          )}

          {filteredSessions.map((session) => {
            const channelCode = session.aiChannelCode;
            const agentLabel = channelCode
              ? session.aiChannelName ??
                agentNameByCode[channelCode] ??
                channelCode
              : null;

            return (
            <div
              key={session.id}
              className={cn(
                'group relative rounded-lg text-left transition-colors',
                activeSessionId === session.id
                  ? 'bg-primary/10 border border-primary/20'
                  : 'hover:bg-muted/60 border border-transparent'
              )}
            >
              <button
                type="button"
                onClick={() => onSelect(session.id)}
                className="w-full px-3 py-2 text-left"
              >
                <p className="truncate pr-6 text-[13px] font-medium leading-tight text-foreground">
                  {session.title}
                </p>
                <div className="mt-0.5 flex min-w-0 items-center gap-1.5 pr-6">
                  {channelCode && agentLabel ? (
                    <Badge
                      variant="outline"
                      className={cn(
                        'h-4 max-w-[7.5rem] shrink truncate border px-1.5 py-0 text-[10px] font-normal leading-none',
                        getAgentTagColorClass(
                          channelCode,
                          session.aiChannelTagColor ?? agentTagColorByCode[channelCode]
                        )
                      )}
                      title={agentLabel}
                    >
                      {agentLabel}
                    </Badge>
                  ) : null}
                  <p className="min-w-0 truncate text-[10px] leading-tight text-muted-foreground">
                    {formatRelativeTime(session.updatedAt)} · {session.messageCount} 条
                  </p>
                </div>
              </button>
              <Button
                variant="ghost"
                size="icon"
                className="absolute right-1 top-1/2 -translate-y-1/2 h-7 w-7 opacity-0 group-hover:opacity-100 text-muted-foreground hover:text-destructive"
                onClick={(e) => {
                  e.stopPropagation();
                  onDelete(session.id);
                }}
              >
                <Trash2 className="h-3.5 w-3.5" />
              </Button>
            </div>
            );
          })}
        </div>
      </div>
    </Root>
  );
}
