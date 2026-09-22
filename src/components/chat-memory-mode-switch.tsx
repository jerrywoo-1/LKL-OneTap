'use client';

import { Label } from '@/components/ui/label';
import { Switch } from '@/components/ui/switch';
import { cn } from '@/lib/utils';
import { Brain } from 'lucide-react';

type ChatMemoryModeSwitchProps = {
  checked: boolean;
  onCheckedChange: (checked: boolean) => void;
  disabled?: boolean;
  className?: string;
  /** inline：工具栏横排；form：弹层内表单行（标签左对齐） */
  layout?: 'inline' | 'form';
};

/** 扣子 / OxAgent：开启后本对话历史参与回答（扣子 conversation_id；OxAgent 多轮指代与 history） */
export function ChatMemoryModeSwitch({
  checked,
  onCheckedChange,
  disabled = false,
  className,
  layout = 'inline',
}: ChatMemoryModeSwitchProps) {
  const isForm = layout === 'form';

  return (
    <div
      className={cn(
        'flex min-w-0 items-center gap-2 sm:gap-3',
        isForm
          ? 'w-full'
          : 'shrink-0 border-l border-border/80 pl-1 sm:pl-2',
        className
      )}
      role="group"
      aria-label="记忆"
    >
      <Label
        htmlFor="chat-memory-mode"
        className={cn(
          'mb-0 flex shrink-0 cursor-pointer items-center gap-1.5 whitespace-nowrap text-xs text-muted-foreground',
          isForm && 'w-14',
          disabled && 'cursor-not-allowed opacity-60'
        )}
      >
        <Brain className="h-3.5 w-3.5 shrink-0 opacity-80" />
        记忆
      </Label>
      <Switch
        id="chat-memory-mode"
        checked={checked}
        onCheckedChange={onCheckedChange}
        disabled={disabled}
        className="scale-90"
        title={
          checked
            ? '参考本对话历史回答（多轮追问、指代消解）'
            : '不引用本对话历史，每轮独立回答'
        }
      />
    </div>
  );
}
