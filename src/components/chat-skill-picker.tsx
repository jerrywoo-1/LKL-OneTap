'use client';

import { Label } from '@/components/ui/label';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import { AUTO_SKILL_ID, NONE_SKILL_ID } from '@/lib/skills/constants';
import type { SkillOption } from '@/lib/skills/types';
import { cn } from '@/lib/utils';
import { Sparkles } from 'lucide-react';

type ChatSkillPickerProps = {
  options: SkillOption[];
  /** `none` | `auto` | 具体 skillId；默认建议传 auto */
  value: string;
  onChange?: (skillId: string) => void;
  disabled?: boolean;
  className?: string;
  /**
   * default：带 Label 的配置行
   * composer：独立按钮（输入框外）
   * inline：输入框内靠左的无边框芯片
   */
  variant?: 'default' | 'composer' | 'inline';
};

function labelForValue(value: string, options: SkillOption[]): string {
  if (value === AUTO_SKILL_ID) return 'Auto';
  if (!value || value === NONE_SKILL_ID) return '无';
  return options.find((o) => o.id === value)?.displayName || '无';
}

export function ChatSkillPicker({
  options,
  value,
  onChange,
  disabled = false,
  className,
  variant = 'default',
}: ChatSkillPickerProps) {
  const selected = options.find((o) => o.id === value);
  const selectValue =
    !value || value === NONE_SKILL_ID
      ? NONE_SKILL_ID
      : value;

  const title =
    value === AUTO_SKILL_ID
      ? '按用户意图自动选择 Skill；不确定时走知识库讲解'
      : selected?.description;

  const isInline = variant === 'inline';
  const isComposer = variant === 'composer' || isInline;

  const selectBody = (
    <Select
      value={selectValue}
      disabled={disabled || !onChange}
      onValueChange={(v) => onChange?.(v)}
    >
      <SelectTrigger
        size="sm"
        className={cn(
          isInline
            ? 'h-8 min-h-8 w-auto max-w-[min(48vw,11rem)] shrink-0 gap-1 rounded-full border border-border/70 bg-background px-2.5 py-0 text-xs shadow-none hover:bg-muted/60 focus-visible:ring-1 [&_svg:not([class*=\'size-\'])]:!size-3.5'
            : variant === 'composer'
              ? 'h-11 min-h-11 w-auto max-w-[min(100%,11rem)] shrink-0 gap-1 rounded-xl border-border bg-white px-2.5 text-xs dark:bg-muted/70 [&_svg:not([class*=\'size-\'])]:!size-3.5'
              : '!h-[22px] !min-h-[22px] w-fit max-w-[min(100%,14rem)] shrink-0 px-2 py-0 text-xs [&_svg:not([class*=\'size-\'])]:!size-3',
          '[&_[data-slot=select-value]]:whitespace-nowrap'
        )}
        title={title}
      >
        {isComposer ? (
          <Sparkles
            className={cn(
              'shrink-0 text-primary',
              isInline ? 'h-3.5 w-3.5' : 'h-4 w-4'
            )}
            aria-hidden
          />
        ) : null}
        <SelectValue placeholder="Auto">
          {labelForValue(value || AUTO_SKILL_ID, options)}
        </SelectValue>
      </SelectTrigger>
      <SelectContent position="popper" className="min-w-[12rem] text-xs">
        <SelectItem
          value={AUTO_SKILL_ID}
          className="text-xs"
          title="按意图自动触发；不确定则走知识库"
        >
          Auto（按意图）
        </SelectItem>
        <SelectItem value={NONE_SKILL_ID} className="text-xs">
          无（仅讲解）
        </SelectItem>
        {options.map((opt) => (
          <SelectItem key={opt.id} value={opt.id} className="text-xs" title={opt.description}>
            {opt.displayName}
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  );

  if (isComposer) {
    return (
      <div className={cn('shrink-0', className)} aria-label="Skill">
        {selectBody}
      </div>
    );
  }

  return (
    <div
      className={cn(
        'flex min-w-0 flex-nowrap items-center gap-2 sm:gap-3',
        'border-l border-border/80 pl-1 sm:pl-2',
        className
      )}
    >
      <Label className="mb-0 flex shrink-0 items-center gap-1.5 whitespace-nowrap text-xs text-muted-foreground">
        <Sparkles className="h-3.5 w-3.5 shrink-0" />
        Skill
      </Label>
      {selectBody}
    </div>
  );
}
