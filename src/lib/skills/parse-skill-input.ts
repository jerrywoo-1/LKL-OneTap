/**
 * 从对客自然语言 input 抽取少量语义字段（金额等），供 Skill 组参。
 * 显式 params 应覆盖本函数结果。
 */
import { normalizeNbillTaskType } from '@/lib/skills/build-tool-params';
import type { SkillToolDefinition } from '@/lib/skills/skill-definition';

function yyyyMMddDaysAgo(days: number): string {
  const d = new Date();
  d.setDate(d.getDate() - days);
  const p = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}${p(d.getMonth() + 1)}${p(d.getDate())}`;
}

function yyyyMMdd(d: Date): string {
  const p = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}${p(d.getMonth() + 1)}${p(d.getDate())}`;
}

function monthRange(year: number, month1to12: number): {
  startDate: string;
  endDate: string;
} {
  const start = new Date(year, month1to12 - 1, 1);
  const end = new Date(year, month1to12, 0);
  return { startDate: yyyyMMdd(start), endDate: yyyyMMdd(end) };
}

const CN_MONTH: Record<string, number> = {
  一: 1,
  二: 2,
  三: 3,
  四: 4,
  五: 5,
  六: 6,
  七: 7,
  八: 8,
  九: 9,
  十: 10,
  十一: 11,
  十二: 12,
};

/** 解析「昨天 / 前天 / 8月 / 上个月 / yyyyMMdd」→ 账单起止日 */
export function parseBillDatesFromText(message: string): {
  startDate?: string;
  endDate?: string;
} {
  const text = String(message || '');
  if (!text.trim()) return {};

  if (/昨天|昨日/.test(text)) {
    const d = yyyyMMddDaysAgo(1);
    return { startDate: d, endDate: d };
  }
  if (/前天/.test(text)) {
    const d = yyyyMMddDaysAgo(2);
    return { startDate: d, endDate: d };
  }
  if (/今天|今日/.test(text)) {
    const d = yyyyMMddDaysAgo(0);
    return { startDate: d, endDate: d };
  }

  const now = new Date();
  const thisYear = now.getFullYear();
  const thisMonth = now.getMonth() + 1;

  if (/本月|这个月/.test(text)) {
    return monthRange(thisYear, thisMonth);
  }
  if (/上月|上个月/.test(text)) {
    const y = thisMonth === 1 ? thisYear - 1 : thisYear;
    const m = thisMonth === 1 ? 12 : thisMonth - 1;
    return monthRange(y, m);
  }

  // 2026年8月 / 2026-08 / 2026/8
  const ym = text.match(/(20\d{2})\s*[-/年]?\s*(\d{1,2})\s*月(?!\s*\d)/);
  if (ym) {
    const y = Number(ym[1]);
    const m = Number(ym[2]);
    if (m >= 1 && m <= 12) return monthRange(y, m);
  }

  // 8月 / 08月（无年份：跨年后若本月已过该月用本年，否则用去年——「8月」在 9 月说 → 本年 8 月）
  const bareMonth = text.match(/(?<!\d)(1[0-2]|0?[1-9])\s*月(?!\s*\d)/);
  if (bareMonth) {
    const m = Number(bareMonth[1]);
    if (m >= 1 && m <= 12) {
      // 未来月（如 12 月说「1月」）用去年
      const y = m > thisMonth ? thisYear - 1 : thisYear;
      return monthRange(y, m);
    }
  }

  // 八月 / 十二月
  const cn = text.match(
    /(二十|十[一二]|[一二三四五六七八九十])\s*月(?!\s*\d)/
  );
  if (cn) {
    const raw = cn[1];
    let m = CN_MONTH[raw];
    if (!m && raw === '二十') m = 20;
    if (!m && raw.startsWith('十')) {
      const rest = raw.slice(1);
      m = rest ? 10 + (CN_MONTH[rest] || 0) : 10;
    }
    if (m && m >= 1 && m <= 12) {
      const y = m > thisMonth ? thisYear - 1 : thisYear;
      return monthRange(y, m);
    }
  }

  const range = text.match(
    /(\d{4})[-/年]?(\d{1,2})[-/月]?(\d{1,2})\s*[至到~\-—]\s*(\d{4})[-/年]?(\d{1,2})[-/月]?(\d{1,2})/
  );
  if (range) {
    const p = (y: string, m: string, d: string) =>
      `${y}${m.padStart(2, '0')}${d.padStart(2, '0')}`;
    return {
      startDate: p(range[1], range[2], range[3]),
      endDate: p(range[4], range[5], range[6]),
    };
  }

  const one = text.match(/(\d{4})[-/年](\d{1,2})[-/月](\d{1,2})日?/);
  if (one) {
    const d = `${one[1]}${one[2].padStart(2, '0')}${one[3].padStart(2, '0')}`;
    return { startDate: d, endDate: d };
  }

  const compact = text.match(/(?<![\d])(\d{8})(?![\d])/);
  if (compact) {
    return { startDate: compact[1], endDate: compact[1] };
  }

  return {};
}

