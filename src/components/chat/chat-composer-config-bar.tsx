'use client';

import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from '@/components/ui/popover';
import { ChatAgentPicker } from '@/components/chat-agent-picker';
import { ChatModelPicker, type ChatModelOption } from '@/components/chat-model-picker';
import { ChatMemoryModeSwitch } from '@/components/chat-memory-mode-switch';
import { AgentAvatar } from '@/components/chat/agent-avatar';
import type { AiAgentOption } from '@/lib/chat-session-client';
import { cn } from '@/lib/utils';
import { Bot, Brain, ChevronDown, Cpu, Settings2 } from 'lucide-react';
import { useState, type ReactNode } from 'react';

/** 对话主栏与操作区共用宽度 */
export const CHAT_MAIN_COLUMN_CLASS =
  'mx-auto box-border w-full min-w-0 max-w-3xl px-4';

type ChatComposerConfigBarProps = {
  agentOptions: AiAgentOption[];
  boundAgentCode: string | null;
  agentLocked: boolean;
  canSwitchAgent: boolean;
  onAgentChange?: (code: string) => void;
  agentSupportsModelSwitch: boolean;
  chatModelOptions: ChatModelOption[];
  selectedModelId: string | null;
  onModelChange?: (id: string) => void;
  agentSupportsMemory: boolean;
  memoryModeEnabled: boolean;
  onMemoryChange: (checked: boolean) => void;
  configDisabled?: boolean;
  className?: string;
  /** bar：上方摘要行；toolbar：输入框底栏紧凑入口 */
  variant?: 'bar' | 'toolbar';
};

function ConfigChip({
  icon: Icon,
  label,
  value,
  disabled,
  onClick,
}: {
  icon: typeof Bot;
  label: string;
  value: ReactNode;
  disabled?: boolean;
  onClick?: () => void;
}) {
  const Comp = onClick ? 'button' : 'span';
  return (
    <Comp
      type={onClick ? 'button' : undefined}
      disabled={onClick ? disabled : undefined}
      onClick={onClick}
      className={cn(
        'inline-flex max-w-full min-w-0 items-center gap-1 rounded-full border border-border/80 bg-muted/30 px-2 py-0.5 text-xs text-foreground',
        onClick && !disabled && 'hover:bg-muted/60 hover:border-border',
        disabled && 'opacity-70',
        onClick && disabled && 'cursor-default'
      )}
    >
      <Icon className="h-3 w-3 shrink-0 text-muted-foreground" aria-hidden />
      <span className="shrink-0 text-muted-foreground">{label}</span>
      <span className="min-w-0 truncate font-medium">{value}</span>
      {!disabled ? (
        <ChevronDown className="h-3 w-3 shrink-0 text-muted-foreground/70" aria-hidden />
      ) : null}
    </Comp>
  );
}

/** 会话级配置：Agent / 模型 / 记忆（Skill 在输入框旁单独选择） */
export function ChatComposerConfigBar({
  agentOptions,
  boundAgentCode,
  agentLocked,
  canSwitchAgent,
  onAgentChange,
  agentSupportsModelSwitch,
  chatModelOptions,
  selectedModelId,
  onModelChange,
  agentSupportsMemory,
  memoryModeEnabled,
  onMemoryChange,
  configDisabled = false,
  className,
  variant = 'bar',
}: ChatComposerConfigBarProps) {
  const selectedAgent = agentOptions.find((o) => o.channel_code === boundAgentCode);
  const selectedModel =
    chatModelOptions.find((o) => o.id === selectedModelId) || chatModelOptions[0];
  const agentLabel = selectedAgent?.channel_name || 'Agent';
  const modelLabel = selectedModel?.name || '模型';
  const memoryLabel = memoryModeEnabled ? '开' : '关';
  const [configOpen, setConfigOpen] = useState(false);
  const openConfig = () => {
    if (!configDisabled) setConfigOpen(true);
  };

  const popover = (
    <Popover open={configOpen} onOpenChange={setConfigOpen}>
      <PopoverTrigger asChild>
        {variant === 'toolbar' ? (
          <Button
            type="button"
            variant="ghost"
            size="sm"
            disabled={configDisabled}
            className="h-8 gap-1 rounded-full px-2.5 text-xs text-muted-foreground hover:bg-muted hover:text-foreground"
            title="会话配置：Agent / 模型 / 记忆"
          >
            <Settings2 className="h-3.5 w-3.5" />
            <span className="max-w-[6rem] truncate">{agentLabel}</span>
            <ChevronDown className="h-3 w-3 opacity-60" />
          </Button>
        ) : (
          <Button
            type="button"
            variant="ghost"
            size="sm"
            disabled={configDisabled}
            className="h-7 gap-1 px-2 text-xs text-muted-foreground hover:text-foreground"
            onClick={() => setConfigOpen(true)}
          >
            <Settings2 className="h-3.5 w-3.5" />
            会话配置
          </Button>
        )}
      </PopoverTrigger>
      <PopoverContent
        align="end"
        className="w-[min(calc(100vw-2rem),22rem)] space-y-4 p-4"
      >
        <div className="space-y-1">
          <p className="text-sm font-medium">会话配置</p>
          <p className="text-xs text-muted-foreground">
            Agent、模型与记忆模式；Skill 请在输入框底部选择
          </p>
        </div>
        <div className="space-y-3">
          <ChatAgentPicker
            layout="form"
            options={agentOptions}
            value={boundAgentCode}
            onChange={
              agentLocked || !canSwitchAgent ? undefined : onAgentChange
            }
            locked={agentLocked || !canSwitchAgent}
          />
          {agentSupportsModelSwitch ? (
            <ChatModelPicker
              layout="form"
              options={chatModelOptions}
              value={selectedModelId}
              disabled={configDisabled}
              onChange={onModelChange}
            />
          ) : null}
          {agentSupportsMemory ? (
            <ChatMemoryModeSwitch
              layout="form"
              checked={memoryModeEnabled}
              onCheckedChange={onMemoryChange}
              disabled={configDisabled}
            />
          ) : null}
        </div>
      </PopoverContent>
    </Popover>
  );

  if (variant === 'toolbar') {
    return <div className={cn('shrink-0', className)}>{popover}</div>;
  }

  return (
    <div className={cn('mb-3 flex min-w-0 flex-wrap items-center gap-2', className)}>
      {popover}

      <ConfigChip
        icon={Bot}
        label="Agent"
        value={
          <span className="inline-flex items-center gap-1">
            <AgentAvatar avatarUrl={selectedAgent?.avatar_url} size="xs" alt="" />
            {agentLabel}
          </span>
        }
        disabled={agentLocked || !canSwitchAgent}
        onClick={openConfig}
      />
      {agentSupportsModelSwitch ? (
        <ConfigChip icon={Cpu} label="模型" value={modelLabel} onClick={openConfig} />
      ) : null}
      {agentSupportsMemory ? (
        <button
          type="button"
          disabled={configDisabled}
          onClick={openConfig}
          className={cn(
            'inline-flex h-7 items-center gap-1 rounded-full border border-transparent px-0 text-xs',
            !configDisabled && 'hover:opacity-80'
          )}
        >
          <Badge
            variant="secondary"
            className="h-7 gap-1 rounded-full px-2 text-xs font-normal"
          >
            <Brain className="h-3 w-3 text-muted-foreground" aria-hidden />
            记忆 {memoryLabel}
          </Badge>
        </button>
      ) : null}
    </div>
  );
}
