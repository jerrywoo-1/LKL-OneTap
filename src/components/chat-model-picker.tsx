'use client';

import { Label } from '@/components/ui/label';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import { cn } from '@/lib/utils';
import { Cpu } from 'lucide-react';

export type ChatModelOption = {
  id: string;
  name: string;
  chat_model: string;
};

type ChatModelPickerProps = {
  options: ChatModelOption[];
  value: string | null;
  onChange?: (modelId: string) => void;
  disabled?: boolean;
  className?: string;
  /** inline：工具栏横排；form：弹层内表单行（标签左对齐） */
  layout?: 'inline' | 'form';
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
        disabled={disabled || !onChange || options.length <= 1}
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
            {selected ? selected.name : '选择模型'}
          </SelectValue>
        </SelectTrigger>
        <SelectContent position="popper" className="min-w-[var(--radix-select-trigger-width)] text-xs">
          {options.map((opt) => (
            <SelectItem key={opt.id} value={opt.id} className="text-xs">
              {opt.name}
              <span className="ml-1 text-muted-foreground font-mono">{opt.chat_model}</span>
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
    </div>
  );
}
