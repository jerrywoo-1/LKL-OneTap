'use client';

import {
  CheckCircle2,
  Download,
  ExternalLink,
  FileSpreadsheet,
  FileText,
  Sparkles,
} from 'lucide-react';
import { requestOpenChatPreview } from '@/lib/chat-preview-bus';
import type { SkillContext } from '@/lib/skills/types';

const TASK_TYPE_LABEL: Record<string, string> = {
  TRAN_DETAIL: '交易明细',
  TRAN_SUM_DATE: '交易汇总（按日）',
  TRAN_SUM_ORG_MER: '交易汇总（机构/商户）',
  TRAN_SUM_SHOP: '交易汇总（门店）',
  TRAN_SUM_TER: '交易汇总（终端）',
  TRAN_SUM_CHANNEL: '交易汇总（渠道）',
  TRAN_PAYMENT_DETAIL: '支付明细',
  STL_DETAIL: '结算明细',
  STL_SUM_DATE: '结算汇总',
  BILL_PAY_DETAIL: '账单支付明细',
  D0_DETAIL: 'D0 明细',
};

export function taskTypeLabel(value: unknown): string {
  if (!value) return '';
  const key = String(value);
  return TASK_TYPE_LABEL[key] || key;
}

export function fmtDay(v: unknown): string {
  const s = String(v || '').trim();
  return /^\d{8}$/.test(s)
    ? `${s.slice(0, 4)}-${s.slice(4, 6)}-${s.slice(6, 8)}`
    : s;
}

function fmtSize(v: unknown): string {
  const n = Number(v);
  if (!Number.isFinite(n) || n <= 0) return '';
  if (n < 1024) return `${n} B`;
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(1)} KB`;
  return `${(n / 1024 / 1024).toFixed(1)} MB`;
}

function openPreview(type: 'spreadsheet' | 'link', title: string, url: string) {
  requestOpenChatPreview({
    id: `delivery-${url}`,
    type,
    title,
    url,
  });
}

const actionClass =
  'inline-flex items-center gap-0.5 rounded-md border border-border px-2 py-1 text-[11px] text-foreground/80 transition-colors hover:bg-muted/60';

/**
 * 任务型 Skill 的交付卡片：只呈现产物与用户动作。
 * 配色保持中性（黑白灰），工具明细/路由/凭证留在「执行详情」里。
 */
export function TaskDeliveryCard({
  context,
  onSend,
  rawContent,
}: {
  context: SkillContext;
  onSend?: (message: string) => void;
  /** 折叠的原始输出，便于排障 */
  rawContent?: string;
}) {
  const fileUrl =
    typeof context.filePublicUrl === 'string' ? context.filePublicUrl.trim() : '';
  const reportUrl =
    typeof context.reportPublicUrl === 'string'
      ? context.reportPublicUrl.trim()
      : '';
  if (!fileUrl && !reportUrl) return null;

  const fileName =
    (typeof context.fileName === 'string' && context.fileName.trim()) ||
    '交付文件';
  const reportTitle =
    (typeof context.reportTitle === 'string' && context.reportTitle.trim()) ||
    (typeof context.reportFileName === 'string' && context.reportFileName.trim()) ||
    'HTML 报告';
  const start = fmtDay(context.startDate);
  const end = fmtDay(context.endDate) || start;
  const period = start ? (end && end !== start ? `${start} ~ ${end}` : start) : '';
  const typeLabel = taskTypeLabel(context.taskType);
  const meta = [
    period,
    typeLabel,
    typeof context.reportRowCount === 'number' && context.reportRowCount > 0
      ? `${context.reportRowCount} 行`
      : '',
    fmtSize(context.fileSize),
  ]
    .filter(Boolean)
    .join(' · ');

  return (
    <div className="mt-1 w-full max-w-xl overflow-hidden rounded-xl border border-border bg-transparent">
      <div className="flex items-center gap-1.5 border-b border-border px-3 py-2">
        <CheckCircle2 className="h-4 w-4 text-foreground/70" />
        <span className="text-sm font-medium text-foreground">交付完成</span>
        {meta ? (
          <span className="ml-auto truncate text-[11px] text-muted-foreground">
            {meta}
          </span>
        ) : null}
      </div>

      <div className="space-y-2 px-3 py-2.5">
        {fileUrl ? (
          <div className="flex items-center gap-2 rounded-lg border border-border/70 px-2.5 py-2">
            <FileSpreadsheet className="h-4 w-4 shrink-0 text-muted-foreground" />
            <div className="min-w-0 flex-1">
              <p className="truncate text-xs font-medium text-foreground">
                {fileName}
              </p>
              <p className="text-[10px] text-muted-foreground">
                {[period, typeLabel, fmtSize(context.fileSize)]
                  .filter(Boolean)
                  .join(' · ') || 'Excel 对账文件'}
              </p>
            </div>
            <div className="flex shrink-0 items-center gap-1">
              <button
                type="button"
                className={actionClass}
                onClick={() => openPreview('spreadsheet', fileName, fileUrl)}
              >
                预览
              </button>
              <a href={fileUrl} download={fileName} className={actionClass}>
                <Download className="h-3 w-3" />
                下载
              </a>
            </div>
          </div>
        ) : null}

        {reportUrl ? (
          <div className="flex items-center gap-2 rounded-lg border border-border/70 px-2.5 py-2">
            <FileText className="h-4 w-4 shrink-0 text-muted-foreground" />
            <div className="min-w-0 flex-1">
              <p className="truncate text-xs font-medium text-foreground">
                {reportTitle}
              </p>
              <p className="text-[10px] text-muted-foreground">
                HTML 报告
                {typeof context.reportRowCount === 'number' &&
                context.reportRowCount > 0
                  ? ` · ${context.reportRowCount} 行`
                  : ''}
              </p>
            </div>
            <div className="flex shrink-0 items-center gap-1">
              <button
                type="button"
                className={actionClass}
                onClick={() => openPreview('link', reportTitle, reportUrl)}
              >
                <ExternalLink className="h-3 w-3" />
                打开报告
              </button>
              <a href={reportUrl} download={reportTitle} className={actionClass}>
                下载
              </a>
            </div>
          </div>
        ) : null}

        {!reportUrl && fileUrl && onSend ? (
          <button
            type="button"
            className={actionClass}
            onClick={() => onSend('根据刚才的文件生成 HTML 报告')}
          >
            <Sparkles className="h-3 w-3" />
            生成 HTML 报告
          </button>
        ) : null}

        {rawContent ? (
          <details className="pt-0.5 text-[11px] text-muted-foreground">
            <summary className="cursor-pointer select-none hover:underline">
              查看原始输出
            </summary>
            <pre className="mt-1 max-h-40 overflow-auto whitespace-pre-wrap break-words rounded bg-muted/30 p-2 text-[10px] leading-snug">
              {rawContent}
            </pre>
          </details>
        ) : null}
      </div>
    </div>
  );
}
