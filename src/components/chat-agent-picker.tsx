'use client';

import { Badge } from '@/components/ui/badge';
import { Label } from '@/components/ui/label';
import {
  Select,
  SelectContent,
  SelectGroup,
  SelectItem,
  SelectLabel,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import { AgentAvatar } from '@/components/chat/agent-avatar';
import type { AiAgentOption } from '@/lib/chat-session-client';
import { cn } from '@/lib/utils';
import { Bot } from 'lucide-react';

type ChatAgentPickerProps = {
  options: AiAgentOption[];
  value: string | null;
  onChange?: (channelCode: string) => void;
  locked?: boolean;
  lockedName?: string;
  className?: string;
  /** inline：工具栏横排；form：弹层内表单行（标签左对齐） */
  layout?: 'inline' | 'form';
};

function formatAgentOptionLabel(opt: AiAgentOption): string {
  return opt.is_default ? `${opt.channel_name} · 默认` : opt.channel_name;
}

function isOxProvider(provider: string | undefined): boolean {
  return provider === 'openai_rag' || provider === 'ox_open';
}

function AgentOptionRow({ opt }: { opt: AiAgentOption }) {
  return (
    <span className="inline-flex items-center gap-1.5">
      <AgentAvatar avatarUrl={opt.avatar_url} size="xs" alt="" />
      {formatAgentOptionLabel(opt)}
    </span>
  );
}

export function ChatAgentPicker({
  options,
  value,
  onChange,
  locked = false,
  lockedName,
  className,
  layout = 'inline',
}: ChatAgentPickerProps) {
  const selected = options.find((o) => o.channel_code === value);
  const displayName = lockedName || selected?.channel_name || '默认 Agent';
  const oxOptions = options.filter((o) => isOxProvider(o.provider));
  const externalOptions = options.filter((o) => !isOxProvider(o.provider));
  const useGroups = oxOptions.length > 0 && externalOptions.length > 0;
  const isForm = layout === 'form';
  const labelClass = cn(
    'mb-0 flex shrink-0 items-center gap-1.5 whitespace-nowrap text-xs text-muted-foreground',
    isForm && 'w-14'
  );

  if (locked) {
    const lockedLabel = selected
      ? formatAgentOptionLabel(selected)
      : displayName;
    return (
      <div
        className={cn(
          isForm && 'flex w-full items-center gap-2 sm:gap-3',
          className
        )}
      >
        {isForm ? (
          <span className={labelClass}>
            <Bot className="h-3.5 w-3.5 shrink-0" />
            Agent
          </span>
        ) : null}
        <div className="flex min-w-0 flex-1 items-center gap-2 overflow-hidden text-xs text-muted-foreground">
          {!isForm ? (
            <>
              <Bot className="h-3.5 w-3.5 shrink-0" />
              <span className="shrink-0">Agent</span>
            </>
          ) : null}
          <AgentAvatar avatarUrl={selected?.avatar_url} size="xs" alt="" />
          <Badge
            variant="secondary"
            className="min-w-0 max-w-full truncate font-normal whitespace-nowrap"
            title="本对话已绑定，不可切换"
          >
            {lockedLabel}
          </Badge>
        </div>
      </div>
    );
  }

  if (options.length === 0) {
    return (
      <div
        className={cn(
          'flex min-w-0 items-center gap-2 sm:gap-3',
          isForm ? 'w-full' : 'flex-nowrap',
          className
        )}
      >
        <Label className={labelClass}>
          <Bot className="h-3.5 w-3.5 shrink-0" />
          Agent
        </Label>
        <span className="text-xs text-muted-foreground">当前账号暂无可用 Agent</span>
      </div>
    );
  }

  return (
    <div
      className={cn(
        'flex min-w-0 items-center gap-2 sm:gap-3',
        isForm ? 'w-full' : 'flex-nowrap',
        className
      )}
    >
      <Label className={labelClass}>
        <Bot className="h-3.5 w-3.5 shrink-0" />
        Agent
      </Label>
      <Select value={value || undefined} onValueChange={onChange}>
        <SelectTrigger
          size="sm"
          className={cn(
            '!h-[22px] !min-h-[22px] px-2 py-0 text-xs [&_svg:not([class*=\'size-\'])]:!size-3 [&_[data-slot=select-value]]:flex [&_[data-slot=select-value]]:items-center [&_[data-slot=select-value]]:gap-1.5 [&_[data-slot=select-value]]:whitespace-nowrap',
            isForm
              ? 'min-w-0 flex-1 max-w-none'
              : 'w-fit max-w-[min(100%,14rem)] shrink-0'
          )}
        >
          <SelectValue placeholder="选择 Agent">
            {selected ? (
              <span className="inline-flex items-center gap-1.5">
                <AgentAvatar avatarUrl={selected.avatar_url} size="xs" alt="" />
                {formatAgentOptionLabel(selected)}
              </span>
            ) : null}
          </SelectValue>
        </SelectTrigger>
        <SelectContent position="popper" className="min-w-[var(--radix-select-trigger-width)] text-xs">
          {useGroups ? (
            <>
              <SelectGroup>
                <SelectLabel className="text-[10px] text-muted-foreground">
                  外部渠道
                </SelectLabel>
                {externalOptions.map((opt) => (
                  <SelectItem
                    key={opt.channel_code}
                    value={opt.channel_code}
                    className="text-xs whitespace-nowrap"
                  >
                    <AgentOptionRow opt={opt} />
                  </SelectItem>
                ))}
              </SelectGroup>
              <SelectGroup>
                <SelectLabel className="text-[10px] text-muted-foreground">
                  Ox（本平台）
                </SelectLabel>
                {oxOptions.map((opt) => (
                  <SelectItem
                    key={opt.channel_code}
                    value={opt.channel_code}
                    className="text-xs whitespace-nowrap"
                  >
                    <AgentOptionRow opt={opt} />
                  </SelectItem>
                ))}
              </SelectGroup>
            </>
          ) : (
            options.map((opt) => (
              <SelectItem
                key={opt.channel_code}
                value={opt.channel_code}
                className="text-xs whitespace-nowrap"
              >
                <AgentOptionRow opt={opt} />
              </SelectItem>
            ))
          )}
        </SelectContent>
      </Select>
    </div>
  );
}
