'use client';

import {
  History,
  KeyRound,
  Play,
  Server,
  type LucideIcon,
} from 'lucide-react';
import { cn } from '@/lib/utils';
import {
  AI_CONNECT_SECTIONS,
  type AiCapabilityKind,
  type AiConnectSectionKey,
  type AiSectionKey,
} from '@/lib/platform-ai-nav';

const CONNECT_ICONS: Record<AiConnectSectionKey, LucideIcon> = {
  apps: KeyRound,
  docs: Play,
  mcp: Server,
  logs: History,
};

type PlatformAiSidebarProps = {
  section: AiSectionKey;
  kind: AiCapabilityKind;
  onNavigate: (next: { kind?: AiCapabilityKind; section: AiSectionKey }) => void;
};

/** 与调试/场景/工具同宽（w-72）的 AI 开放平台二级目录（验证期路径 /ai） */
export function PlatformAiSidebar({
  section,
  onNavigate,
}: PlatformAiSidebarProps) {
  return (
    <>
      <div className="h-14 px-4 border-b border-border shrink-0 bg-card flex items-center">
        <div className="min-w-0">
          <h2 className="font-semibold text-sm flex items-center gap-2 text-foreground">
            开放
          </h2>
          <p className="text-xs text-muted-foreground truncate">
            APP & Keys、试跑、MCP 与日志
          </p>
        </div>
      </div>
      <div className="flex-1 min-h-0 overflow-y-auto flex flex-col bg-muted/30 p-3">
        <nav className="space-y-1" aria-label="开放接入">
          {AI_CONNECT_SECTIONS.map((item) => {
                const active = section === item.key;
                const Icon = CONNECT_ICONS[item.key];
                return (
                  <button
                    key={item.key}
                    type="button"
                    onClick={() => onNavigate({ section: item.key })}
                    className={cn(
                      'w-full text-left rounded-lg px-2 py-[15px] text-sm transition-colors',
                      active ? 'bg-primary/15' : 'hover:bg-muted/50'
                    )}
                  >
                    <span className="flex items-center gap-2">
                      <Icon
                        className={cn(
                          'h-4 w-4 shrink-0',
                          active ? 'text-primary' : 'text-muted-foreground'
                        )}
                      />
                      <span
                        className={cn(
                          'leading-tight font-medium',
                          active ? 'text-primary' : 'text-foreground'
                        )}
                      >
                        {item.label}
                      </span>
                    </span>
                  </button>
                );
              })}
        </nav>
      </div>
    </>
  );
}