/** 解析「N 元 / N 分」；未出现金额时返回 null（由 Skill 默认值兜底） */
export function parseAmountFenFromText(
  message: string,
  maxAmountFen: number
): number | { error: string } | null {
  const text = String(message || '');
  if (!text.trim()) return null;

  const yuan = text.match(/(\d+(?:\.\d+)?)\s*(?:元|块|圆)/);
  if (yuan) {
    const fen = Math.round(parseFloat(yuan[1]) * 100);
    if (!Number.isFinite(fen) || fen < 1) {
      return { error: '金额无效，请使用至少 1 分' };
    }
    if (fen > maxAmountFen) {
      return {
        error: `金额超过上限 ${maxAmountFen} 分（${(maxAmountFen / 100).toFixed(2)} 元），请改小金额`,
      };
    }
    return fen;
  }

  const fenMatch = text.match(/(\d+)\s*分/);
  if (fenMatch) {
    const fen = parseInt(fenMatch[1], 10);
    if (!Number.isFinite(fen) || fen < 1) {
      return { error: '金额至少 1 分' };
    }
    if (fen > maxAmountFen) {
      return { error: `金额超过上限 ${maxAmountFen} 分，请改小金额` };
    }
    return fen;
  }

  return null;
}

function preferRefundAmount(tool: SkillToolDefinition): boolean {
  if (tool.params?.refund_amount) return true;
  if (tool.params?.total_amount && !/refund/i.test(tool.api_id)) return false;
  return /refund/i.test(tool.id) || /refund/i.test(tool.api_id);
}

/** 话术推断下载中心 taskType */
export function parseTaskTypeFromText(message: string): string | undefined {
  const text = String(message || '');
  const explicit = text.match(
    /\b(TRAN_DETAIL|TRAN_SUM_DATE|TRAN_SUM_ORG_MER|TRAN_SUM_SHOP|TRAN_SUM_TER|TRAN_SUM_CHANNEL|TRAN_PAYMENT_DETAIL|STL_DETAIL|STL_SUM_DATE|STL_SUM_MER|STL_SUM_TERM|BILL_PAY_DETAIL|D0_DETAIL|SEP_TRAN_DETAIL|SEP_TRAN_SUM|ADJ_DETAIL|FAV_DETAIL)\b/i
  );
  if (explicit?.[1]) return explicit[1].toUpperCase();

  if (
    /交易汇总|按日汇总|汇总按日|按日期汇总|汇总账单|汇总对账|TRAN_SUM/i.test(
      text
    ) &&
    !/明细/.test(text)
  ) {
    return 'TRAN_SUM_DATE';
  }
  if (/交易明细|明细对账|明细账单|流水/.test(text)) {
    return 'TRAN_DETAIL';
  }
  // 「对账单」口语常指汇总类；未写明细/流水时优先 TRAN_SUM_DATE（许多商户仅配汇总模板）
  if (/对账单/.test(text) && !/明细|流水/.test(text)) {
    return 'TRAN_SUM_DATE';
  }
  // 口语「获取账单/对账」未指明类型：与 Skill 约定一致，缺省明细
  if (/账单|对账|下载中心/i.test(text)) {
    return 'TRAN_DETAIL';
  }
  return undefined;
}

