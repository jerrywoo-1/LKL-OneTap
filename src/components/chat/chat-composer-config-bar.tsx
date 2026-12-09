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
import {
  Bot,
  Brain,
  Check,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  Cpu,
  Settings2,
} from 'lucide-react';
import { useEffect, useState, type ReactNode } from 'react';

/** 对话主栏与输入区共用宽度：随屏宽拉伸，左右留安全边距 */
export const CHAT_MAIN_COLUMN_CLASS =
  'mx-auto box-border w-full min-w-0 max-w-4xl px-5 sm:px-8 lg:px-10';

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
  /** bar：上方摘要行；toolbar：输入框底栏专家芯片 */
  variant?: 'bar' | 'toolbar';
};

function formatAgentOptionLabel(opt: AiAgentOption): string {
  return opt.is_default ? `${opt.channel_name} · 默认` : opt.channel_name;
}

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

/** 会话级配置：toolbar 专家列表 + 记忆二级；模型在发送钮左侧 */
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
  const agentLabel = selectedAgent?.channel_name || '场景专家';
  const modelLabel = selectedModel?.name || '模型';
  const memoryLabel = memoryModeEnabled ? '开' : '关';
  const [open, setOpen] = useState(false);
  const [panel, setPanel] = useState<'list' | 'config'>('list');
  const agentSwitchable = !agentLocked && canSwitchAgent && Boolean(onAgentChange);
  /** toolbar：模型已挪到发送按钮左侧，二级只留记忆 */
  const hasToolbarMemory = agentSupportsMemory;
  const hasSecondaryConfig = agentSupportsModelSwitch || agentSupportsMemory;

  useEffect(() => {
    if (!open) setPanel('list');
  }, [open]);

  const openConfig = () => {
    if (configDisabled) return;
    setPanel('list');
    setOpen(true);
  };

  const selectAgent = (code: string) => {
    if (!agentSwitchable || code === boundAgentCode) {
      setOpen(false);
      return;
    }
    onAgentChange?.(code);
    setOpen(false);
  };

  const toolbarPopover = (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <Button
          type="button"
          variant="ghost"
          size="sm"
          disabled={configDisabled}
          className="h-8 max-w-[min(42vw,11rem)] gap-1.5 rounded-full border border-border/70 bg-background px-2 py-0 text-xs text-foreground shadow-none hover:bg-muted/60"
          title={
            agentSwitchable ? '选择场景专家' : '查看场景专家（本会话不可切换）'
          }
        >
          <AgentAvatar
            avatarUrl={selectedAgent?.avatar_url}
            size="xs"
            alt=""
          />
          <span className="min-w-0 truncate font-medium">{agentLabel}</span>
          <ChevronDown className="h-3 w-3 shrink-0 opacity-60" />
        </Button>
      </PopoverTrigger>
      <PopoverContent
        align="start"
        className="w-[min(calc(100vw-2rem),18rem)] p-0"
      >
        {panel === 'list' ? (
          <div className="py-1">
            <p className="px-3 pb-1 pt-2 text-[10px] font-medium uppercase tracking-wide text-muted-foreground">
              场景专家
            </p>
            {agentOptions.length === 0 ? (
              <p className="px-3 py-2 text-xs text-muted-foreground">
                当前账号暂无可用专家
              </p>
            ) : (
              <ul className="max-h-64 overflow-y-auto py-0.5">
                {agentOptions.map((opt) => {
                  const selected = opt.channel_code === boundAgentCode;
                  return (
                    <li key={opt.channel_code}>
                      <button
                        type="button"
                        disabled={!agentSwitchable && !selected}
                        onClick={() => selectAgent(opt.channel_code)}
                        className={cn(
                          'flex w-full items-center gap-2 px-3 py-2 text-left text-xs',
                          selected
                            ? 'bg-muted/70 font-medium text-foreground'
                            : 'text-foreground hover:bg-muted/50',
                          !agentSwitchable && !selected && 'opacity-50'
                        )}
                      >
                        <AgentAvatar
                          avatarUrl={opt.avatar_url}
                          size="xs"
                          alt=""
                        />
                        <span className="min-w-0 flex-1 truncate">
                          {formatAgentOptionLabel(opt)}
                        </span>
                        {selected ? (
                          <Check className="h-3.5 w-3.5 shrink-0 text-primary" />
                        ) : null}
                      </button>
                    </li>
                  );
                })}
              </ul>
            )}
            {!agentSwitchable ? (
              <p className="border-t border-border/60 px-3 py-2 text-[11px] text-muted-foreground">
                本会话已绑定专家，不可切换
              </p>
            ) : null}
            {hasToolbarMemory ? (
              <div className="border-t border-border/60 p-1">
                <button
                  type="button"
                  onClick={() => setPanel('config')}
                  className="flex w-full items-center gap-2 rounded-md px-2 py-2 text-left text-xs text-muted-foreground hover:bg-muted/60 hover:text-foreground"
                >
                  <Settings2 className="h-3.5 w-3.5 shrink-0" />
                  <span className="min-w-0 flex-1">记忆</span>
                  <span className="shrink-0 text-[11px] tabular-nums opacity-80">
                    {memoryLabel}
                  </span>
                  <ChevronRight className="h-3.5 w-3.5 shrink-0 opacity-70" />
                </button>
              </div>
            ) : null}
          </div>
        ) : (
          <div className="space-y-3 p-3">
            <button
              type="button"
              onClick={() => setPanel('list')}
              className="inline-flex items-center gap-1 text-xs text-muted-foreground hover:text-foreground"
            >
              <ChevronLeft className="h-3.5 w-3.5" />
              返回专家列表
            </button>
            <div className="space-y-1">
              <p className="text-sm font-medium">记忆</p>
              <p className="text-xs text-muted-foreground">
                是否在本场会话携带历史上下文。
              </p>
            </div>
            <ChatMemoryModeSwitch
              layout="form"
              checked={memoryModeEnabled}
              onCheckedChange={onMemoryChange}
              disabled={configDisabled}
            />
          </div>
        )}
      </PopoverContent>
    </Popover>
  );

  if (variant === 'toolbar') {
    return <div className={cn('shrink-0', className)}>{toolbarPopover}</div>;
  }

  return (
    <div className={cn('mb-3 flex min-w-0 flex-wrap items-center gap-2', className)}>
      <Popover open={open} onOpenChange={setOpen}>
        <PopoverTrigger asChild>
          <Button
            type="button"
            variant="ghost"
            size="sm"
            disabled={configDisabled}
            className="h-7 gap-1 px-2 text-xs text-muted-foreground hover:text-foreground"
          >
            <Settings2 className="h-3.5 w-3.5" />
            会话配置
          </Button>
        </PopoverTrigger>
        <PopoverContent
          align="end"
          className="w-[min(calc(100vw-2rem),22rem)] space-y-4 p-4"
        >
          <div className="space-y-1">
            <p className="text-sm font-medium">会话配置</p>
            <p className="text-xs text-muted-foreground">
              专家、模型与记忆；技能在输入框底部选择。
            </p>
          </div>
          <div className="space-y-3">
            <ChatAgentPicker
              layout="form"
              options={agentOptions}
              value={boundAgentCode}
              onChange={agentSwitchable ? onAgentChange : undefined}
              locked={!agentSwitchable}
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

      <ConfigChip
        icon={Bot}
        label="专家"
        value={
          <span className="inline-flex items-center gap-1">
            <AgentAvatar avatarUrl={selectedAgent?.avatar_url} size="xs" alt="" />
            {agentLabel}
          </span>
        }
        disabled={!agentSwitchable}
        onClick={openConfig}
      />
      {agentSupportsModelSwitch ? (
        <ConfigChip
          icon={Cpu}
          label="模型"
          value={modelLabel}
          onClick={() => {
            if (configDisabled) return;
            setPanel('config');
            setOpen(true);
          }}
        />
      ) : null}
      {agentSupportsMemory ? (
        <button
          type="button"
          disabled={configDisabled}
          onClick={() => {
            if (configDisabled) return;
            setPanel('config');
            setOpen(true);
          }}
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
