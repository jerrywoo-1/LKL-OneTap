/**
 * 按 Skill 工具定义解析请求参数
 */
import { resolveSkillExecutionCredentials } from '@/lib/credentials/resolve-credentials';
import { resolveCredentialParamValue } from '@/lib/credentials/field-schema';
import { resolveOpenPlatformUserId } from '@/lib/lakala-invoke-contract';
import { normalizeCheckoutUrl } from '@/lib/skills/normalize-checkout-url';
import {
  isValidReportPublicUrl,
  normalizeUploadPath,
} from '@/lib/skills/report-public-url';
import type {
  SkillParamSource,
  SkillToolDefinition,
} from '@/lib/skills/skill-definition';
import type { SkillContext } from '@/lib/skills/types';

function nowPlusMinutes(mins: number): string {
  const d = new Date(Date.now() + mins * 60_000);
  const p = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}${p(d.getMonth() + 1)}${p(d.getDate())}${p(d.getHours())}${p(d.getMinutes())}${p(d.getSeconds())}`;
}

function yyyyMMddDaysAgo(days: number): string {
  const d = new Date();
  d.setDate(d.getDate() - days);
  const p = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}${p(d.getMonth() + 1)}${p(d.getDate())}`;
}

function genOutOrderNo(): string {
  return `OX${Date.now()}${Math.floor(Math.random() * 900 + 100)}`;
}

function genOutRefundNo(): string {
  return `OXR${Date.now()}${Math.floor(Math.random() * 900 + 100)}`;
}

/** 分账/开通类商户流水号。按字段名给前缀，避免和收银单号混用。 */
function genBizSerial(name: string): string {
  const n = name.toLowerCase();
  const prefix = n.includes('cancel')
    ? 'CAN'
    : n.includes('fallback')
      ? 'FB'
      : n.includes('separate')
        ? 'SEP'
        : 'REQ';
  return `${prefix}${Date.now()}${Math.floor(Math.random() * 900 + 100)}`;
}

function maybeAsArray(value: unknown, asArray?: boolean): unknown {
  if (!asArray || value === undefined || value === null || value === '') {
    return value;
  }
  if (Array.isArray(value)) return value;
  return [value];
}

/** 下载中心 userId 与其它开放平台 userId 同一规则：拒绝登录名。 */
function resolveNbillUserId(credentials: {
  paramMap: Record<string, string>;
  merchant_no: string;
}): string | undefined {
  return resolveOpenPlatformUserId(credentials);
}

/** 下载中心 merIds/orgNos：WorkBuddy/档案侧多为逗号分隔字符串，勿强行包数组 */
function coerceNbillIdList(name: string, value: unknown): unknown {
  if (
    name !== 'merIds' &&
    name !== 'orgNos' &&
    name !== 'mer_ids' &&
    name !== 'org_nos'
  ) {
    return value;
  }
  if (Array.isArray(value)) {
    return value.map((x) => String(x).trim()).filter(Boolean).join(',');
  }
  if (value == null) return value;
  return String(value).trim();
}

function nbillHasMerIds(params: Record<string, unknown>): boolean {
  const v = params.merIds ?? params.mer_ids;
  return v != null && String(v).trim() !== '';
}

function nbillHasOrgNos(params: Record<string, unknown>): boolean {
  const v = params.orgNos ?? params.org_nos;
  return v != null && String(v).trim() !== '';
}

/**
 * 申请/列表：merIds 与 orgNos 二选一（同时传易滤空）。
 * 优先保留商户号；仅机构场景才留 orgNos。
 */
export function applyNbillMerOrgXor(params: Record<string, unknown>): void {
  if (nbillHasMerIds(params) && nbillHasOrgNos(params)) {
    delete params.orgNos;
    delete params.org_nos;
  }
}

/** 有 taskId 精查：不传 merIds/orgNos（与申请侧范围解耦，避免双过滤空列表） */
export function omitNbillMerOrg(params: Record<string, unknown>): void {
  delete params.merIds;
  delete params.orgNos;
  delete params.mer_ids;
  delete params.org_nos;
}

