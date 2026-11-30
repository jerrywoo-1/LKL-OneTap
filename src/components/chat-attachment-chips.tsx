'use client';

import {
  FileSpreadsheet,
  FileText,
  FileType2,
  ImageIcon,
  X,
} from 'lucide-react';
import type { ChatAttachment } from '@/lib/chat-attachments';
import { cn } from '@/lib/utils';

type ChatAttachmentChipsProps = {
  attachments: ChatAttachment[];
  onRemove?: (index: number) => void;
  className?: string;
  /** 兼容旧调用，展示统一为正文行，不再区分缩略图尺寸 */
  size?: 'sm' | 'md' | 'lg';
  /** 会话气泡内：随正文色；输入区：中性色 */
  tone?: 'default' | 'bubble';
};

function extOf(name: string): string {
  const m = String(name || '')
    .trim()
    .toLowerCase()
    .match(/\.([a-z0-9]+)$/);
  return m?.[1] || '';
}

function isImageAtt(att: ChatAttachment): boolean {
  return (
    att.kind === 'image' ||
    att.dataUrl.startsWith('data:image/') ||
    String(att.mime || '').startsWith('image/')
  );
}

function FormatIcon({
  att,
  className,
}: {
  att: ChatAttachment;
  className?: string;
}) {
  const ext = extOf(att.name);
  const mime = String(att.mime || '').toLowerCase();
  if (isImageAtt(att) || ['png', 'jpg', 'jpeg', 'webp', 'gif', 'bmp'].includes(ext)) {
    return <ImageIcon className={className} aria-hidden />;
  }
  if (
    ext === 'xlsx' ||
    ext === 'csv' ||
    ext === 'tsv' ||
    mime.includes('spreadsheet') ||
    mime.includes('csv')
  ) {
    return <FileSpreadsheet className={className} aria-hidden />;
  }
  if (ext === 'pdf' || mime.includes('pdf')) {
    return <FileType2 className={className} aria-hidden />;
  }
  return <FileText className={className} aria-hidden />;
}

function displayNameParts(name: string): { base: string; suffix: string } {
  const raw = String(name || '').trim() || 'file';
  const idx = raw.lastIndexOf('.');
  if (idx <= 0 || idx === raw.length - 1) {
    return { base: raw, suffix: '' };
  }
  return {
    base: raw.slice(0, idx),
    suffix: raw.slice(idx).toLowerCase(),
  };
}

export function ChatAttachmentChips({
  attachments,
  onRemove,
  className,
  tone = 'default',
}: ChatAttachmentChipsProps) {
  if (!attachments.length) return null;

  return (
    <div className={cn('flex flex-col gap-1', className)}>
      {attachments.map((att, idx) => {
        const { base, suffix } = displayNameParts(att.name);
        return (
          <div
            key={`${att.name}-${idx}`}
            className={cn(
              'group inline-flex max-w-full items-center gap-1.5 text-sm leading-snug',
              tone === 'bubble' ? 'text-inherit' : 'text-foreground'
            )}
            title={att.name}
          >
            <FormatIcon
              att={att}
              className="h-3.5 w-3.5 shrink-0 text-muted-foreground"
            />
            <span className="min-w-0 truncate font-medium">{base}</span>
            {suffix ? (
              <span className="shrink-0 text-muted-foreground">{suffix}</span>
            ) : null}
            {onRemove ? (
              <button
                type="button"
                onClick={() => onRemove(idx)}
                className="ml-0.5 inline-flex h-4 w-4 shrink-0 items-center justify-center rounded-full text-muted-foreground opacity-70 hover:bg-muted hover:text-foreground hover:opacity-100"
                aria-label={`移除 ${att.name}`}
              >
                <X className="h-3 w-3" />
              </button>
            ) : null}
          </div>
        );
      })}
    </div>
  );
}
