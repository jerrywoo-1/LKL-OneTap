'use client';

import {
  Bot,
  History,
  KeyRound,
  Play,
  Server,
  Sparkles,
  type LucideIcon,
} from 'lucide-react';
import { cn } from '@/lib/utils';
import {
  AI_CONNECT_SECTIONS,
  AI_MARKET_ITEMS,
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
  kind,
  onNavigate,
}: PlatformAiSidebarProps) {
  return (
    <>
      <div className="h-14 px-4 border-b border-border shrink-0 bg-card flex items-center">
        <div className="min-w-0">
          <h2 className="font-semibold text-sm flex items-center gap-2 text-foreground">
            <Sparkles className="w-4 h-4 text-primary shrink-0" />
            能力与接入
          </h2>
          <p className="text-xs text-muted-foreground truncate">
            能力市场与开放接入
          </p>
        </div>
      </div>
      <div className="flex-1 min-h-0 overflow-y-auto flex flex-col bg-muted/30 p-3">
        <nav className="space-y-4" aria-label="OneTap 目录">
          <div>
            <div className="mb-1.5 px-1">
              <h3 className="text-xs font-semibold text-foreground">能力市场</h3>
              <p className="text-[10px] text-muted-foreground mt-0.5 leading-snug">
                按品类浏览并开通
              </p>
            </div>
            <div className="space-y-1">
              {AI_MARKET_ITEMS.map((item) => {
                const active = section === 'catalog' && kind === item.kind;
                const Icon = item.kind === 'agent' ? Bot : Sparkles;
                return (
                  <button
                    key={item.kind}
                    type="button"
                    onClick={() =>
                      onNavigate({ kind: item.kind, section: 'catalog' })
                    }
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
            </div>
          </div>

          <div>
            <div className="mb-1.5 px-1">
              <h3 className="text-xs font-semibold text-foreground">开放接入</h3>
              <p className="text-[10px] text-muted-foreground mt-0.5 leading-snug">
                APP & Keys、试跑、MCP 与日志
              </p>
            </div>
            <div className="space-y-1">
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
            </div>
          </div>
        </nav>
      </div>
    </>
  );
}
