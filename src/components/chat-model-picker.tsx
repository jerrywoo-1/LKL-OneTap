'use client';

import { Label } from '@/components/ui/label';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import { ModelLogo } from '@/components/chat/model-logo';
import { cn } from '@/lib/utils';
import { Cpu } from 'lucide-react';

export type ChatModelOption = {
  id: string;
  name: string;
  chat_model: string;
  vendor?: string;
  logo_url?: string;
};

type ChatModelPickerProps = {
  options: ChatModelOption[];
  value: string | null;
  onChange?: (modelId: string) => void;
  disabled?: boolean;
  className?: string;
  /** inline：工具栏横排；chip：发送按钮旁紧凑芯片；form：弹层内表单行 */
  layout?: 'inline' | 'chip' | 'form';
};

export function ChatModelPicker({
  options,
  value,
  onChange,
  disabled = false,
  className,
  layout = 'inline',
}: ChatModelPickerProps) {
  if (!options.length) return null;

  const selected = options.find((o) => o.id === value) || options[0];
  const selectValue = selected?.id || options[0].id;
  const isForm = layout === 'form';
  const isChip = layout === 'chip';
  const selectDisabled = disabled || !onChange || options.length <= 1;

  if (isChip) {
    return (
      <div className={cn('shrink-0', className)}>
        <Select
          value={selectValue}
          disabled={selectDisabled}
          onValueChange={(v) => onChange?.(v)}
        >
          <SelectTrigger
            size="sm"
            className={cn(
              'h-8 max-w-[min(36vw,9.5rem)] gap-1 rounded-full border border-border/70 bg-background px-2.5 text-xs shadow-none',
              "hover:bg-muted/60 focus:ring-0 [&_svg:not([class*='size-'])]:!size-3"
            )}
            title={
              selected ? `${selected.name}（${selected.chat_model}）` : '选择模型'
            }
          >
            {selected ? (
              <ModelLogo
                vendor={selected.vendor}
                logoUrl={selected.logo_url}
                size="xs"
                alt={selected.name}
              />
            ) : (
              <Cpu className="h-3.5 w-3.5 shrink-0 text-muted-foreground" />
            )}
            <SelectValue placeholder="模型">
              <span className="min-w-0 truncate">
                {selected ? selected.name : '模型'}
              </span>
            </SelectValue>
          </SelectTrigger>
          <SelectContent
            position="popper"
            align="end"
            className="min-w-[12rem] text-xs"
          >
            {options.map((opt) => (
              <SelectItem key={opt.id} value={opt.id} className="text-xs">
                <span className="inline-flex min-w-0 items-center gap-1.5">
                  <ModelLogo
                    vendor={opt.vendor}
                    logoUrl={opt.logo_url}
                    size="xs"
                    alt={opt.name}
                  />
                  <span className="truncate">{opt.name}</span>
                  <span className="font-mono text-muted-foreground">
                    {opt.chat_model}
                  </span>
                </span>
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </div>
    );
  }

  return (
    <div
      className={cn(
        'flex min-w-0 items-center gap-2 sm:gap-3',
        isForm ? 'w-full' : 'flex-nowrap border-l border-border/80 pl-1 sm:pl-2',
        className
      )}
    >
      <Label
        className={cn(
          'mb-0 flex shrink-0 items-center gap-1.5 whitespace-nowrap text-xs text-muted-foreground',
          isForm && 'w-14'
        )}
      >
        <Cpu className="h-3.5 w-3.5 shrink-0" />
        模型
      </Label>
      <Select
        value={selectValue}
        disabled={selectDisabled}
        onValueChange={(v) => onChange?.(v)}
      >
        <SelectTrigger
          size="sm"
          className={cn(
            '!h-[22px] !min-h-[22px] px-2 py-0 text-xs [&_svg:not([class*=\'size-\'])]:!size-3 [&_[data-slot=select-value]]:whitespace-nowrap',
            isForm
              ? 'min-w-0 flex-1 max-w-none'
              : 'w-fit max-w-[min(100%,14rem)] shrink-0'
          )}
          title={selected ? `${selected.name}（${selected.chat_model}）` : undefined}
        >
          <SelectValue placeholder="选择模型">
            {selected ? (
              <span className="inline-flex min-w-0 items-center gap-1">
                <ModelLogo
                  vendor={selected.vendor}
                  logoUrl={selected.logo_url}
                  size="xs"
                  alt={selected.name}
                />
                <span className="truncate">{selected.name}</span>
              </span>
            ) : (
              '选择模型'
            )}
          </SelectValue>
        </SelectTrigger>
        <SelectContent
          position="popper"
          className="min-w-[var(--radix-select-trigger-width)] text-xs"
        >
          {options.map((opt) => (
            <SelectItem key={opt.id} value={opt.id} className="text-xs">
              <span className="inline-flex min-w-0 items-center gap-1.5">
                <ModelLogo
                  vendor={opt.vendor}
                  logoUrl={opt.logo_url}
                  size="xs"
                  alt={opt.name}
                />
                <span className="truncate">{opt.name}</span>
                <span className="font-mono text-muted-foreground">
                  {opt.chat_model}
                </span>
              </span>
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
    </div>
  );
}
