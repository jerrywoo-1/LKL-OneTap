'use client';

import {
  CheckCircle2,
  Download,
  ExternalLink,
  FileSpreadsheet,
  FileText,
  Sparkles,
} from 'lucide-react';
import { withAppBasePath } from '@/lib/app-base-path';
import { requestOpenChatPreview } from '@/lib/chat-preview-bus';
import {
  isValidReportPublicUrl,
  reportPublicAssetUrl,
} from '@/lib/skills/report-public-url';
import {
  isReconSpreadsheetUrl,
  recoverReconFileName,
  recoverReconSpreadsheetUrl,
} from '@/lib/skills/recon-file-url';
import type { SkillContext } from '@/lib/skills/types';
import { toast } from 'sonner';

/** public 静态资源须带挂载前缀，否则 iframe / 新标签会打到站外 404 */
function publicAssetUrl(path: string): string {
  const raw = path.trim();
  if (!raw) return raw;
  if (/^https?:\/\//i.test(raw)) return raw;
  return withAppBasePath(raw.startsWith('/') ? raw : `/${raw}`);
}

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
  const resolved = type === 'link' ? publicAssetUrl(url) : url;
  requestOpenChatPreview({
    id: `delivery-${resolved}`,
    type,
    title,
    url: resolved,
  });
}

const actionClass =
  'inline-flex items-center gap-0.5 rounded-md border border-border px-2 py-1 text-sm text-foreground/80 transition-colors hover:bg-muted/60';

const GATE_SUGGESTIONS = new Set(['确认', '取消', '确认执行']);
const HTML_REPORT_SEND = '根据刚才的文件生成 HTML 报告';

function normalizeNextStep(raw: string): string {
  return String(raw || '')
    .trim()
    .replace(/^[-*•]\s*/, '')
    .slice(0, 40);
}

function isHtmlReportSuggestion(text: string): boolean {
  return /生成.*HTML|HTML.*报告|html\s*报告/i.test(text);
}

/**
 * 任务型 Skill 的交付卡片：产物 + 可点的下一步；排障细节放「原始输出」。
 */
