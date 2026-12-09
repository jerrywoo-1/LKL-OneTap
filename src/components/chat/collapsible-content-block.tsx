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
        'my-4 w-full min-w-0 overflow-hidden rounded-xl border border-border/40 bg-background',
        className
      )}
    >
      <button
        type="button"
        className="flex w-full items-center gap-2 px-3 py-2 text-left text-[12px] text-muted-foreground hover:bg-muted/30 hover:text-foreground/80"
        onClick={() => setOpen((v) => !v)}
        aria-expanded={open}
      >
        {open ? (
          <ChevronDown className="h-3.5 w-3.5 shrink-0 opacity-70" />
        ) : (
          <ChevronRight className="h-3.5 w-3.5 shrink-0 opacity-70" />
        )}
        <span className="min-w-0 flex-1 truncate font-medium">
          {summary}
        </span>
        <span className="shrink-0 text-xs opacity-70">
          {open ? '收起' : '展开'}
        </span>
      </button>
      {!open && preview ? (
        <div className="border-t border-border/30 px-3 pb-3 pt-2">
          {preview}
        </div>
      ) : null}
      {open ? (
        <div className="border-t border-border/30 px-3 py-3">{children}</div>
      ) : null}
    </div>
  );
}
