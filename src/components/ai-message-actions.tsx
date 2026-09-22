'use client';

import { useState, type ReactNode } from 'react';
import { Copy, ThumbsUp, ThumbsDown, X, Check, Loader2, RotateCw, Quote } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Textarea } from '@/components/ui/textarea';
import {
  Tooltip,
  TooltipContent,
  TooltipProvider,
  TooltipTrigger,
} from '@/components/ui/tooltip';
import { cn } from '@/lib/utils';

const FEEDBACK_MAX_LENGTH = 500;

export type UserFeedbackValue = '有用' | '无用';

interface AiMessageActionsProps {
  content: string;
  activityLogId?: number;
  userFeedback?: UserFeedbackValue | null;
  feedbackContent?: string | null;
  onFeedbackChange?: (
    feedback: UserFeedbackValue,
    feedbackContent?: string | null
  ) => Promise<void> | void;
  showRegenerate?: boolean;
  onRegenerate?: () => void;
  regenerateDisabled?: boolean;
  /** 引用本条到输入框 */
  onQuote?: () => void;
  quoteDisabled?: boolean;
  className?: string;
}

function ActionIconButton({
  label,
  onClick,
  disabled,
  active,
  children,
}: {
  label: string;
  onClick?: () => void;
  disabled?: boolean;
  active?: boolean;
  children: ReactNode;
}) {
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <Button
          type="button"
          variant="ghost"
          size="icon"
          className={cn(
            'h-8 w-8 shrink-0',
            active
              ? 'text-primary bg-primary/10'
              : 'text-muted-foreground hover:text-foreground'
          )}
          onClick={onClick}
          disabled={disabled}
          aria-label={label}
        >
          {children}
        </Button>
      </TooltipTrigger>
      <TooltipContent side="top">{label}</TooltipContent>
    </Tooltip>
  );
}

export function AiMessageActions({
  content,
  activityLogId,
  userFeedback,
  feedbackContent,
  onFeedbackChange,
  showRegenerate,
  onRegenerate,
  regenerateDisabled,
  onQuote,
  quoteDisabled,
  className,
}: AiMessageActionsProps) {
  const [copied, setCopied] = useState(false);
  const [showNegativePanel, setShowNegativePanel] = useState(false);
  const [feedbackText, setFeedbackText] = useState(feedbackContent ?? '');
  const [submitting, setSubmitting] = useState(false);

  const handleCopy = async () => {
    try {
      await navigator.clipboard.writeText(content);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch {
      // ignore
    }
  };

  const applyFeedback = async (feedback: UserFeedbackValue, tagContent?: string | null) => {
    if (!onFeedbackChange) return;
    setSubmitting(true);
    try {
      await onFeedbackChange(feedback, tagContent ?? null);
    } finally {
      setSubmitting(false);
    }
  };

  const handleUseful = async () => {
    setShowNegativePanel(false);
    setFeedbackText('');
    await applyFeedback('有用', null);
  };

  const handleUselessClick = () => {
    if (userFeedback === '无用') {
      setShowNegativePanel((v) => !v);
      return;
    }
    setShowNegativePanel(true);
    setFeedbackText(feedbackContent ?? '');
  };

  const handleSubmitNegative = async () => {
    const trimmed = feedbackText.trim();
    if (!trimmed) return;
    await applyFeedback('无用', trimmed.slice(0, FEEDBACK_MAX_LENGTH));
    setShowNegativePanel(false);
  };

  const handleFeedbackTextChange = (value: string) => {
    setFeedbackText(value.slice(0, FEEDBACK_MAX_LENGTH));
  };

  const canPersist = !!activityLogId && !!onFeedbackChange;
  const feedbackDisabled = submitting || !canPersist;
  const feedbackHint = canPersist ? undefined : '记录保存后可反馈';

  return (
    <TooltipProvider delayDuration={300}>
      <div className={cn('mt-2 space-y-2', className)}>
        <div className="flex items-center gap-0.5">
          <ActionIconButton label={copied ? '已复制' : '复制'} onClick={handleCopy}>
            {copied ? <Check className="h-4 w-4 text-green-600" /> : <Copy className="h-4 w-4" />}
          </ActionIconButton>

          {onQuote ? (
            <ActionIconButton
              label="引用"
              onClick={onQuote}
              disabled={quoteDisabled}
            >
              <Quote className="h-4 w-4" />
            </ActionIconButton>
          ) : null}

          <ActionIconButton
            label={feedbackHint ?? '有用'}
            onClick={handleUseful}
            disabled={feedbackDisabled}
            active={userFeedback === '有用'}
          >
            <ThumbsUp className="h-4 w-4" />
          </ActionIconButton>

          <ActionIconButton
            label={feedbackHint ?? '无用'}
            onClick={handleUselessClick}
            disabled={feedbackDisabled}
            active={userFeedback === '无用'}
          >
            <ThumbsDown className="h-4 w-4" />
          </ActionIconButton>

          {showRegenerate && onRegenerate && (
            <ActionIconButton
              label="重新生成"
              onClick={onRegenerate}
              disabled={regenerateDisabled || submitting}
            >
              <RotateCw className="h-4 w-4" />
            </ActionIconButton>
          )}

          {submitting && (
            <Loader2 className="h-4 w-4 animate-spin text-muted-foreground ml-1" />
          )}
        </div>

        {showNegativePanel && (
          <div className="rounded-xl border border-border bg-card p-4 shadow-sm max-w-md">
            <div className="flex items-start justify-between gap-2 mb-2">
              <div>
                <p className="text-sm font-medium text-foreground">告诉我们哪里不够好</p>
                <p className="text-xs text-muted-foreground mt-1">
                  你的反馈将帮助我们持续改进服务，感谢你的宝贵意见。
                </p>
              </div>
              <button
                type="button"
                className="text-muted-foreground hover:text-foreground p-0.5 shrink-0"
                onClick={() => setShowNegativePanel(false)}
                aria-label="关闭"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
            <Textarea
              value={feedbackText}
              onChange={(e) => handleFeedbackTextChange(e.target.value)}
              placeholder="请描述本次回复的问题或你的改进建议…"
              className="min-h-[96px] resize-y text-sm"
              maxLength={FEEDBACK_MAX_LENGTH}
              disabled={submitting}
            />
            <div className="flex items-center justify-between mt-2 gap-2">
              <span className="text-xs text-muted-foreground">
                {feedbackText.length}/{FEEDBACK_MAX_LENGTH}
              </span>
              <Button
                type="button"
                size="sm"
                disabled={!feedbackText.trim() || submitting}
                onClick={handleSubmitNegative}
                className="rounded-full px-6"
              >
                提交反馈
              </Button>
            </div>
          </div>
        )}
      </div>
    </TooltipProvider>
  );
}
