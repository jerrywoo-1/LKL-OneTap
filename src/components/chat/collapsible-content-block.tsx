'use client';

import { useState } from 'react';
import { ChevronDown, ChevronRight } from 'lucide-react';
import { cn } from '@/lib/utils';

type CollapsibleContentBlockProps = {
  /** 摘要条标题，如「参数表 · 28 行」 */
  summary: string;
  /** 是否默认展开（流式中建议 true） */
  defaultOpen?: boolean;
  /** 收起时展示的预览（可选） */
  preview?: React.ReactNode;
  children: React.ReactNode;
  className?: string;
};

/**
 * 聊天长内容折叠：摘要条 + 可选预览 + 展开全文
 */
export function CollapsibleContentBlock({
  summary,
  defaultOpen = false,
  preview,
  children,
  className,
}: CollapsibleContentBlockProps) {
  const [open, setOpen] = useState(defaultOpen);

  return (
    <div
      className={cn(
        'my-3 w-full min-w-0 overflow-hidden rounded-lg border border-border/60 bg-muted/20',
        className
      )}
    >
      <button
        type="button"
        className="flex w-full items-center gap-2 px-3 py-2 text-left text-sm hover:bg-muted/40"
        onClick={() => setOpen((v) => !v)}
        aria-expanded={open}
      >
        {open ? (
          <ChevronDown className="h-4 w-4 shrink-0 text-muted-foreground" />
        ) : (
          <ChevronRight className="h-4 w-4 shrink-0 text-muted-foreground" />
        )}
        <span className="min-w-0 flex-1 truncate font-medium text-foreground/90">
          {summary}
        </span>
        <span className="shrink-0 text-xs text-muted-foreground">
          {open ? '收起' : '展开'}
        </span>
      </button>
      {!open && preview ? (
        <div className="border-t border-border/40 px-2 pb-2 pt-1 opacity-90">
          {preview}
        </div>
      ) : null}
      {open ? (
        <div className="border-t border-border/40 px-2 py-2">{children}</div>
      ) : null}
    </div>
  );
}
