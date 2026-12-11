'use client';

import {
  useEffect,
  useMemo,
  useRef,
  useState,
  type RefObject,
} from 'react';
import {
  AlertCircle,
  Brain,
  Cable,
  Check,
  ChevronDown,
  ChevronRight,
  CircleCheck,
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
  /** 空心圆+对勾：与其它线框图标体量一致，避免空心圆像「未办」 */
  default: { Icon: CircleCheck, label: '步骤', tone: 'text-muted-foreground' },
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
  /** 详情区（检索句/命中等）是否默认展开；默认折叠 */
  defaultOpen?: boolean;
  /**
   * 进行中：不强制展开详情；步骤在固定高度区内自动滚到最新。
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
        'rounded-md px-1.5',
        isLatest ? 'bg-foreground/[0.03] py-1' : 'py-0.5'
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

/** 长 JSON / 报错在列表里截断，展开详情再看全文 */
function compactStepText(step: string, max = 120): string {
  const oneLine = step.replace(/\s+/g, ' ').trim();
  if (oneLine.length <= max) return oneLine;
  return `${oneLine.slice(0, max - 1)}…`;
}

function StepsPlayback({
  steps,
  live,
  endRef,
}: {
  steps: string[];
  live: boolean;
  endRef: RefObject<HTMLDivElement | null>;
}) {
  if (steps.length === 0) return null;
  return (
    <div
      className={cn(
        'space-y-1',
        /* 进行中：固定高度内滚动播放；展开看详情时不再限制 */
        live && 'max-h-24 overflow-y-auto overscroll-contain pr-1'
      )}
    >
      {steps.map((s, i) => {
        const kind = classifyStep(s);
        const isLatest = live && i === steps.length - 1;
        if (kind === 'thinking') {
          return (
            <div
              key={`${i}-${s.slice(0, 48)}`}
              ref={isLatest ? endRef : undefined}
            >
              <ThinkingStep
                step={s}
                /* 不默认展开思考正文，避免撑破固定高度 */
                defaultOpen={false}
                isLatest={isLatest}
              />
            </div>
          );
        }
        const { Icon, tone } = STEP_META[kind];
        const display = compactStepText(s);
        return (
          <div
            key={`${i}-${s.slice(0, 48)}`}
            ref={isLatest ? endRef : undefined}
            title={s.length > display.length ? s : undefined}
            className={cn(
              'flex min-w-0 items-start gap-2 rounded-md px-1.5 text-[12px]',
              tone,
              isLatest
                ? 'bg-foreground/[0.04] py-1 text-foreground/90'
                : 'py-0.5'
            )}
          >
            <Icon className="mt-0.5 h-3.5 w-3.5 shrink-0 opacity-70" />
            <span className="min-w-0 flex-1 leading-snug">{display}</span>
            {isLatest ? (
              <span className="shrink-0 font-medium text-primary">当前</span>
            ) : null}
          </div>
        );
      })}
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
  const [open, setOpen] = useState(defaultOpen);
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
  /** 进行中始终露出固定高度步骤区；展开后才看检索句/命中等详情 */
  const showSteps = live || open;

  useEffect(() => {
    if (!live || !showSteps || steps.length === 0) return;
    stepsEndRef.current?.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
  }, [live, showSteps, steps.length, steps[steps.length - 1]]);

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
      toast.success(isTask ? '已复制执行轨迹' : '已复制本轮过程');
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

  /** 非任务也含改写/重排/思考/命中，不宜只叫「检索」 */
  const title = isTask ? '执行详情' : '本轮过程';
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

  /** 完成后收成一行摘要（WorkBuddy 式）；展开或进行中才露面板 */
  const quietCollapsed = !live && !open;

  return (
    <div
      className={cn(
        'text-[12px] text-muted-foreground',
        /* 展开/进行中：独立卡片，与正文分层，避免糊成一块 */
        !quietCollapsed &&
          'overflow-hidden rounded-xl border border-border/70 bg-muted/45 shadow-[inset_0_1px_0_0_hsl(var(--foreground)/0.04)] dark:border-border/60 dark:bg-muted/25',
        live && 'border-border/80',
        className
      )}
    >
      <div
        className={cn(
          'flex items-center gap-1',
          !quietCollapsed && 'bg-muted/30 dark:bg-muted/20'
        )}
      >
        <button
          type="button"
          className={cn(
            'flex min-w-0 flex-1 items-center gap-1.5 text-left transition-colors',
            quietCollapsed
              ? 'rounded-md px-0 py-0.5 text-muted-foreground hover:text-foreground/80'
              : 'px-3 py-2 hover:bg-muted/40'
          )}
          onClick={() => setOpen((v) => !v)}
        >
          {open ? (
            <ChevronDown className="h-3.5 w-3.5 shrink-0 opacity-70" />
          ) : (
            <ChevronRight className="h-3.5 w-3.5 shrink-0 opacity-70" />
          )}
          {!quietCollapsed ? (
            <HeaderIcon className="h-3.5 w-3.5 shrink-0 opacity-70" />
          ) : null}
          {quietCollapsed ? (
            <>
              <span className="font-medium text-foreground/70">
                已完成{durationLabel ? ` ${durationLabel}` : ''}
              </span>
              {summaryBits.filter((b) => b !== durationLabel).length ? (
                <span className="truncate tabular-nums text-muted-foreground/80">
                  ·{' '}
                  {summaryBits
                    .filter((b) => b !== durationLabel)
                    .join(' · ')}
                </span>
              ) : null}
            </>
          ) : (
            <>
              <span className="font-medium text-foreground/80">{title}</span>
              {live ? (
                <span className="shrink-0 font-medium text-primary">进行中</span>
              ) : durationLabel ? (
                <span className="shrink-0 text-foreground/65">已完成</span>
              ) : null}
              {summaryBits.length ? (
                <span className="ml-auto shrink-0 tabular-nums text-muted-foreground">
                  {summaryBits.join(' · ')}
                </span>
              ) : null}
            </>
          )}
        </button>
        {open && steps.length > 0 ? (
          <button
            type="button"
            className={cn(
              'mr-2 inline-flex shrink-0 items-center gap-0.5 rounded-md border px-1.5 py-0.5 text-xs transition-colors',
              copied
                ? 'border-emerald-500/40 bg-emerald-500/10 font-medium text-emerald-700 dark:text-emerald-400'
                : 'border-border/70 bg-background/60 text-muted-foreground hover:bg-background'
            )}
            title={isTask ? '复制执行轨迹，便于排障' : '复制本轮过程，便于排障'}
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

      {showSteps || open ? (
        <div
          className={cn(
            'space-y-2.5',
            !quietCollapsed &&
              'border-t border-border/50 bg-background/40 px-3 py-2.5 dark:bg-background/20',
            /* 展开详情时限高滚动，避免过程区淹没正文 */
            open && !live && 'max-h-[min(280px,42vh)] overflow-y-auto overscroll-contain'
          )}
        >
          {open && (connectors.length || toolsUsed.length) ? (
            <div className="space-y-1 text-[12px]">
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

          {showSteps ? (
            <StepsPlayback steps={steps} live={live} endRef={stepsEndRef} />
          ) : null}

          {open && !isTask && trace.retrievalQuery ? (
            <p className="text-[12px] leading-relaxed">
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

          {open && modeLabel && !isTask ? (
            <p className="text-[12px]">
              <span className="font-medium text-foreground/75">回答模式</span>
              <span className="mx-1.5 text-muted-foreground/50">·</span>
              <span>{modeLabel}</span>
            </p>
          ) : null}

          {open && !isTask && trace.citations && trace.citations.length > 0 ? (
            <div>
              <p className="mb-1 font-medium text-foreground/75">命中知识</p>
              <ol className="list-decimal space-y-0.5 pl-4 text-[12px] leading-relaxed text-foreground/85">
                {trace.citations.map((c, i) => {
                  const source =
                    SOURCE_LABEL[c.sourceType || ''] || c.sourceType || '—';
                  const score = Number.isFinite(c.score)
                    ? c.score.toFixed(3)
                    : '—';
                  return (
                    <li
                      key={`${c.documentId ?? c.apiId}-${i}`}
                      className="break-words [overflow-wrap:anywhere]"
                    >
                      <span className="font-medium">{c.title}</span>
                      <span className="text-muted-foreground">
                        {' '}
                        · {source}
                        {c.apiId ? ` · ${c.apiId}` : ''} · {score}
                      </span>
                    </li>
                  );
                })}
              </ol>
            </div>
          ) : null}
        </div>
      ) : null}
    </div>
  );
}
