/**
 * 对账场景低置信澄清（T04）：禁止对关键槽位静默默认。
 * 仅拦截明显歧义话术；明确「昨天+明细/汇总」等直接放行。
 */
import { isReconWorkflowSkill } from '@/lib/skills/recon-workflow';

export type ReconClarifyReason =
  | 'DATE_AMBIGUOUS'
  | 'TASKTYPE_UNCLEAR'
  | 'TOO_VAGUE';

const CLARIFY_PROMPTS: Record<ReconClarifyReason, string> = {
  DATE_AMBIGUOUS:
    '你提到的月份缺少年份。请确认是哪一年哪一月？例如：「2026年6月交易汇总对账单」。',
  TASKTYPE_UNCLEAR:
    '需要哪种对账单？可选：交易明细 / 按日汇总 / 按商户汇总 / 按网点汇总 / 按渠道汇总。',
  TOO_VAGUE:
    '请补充账单日期与类型。例如：「昨天的交易明细对账单」或「2026年6月按日汇总」。',
};

/** 是否已足够明确，可直接进入申请/查询 */
function isReconIntentClear(message: string): boolean {
  const t = String(message || '').trim();
  if (!t) return false;
  if (messageHasContinueOrId(t)) return true;
  const hasRelativeDay = /昨天|今天|前天|上周|本周|本月|上月|近\s*\d+\s*天/.test(
    t
  );
  const hasAbsoluteDate =
    /\d{4}\s*年/.test(t) ||
    /\b20\d{2}[01]\d[0-3]\d\b/.test(t) ||
    /\d{8}/.test(t);
  const hasType =
    /明细|汇总|按日|按商户|按网点|按渠道|TRAN_DETAIL|TRAN_SUM/i.test(t);
  // 相对日 + 类型，或绝对日期 + 类型
  if ((hasRelativeDay || hasAbsoluteDate) && hasType) return true;
  // 「昨天的对账单」也够用（默认明细）
  if (hasRelativeDay && /对账|账单/.test(t)) return true;
  // 带完整 yyyy 年 + 月（澄清补答或完整话术）
  if (/\d{4}\s*年\s*\d{1,2}\s*月/.test(t)) return true;
  // 带完整 yyyy 年 + 月 + 对账
  if (/\d{4}\s*年\s*\d{1,2}\s*月/.test(t) && /对账|账单|明细|汇总/.test(t)) {
    return true;
  }
  return false;
}

function messageHasContinueOrId(t: string): boolean {
  return (
    /继续|重试|再查|查询状态|taskId|任务\s*[Ii][Dd]/i.test(t) ||
    /\d{13,24}/.test(t)
  );
}

/**
 * 仅对「像要新开对账」且置信不足的话术返回澄清；否则 null。
 */
export function detectReconClarifyNeed(
  message: string,
  opts?: {
    skillId?: string;
    context?: Record<string, unknown> | null;
  }
): { reason: ReconClarifyReason; prompt: string } | null {
  if (opts?.skillId && !isReconWorkflowSkill(opts.skillId)) return null;
  const t = String(message || '').trim();
  if (!t) return null;
  if (!/对账|账单|TRAN_|明细|汇总/.test(t)) return null;
  if (isReconIntentClear(t)) return null;
  if (messageHasContinueOrId(t)) return null;
  // 不要拦截「打开预览 / 加载文件」等交付续跑
  if (/打开预览|加载文件|拉取文件|OSS|凭证|继续交付/.test(t)) return null;

  const now = new Date();
  const thisMonth = now.getMonth() + 1;
  const ctxYearRaw = Number(
    String(opts?.context?.startDate || opts?.context?.endDate || '').slice(0, 4)
  );
  const ctxYear =
    Number.isFinite(ctxYearRaw) && ctxYearRaw >= 2000 ? ctxYearRaw : 0;
  const bareMonth = t.match(/(?:^|[^\d])([1-9]|1[0-2])\s*月/);

  // 「8月对账单」无年份：
  // - 会话已有年份且与默认推断一致 → 直接用（不打断）
  // - 会话年份与默认推断冲突，或未来月份无上下文 → 才反问
  if (bareMonth && !/\d{4}\s*年/.test(t) && /对账|账单/.test(t)) {
    const m = Number(bareMonth[1]);
    const parserYear = m > thisMonth ? now.getFullYear() - 1 : now.getFullYear();
    if (ctxYear && ctxYear === parserYear) return null;
    if (ctxYear && ctxYear !== parserYear) {
      return {
        reason: 'DATE_AMBIGUOUS',
        prompt: CLARIFY_PROMPTS.DATE_AMBIGUOUS,
      };
    }
    if (m > thisMonth) {
      return {
        reason: 'DATE_AMBIGUOUS',
        prompt: CLARIFY_PROMPTS.DATE_AMBIGUOUS,
      };
    }
    return null;
  }

  // 仅「对账单」等泛词
  if (
    /^(帮我)?(生成|下载|下|要|来)?(一份|一个)?(对账单|账单|对账)(吧|呗)?[。.!！？?]*$/i.test(
      t
    )
  ) {
    return {
      reason: 'TOO_VAGUE',
      prompt: CLARIFY_PROMPTS.TOO_VAGUE,
    };
  }

  // 有对账意图但无类型且无日期（已给月份则按默认明细处理，不再反问）
  if (
    /对账|账单/.test(t) &&
    !/明细|汇总|按日|按商户|TRAN_/i.test(t) &&
    !/昨天|今天|前天|\d{4}\s*年|\d{8}/.test(t) &&
    !/(?:^|[^\d])([1-9]|1[0-2])\s*月/.test(t)
  ) {
    return {
      reason: 'TASKTYPE_UNCLEAR',
      prompt: CLARIFY_PROMPTS.TASKTYPE_UNCLEAR,
    };
  }

  return null;
}