export function TaskDeliveryCard({
  context,
  onSend,
  rawContent,
  suggestions,
}: {
  context: SkillContext;
  onSend?: (message: string) => void;
  /** 折叠的原始输出，便于排障 */
  rawContent?: string;
  /** 本轮 Skill 建议的下一步（门禁词会过滤） */
  suggestions?: string[] | null;
}) {
  const fileUrlRaw =
    typeof context.filePublicUrl === 'string' ? context.filePublicUrl.trim() : '';
  const fileUrlRecovered = recoverReconSpreadsheetUrl(fileUrlRaw);
  const fileUrl =
    fileUrlRecovered && isReconSpreadsheetUrl(fileUrlRecovered)
      ? fileUrlRecovered
      : fileUrlRaw.startsWith('/uploads/') && !/\.html?$/i.test(fileUrlRaw)
        ? fileUrlRaw
        : '';
  const reportUrlRaw =
    typeof context.reportPublicUrl === 'string'
      ? context.reportPublicUrl.trim()
      : '';
  const reportUrl = isValidReportPublicUrl(reportUrlRaw) ? reportUrlRaw : '';
  if (!fileUrl && !reportUrl) return null;

  const showHtmlReportCta = Boolean(!reportUrl && fileUrl && onSend);
  const fromContext = Array.isArray(
    (context as { nextSuggestions?: unknown }).nextSuggestions
  )
    ? ((context as { nextSuggestions: string[] }).nextSuggestions || [])
    : [];
  const nextSteps: string[] = [];
  const seen = new Set<string>();
  for (const item of [...(suggestions || []), ...fromContext]) {
    const s = normalizeNextStep(item);
    if (!s || GATE_SUGGESTIONS.has(s) || seen.has(s)) continue;
    if (showHtmlReportCta && isHtmlReportSuggestion(s)) continue;
    seen.add(s);
    nextSteps.push(s);
    if (nextSteps.length >= 3) break;
  }

  const fileName =
    recoverReconFileName(
      (typeof context.fileName === 'string' && context.fileName.trim()) || ''
    ) ||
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
    <div className="mt-1 w-full max-w-xl overflow-hidden rounded-xl border border-border/80 bg-card text-sm dark:bg-background">
      <div className="flex items-center gap-1.5 border-b border-border/70 bg-muted/40 px-3 py-2">
        <CheckCircle2 className="h-4 w-4 shrink-0 text-emerald-600 dark:text-emerald-400" />
        <span className="font-medium text-foreground">交付完成</span>
        {meta ? (
          <span className="ml-auto truncate text-muted-foreground">{meta}</span>
        ) : null}
      </div>

      <div className="space-y-2 bg-card px-3 py-2.5 dark:bg-background">
        {fileUrl ? (
          <div className="flex items-center gap-2 rounded-lg border border-border bg-background px-2.5 py-2 dark:bg-muted/30">
            <FileSpreadsheet className="h-4 w-4 shrink-0 text-muted-foreground" />
            <div className="min-w-0 flex-1">
              <p className="truncate font-medium text-foreground">{fileName}</p>
              <p className="text-muted-foreground">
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
              <a
                href={publicAssetUrl(fileUrl)}
                download={fileName}
                className={actionClass}
              >
                <Download className="h-3.5 w-3.5" />
                下载
              </a>
            </div>
          </div>
        ) : null}

        {reportUrl ? (
          <div className="flex items-center gap-2 rounded-lg border border-border bg-background px-2.5 py-2 dark:bg-muted/30">
            <FileText className="h-4 w-4 shrink-0 text-muted-foreground" />
            <div className="min-w-0 flex-1">
              <p className="truncate font-medium text-foreground">
                {reportTitle}
              </p>
              <p className="text-muted-foreground">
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
                onClick={() => {
                  const href = reportPublicAssetUrl(reportUrl);
                  if (!href) {
                    toast.error('报告文件无效，请重新生成 HTML 报告');
                    return;
                  }
                  openPreview('link', reportTitle, href);
                }}
              >
                <ExternalLink className="h-3.5 w-3.5" />
                打开报告
              </button>
              <a
                href={reportPublicAssetUrl(reportUrl) || '#'}
                download={reportTitle}
                className={actionClass}
                onClick={(e) => {
                  if (!reportPublicAssetUrl(reportUrl)) {
                    e.preventDefault();
                    toast.error('报告文件无效，请重新生成 HTML 报告');
                  }
                }}
              >
                下载
              </a>
            </div>
          </div>
        ) : null}

        {showHtmlReportCta || nextSteps.length > 0 ? (
          <div className="space-y-1.5 pt-0.5">
            <p className="text-muted-foreground">下一步</p>
            <div className="flex flex-wrap gap-1.5" role="group" aria-label="下一步建议">
              {showHtmlReportCta ? (
                <button
                  type="button"
                  className={actionClass}
                  onClick={() => onSend?.(HTML_REPORT_SEND)}
                >
                  <Sparkles className="h-3.5 w-3.5" />
                  生成 HTML 报告
                </button>
              ) : null}
              {nextSteps.map((step) => (
                <button
                  key={step}
                  type="button"
                  className={actionClass}
                  disabled={!onSend}
                  onClick={() => onSend?.(step)}
                >
                  {step}
                </button>
              ))}
            </div>
          </div>
        ) : null}

        {rawContent ? (
          <details className="pt-0.5 text-muted-foreground">
            <summary className="cursor-pointer select-none hover:text-foreground/80">
              查看原始输出
            </summary>
            <pre className="mt-1 max-h-40 overflow-auto whitespace-pre-wrap break-words rounded bg-muted/30 p-2 leading-relaxed text-muted-foreground">
              {rawContent}
            </pre>
          </details>
        ) : null}
      </div>
    </div>
  );
}
