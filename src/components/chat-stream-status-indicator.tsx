'use client';

import { useEffect, useState } from 'react';
import { Loader2 } from 'lucide-react';
import {
  formatStreamStatusText,
  type CozeStreamStatus,
} from '@/lib/coze-stream-status';

interface ChatStreamStatusIndicatorProps {
  status?: CozeStreamStatus | null;
  startedAt: number;
  className?: string;
}

export function ChatStreamStatusIndicator({
  status,
  startedAt,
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

  return (
    <div className={className ?? 'flex items-center gap-2'}>
      <Loader2 className="h-4 w-4 shrink-0 animate-spin text-muted-foreground" />
      <span className="text-sm text-muted-foreground">{label}</span>
    </div>
  );
}
