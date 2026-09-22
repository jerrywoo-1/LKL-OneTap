'use client';

import { Bot, Sparkles } from 'lucide-react';
import { cn } from '@/lib/utils';
import {
  AI_KIND_META,
  catalogPageMeta,
  sectionMeta,
  type AiCapabilityKind,
  type AiSectionKey,
} from '@/lib/platform-ai-nav';
import { PlatformSkillsPanel } from '@/components/platform/platform-skills-panel';
import { PlatformAgentOpenPanel } from '@/components/platform/platform-agent-open-panel';

type PlatformOpenApiPanelProps = {
  section: AiSectionKey;
  kind: AiCapabilityKind;
  onSectionChange?: (section: AiSectionKey) => void;
  onKindChange: (kind: AiCapabilityKind) => void;
};

/**
 * 开放接入统一壳：能力市场按侧栏定 kind；对接区可页内切换 Skill / OxAgent。
 */
export function PlatformOpenApiPanel({
  section,
  kind,
  onSectionChange,
  onKindChange,
}: PlatformOpenApiPanelProps) {
  const isCatalog = section === 'catalog';
  const meta = isCatalog ? catalogPageMeta(kind) : sectionMeta(section);
  const kindMeta = AI_KIND_META[kind];

  return (
    <div className="mx-auto w-full max-w-6xl space-y-4">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
        <div className="space-y-1 min-w-0">
          <h1 className="text-xl font-semibold tracking-tight">{meta.label}</h1>
          <p className="text-sm text-muted-foreground">{meta.description}</p>
        </div>
        {!isCatalog ? (
          <div
            className="inline-flex shrink-0 rounded-lg border bg-muted/40 p-0.5"
            role="tablist"
            aria-label="能力类型"
          >
            {(['skill', 'agent'] as const).map((k) => {
              const active = kind === k;
              const m = AI_KIND_META[k];
              const Icon = k === 'skill' ? Sparkles : Bot;
              return (
                <button
                  key={k}
                  type="button"
                  role="tab"
                  aria-selected={active}
                  onClick={() => onKindChange(k)}
                  className={cn(
                    'inline-flex items-center gap-1.5 rounded-md px-3 py-1.5 text-xs font-medium transition-colors',
                    active
                      ? 'bg-background text-foreground shadow-sm'
                      : 'text-muted-foreground hover:text-foreground'
                  )}
                >
                  <Icon className="h-3.5 w-3.5" />
                  {m.shortLabel}
                </button>
              );
            })}
          </div>
        ) : null}
      </div>

      {!isCatalog ? (
        <p className="text-xs text-muted-foreground rounded-md border border-dashed px-3 py-2">
          当前：{kindMeta.label}（APP & Keys 前缀 {kindMeta.keyPrefix}，HTTP / MCP
          共用）· {kindMeta.description}
        </p>
      ) : null}

      {kind === 'agent' ? (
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
