/**
 * 对账/账单话术意图（前后端共用，勿引入 Node/DB）。
 * 覆盖口语「获取昨天的账单」等，避免 Auto 误走 RAG。
 */
/** 明确要拉/申请对账类账单产物 */
export const RECON_BILL_INTENT_RE =
  /(?:获取|下载|生成|申请|要|给我|帮我(?:获取|下载|生成|申请)?|查(?:询|一下|下)?)\s*(?:一下|下)?\s*(?:昨天|今日|今天|前日|上周|本月|上月|\d{4}\s*年?\s*\d{1,2}\s*月?\s*\d{1,2}\s*日?)?\s*(?:的)?\s*(?:交易)?(?:汇总|明细)?\s*(?:对账)?账单|(?:对账单|对账任务|生成对账|申请对账|交易对账|下载中心|查.*对账|TRAN_DETAIL|TRAN_SUM)|(?:交易汇总|交易明细)(?:对账)?(?:单|文件|表)?/i;

/** 仍属文档讲解，不应进对账 Skill */
const RECON_EXPLAIN_BLOCK_RE =
  /怎么用|如何对接|参数说明|什么意思|是什么|什么是|字段含义|接口说明|对接流程|SDK|签名|文档里|手册|介绍一下|讲讲/;

/** 仅日期/时间补全（跟在账单对话后） */
export const RECON_DATE_FOLLOWUP_RE =
  /^(?:那)?(?:改?(?:成|为|到)?)?(?:\d{4}\s*年\s*)?\d{1,2}\s*月\s*\d{1,2}\s*日(?:的)?(?:账单|对账|汇总|明细)?[.。!！?？]*$|^(?:昨天|今天|前天|前日|上周|本月|上月)(?:的)?(?:账单|对账)?[.。!！?？]*$/i;

export function messageWantsReconBill(message: string): boolean {
  const t = message.trim();
  if (!t) return false;
  if (RECON_EXPLAIN_BLOCK_RE.test(t)) return false;
  return RECON_BILL_INTENT_RE.test(t);
}

export function messageLooksLikeReconDateFollowup(message: string): boolean {
  return RECON_DATE_FOLLOWUP_RE.test(message.trim());
}

/** 最近对话是否在谈账单/对账（给 Auto follow-up 续路由） */
export function historySuggestsReconBill(
  history: Array<{ role: string; content: string }> | undefined
): boolean {
  if (!history?.length) return false;
  const recent = history.slice(-6);
  for (const h of recent) {
    const c = String(h.content || '');
    if (messageWantsReconBill(c)) return true;
    if (/对账|账单|TRAN_DETAIL|TRAN_SUM|下载中心|nbill/i.test(c)) return true;
  }
  return false;
}
