'use client';

import { Badge } from '@/components/ui/badge';
import { cn } from '@/lib/utils';

export type StatusDotTone = 'ready' | 'error' | 'warn' | 'idle';

const TONE_STYLES: Record<
  StatusDotTone,
  { badge: string; dot: string; pulse: boolean }
> = {
  ready: {
    badge:
      'border-emerald-500/25 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300',
    dot: 'bg-emerald-500',
    pulse: true,
  },
  error: {
    badge: 'border-destructive/30 bg-destructive/10 text-destructive',
    dot: 'bg-destructive',
    pulse: false,
  },
  warn: {
    badge: 'border-border bg-muted text-muted-foreground',
    dot: 'bg-amber-500',
    pulse: false,
  },
  idle: {
    badge: 'border-border bg-background text-muted-foreground',
    dot: 'bg-muted-foreground/50',
    pulse: false,
  },
};

/** 工具列表卡片状态标签：小圆点 + 文案；ready 绿色并带呼吸 */
export function StatusDotBadge({
  label,
  tone,
  className,
}: {
  label: string;
  tone: StatusDotTone;
  className?: string;
}) {
  const style = TONE_STYLES[tone];
  return (
    <Badge
      variant="outline"
      className={cn('gap-1.5 font-normal', style.badge, className)}
    >
      <span
        className={cn(
          'inline-flex h-1.5 w-1.5 shrink-0 rounded-full',
          style.dot,
          style.pulse && 'status-dot-breathe'
        )}
        aria-hidden
      />
      {label}
    </Badge>
  );
}
