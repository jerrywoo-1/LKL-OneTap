'use client';

import { useEffect, useState } from 'react';
import { Loader2 } from 'lucide-react';
import {
  formatLongWaitStageHint,
  formatStreamStatusText,
  shortenStreamStatusDetail,
  type CozeStreamStatus,
} from '@/lib/coze-stream-status';
import { cn } from '@/lib/utils';

interface ChatStreamStatusIndicatorProps {
  status?: CozeStreamStatus | null;
  startedAt: number;
  /** 当前过程的最新一步（轨迹末条），作副标题 */
  currentStep?: string | null;
  stepCount?: number;
  className?: string;
}

export function ChatStreamStatusIndicator({
  status,
  startedAt,
  currentStep,
  stepCount,
  className,
}: ChatStreamStatusIndicatorProps) {
  const [elapsedSec, setElapsedSec] = useState(() =>
    Math.max(0, Math.floor((Date.now() - startedAt) / 1000))
  );

  useEffect(() => {
    const tick = () =>
      setElapsedSec(Math.max(0, Math.floor((Date.now() - startedAt) / 1000)));
    tick();
    const timer = window.setInterval(tick, 1000);
    return () => window.clearInterval(timer);
  }, [startedAt]);

  const label = formatStreamStatusText(
    status ?? { phase: 'understanding' },
    elapsedSec
  );
  const stageHint = formatLongWaitStageHint(elapsedSec);
  const stepPreview = shortenStreamStatusDetail(currentStep, 48);
  const showStepLine =
    Boolean(stepPreview) &&
    stepPreview !== shortenStreamStatusDetail(status?.toolName, 28);
  /** 约 3 分钟满格，仅作等待感知，非真实进度 */
  const softProgress =
    elapsedSec >= 20 ? Math.min(92, 12 + (elapsedSec / 180) * 80) : 0;

  return (
    <div className={cn('flex min-w-0 items-start gap-2 text-sm', className)}>
      <Loader2 className="mt-0.5 h-3.5 w-3.5 shrink-0 animate-spin text-muted-foreground" />
      <div className="min-w-0 flex-1 space-y-1">
        <div className="flex flex-wrap items-baseline gap-x-2 gap-y-0.5">
          <span className="font-medium text-foreground/80">{label}</span>
          {typeof stepCount === 'number' && stepCount > 0 ? (
            <span className="tabular-nums text-muted-foreground">
              {stepCount} 步
            </span>
          ) : null}
          {elapsedSec >= 5 ? (
            <span className="tabular-nums text-muted-foreground/70">
              {elapsedSec < 60
                ? `${elapsedSec}s`
                : `${Math.floor(elapsedSec / 60)}m${elapsedSec % 60}s`}
            </span>
          ) : null}
        </div>
        {showStepLine ? (
          <p className="truncate text-sm leading-snug text-muted-foreground">
            当前 · {stepPreview}
          </p>
        ) : null}
        {stageHint ? (
          <p className="text-sm leading-snug text-muted-foreground/70">
            {stageHint}
          </p>
        ) : null}
        {softProgress > 0 ? (
          <div
            className="h-0.5 w-full max-w-[14rem] overflow-hidden rounded-full bg-muted"
            aria-hidden
          >
            <div
              className="h-full rounded-full bg-primary/35 transition-[width] duration-1000 ease-linear"
              style={{ width: `${softProgress}%` }}
            />
          </div>
        ) : null}
      </div>
    </div>
  );
}