function yyyyMMddToday(): string {
  const d = new Date();
  const p = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}${p(d.getMonth() + 1)}${p(d.getDate())}`;
}

/** 从下载中心 taskId 前缀推断创建日（形如 2026090600024950800） */
export function inferCreateDateFromTaskId(raw: unknown): string | undefined {
  const s = String(raw ?? '').trim();
  const m = s.match(/^(\d{8})/);
  if (!m) return undefined;
  const d = m[1]!;
  const y = Number(d.slice(0, 4));
  const mo = Number(d.slice(4, 6));
  const day = Number(d.slice(6, 8));
  if (y < 2018 || y > 2100 || mo < 1 || mo > 12 || day < 1 || day > 31) {
    return undefined;
  }
  return d;
}

/** 会话上下文缺失时的测试兜底（不覆盖 auth_code 等必须人工提供的字段） */
function testFallbackForParam(name: string): unknown {
  if (name === 'out_order_no' || name === 'out_trade_no') return genOutOrderNo();
  if (name === 'out_refund_no') return genOutRefundNo();
  if (name === 'order_efficient_time') return nowPlusMinutes(30);
  if (name === 'total_amount' || name === 'refund_amount') return 1;
  if (name === 'account_type') return 'ALIPAY';
  if (name === 'trans_type') return '41';
  if (name === 'location_info') return { request_ip: '127.0.0.1' };
  if (name === 'subject') return 'OxAgent试跑';
  if (name === 'startDate' || name === 'endDate') return yyyyMMddDaysAgo(1);
  if (name === 'taskType') return 'TRAN_DETAIL';
  return undefined;
}

function contextHasTaskId(
  context: SkillContext | null | undefined,
  params: Record<string, unknown>,
  overrides?: Record<string, unknown> | null
): boolean {
  const pick = (v: unknown) =>
    v !== undefined && v !== null && String(v).trim() !== '';
  return (
    pick(overrides?.taskId) ||
    pick(params.taskId) ||
    pick(context?.taskId) ||
    pick((context as Record<string, unknown> | null | undefined)?.task_id)
  );
}

/** 按任务 Id 精查时勿用这些可选条件滤空（组参兜底 / 会话门闩共用） */
export const TASK_ID_QUERY_OPTIONAL_CONTEXT = new Set([
  'taskType',
  'task_type',
  'startDate',
  'endDate',
  'dateFrom',
  'dateTo',
  'date_from',
  'date_to',
]);

const TASK_ID_QUERY_SKIP_FALLBACK = TASK_ID_QUERY_OPTIONAL_CONTEXT;

const TASK_ID_QUERY_SKIP_DEBUG = new Set(['merIds', 'orgNos', 'mer_ids', 'org_nos']);

/** 账单日规范为 yyyyMMdd（兼容 2026-03-01 / 2026/03/01） */
export function normalizeYyyyMMdd(raw: unknown): string | undefined {
  if (raw === undefined || raw === null || raw === '') return undefined;
  const digits = String(raw).replace(/\D/g, '');
  if (/^\d{8}$/.test(digits)) return digits;
  const s = String(raw).trim();
  return s || undefined;
}

/** 规范下载中心 taskType（纠正常见无下划线写法 / Markdown 误读） */
export function normalizeNbillTaskType(raw: unknown): string | undefined {
  if (raw === undefined || raw === null) return undefined;
  const s = String(raw).trim();
  if (!s) return undefined;
  const compact = s.replace(/[\s_-]+/g, '').toUpperCase();
  const map: Record<string, string> = {
    TRANDETAIL: 'TRAN_DETAIL',
    TRANSUMDATE: 'TRAN_SUM_DATE',
    TRANSUMORGMER: 'TRAN_SUM_ORG_MER',
    TRANSUMSHOP: 'TRAN_SUM_SHOP',
    TRANSUMTER: 'TRAN_SUM_TER',
    TRANSUMCHANNEL: 'TRAN_SUM_CHANNEL',
    TRANPAYMENTDETAIL: 'TRAN_PAYMENT_DETAIL',
    STLDETAIL: 'STL_DETAIL',
    STLSUMDATE: 'STL_SUM_DATE',
    STLSUMMER: 'STL_SUM_MER',
    STLSUMTERM: 'STL_SUM_TERM',
    BILLPAYDETAIL: 'BILL_PAY_DETAIL',
    D0DETAIL: 'D0_DETAIL',
    SEPTRANDETAIL: 'SEP_TRAN_DETAIL',
    SEPTRANSUM: 'SEP_TRAN_SUM',
    ADJDETAIL: 'ADJ_DETAIL',
    FAVDETAIL: 'FAV_DETAIL',
  };
  if (map[compact]) return map[compact];
  if (/^[A-Z0-9_]+$/.test(s.toUpperCase()) && s.includes('_')) {
    return s.toUpperCase();
  }
  return s.toUpperCase().includes('_') ? s.toUpperCase() : map[compact] || s;
}

/** 会话是否已有 taskId（精查路径） */
export function skillContextHasTaskId(
  context: SkillContext | null | undefined
): boolean {
  return contextHasTaskId(context, {}, null);
}

/**
 * 工具声明的 context 参数中仍缺哪些。
 * - optional：空不阻塞
 * - any_of_group：同组有一个有值即整组满足
 * - 已有 taskId 精查时，taskType/日期等不作为阻塞项
 */
export function listMissingSkillContextParams(
  tool: SkillToolDefinition,
  context: SkillContext | null | undefined
): string[] {
  const lean = skillContextHasTaskId(context);
  const bag = (context || {}) as Record<string, unknown>;
  const ctxVal = (key: string) => {
    const val = bag[key];
    return !(val === undefined || val === null || val === '');
  };

  type CtxParam = { rawName: string; key: string; source: SkillParamSource };
  const required: CtxParam[] = [];
  const groups = new Map<string, CtxParam[]>();

  for (const [rawName, source] of Object.entries(tool.params || {})) {
    if (source.type !== 'context') continue;
    const key = source.contextKey || rawName;
    if (
      lean &&
      (TASK_ID_QUERY_OPTIONAL_CONTEXT.has(key) ||
        TASK_ID_QUERY_OPTIONAL_CONTEXT.has(rawName))
    ) {
      continue;
    }
    if (source.optional) continue;
    const item = { rawName, key, source };
    const group = source.any_of_group?.trim();
    if (group) {
      const list = groups.get(group) || [];
      list.push(item);
      groups.set(group, list);
      continue;
    }
    required.push(item);
  }

  const missing: string[] = [];
  for (const item of required) {
    if (!ctxVal(item.key)) missing.push(item.key);
  }
  for (const [, members] of groups) {
    if (members.some((m) => ctxVal(m.key))) continue;
    missing.push(members.map((m) => m.key).join('|'));
  }
  return missing;
}

export async function buildParamsFromToolDef(options: {
  tool: SkillToolDefinition;
  context?: SkillContext | null;
  /** 试跑/覆盖：优先于策略 */
  overrides?: Record<string, unknown>;
  maxAmountFen?: number;
  /** 试跑：体验参数 id；缺省用平台默认 */
  configId?: number | null;
  /** 对客：凭证组合 id */
  profileId?: number | null;
  ownerUserId?: string;
  /** 连接器锁定网关环境时覆盖凭证 env */
  gatewayEnv?: 'test' | 'prod' | null;
}): Promise<{
  params: Record<string, unknown>;
  error?: string;
  /** 凭证决定的网关环境 */
  env?: 'test' | 'prod';
}> {
  const {
    tool,
    context,
    overrides,
    maxAmountFen = 100,
    configId = null,
    profileId = null,
    ownerUserId = '',
    gatewayEnv = null,
  } = options;
  const params: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(overrides || {})) {
    const nk = String(k || '')
      .trim()
      .replace(/[\s-]+/g, '_');
    if (nk) params[nk] = v;
  }

  const { credentials, error: credError } = await resolveSkillExecutionCredentials({
    ownerUserId: ownerUserId || 'platform',
    profileId: profileId ?? null,
    experienceConfigId: configId ?? null,
  });
  if (credError || !credentials) {
    return { params: {}, error: credError || '凭证不可用' };
  }
  if (gatewayEnv === 'test' || gatewayEnv === 'prod') {
    credentials.env = gatewayEnv;
  }

  const missingCredentialParams: string[] = [];
  const leanTaskQuery = contextHasTaskId(context, params, overrides);

  for (const [rawName, source] of Object.entries(tool.params || {})) {
    const name = String(rawName || '')
      .trim()
      .replace(/[\s-]+/g, '_');
    if (!name) continue;
    if (params[name] !== undefined && params[name] !== null && params[name] !== '') {
      continue;
    }
    if (source.type === 'omit') continue;

    const isNbillQueryTool =
      /queryTaskList/i.test(tool.api_path || '') ||
      /query_task_list/i.test(tool.id) ||
      /query_task_list/i.test(tool.api_id);
    // 非查询：有 taskId 可跳过可选过滤。查询：WorkBuddy 实证仍需 merIds/日期/taskType
    if (
      leanTaskQuery &&
      !isNbillQueryTool &&
      (TASK_ID_QUERY_OPTIONAL_CONTEXT.has(name) ||
        TASK_ID_QUERY_SKIP_DEBUG.has(name))
    ) {
      continue;
    }

    if (source.type === 'fixed') {
      let val = source.value;
      if (
        name === 'location_info' &&
        typeof val === 'string' &&
        val.trim() &&
        !val.trim().startsWith('{')
      ) {
        val = { request_ip: val.trim() };
      } else if (
        name === 'location_info' &&
        typeof val === 'string' &&
        val.trim().startsWith('{')
      ) {
        try {
          val = JSON.parse(val);
        } catch {
          /* keep string */
        }
      }
      params[name] = coerceNbillIdList(
        name,
        maybeAsArray(val, source.asArray)
      );
      continue;
    }
    if (source.type === 'debug') {
      // 非查询 + 有 taskId：可跳过 merIds；查询类见下方 nbill 范围规则
      if (
        leanTaskQuery &&
        !isNbillQueryTool &&
        TASK_ID_QUERY_SKIP_DEBUG.has(name)
      ) {
        continue;
      }
      let val = resolveCredentialParamValue(name, credentials.paramMap);
      if (name === 'userId' || name === 'user_id') {
        val = resolveNbillUserId(credentials) ?? val;
      }
      if (val !== undefined && val !== null && val !== '') {
        params[name] = coerceNbillIdList(
          name,
          maybeAsArray(val, source.asArray)
        );
      } else if (
        // merIds/orgNos 二选一：缺一侧先不报错，组参结束后再校验
        name !== 'merIds' &&
        name !== 'orgNos' &&
        name !== 'mer_ids' &&
        name !== 'org_nos'
      ) {
        missingCredentialParams.push(rawName.trim() || name);
      }
      continue;
    }
    if (source.type === 'generate') {
      // 兼容旧数据：type=generate 但 generate 字段被规范化丢掉
      const g =
        source.generate ||
        (name === 'out_trade_no'
          ? 'out_trade_no'
          : name === 'out_order_no'
            ? 'out_order_no'
            : name === 'out_refund_no'
              ? 'out_refund_no'
              : name === 'order_efficient_time'
                ? 'order_efficient_time'
                : name === 'total_amount' || name === 'refund_amount'
                  ? 'total_amount_default'
                  : name === 'dateTo' || name === 'date_to'
                    ? 'today_yyyymmdd'
                    : undefined);
      if (g === 'out_order_no' || g === 'out_trade_no') {
        params[name] = maybeAsArray(genOutOrderNo(), source.asArray);
      } else if (g === 'out_refund_no') {
        params[name] = maybeAsArray(genOutRefundNo(), source.asArray);
      } else if (g === 'order_efficient_time') {
        params[name] = maybeAsArray(nowPlusMinutes(30), source.asArray);
      } else if (g === 'total_amount_default') {
        params[name] = maybeAsArray(1, source.asArray);
      } else if (g === 'biz_serial') {
        params[name] = maybeAsArray(genBizSerial(name), source.asArray);
      } else if (g === 'today_yyyymmdd') {
        params[name] = yyyyMMddToday();
      } else if (name === 'out_trade_no' || name === 'out_order_no') {
        params[name] = maybeAsArray(genOutOrderNo(), source.asArray);
      }
      continue;
    }
    if (source.type === 'context') {
      const key = (source.contextKey || name) as keyof SkillContext;
      const bag = context as Record<string, unknown> | null | undefined;
      let ctxVal = context?.[key];
      if (name === 'refund_amount') {
        const spoken = bag?.refund_amount;
        if (spoken !== undefined && spoken !== null && String(spoken) !== '') {
          ctxVal = spoken as SkillContext[keyof SkillContext];
        } else if (ctxVal === undefined || ctxVal === null || ctxVal === '') {
          const original = bag?.total_amount;
          if (original !== undefined && original !== null && String(original) !== '') {
            ctxVal = original as SkillContext[keyof SkillContext];
          }
        }
      }
      if (ctxVal !== undefined && ctxVal !== null && ctxVal !== '') {
        // refund_amount 等常要字符串
        if (name === 'refund_amount' || name === 'total_amount') {
          const n = Number(ctxVal);
          if (Number.isFinite(n)) {
            if (n > maxAmountFen) {
              return {
                params: {},
                error: `金额超过上限 ${maxAmountFen} 分`,
              };
            }
            params[name] = maybeAsArray(
              name === 'refund_amount' ? String(Math.floor(n)) : Math.floor(n),
              source.asArray
            );
          } else {
            params[name] = coerceNbillIdList(
              name,
              maybeAsArray(ctxVal, source.asArray)
            );
          }
        } else {
          params[name] = coerceNbillIdList(
            name,
            maybeAsArray(ctxVal, source.asArray)
          );
        }
      } else {
        const isNbillAsk =
          /askForTask/i.test(tool.api_path || '') ||
          /ask_for_task/i.test(tool.id) ||
          /ask_for_task/i.test(tool.api_id);
        // 有 taskId 时：非查询、非申请可跳过日期/类型兜底；申请写操作永远需要账单区间+taskType
        if (
          leanTaskQuery &&
          !isNbillQueryTool &&
          !isNbillAsk &&
          TASK_ID_QUERY_SKIP_FALLBACK.has(name)
        ) {
          continue;
        }
        // dateFrom：无 startDate 时用今天（创建日维度）
        if (name === 'dateFrom' || name === 'date_from') {
          params[name] = yyyyMMddToday();
          continue;
        }
        // 存量 Skill 常把必填标成 context；会话为空时给测试友好兜底，避免试跑必挂
        const fallback = testFallbackForParam(name);
        if (fallback !== undefined) {
          params[name] = coerceNbillIdList(
            name,
            maybeAsArray(fallback, source.asArray)
          );
        }
      }
    }
  }

  // 覆盖/遗留数组形态的 merIds/orgNos 统一成字符串
  for (const k of ['merIds', 'orgNos', 'mer_ids', 'org_nos']) {
    if (params[k] !== undefined) {
      params[k] = coerceNbillIdList(k, params[k]);
    }
  }

  // 规范 taskType
  if (params.taskType != null) {
    const nt = normalizeNbillTaskType(params.taskType);
    if (nt) params.taskType = nt;
  }

  // askForTask：无论 Skill 是否声明 context 字段，都保证账单日/类型进请求
  {
    const isNbillAsk =
      /askForTask/i.test(tool.api_path || '') ||
      /ask_for_task/i.test(tool.id) ||
      /ask_for_task/i.test(tool.api_id);
    if (isNbillAsk) {
      const ctxBag = context as Record<string, unknown> | null | undefined;
      if (params.taskType == null || params.taskType === '') {
        const nt = normalizeNbillTaskType(ctxBag?.taskType) || 'TRAN_DETAIL';
        params.taskType = nt;
      }
      if (params.startDate == null || params.startDate === '') {
        params.startDate =
          normalizeYyyyMMdd(ctxBag?.startDate) || yyyyMMddDaysAgo(1);
      } else {
        params.startDate =
          normalizeYyyyMMdd(params.startDate) || params.startDate;
      }
      if (params.endDate == null || params.endDate === '') {
        params.endDate =
          normalizeYyyyMMdd(ctxBag?.endDate) || params.startDate;
      } else {
        params.endDate = normalizeYyyyMMdd(params.endDate) || params.endDate;
      }
    }
  }

  /**
   * 下载中心 queryTaskList：
   * - 有 taskId：只带 Id + 创建日窗 + userId，不传 merIds/orgNos（申请为二选一，双传易空）
   * - 无 taskId：merIds|orgNos 二选一 + 创建日窗；可默认 TRAN_DETAIL
   */
  const isNbillQuery =
    /queryTaskList/i.test(tool.api_path || '') ||
    /query_task_list/i.test(tool.id) ||
    /query_task_list/i.test(tool.api_id);
  const isNbillAsk =
    /askForTask/i.test(tool.api_path || '') ||
    /ask_for_task/i.test(tool.id) ||
    /ask_for_task/i.test(tool.api_id);
  if (isNbillQuery) {
    const hasTaskId = contextHasTaskId(context, params, overrides);
    if (hasTaskId) {
      omitNbillMerOrg(params);
    } else {
      if (params.merIds == null || params.merIds === '') {
        const m =
          resolveCredentialParamValue('merIds', credentials.paramMap) ||
          credentials.merchant_no;
        if (m) params.merIds = coerceNbillIdList('merIds', m);
      }
      if (params.orgNos == null || params.orgNos === '') {
        const o =
          resolveCredentialParamValue('orgNos', credentials.paramMap) ||
          credentials.org_no;
        if (o) params.orgNos = coerceNbillIdList('orgNos', o);
      }
      applyNbillMerOrgXor(params);
    }
    const today = yyyyMMddToday();
    const taskIdRaw =
      params.taskId ??
      overrides?.taskId ??
      context?.taskId ??
      (context as Record<string, unknown> | null | undefined)?.task_id;
    const fromTaskId = inferCreateDateFromTaskId(taskIdRaw);
    // 创建日窗口：与账单 startDate/endDate 解耦（queryTaskList 按任务创建日过滤）
    params.dateTo = today;
    if (fromTaskId) {
      // 精查：创建日窗以 taskId 前缀日为主，略放宽 1 天防跨日边界
      const dayBefore = (() => {
        const y = Number(fromTaskId.slice(0, 4));
        const m = Number(fromTaskId.slice(4, 6));
        const d = Number(fromTaskId.slice(6, 8));
        const dt = new Date(y, m - 1, d);
        dt.setDate(dt.getDate() - 1);
        const p2 = (n: number) => String(n).padStart(2, '0');
        return `${dt.getFullYear()}${p2(dt.getMonth() + 1)}${p2(dt.getDate())}`;
      })();
      params.dateFrom = dayBefore <= today ? dayBefore : fromTaskId;
    } else {
      params.dateFrom = yyyyMMddDaysAgo(7);
    }
    if (
      (params.taskType == null || params.taskType === '') &&
      context?.taskType &&
      !hasTaskId
    ) {
      const nt = normalizeNbillTaskType(context.taskType);
      if (nt) params.taskType = nt;
    }
    // 有 taskId 精查：省略 taskType（会话残留/默认枚举最易滤空）；无 Id 才默认明细
    if (hasTaskId) {
      delete params.taskType;
    } else if (params.taskType == null || params.taskType === '') {
      params.taskType = 'TRAN_DETAIL';
    }
    // 查询 userId：若仍是登录名，强制商户号
    const nbillUid = resolveNbillUserId(credentials);
    if (nbillUid) params.userId = nbillUid;
    if (params.page == null) params.page = '1';
    if (params.size == null) params.size = '20';
  } else if (isNbillAsk) {
    // 申请：与工作台一致，merIds|orgNos 二选一（优先商户号）
    if (params.merIds == null || params.merIds === '') {
      const m =
        resolveCredentialParamValue('merIds', credentials.paramMap) ||
        credentials.merchant_no;
      if (m) params.merIds = coerceNbillIdList('merIds', m);
    }
    if (params.orgNos == null || params.orgNos === '') {
      const o =
        resolveCredentialParamValue('orgNos', credentials.paramMap) ||
        credentials.org_no;
      if (o) params.orgNos = coerceNbillIdList('orgNos', o);
    }
    applyNbillMerOrgXor(params);
  } else if (
    /ossTokenRequest/i.test(tool.api_path || '') ||
    /oss_token/i.test(tool.id) ||
    /oss_token/i.test(tool.api_id)
  ) {
    // 网关把 merIds（或 orgNos）当作角色权限校验参数；只传 userId 会 OP90001
    if (!nbillHasMerIds(params) && !nbillHasOrgNos(params)) {
      if (credentials.merchant_no) params.merIds = credentials.merchant_no;
      else if (credentials.org_no) params.orgNos = credentials.org_no;
    }
    applyNbillMerOrgXor(params);
    const nbillUid = resolveNbillUserId(credentials);
    if (nbillUid) params.userId = nbillUid;
  } else if (leanTaskQuery) {
    for (const k of TASK_ID_QUERY_OPTIONAL_CONTEXT) {
      delete params[k];
    }
  }

  for (const f of tool.omit_fields || []) {
    delete params[f];
  }
  delete params.vpos_id;
  delete params.__userMessage;

  if (
    (params.orgCode == null || String(params.orgCode).trim() === '') &&
    /orgCode/.test(Object.keys(tool.params || {}).join(','))
  ) {
    const org = resolveCredentialParamValue('orgCode', credentials.paramMap);
    if (org) params.orgCode = org;
  }

  // 金额闸
  for (const key of ['total_amount', 'refund_amount']) {
    if (params[key] != null) {
      const n = Number(params[key]);
      if (Number.isFinite(n) && n > maxAmountFen) {
        return { params: {}, error: `金额超过上限 ${maxAmountFen} 分` };
      }
    }
  }

  if (missingCredentialParams.length > 0) {
    const hints = missingCredentialParams.map((name) => {
      if (name === 'userId' || name === 'user_id') {
        return `${name}：请在「工具 → 连接器 → 拉卡拉开放平台」的商户信息或开发参数里填写「下载中心用户 Id」(user_id)`;
      }
      if (name === 'merIds' || name === 'merchant_no') {
        return `${name}：请在「工具 → 连接器 → 拉卡拉开放平台 → 商户信息」填写商户号`;
      }
      if (name === 'orgNos' || name === 'org_no' || name === 'channel_id') {
        return `${name}：请在「工具 → 连接器 → 拉卡拉开放平台 → 渠道信息」填写渠道号`;
      }
      if (name === 'term_no') {
        return `${name}：请在「工具 → 连接器 → 拉卡拉开放平台 → 商户信息」填写终端号`;
      }
      return `${name}：请在凭证中配置对应字段`;
    });
    return {
      params: {},
      error: `凭证缺少必填注入项：\n- ${hints.join('\n- ')}`,
      env: credentials.env,
    };
  }

  // 申请：merIds|orgNos 至少其一（二选一已在上方处理）
  if (isNbillAsk && !nbillHasMerIds(params) && !nbillHasOrgNos(params)) {
    return {
      params: {},
      error:
        '凭证缺少必填注入项：下载中心申请需商户号(merIds)或机构号(orgNos)二选一',
      env: credentials.env,
    };
  }

  return { params, env: credentials.env };
}

export function applyCaptureToContext(
  context: SkillContext,
  capture: string[] | undefined,
  respData: Record<string, unknown> | undefined
): SkillContext {
  if (!respData || !capture?.length) return { ...context, pending: null };
  const next: SkillContext = { ...context, pending: null };
  const bag = next as Record<string, unknown>;
  for (const key of capture) {
    if (respData[key] === undefined) continue;
    const v = respData[key];
    if (key === 'total_amount') {
      next.total_amount = Number(v);
    } else if (key === 'counter_url' && typeof v === 'string') {
      next.counter_url = normalizeCheckoutUrl(v);
    } else if (key === 'reportPublicUrl' && typeof v === 'string') {
      if (isValidReportPublicUrl(v)) {
        bag.reportPublicUrl = normalizeUploadPath(v);
      }
    } else if (typeof v === 'string' || typeof v === 'number') {
      bag[key] = v;
    }
  }
  return next;
}
