'use client';

import { cn } from '@/lib/utils';
import type { LakalaGatewayEnv } from '@/lib/connectors/lakala-open';

type Props = {
  value: LakalaGatewayEnv;
  onChange: (env: LakalaGatewayEnv) => void;
  className?: string;
  /** 简短说明 */
  hint?: string;
};

const OPTIONS: { id: LakalaGatewayEnv; label: string }[] = [
  { id: 'test', label: '测试' },
  { id: 'prod', label: '生产' },
];

/** 拉卡拉连接器详情 / 凭证页：切换当前维护的网关环境 */
export function LakalaGatewayEnvSwitch({
  value,
  onChange,
  className,
  hint,
}: Props) {
  return (
    <div className={cn('flex flex-wrap items-center gap-3', className)}>
      <div
        role="tablist"
        aria-label="网关环境"
        className="inline-flex rounded-lg border border-border bg-muted/40 p-0.5"
      >
        {OPTIONS.map((opt) => {
          const active = value === opt.id;
          return (
            <button
              key={opt.id}
              type="button"
              role="tab"
              aria-selected={active}
              className={cn(
                'rounded-md px-3 py-1.5 text-sm transition-colors',
                active
                  ? opt.id === 'prod'
                    ? 'bg-amber-500/15 font-medium text-amber-800 shadow-sm dark:text-amber-300'
                    : 'bg-background font-medium text-foreground shadow-sm'
                  : 'text-muted-foreground hover:text-foreground'
              )}
              onClick={() => onChange(opt.id)}
            >
              {opt.label}
            </button>
          );
        })}
      </div>
      {hint ? (
        <p className="text-xs text-muted-foreground">{hint}</p>
      ) : null}
    </div>
  );
}
