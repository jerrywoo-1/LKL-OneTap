'use client';

import { Bot, Cable, Sparkles, type LucideIcon } from 'lucide-react';
import { cn } from '@/lib/utils';
import type { ToolSection } from '@/lib/tools-nav';

const TOOL_ITEMS: Array<{ id: ToolSection; label: string; hint: string; icon: LucideIcon }> = [
  { id: 'experts', label: '专家', hint: '人设与知识库问答', icon: Bot },
  { id: 'skills', label: '技能', hint: '编排与指导', icon: Sparkles },
  { id: 'connectors', label: '连接器', hint: '在右侧选择并配置', icon: Cable },
];

export function ToolsSidebar({
  section,
  onSection,
}: {
  section: ToolSection;
  onSection: (section: ToolSection) => void;
}) {
  return (
    <>
      <div className="flex h-14 shrink-0 items-center border-b border-border bg-card px-4">
        <div className="min-w-0">
          <h2 className="text-sm font-semibold text-foreground">工具</h2>
          <p className="truncate text-xs text-muted-foreground">专家 · 技能 · 连接器</p>
        </div>
      </div>
      <div className="flex min-h-0 flex-1 flex-col overflow-y-auto bg-muted/30 p-3">
        <nav className="space-y-1" aria-label="工具目录">
          {TOOL_ITEMS.map((item) => {
            const active = section === item.id;
            const Icon = item.icon;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => onSection(item.id)}
                className={cn(
                  'flex w-full items-start gap-2.5 rounded-lg px-2.5 py-2 text-left transition-colors',
                  active ? 'bg-primary/15' : 'hover:bg-muted/50'
                )}
              >
                <Icon
                  className={cn(
                    'mt-0.5 h-4 w-4 shrink-0',
                    active ? 'text-primary' : 'text-muted-foreground'
                  )}
                />
                <span className="min-w-0">
                  <span
                    className={cn(
                      'block text-sm font-semibold leading-tight',
                      active ? 'text-primary' : 'text-foreground'
                    )}
                  >
                    {item.label}
                  </span>
                  <span className="mt-0.5 block text-[10px] leading-snug text-muted-foreground">
                    {item.hint}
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
