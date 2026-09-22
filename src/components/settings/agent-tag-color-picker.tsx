'use client';

import { Label } from '@/components/ui/label';
import {
  AGENT_TAG_COLOR_OPTIONS,
  DEFAULT_AGENT_TAG_COLOR_ID,
  type AgentTagColorId,
} from '@/lib/agent-tag-colors';
import { cn } from '@/lib/utils';

interface AgentTagColorPickerProps {
  value: AgentTagColorId;
  onChange: (id: AgentTagColorId) => void;
  disabled?: boolean;
}

export function AgentTagColorPicker({ value, onChange, disabled }: AgentTagColorPickerProps) {
  return (
    <div className="space-y-2">
      <Label>会话列表标签色</Label>
      <p className="text-xs text-muted-foreground">
        用于 AI 会话列表中 Agent 标签的背景色，全站用户看到同一 Agent 的颜色一致
      </p>
      <div className="grid grid-cols-5 gap-2 sm:grid-cols-5">
        {AGENT_TAG_COLOR_OPTIONS.map((opt) => {
          const selected = value === opt.id;
          return (
            <button
              key={opt.id}
              type="button"
              disabled={disabled}
              title={opt.label}
              onClick={() => onChange(opt.id)}
              className={cn(
                'flex flex-col items-center gap-1 rounded-lg border p-2 transition-all',
                selected
                  ? 'border-primary ring-2 ring-primary/30'
                  : 'border-border hover:border-primary/40',
                disabled && 'opacity-50 cursor-not-allowed'
              )}
            >
              <span
                className={cn(
                  'h-6 w-full rounded border text-[10px] leading-6 text-center truncate px-0.5',
                  opt.className
                )}
              >
                Aa
              </span>
              <span className="text-[10px] text-muted-foreground">{opt.label}</span>
            </button>
          );
        })}
      </div>
    </div>
  );
}

export function normalizeAgentTagColorId(raw: string | null | undefined): AgentTagColorId {
  if (raw && AGENT_TAG_COLOR_OPTIONS.some((o) => o.id === raw)) {
    return raw as AgentTagColorId;
  }
  return DEFAULT_AGENT_TAG_COLOR_ID;
}
