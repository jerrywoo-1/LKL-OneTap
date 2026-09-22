/**
 * HTML 报告话术意图（前后端共用，勿引入 Node/DB）。
 */
export const HTML_REPORT_INTENT_RE =
  /HTML\s*报告|可视化报告|表格报告|汇总报告|生成报告|做成.*报告|根据.*(文件|对账).*报告|对账报告(?!单)|输出.*html|生成.*html|转成?\s*html|做成?\s*html|html\s*预览|预览.*html|可预览的\s*html/i;

/** 仍属对账申请/查询，不应因含「报告」误路由到产物 Skill */
const RECON_ASK_BLOCK_RE =
  /申请对账|生成对账单|对账任务|TRAN_DETAIL|TRAN_SUM/i;

export function messageWantsHtmlReport(message: string): boolean {
  const t = message.trim();
  if (!t) return false;
  if (!HTML_REPORT_INTENT_RE.test(t)) return false;
  if (RECON_ASK_BLOCK_RE.test(t)) return false;
  return true;
}

export function isReconAskBlockedForHtmlReport(message: string): boolean {
  return RECON_ASK_BLOCK_RE.test(message.trim());
}
