'use client';

import { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertCircle,
  Brain,
  Cable,
  Check,
  ChevronDown,
  ChevronRight,
  Circle,
  ListTree,
  Package,
  Search,
  Wrench,
  type LucideIcon,
} from 'lucide-react';
import { toast } from 'sonner';
import { cn } from '@/lib/utils';
import type { RagTrace } from '@/lib/coze-stream-status';

const ANSWER_MODE_LABEL: Record<string, string> = {
  locked_polish: '事实锁定（参数/路径原文）',
  guide_summarize: '手册提炼（模型精简）',
  scenario_locked: '方案叙事 + 接口附录',
  llm: '模型综合作答',
  skill: '任务型 Skill 编排',
  skill_guidance: 'Skill 指引',
  skill_guidance_rag: 'Skill 指引 + 知识库',
  agent_only: '专家人设（未连知识库）',
};

const SOURCE_LABEL: Record<string, string> = {
  api_config: 'API档案',
  url: '链接',
  manual: '手工',
};

type StepKind =
  | 'thinking'
  | 'tool'
  | 'connect'
  | 'deliver'
  | 'error'
  | 'plan'
  | 'default';

const STEP_META: Record<
  StepKind,
  { Icon: LucideIcon; label: string; tone: string }
> = {
  thinking: {
    Icon: Brain,
    label: '深度思考',
    tone: 'text-muted-foreground',
  },
  tool: { Icon: Wrench, label: '执行', tone: 'text-foreground/80' },
  connect: { Icon: Cable, label: '连接', tone: 'text-foreground/80' },
  deliver: { Icon: Package, label: '产物', tone: 'text-foreground/85' },
  error: { Icon: AlertCircle, label: '异常', tone: 'text-destructive/90' },
  plan: { Icon: ListTree, label: '规划', tone: 'text-foreground/80' },
  default: { Icon: Circle, label: '步骤', tone: 'text-muted-foreground' },
};

function classifyStep(step: string): StepKind {
  if (/^模型思考/.test(step)) return 'thinking';
  if (/失败|错误|未通过|缺字段|门闩/.test(step)) return 'error';
  if (/连接|MCP|探测|鉴权|tools\/list/.test(step)) return 'connect';
  if (/交付|产物|filePublicUrl|报告|OSS|下载/.test(step)) return 'deliver';
  if (/规划|意图|Skill：|路由|编排/.test(step)) return 'plan';
  if (/工具|调用|query|申请|轮询|确认|执行：/.test(step)) return 'tool';
  return 'default';
}

function thinkingTitle(step: string): string {
  if (step.includes('意图')) return '深度思考 · 意图';
  if (step.includes('规划')) return '深度思考 · 规划';
  return '深度思考';
}

function thinkingBody(step: string): string {
  return step
    .replace(/^模型思考（[^）]+）：/, '')
    .replace(/^模型思考：/, '')
    .trim();
}

/** WorkBuddy 风格：45 → 45s；72 → 1m12s */
export function formatTraceDuration(sec: number | null | undefined): string {
  if (sec == null || !Number.isFinite(sec) || sec < 0) return '';
  const n = Math.max(0, Math.round(sec));
  if (n < 60) return `${n}s`;
  const m = Math.floor(n / 60);
  const s = n % 60;
  return s > 0 ? `${m}m${s}s` : `${m}m`;
}

interface RagTracePanelProps {
  trace: RagTrace;
  className?: string;
  /** 流式进行中时默认展开 */
  defaultOpen?: boolean;
  /**
   * 进行中：强制跟 defaultOpen 同步展开、高亮末步，并限制步骤区高度便于滚动看最新。
   */
  live?: boolean;
  /**
   * @deprecated 思考改为可折叠块对全员可见；保留参数以免调用方报错
   */
  showModelThinking?: boolean;
  /** 本轮耗时（秒）；完成后展示在标题旁 */
  durationSec?: number | null;
}

function ThinkingStep({
  step,
  defaultOpen,
  isLatest,
}: {
  step: string;
  defaultOpen: boolean;
  isLatest: boolean;
}) {
  const [open, setOpen] = useState(defaultOpen);
  useEffect(() => {
    if (defaultOpen) setOpen(true);
  }, [defaultOpen]);
  const { Icon } = STEP_META.thinking;
  const body = thinkingBody(step);

  return (
    <div
      className={cn(
        'rounded-md',
        isLatest && 'bg-foreground/[0.03] px-1.5 py-1'
      )}
    >
      <button
        type="button"
        className="flex w-full min-w-0 items-center gap-2 text-left text-sm text-muted-foreground hover:text-foreground/80"
        onClick={() => setOpen((v) => !v)}
      >
        {open ? (
          <ChevronDown className="h-3.5 w-3.5 shrink-0 opacity-70" />
        ) : (
          <ChevronRight className="h-3.5 w-3.5 shrink-0 opacity-70" />
        )}
        <Icon className="h-3.5 w-3.5 shrink-0 opacity-70" />
        <span className="min-w-0 flex-1 truncate font-medium">
          {thinkingTitle(step)}
        </span>
        {isLatest ? (
          <span className="shrink-0 font-medium text-primary">当前</span>
        ) : null}
      </button>
      {open ? (
        <div className="mt-1.5 max-h-40 overflow-y-auto overscroll-contain whitespace-pre-wrap break-words pl-7 text-sm leading-relaxed text-muted-foreground">
          {body || '（无内容）'}
        </div>
      ) : null}
    </div>
  );
}