/** 话术里的 key=value / key="value"（兼容逗号分隔） */
function parseKeyValuePairsFromText(text: string): Record<string, string> {
  const out: Record<string, string> = {};
  const re =
    /(?:^|[\s,;，；])([a-zA-Z_][\w]*)\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s,;，；"']+))/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(text)) !== null) {
    const key = m[1];
    const val = (m[2] ?? m[3] ?? m[4] ?? '').trim();
    if (key && val) out[key] = val;
  }
  return out;
}

const KV_ALIAS_TO_CONTEXT: Record<string, string> = {
  task_id: 'taskId',
  taskId: 'taskId',
  task_type: 'taskType',
  taskType: 'taskType',
  user_id: 'userId',
  userId: 'userId',
  start_date: 'startDate',
  startDate: 'startDate',
  end_date: 'endDate',
  endDate: 'endDate',
  file_path: 'filePath',
  filePath: 'filePath',
};

/**
 * 从用户话术里抽出可写入 context 的字段（配置驱动：仅当工具声明了对应 context 参数时）。
 * 支持 taskId="..." / taskType=TRAN_DETAIL 等显式赋值。
 */
export function extractContextHintsFromMessage(
  tool: SkillToolDefinition,
  message: string
): Record<string, string> {
  const text = String(message || '').trim();
  if (!text) return {};
  const out: Record<string, string> = {};
  const contextKeys = new Set<string>();
  for (const [rawName, source] of Object.entries(tool.params || {})) {
    if (source.type !== 'context') continue;
    contextKeys.add(source.contextKey || rawName);
  }
  if (!contextKeys.size) return {};

  const kv = parseKeyValuePairsFromText(text);
  for (const [rawKey, rawVal] of Object.entries(kv)) {
    const mapped = KV_ALIAS_TO_CONTEXT[rawKey] || rawKey;
    if (contextKeys.has(mapped)) {
      out[mapped] = rawVal;
    }
  }

  if (contextKeys.has('taskId') && !out.taskId) {
    const m =
      text.match(
        /(?:任务(?:\s*[Ii][Dd])?|taskId|task_id|状态)\s*[:：是为]?\s*(\d{10,})/i
      ) ||
      text.match(
        /(?:任务(?:\s*Id)?|taskId|task_id|状态)[^\d]{0,16}(\d{10,})/i
      ) ||
      text.match(/(?<![\d.])(\d{13,24})(?![\d.])/);
    if (m?.[1]) out.taskId = m[1];
  }

  if (
    (contextKeys.has('startDate') || contextKeys.has('endDate')) &&
    (!out.startDate || !out.endDate)
  ) {
    const dates = parseBillDatesFromText(text);
    if (dates.startDate && contextKeys.has('startDate') && !out.startDate) {
      out.startDate = dates.startDate;
    }
    if (dates.endDate && contextKeys.has('endDate') && !out.endDate) {
      out.endDate = dates.endDate;
    }
  }

  if (contextKeys.has('taskType') && !out.taskType) {
    const tt = parseTaskTypeFromText(text);
    if (tt) out.taskType = tt;
  }
  if (out.taskType) {
    const nt = normalizeNbillTaskType(out.taskType);
    if (nt) out.taskType = nt;
  }

  if (contextKeys.has('account_type') && !out.account_type) {
    const account = parseAccountTypeFromText(text);
    if (account) out.account_type = account;
  }
  if (contextKeys.has('trans_type') && !out.trans_type) {
    const trans = parseTransTypeFromText(text);
    if (trans) out.trans_type = trans;
  }
  if (tool.params?.refund_amount && !out.refund_amount) {
    const amount = parseAmountFenFromText(text, 1_000_000);
    if (typeof amount === 'number') out.refund_amount = String(amount);
  }

  if (contextKeys.has('orgCode') && !out.orgCode) {
    const org = text.match(
      /(?:机构号|机构代码|orgCode)\s*[:：=是为]?\s*([A-Za-z0-9_-]{2,32})/i
    );
    if (org?.[1]) out.orgCode = org[1];
  }
  if (contextKeys.has('merCupNo') && !out.merCupNo) {
    const cup = text.match(
      /(?:银联商户号|merCupNo)\s*[:：=是为]?\s*(822[A-Za-z0-9]+)/i
    );
    if (cup?.[1]) out.merCupNo = cup[1];
  }
  if (contextKeys.has('merInnerNo') && !out.merInnerNo) {
    const inner = text.match(
      /(?:内部商户号|拉卡拉内部商户号|merInnerNo)\s*[:：=是为]?\s*([A-Za-z0-9]+)/i
    );
    if (inner?.[1] && !/^822/.test(inner[1])) out.merInnerNo = inner[1];
  }
  // 822 开头是银联商户号。写进 merInnerNo 会被网关当成另一个字段。
  if (
    out.merInnerNo &&
    /^822/i.test(out.merInnerNo) &&
    contextKeys.has('merCupNo') &&
    !out.merCupNo
  ) {
    out.merCupNo = out.merInnerNo;
    delete out.merInnerNo;
  }
  if (contextKeys.has('merCupNo') && !out.merCupNo) {
    const bare = text.match(/(?<![A-Za-z0-9])(822[A-Za-z0-9]{8,})(?![A-Za-z0-9])/);
    if (bare?.[1]) out.merCupNo = bare[1];
  }

  return out;
}

