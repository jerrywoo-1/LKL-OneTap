'use client';

import {
  ArrowUpRight,
  BookOpen,
  ExternalLink,
  FileCode2,
  FileSpreadsheet,
  FileText,
  Globe,
  LayoutTemplate,
  type LucideIcon,
} from 'lucide-react';
import type { ChatPreviewCardModel, ChatPreviewCardVariant } from '@/lib/chat-preview-card-meta';
import { cn } from '@/lib/utils';

const VARIANT_ICON: Record<ChatPreviewCardVariant, LucideIcon> = {
  'skill-package': LayoutTemplate,
  'lakala-doc': BookOpen,
  pdf: FileText,
  markdown: FileCode2,
  'markdown-inline': FileCode2,
  link: Globe,
  spreadsheet: FileSpreadsheet,
  unsupported: FileText,
  external: ExternalLink,
};

type ChatPreviewLinkCardProps = {
  model: ChatPreviewCardModel;
  onOpen: (model: ChatPreviewCardModel) => void;
  className?: string;
};

export function ChatPreviewLinkCard({
  model,
  onOpen,
  className,
}: ChatPreviewLinkCardProps) {
  const Icon = VARIANT_ICON[model.variant] || Globe;

  return (
    <button
      type="button"
      title={model.subtitle}
      onClick={(e) => {
        e.preventDefault();
        e.stopPropagation();
        onOpen(model);
      }}
      className={cn(
        'group my-1 inline-flex max-w-full items-center gap-2 rounded-lg border border-border/80 bg-card px-2.5 py-1.5 text-left text-foreground shadow-sm transition-colors',
        'hover:border-primary/35 hover:bg-accent/40',
        'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring',
        className
      )}
    >
      <Icon className="h-3.5 w-3.5 shrink-0 text-primary" />
      <span className="max-w-[16rem] truncate text-sm font-medium text-foreground group-hover:text-primary">
        {model.title}
      </span>
      <ArrowUpRight className="h-3.5 w-3.5 shrink-0 text-muted-foreground opacity-70 group-hover:opacity-100" />
    </button>
  );
}