export function RagTracePanel({
  trace,
  className,
  defaultOpen = false,
  live = false,
  durationSec,
  showModelThinking: _showModelThinking = false,
}: RagTracePanelProps) {
  const [open, setOpen] = useState(defaultOpen || live);
  const [copied, setCopied] = useState(false);
  const copyResetRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const stepsEndRef = useRef<HTMLDivElement | null>(null);
  const isTask =
    trace.kind === 'task' ||
    trace.answerMode === 'skill' ||
    (!trace.retrievalQuery &&
      !trace.citations?.length &&
      Boolean(trace.steps?.length) &&
      trace.answerMode === 'skill');

  /** 思考步骤也展示（可折叠），不再按角色隐藏 */
  const steps = useMemo(() => trace.steps || [], [trace.steps]);
  const resolvedDuration = durationSec ?? trace.durationSec ?? null;
  const durationLabel = formatTraceDuration(resolvedDuration);

  useEffect(() => {
    if (live) setOpen(true);
  }, [live]);

  useEffect(() => {
    if (!live || !open || steps.length === 0) return;
    stepsEndRef.current?.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
  }, [live, open, steps.length, steps[steps.length - 1]]);

  useEffect(() => {
    return () => {
      if (copyResetRef.current) clearTimeout(copyResetRef.current);
    };
  }, []);

  const copySteps = async () => {
    if (!steps.length) return;
    try {
      await navigator.clipboard.writeText(steps.join('\n'));
      setCopied(true);
      toast.success(isTask ? '已复制执行轨迹' : '已复制检索过程');
      if (copyResetRef.current) clearTimeout(copyResetRef.current);
      copyResetRef.current = setTimeout(() => setCopied(false), 2000);
    } catch {
      toast.error('复制失败，请检查剪贴板权限');
    }
  };

  const modeLabel = trace.answerMode
    ? ANSWER_MODE_LABEL[trace.answerMode] || trace.answerMode
    : null;
  const hasBody =
    Boolean(trace.retrievalQuery) ||
    Boolean(trace.citations?.length) ||
    Boolean(modeLabel) ||
    steps.length > 0;

  if (!hasBody) return null;

  const title = isTask ? '执行详情' : '检索过程';
  const HeaderIcon = isTask ? ListTree : Search;
  const connectors = trace.connectors || [];
  const toolsUsed = trace.toolsUsed || [];
  const summaryBits = [
    !live && durationLabel ? durationLabel : null,
    connectors.length ? connectors.join('+') : null,
    toolsUsed.length ? `${toolsUsed.length} 工具` : null,
    steps.length ? `${steps.length} 步` : null,
    !steps.length && trace.citations?.length
      ? `${trace.citations.length} 条命中`
      : null,
  ].filter(Boolean);

  return (
    <div
      className={cn(
        /* 过程态：同字号，靠字重/灰度分层；轻量底，弱于交付卡 */
        'mt-2 overflow-hidden rounded-lg border border-border/50 bg-muted/25 text-sm text-muted-foreground dark:bg-muted/20',
        live && 'border-primary/20 bg-primary/[0.04]',
        className
      )}
    >
      <div
        className={cn(
          'flex items-center gap-1 border-b border-transparent',
          open && 'border-border/40'
        )}
      >
        <button
          type="button"
          className="flex min-w-0 flex-1 items-center gap-1.5 px-2.5 py-2 text-left hover:bg-muted/35"
          onClick={() => setOpen((v) => !v)}
        >
          {open ? (
            <ChevronDown className="h-3.5 w-3.5 shrink-0" />
          ) : (
            <ChevronRight className="h-3.5 w-3.5 shrink-0" />
          )}
          <HeaderIcon className="h-3.5 w-3.5 shrink-0" />
          <span className="font-medium text-foreground/85">{title}</span>
          {!isTask && modeLabel ? (
            <span className="truncate text-muted-foreground">· {modeLabel}</span>
          ) : null}
          {live ? (
            <span className="shrink-0 font-medium text-primary">进行中</span>
          ) : durationLabel ? (
            <span className="shrink-0 font-medium text-foreground/70">
              已完成
            </span>
          ) : null}
          {summaryBits.length ? (
            <span className="ml-auto shrink-0 tabular-nums text-muted-foreground">
              {summaryBits.join(' · ')}
            </span>
          ) : null}
        </button>
        {steps.length > 0 ? (
          <button
            type="button"
            className={cn(
              'mr-1.5 inline-flex shrink-0 items-center gap-0.5 rounded border px-1.5 py-0.5 text-sm transition-colors',
              copied
                ? 'border-emerald-500/40 bg-emerald-500/10 font-medium text-emerald-700 dark:text-emerald-400'
                : 'border-border/70 text-muted-foreground hover:bg-muted/60'
            )}
            title={isTask ? '复制执行轨迹，便于排障' : '复制检索过程，便于排障'}
            onClick={(e) => {
              e.stopPropagation();
              void copySteps();
            }}
          >
            {copied ? (
              <>
                <Check className="h-3.5 w-3.5" />
                已复制
              </>
            ) : (
              '复制'
            )}
          </button>
        ) : null}
      </div>

      {open ? (
        <div className="space-y-2 px-2.5 py-2">
          {connectors.length || toolsUsed.length ? (
            <div className="space-y-1 text-sm">
              {connectors.length ? (
                <p>
                  <span className="font-medium text-foreground/75">连接器</span>
                  <span className="mx-1.5 text-muted-foreground/50">·</span>
                  <span className="font-mono text-muted-foreground">
                    {connectors.join(', ')}
                  </span>
                </p>
              ) : null}
              {toolsUsed.length ? (
                <p>
                  <span className="font-medium text-foreground/75">工具</span>
                  <span className="mx-1.5 text-muted-foreground/50">·</span>
                  <span className="font-mono text-muted-foreground">
                    {toolsUsed.join(', ')}
                  </span>
                </p>
              ) : null}
            </div>
          ) : null}
          {steps.length > 0 ? (
            <div
              className={cn(
                'space-y-1.5',
                live && 'max-h-52 overflow-y-auto overscroll-contain pr-1'
              )}
            >
              {steps.map((s, i) => {
                const kind = classifyStep(s);
                const isLatest = live && i === steps.length - 1;
                if (kind === 'thinking') {
                  return (
                    <div
                      key={`${i}-${s.slice(0, 48)}`}
                      ref={isLatest ? stepsEndRef : undefined}
                    >
                      <ThinkingStep
                        step={s}
                        defaultOpen={isLatest}
                        isLatest={isLatest}
                      />
                    </div>
                  );
                }
                const { Icon, tone } = STEP_META[kind];
                return (
                  <div
                    key={`${i}-${s.slice(0, 48)}`}
                    ref={isLatest ? stepsEndRef : undefined}
                    className={cn(
                      'flex min-w-0 items-start gap-2 break-words text-sm',
                      tone,
                      isLatest &&
                        'rounded-md bg-foreground/[0.04] px-1.5 py-1 text-foreground/90'
                    )}
                  >
                    <Icon className="mt-0.5 h-3.5 w-3.5 shrink-0 opacity-70" />
                    <span className="min-w-0 flex-1 leading-relaxed">{s}</span>
                    {isLatest ? (
                      <span className="shrink-0 font-medium text-primary">
                        当前
                      </span>
                    ) : null}
                  </div>
                );
              })}
            </div>
          ) : null}

          {!isTask && trace.retrievalQuery ? (
            <p className="text-sm leading-relaxed">
              <span className="font-medium text-foreground/75">检索句</span>
              <span className="mx-1.5 text-muted-foreground/50">·</span>
              <span className="break-all font-mono text-muted-foreground">
                {trace.retrievalQuery}
              </span>
              {trace.queryRewritten ? (
                <span className="ml-1.5 text-muted-foreground">已改写</span>
              ) : null}
              {trace.reranked ? (
                <span className="ml-1.5 text-muted-foreground">已重排</span>
              ) : null}
              {trace.followupResolved ? (
                <span className="ml-1.5 text-muted-foreground">多轮消解</span>
              ) : null}
            </p>
          ) : null}

          {modeLabel && !isTask ? (
            <p className="text-sm">
              <span className="font-medium text-foreground/75">回答模式</span>
              <span className="mx-1.5 text-muted-foreground/50">·</span>
              <span>{modeLabel}</span>
            </p>
          ) : null}

          {!isTask && trace.citations && trace.citations.length > 0 ? (
            <div>
              <p className="mb-1.5 font-medium text-foreground/75">命中知识</p>
              <ul className="space-y-1">
                {trace.citations.map((c, i) => (
                  <li
                    key={`${c.documentId ?? c.apiId}-${i}`}
                    className="rounded-md border border-border/40 bg-foreground/[0.03] px-2 py-1.5"
                  >
                    <div className="flex min-w-0 items-start gap-2">
                      <div className="min-w-0 flex-1">
                        <p className="truncate font-medium leading-snug text-foreground/85">
                          {c.title}
                        </p>
                        <p className="mt-0.5 truncate font-mono text-muted-foreground">
                          {SOURCE_LABEL[c.sourceType || ''] ||
                            c.sourceType ||
                            '—'}
                          {c.apiId ? ` · ${c.apiId}` : ''}
                        </p>
                      </div>
                      <span className="shrink-0 pt-0.5 tabular-nums text-muted-foreground">
                        {Number.isFinite(c.score) ? c.score.toFixed(3) : '—'}
                      </span>
                    </div>
                  </li>
                ))}
              </ul>
            </div>
          ) : null}
        </div>
      ) : null}
    </div>
  );
}