/** 扫码 account_type：未提及则不填，由组参兜底为 ALIPAY */
export function parseAccountTypeFromText(message: string): string | undefined {
  const text = String(message || '');
  if (/云闪付|银联二维码|uqrcodepay/i.test(text)) return 'UQRCODEPAY';
  if (/微信|wechat|wxpay/i.test(text)) return 'WECHAT';
  if (/支付宝|alipay/i.test(text)) return 'ALIPAY';
  return undefined;
}

/** 扫码 trans_type：未提及则不填，由组参兜底为 41 */
export function parseTransTypeFromText(message: string): string | undefined {
  const text = String(message || '');
  if (/小程序/.test(text)) return '71';
  if (/jsapi|公众号|生活号/i.test(text)) return '51';
  if (/\bAPP\b|app支付/i.test(text)) return '61';
  if (/主扫|native|预下单|二维码|收款码/i.test(text)) return '41';
  return undefined;
}

/**
 * 从 input 抽取可覆盖字段。当前支持金额 → total_amount / refund_amount。
 */
export function extractSemanticParamsFromInput(options: {
  input?: string;
  tool: SkillToolDefinition;
  maxAmountFen: number;
}): { params: Record<string, unknown>; error?: string } {
  const input = options.input?.trim() || '';
  if (!input) return { params: {} };

  const params: Record<string, unknown> = {};
  const amount = parseAmountFenFromText(input, options.maxAmountFen);
  if (amount && typeof amount === 'object' && 'error' in amount) {
    return { params: {}, error: amount.error };
  }
  if (typeof amount === 'number') {
    const key = preferRefundAmount(options.tool) ? 'refund_amount' : 'total_amount';
    // 仅当工具策略里存在该字段，或明显是下单/退款类工具时写入
    if (
      options.tool.params?.[key] ||
      key === 'total_amount' ||
      key === 'refund_amount'
    ) {
      params[key] = amount;
    }
  }

  return { params };
}
