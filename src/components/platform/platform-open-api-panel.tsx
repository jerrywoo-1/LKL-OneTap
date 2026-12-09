'use client';

import { useState } from 'react';
import { Bot, Sparkles } from 'lucide-react';
import { cn } from '@/lib/utils';
import {
  sectionMeta,
  type AiCapabilityKind,
  type AiSectionKey,
} from '@/lib/platform-ai-nav';
import { PlatformSkillsPanel } from '@/components/platform/platform-skills-panel';
import { PlatformAgentOpenPanel } from '@/components/platform/platform-agent-open-panel';
import { PlatformOpenAppsPanel } from '@/components/platform/platform-open-apps-panel';

type PlatformOpenApiPanelProps = {
  section: AiSectionKey;
  /** @deprecated 对接区已统一应用；仅试跑/MCP/日志内部切换能力面 */
  kind?: AiCapabilityKind;
  onSectionChange?: (section: AiSectionKey) => void;
  onKindChange?: (kind: AiCapabilityKind) => void;
};

/**
 * 开放接入统一壳：APP 层不再区分 Skill/Agent；
 * Playground / MCP / 日志仍按能力面切换（底层运行时不同）。
 */
export function PlatformOpenApiPanel({
  section,
  kind: kindProp,
  onSectionChange,
  onKindChange,
}: PlatformOpenApiPanelProps) {
  /** 开放区默认专家面（与工具轨、Ox Open 主推一致） */
  const [surface, setSurface] = useState<AiCapabilityKind>(kindProp || 'agent');
  const meta = sectionMeta(section === 'catalog' ? 'apps' : section);
  const surfaceKind = kindProp || surface;

  const setSurfaceKind = (k: AiCapabilityKind) => {
    setSurface(k);
    onKindChange?.(k);
  };

  if (section === 'apps' || section === 'catalog') {
    return (
      <div className="mx-auto w-full max-w-6xl space-y-4">
        <div className="space-y-1">
          <h1 className="text-xl font-semibold tracking-tight">
            {section === 'catalog' ? 'APP & Keys' : meta.label}
          </h1>
          <p className="text-sm text-muted-foreground">
            {section === 'catalog'
              ? '能力授权已合并到应用卡片；请先创建应用。'
              : meta.description}
          </p>
        </div>
        <PlatformOpenAppsPanel
          onGotoPlayground={() => onSectionChange?.('docs')}
        />
      </div>
    );
  }

  return (
    <div className="mx-auto w-full min-w-0 max-w-6xl space-y-4">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
        <div className="min-w-0 space-y-1">
          <h1 className="text-xl font-semibold tracking-tight">{meta.label}</h1>
          <p className="text-sm text-muted-foreground">{meta.description}</p>
        </div>
        <div
          className="inline-flex shrink-0 rounded-lg border bg-muted/40 p-0.5"
          role="tablist"
          aria-label="能力面"
        >
          {(
            [
              { id: 'agent' as const, label: '专家', Icon: Bot },
              { id: 'skill' as const, label: 'Skill', Icon: Sparkles },
            ] as const
          ).map((tab) => {
            const active = surfaceKind === tab.id;
            return (
              <button
                key={tab.id}
                type="button"
                role="tab"
                aria-selected={active}
                onClick={() => setSurfaceKind(tab.id)}
                className={cn(
                  'inline-flex items-center gap-1.5 rounded-md px-3 py-1.5 text-xs font-medium transition-colors',
                  active
                    ? 'bg-background text-foreground shadow-sm'
                    : 'text-muted-foreground hover:text-foreground'
                )}
              >
                <tab.Icon className="h-3.5 w-3.5" />
                {tab.label}
              </button>
            );
          })}
        </div>
      </div>

      <p className="rounded-md border border-dashed px-3 py-2 text-xs text-muted-foreground">
        应用已统一；此处仅切换调用面。专家用 oxak_，Skill 用 oxsk_（同一开放应用下各有一把）。
      </p>

      {surfaceKind === 'agent' ? (
        <PlatformAgentOpenPanel
          section={section}
          onSectionChange={onSectionChange}
          hideHeader
        />
      ) : (
        <PlatformSkillsPanel
          section={section}
          onSectionChange={onSectionChange}
          hideHeader
        />
      )}
    </div>
  );
}
