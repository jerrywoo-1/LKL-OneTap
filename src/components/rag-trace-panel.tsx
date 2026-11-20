'use client';

import { useState } from 'react';
import { ChevronDown, ChevronRight, ListTree, Search } from 'lucide-react';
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
};

const SOURCE_LABEL: Record<string, string> = {
  api_config: 'API档案',
  url: '链接',
  manual: '手工',
};

interface RagTracePanelProps {
  trace: RagTrace;
  className?: string;
  /** 流式进行中时默认展开 */
  defaultOpen?: boolean;
  /** 是否展示模型思考（默认仅调试/管理员开启） */
  showModelThinking?: boolean;
}

export function RagTracePanel({
  trace,
  className,
  defaultOpen = false,
  showModelThinking = false,
}: RagTracePanelProps) {
  const [open, setOpen] = useState(defaultOpen);
  const isTask =
    trace.kind === 'task' ||
    trace.answerMode === 'skill' ||
    (!trace.retrievalQuery &&
      !trace.citations?.length &&
      Boolean(trace.steps?.length) &&
      trace.answerMode === 'skill');
  const visibleSteps = (trace.steps || []).filter(
    (s) => showModelThinking || !/^模型思考/.test(s)
  );
  const modeLabel = trace.answerMode
    ? ANSWER_MODE_LABEL[trace.answerMode] || trace.answerMode
    : null;
  const hasBody =
    Boolean(trace.retrievalQuery) ||
    Boolean(trace.citations?.length) ||
    Boolean(modeLabel) ||
    visibleSteps.length > 0;

  if (!hasBody) return null;

  const title = isTask ? '执行详情' : '检索过程';
  const Icon = isTask ? ListTree : Search;

  return (
    <div
      className={cn(
        'mt-2 rounded-lg border border-border/70 bg-background/60 text-xs text-muted-foreground',
        className
      )}
    >
      <button
        type="button"
        className="flex w-full items-center gap-1.5 px-2.5 py-1.5 text-left hover:bg-muted/40 rounded-lg"
        onClick={() => setOpen((v) => !v)}
      >
        {open ? (
          <ChevronDown className="h-3.5 w-3.5 shrink-0" />
        ) : (
          <ChevronRight className="h-3.5 w-3.5 shrink-0" />
        )}
        <Icon className="h-3.5 w-3.5 shrink-0" />
        <span className="font-medium text-foreground/80">{title}</span>
        {!isTask && modeLabel ? <span className="truncate">· {modeLabel}</span> : null}
        {visibleSteps.length ? (
          <span className="ml-auto tabular-nums shrink-0">
            {visibleSteps.length} 步
          </span>
        ) : trace.citations?.length ? (
          <span className="ml-auto tabular-nums shrink-0">
            {trace.citations.length} 条命中
          </span>
        ) : null}
      </button>

      {open ? (
        <div className="space-y-2 border-t border-border/60 px-2.5 py-2">
          {visibleSteps.length > 0 ? (
            <div className="flex justify-end">
              <button
                type="button"
                className="rounded border border-border/70 px-1.5 py-0.5 text-[10px] text-muted-foreground hover:bg-muted/60"
                title="复制执行轨迹，便于排障"
                onClick={() => {
                  void navigator.clipboard?.writeText(visibleSteps.join('\n'));
                }}
              >
                复制轨迹
              </button>
            </div>
          ) : null}
          {visibleSteps.length > 0 ? (
            <ol className="list-decimal space-y-1.5 pl-4">
              {visibleSteps.map((s, i) => {
                const isThinking = /^模型思考/.test(s);
                const body = isThinking
                  ? s.replace(/^模型思考（[^）]+）：/, '').replace(/^模型思考：/, '')
                  : s;
                return (
                  <li key={`${i}-${s.slice(0, 48)}`} className="break-words">
                    {isThinking ? (
                      <div className="rounded-md border border-dashed border-border/80 bg-muted/30 px-2 py-1.5">
                        <div className="mb-0.5 text-[10px] font-medium uppercase tracking-wide text-muted-foreground">
                          模型思考
                          {s.includes('意图')
                            ? ' · 意图'
                            : s.includes('规划')
                              ? ' · 规划'
                              : ''}
                        </div>
                        <div
                          className="max-h-[6.75rem] overflow-y-auto overscroll-contain pr-1 text-[11px] leading-[1.125rem] text-foreground/75 italic whitespace-pre-wrap break-words"
                          title="可滚动查看全文"
                        >
                          {body}
                        </div>
                      </div>
                    ) : (
                      s
                    )}
                  </li>
                );
              })}
            </ol>
          ) : null}

          {!isTask && trace.retrievalQuery ? (
            <p>
              <span className="text-foreground/70">检索句：</span>
              <span className="font-mono text-[11px] break-all">
                {trace.retrievalQuery}
              </span>
              {trace.queryRewritten ? (
                <span className="ml-1 text-[11px]">（已改写）</span>
              ) : null}
              {trace.reranked ? (
                <span className="ml-1 text-[11px]">· 已重排</span>
              ) : null}
              {trace.followupResolved ? (
                <span className="ml-1 text-[11px]">· 多轮消解</span>
              ) : null}
            </p>
          ) : null}

          {modeLabel && (!isTask || showModelThinking) ? (
            <p>
              <span className="text-foreground/70">
                {isTask ? '执行模式：' : '回答模式：'}
              </span>
              {modeLabel}
            </p>
          ) : null}

          {!isTask && trace.citations && trace.citations.length > 0 ? (
            <div>
              <p className="mb-1 text-foreground/70">命中知识：</p>
              <ul className="space-y-1">
                {trace.citations.map((c, i) => (
                  <li
                    key={`${c.documentId ?? c.apiId}-${i}`}
                    className="rounded border border-border/50 bg-muted/30 px-2 py-1"
                  >
                    <div className="flex flex-wrap items-baseline gap-x-2 gap-y-0.5">
                      <span className="text-foreground/90">{c.title}</span>
                      <span className="font-mono text-[10px] opacity-80">
                        {SOURCE_LABEL[c.sourceType || ''] || c.sourceType || '—'}
                        {c.apiId ? ` · ${c.apiId}` : ''}
                      </span>
                      <span className="ml-auto tabular-nums text-[10px]">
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
