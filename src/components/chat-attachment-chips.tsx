'use client';

import type { ChatAttachment } from '@/lib/chat-attachments';
import { cn } from '@/lib/utils';

type ChatAttachmentChipsProps = {
  attachments: ChatAttachment[];
  onRemove?: (index: number) => void;
  className?: string;
  size?: 'sm' | 'md' | 'lg';
};

export function ChatAttachmentChips({
  attachments,
  onRemove,
  className,
  size = 'md',
}: ChatAttachmentChipsProps) {
  if (!attachments.length) return null;

  const thumbClass =
    size === 'sm' ? 'w-12 h-12' : size === 'lg' ? 'max-h-[150px] max-w-[200px] w-auto h-auto' : 'w-16 h-16';

  return (
    <div className={cn('flex flex-wrap gap-2', className)}>
      {attachments.map((att, idx) => (
        <div key={`${att.name}-${idx}`} className="relative group">
          <img
            src={att.dataUrl}
            alt={att.name}
            className={cn(thumbClass, 'rounded-lg border object-cover')}
          />
          {onRemove && (
            <button
              type="button"
              onClick={() => onRemove(idx)}
              className="absolute -top-1.5 -right-1.5 w-5 h-5 bg-destructive text-destructive-foreground rounded-full flex items-center justify-center text-xs opacity-0 group-hover:opacity-100 transition-opacity"
              aria-label="移除图片"
            >
              ×
            </button>
          )}
        </div>
      ))}
    </div>
  );
}
