import {
  executeViaPlatformDebug,
  extractBizPayload,
} from '@/lib/skills/execute-via-debug';
import {
  normalizeCheckoutUrl,
  normalizeSummaryUrls,
} from '@/lib/skills/normalize-checkout-url';
import { recordSkillInvocation } from '@/lib/skills/skill-invocation-log';
import { getSkillDefinition } from '@/lib/skills/skill-definition-store';
import type { SkillDefinition } from '@/lib/skills/skill-definition';
import {
  getSkillRuntimeConfig,
  type SkillRuntimeConfig,
} from '@/lib/skills/skill-settings';
import type {
  SkillContext,
  SkillCredentialBinding,
  SkillToolResult,
  SkillTurnResult,
} from '@/lib/skills/types';

const SKILL_ID = 'counter-checkout';
const TOOL_LABELS: Record<string, string> = {
  counter_order_create: '收银台下单',
  counter_order_query: '支付状态查询',
  counter_order_close: '订单关单',
  refund_create: '订单退款',
  refund_query: '退款状态查询',
};

const ORDER_STATUS_LABEL: Record<string, string> = {
  '0': '待支付',
  '1': '支付中',
  '2': '支付成功',
  '3': '支付失败',
  '4': '已过期',
  '5': '已取消',
  '6': '部分/全部退款',
  '7': '已关闭',
};

function nowPlusMinutes(mins: number): string {
  const d = new Date(Date.now() + mins * 60_000);
  const p = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}${p(d.getMonth() + 1)}${p(d.getDate())}${p(d.getHours())}${p(d.getMinutes())}${p(d.getSeconds())}`;
}

function genOutOrderNo(): string {
  return `OX${Date.now()}${Math.floor(Math.random() * 900 + 100)}`;
}

function genOutRefundNo(): string {
  return `OXR${Date.now()}${Math.floor(Math.random() * 900 + 100)}`;
}

function parseAmountFen(
  message: string,
  maxAmountFen: number,
  fallback = 1
): number | { error: string } {
  const yuan = message.match(/(\d+(?:\.\d+)?)\s*元/);
  if (yuan) {
    const fen = Math.round(parseFloat(yuan[1]) * 100);
    if (!Number.isFinite(fen) || fen < 1) return { error: '金额无效，请使用至少 1 分' };
    if (fen > maxAmountFen) {
      return {
        error: `演示金额上限为 ${maxAmountFen} 分（${(maxAmountFen / 100).toFixed(2)} 元），请改小金额`,
      };
    }
    return fen;
  }
  const fenMatch = message.match(/(\d+)\s*分/);
  if (fenMatch) {
    const fen = parseInt(fenMatch[1], 10);
    if (fen > maxAmountFen) {
      return { error: `演示金额上限为 ${maxAmountFen} 分，请改小金额` };
    }
    if (fen < 1) return { error: '金额至少 1 分' };
    return fen;
  }
  return fallback;
}

import {
  isSkillCancel,
  isSkillConfirm,
} from '@/lib/skills/confirm-intent';

function isExplainOnly(message: string): boolean {
  return /怎么用|如何对接|参数说明|什么意思|文档|字段含义|接口说明/.test(message);
}

type Intent =
  | { type: 'create'; amount: number; alsoQuery?: boolean }
  | { type: 'query' }
  | { type: 'close' }
  | { type: 'refund'; amount?: number }
  | { type: 'refund_query' }
  | { type: 'confirm' }
  | { type: 'cancel' }
  | { type: 'help' }
  | { type: 'explain' }
  | { type: 'unknown' };

function hitsTrigger(message: string, triggers: string[] | undefined): boolean {
  if (!triggers?.length) return false;
  return triggers.some((w) => w && message.includes(w));
}

function toolTriggers(
  def: SkillDefinition | null | undefined,
  toolId: string
): string[] {
  return def?.tools.find((t) => t.id === toolId)?.triggers || [];
}

function classifyIntent(
  message: string,
  maxAmountFen: number,
  def?: SkillDefinition | null
): Intent {
  const t = message.trim();
  if (!t) return { type: 'unknown' };
  if (isExplainOnly(t)) return { type: 'explain' };
  if (isSkillCancel(t)) return { type: 'cancel' };
  if (isSkillConfirm(t)) return { type: 'confirm' };
  if (/帮助|能做什么|怎么用这个skill|技能说明/i.test(t)) return { type: 'help' };

  if (
    hitsTrigger(t, toolTriggers(def, 'refund_query')) ||
    /退款查询|查退款|退货查询|退款状态/.test(t)
  ) {
    return { type: 'refund_query' };
  }
  if (
    (hitsTrigger(t, toolTriggers(def, 'refund_create')) || /退款|退货/.test(t)) &&
    !/查询|怎么|如何/.test(t)
  ) {
    const amount = parseAmountFen(t, maxAmountFen, 0);
    if (typeof amount === 'object') return { type: 'refund' };
    return { type: 'refund', amount: amount > 0 ? amount : undefined };
  }
  if (
    hitsTrigger(t, toolTriggers(def, 'counter_order_close')) ||
    /关单|关闭订单|关闭这/.test(t)
  ) {
    return { type: 'close' };
  }
  if (
    (hitsTrigger(t, toolTriggers(def, 'counter_order_query')) ||
      /查询|查一下|查下|支付状态|订单状态|查单/.test(t)) &&
    !/退款/.test(t)
  ) {
    return { type: 'query' };
  }
  if (
    hitsTrigger(t, toolTriggers(def, 'counter_order_create')) ||
    /下单|创建订单|收银台|测试单|体验单|生成.*链接|counter_url/.test(t) ||
    /下一笔|来一笔|下个单|来个单/.test(t) ||
    (/(?:元|分)/.test(t) && /订单|单子|支付/.test(t))
  ) {
    const amount = parseAmountFen(t, maxAmountFen, 1);
    if (typeof amount === 'object') {
      return { type: 'create', amount: -1 };
    }
    const alsoQuery = /然后查|并查询|再查/.test(t);
    return { type: 'create', amount, alsoQuery };
  }
  return { type: 'unknown' };
}

const HELP_SUGGESTIONS = [
  '帮我下一笔 1 分的收银台测试单',
  '查一下刚才那笔支付状态',
  '把刚才那笔关了',
  '对刚才成功单退 1 分',
  '查退款状态',
];

function helpText(cfg: SkillRuntimeConfig): string {
  const confirmHint =
    cfg.require_confirm_close || cfg.require_confirm_refund
      ? '关单/退款会先复述参数，请确认后再执行。'
      : '关单/退款将直接执行（管理端已关闭二次确认）。';
  return [
    '已启用 **聚合收银台全流程** Skill（测试环境，商户号等复用默认调试参数，不传 vpos_id）。',
    '',
    '可点击下方选项快速体验，或直接输入指令。',
    '',
    `单笔金额上限 ${cfg.max_amount_fen} 分。${confirmHint}`,
    '若只要接口讲解，可将 Skill 切回「无」。',
  ].join('\n');
}

async function callTool(
  tool: string,
  apiId: string,
  bodyParams: Record<string, unknown>,
  credentials?: SkillCredentialBinding | null
): Promise<SkillToolResult> {
  const res = await executeViaPlatformDebug({
    apiId,
    bodyParams,
    profileId: credentials?.profileId ?? null,
    ownerUserId: credentials?.ownerUserId,
    gatewayEnv: credentials?.gatewayEnv ?? null,
  });
  const biz = extractBizPayload(res.data);
  const ok = Boolean(res.success && biz.code === '000000');
  void recordSkillInvocation({
    skillId: SKILL_ID,
    toolName: tool,
    apiId,
    ok,
    code: biz.code,
  });
  return {
    tool,
    apiId,
    ok,
    code: biz.code,
    msg: biz.msg || res.error,
    summary: biz.resp_data
      ? pickSummary(apiId, biz.resp_data)
      : undefined,
    error: ok ? undefined : res.error || biz.msg || '调用失败',
  };
}

function pickSummary(apiId: string, data: Record<string, unknown>): Record<string, unknown> {
  const keys =
    apiId === 'counter_order_create'
      ? ['out_order_no', 'pay_order_no', 'counter_url', 'total_amount', 'merchant_no', 'order_efficient_time']
      : apiId === 'counter_order_query'
        ? ['out_order_no', 'pay_order_no', 'order_status', 'total_amount', 'merchant_no']
        : apiId === 'counter_order_close'
          ? ['out_order_no', 'pay_order_no', 'order_status', 'merchant_no']
          : apiId === 'refund_create' || apiId === 'refund_query'
            ? ['out_refund_no', 'refund_no', 'refund_status', 'refund_amount']
            : Object.keys(data).slice(0, 8);
  const out: Record<string, unknown> = {};
  for (const k of keys) {
    if (data[k] !== undefined) out[k] = data[k];
  }
  return normalizeSummaryUrls(out) || out;
}

function mergeContext(prev: SkillContext, tool: SkillToolResult): SkillContext {
  const next = { ...prev, pending: null as SkillContext['pending'] };
  const s = tool.summary || {};
  if (typeof s.merchant_no === 'string') next.merchant_no = s.merchant_no;
  if (typeof s.out_order_no === 'string') next.out_order_no = s.out_order_no;
  if (typeof s.pay_order_no === 'string') next.pay_order_no = s.pay_order_no;
  if (typeof s.counter_url === 'string') {
    next.counter_url = normalizeCheckoutUrl(s.counter_url);
  }
  if (s.total_amount != null) next.total_amount = Number(s.total_amount);
  if (typeof s.out_refund_no === 'string') next.out_refund_no = s.out_refund_no;
  if (typeof s.refund_no === 'string') next.refund_no = s.refund_no;
  if (typeof s.refund_status === 'string') next.refund_status = s.refund_status;
  return next;
}

function formatToolBlock(r: SkillToolResult): string {
  const label = TOOL_LABELS[r.tool] || r.tool;
  if (!r.ok) {
    return `### ${label}\n失败：\`${r.code || '—'}\` ${r.error || r.msg || ''}`;
  }
  const lines = Object.entries(r.summary || {}).map(([k, v]) => {
    // 字段名用反引号，避免 markdown 把 out_order_no 里的 _ 吃成斜体
    if (typeof v === 'string' && /^https?:\/\//i.test(v)) {
      const url = normalizeCheckoutUrl(v);
      return `- \`${k}\`：${url}`;
    }
    return `- \`${k}\`：${typeof v === 'string' ? v : JSON.stringify(v)}`;
  });
  if (r.summary?.order_status != null) {
    const st = String(r.summary.order_status);
    lines.push(`- **状态释义**：${ORDER_STATUS_LABEL[st] || st}`);
  }
  return `### ${label}\n成功（\`${r.code}\`）\n${lines.join('\n')}`;
}

export async function runCounterCheckoutTurn(params: {
  message: string;
  context?: SkillContext | null;
  credentials?: SkillCredentialBinding | null;
}): Promise<SkillTurnResult> {
  const message = params.message.trim();
  let ctx: SkillContext = { ...(params.context || {}) };
  const tools: SkillToolResult[] = [];
  const steps: string[] = ['Skill：聚合收银台全流程'];
  const credentials = params.credentials ?? null;

  const cfg =
    (await getSkillRuntimeConfig(SKILL_ID)) ||
    ({
      enabled: true,
      env: 'test',
      max_amount_fen: 100,
      require_confirm_close: true,
      require_confirm_refund: true,
    } satisfies SkillRuntimeConfig);

  const def = await getSkillDefinition(SKILL_ID);
  const helpSuggestions =
    def?.help_suggestions?.length ? def.help_suggestions : HELP_SUGGESTIONS;

  if (!cfg.enabled) {
    return {
      handled: true,
      content: '「聚合收银台全流程」Skill 已在管理端停用。请联系管理员在「AI Agent → Skill」中启用。',
      context: ctx,
      tools,
      steps,
    };
  }

  const maxAmount = cfg.max_amount_fen;
  const intent = classifyIntent(message, maxAmount, def);

  if (intent.type === 'explain') {
    return { handled: false };
  }

  if (intent.type === 'help' || intent.type === 'unknown') {
    if (intent.type === 'unknown' && message.length > 0) {
      steps.push('未识别具体动作 → 说明用法');
      return {
        handled: true,
        content: `${helpText(cfg)}\n\n未识别到明确动作，可先点选下方选项。`,
        context: ctx,
        tools,
        steps,
        suggestions: helpSuggestions,
      };
    }
    steps.push('展示 Skill 用法');
    return {
      handled: true,
      content: helpText(cfg),
      context: ctx,
      tools,
      steps,
      suggestions: helpSuggestions,
    };
  }

  if (intent.type === 'cancel') {
    if (!ctx.pending) {
      return {
        handled: true,
        content: '当前没有待确认的关单/退款操作。',
        context: ctx,
        tools,
        steps,
      };
    }
    const summary = ctx.pending.summary;
    ctx.pending = null;
    steps.push('用户取消待确认操作');
    return {
      handled: true,
      content: `已取消 **${summary || '待确认操作'}**，未执行任何写操作。`,
      context: ctx,
      tools,
      steps,
      suggestions: helpSuggestions,
    };
  }

  if (intent.type === 'confirm') {
    if (!ctx.pending) {
      return {
        handled: true,
        content: '当前没有待确认的关单/退款操作。可以说「帮我下一笔测试单」开始。',
        context: ctx,
        tools,
        steps,
      };
    }
    const pending = ctx.pending;
    steps.push(`确认执行：${TOOL_LABELS[pending.action] || pending.action}`);
    const result = await callTool(pending.action, pending.action, pending.params, credentials);
    tools.push(result);
    ctx = mergeContext(ctx, result);
    ctx.pending = null;
    return {
      handled: true,
      content: `${formatToolBlock(result)}\n\n${result.ok ? '操作已完成。' : '请根据错误信息排查，或到调试面板用同一默认参数对照。'}`,
      context: ctx,
      tools,
      steps,
      suggestions: result.ok
        ? pending.action === 'counter_order_close'
          ? ['查一下刚才那笔支付状态', '帮我下一笔 1 分的收银台测试单']
          : ['查退款状态', '查一下刚才那笔支付状态']
        : helpSuggestions,
    };
  }

  if (intent.type === 'create') {
    if (intent.amount < 0) {
      const parsed = parseAmountFen(message, maxAmount, 1);
      return {
        handled: true,
        content: typeof parsed === 'object' ? parsed.error : '金额无效',
        context: ctx,
        tools,
        steps,
      };
    }
    if (intent.amount > maxAmount) {
      return {
        handled: true,
        content: `演示金额上限为 ${maxAmount} 分`,
        context: ctx,
        tools,
        steps,
      };
    }

    const out_order_no = genOutOrderNo();
    steps.push(`调用 ${TOOL_LABELS.counter_order_create}`);
    const create = await callTool('counter_order_create', 'counter_order_create', {
      out_order_no,
      total_amount: intent.amount,
      order_efficient_time: nowPlusMinutes(30),
      order_info: 'OxAgent收银台体验单',
      support_refund: 1,
      support_repeat_pay: 1,
    }, credentials);
    tools.push(create);
    ctx = mergeContext(ctx, create);

    let content = formatToolBlock(create);
    let nextSuggestions: string[] = helpSuggestions;
    if (create.ok) {
      content +=
        '\n\n可点击上方 `counter_url` 打开收银台体验。测试环境微信可能无法完成真实支付（属环境限制）。';
      nextSuggestions = ['查一下刚才那笔支付状态', '把刚才那笔关了'];
      if (intent.alsoQuery && create.summary?.pay_order_no) {
        steps.push(`调用 ${TOOL_LABELS.counter_order_query}`);
        const query = await callTool('counter_order_query', 'counter_order_query', {
          pay_order_no: create.summary.pay_order_no,
          out_order_no: create.summary.out_order_no,
        }, credentials);
        tools.push(query);
        ctx = mergeContext(ctx, query);
        content += `\n\n${formatToolBlock(query)}`;
        nextSuggestions = ['把刚才那笔关了', '对刚才成功单退 1 分'];
      }
    } else {
      content += '\n\n请确认默认调试参数可用，并在调试面板手动试一次「收银台订单创建」。';
    }
    return {
      handled: true,
      content,
      context: ctx,
      tools,
      steps,
      suggestions: nextSuggestions,
    };
  }

  if (intent.type === 'query') {
    const pay_order_no = ctx.pay_order_no;
    const out_order_no = ctx.out_order_no;
    if (!pay_order_no && !out_order_no) {
      return {
        handled: true,
        content: '还没有可查询的订单。可先点选下方选项下单。',
        context: ctx,
        tools,
        steps,
        suggestions: ['帮我下一笔 1 分的收银台测试单'],
      };
    }
    steps.push(`调用 ${TOOL_LABELS.counter_order_query}`);
    const query = await callTool('counter_order_query', 'counter_order_query', {
      ...(pay_order_no ? { pay_order_no } : {}),
      ...(out_order_no ? { out_order_no } : {}),
    }, credentials);
    tools.push(query);
    ctx = mergeContext(ctx, query);
    return {
      handled: true,
      content: formatToolBlock(query),
      context: ctx,
      tools,
      steps,
      suggestions: ['把刚才那笔关了', '对刚才成功单退 1 分', '帮我下一笔 1 分的收银台测试单'],
    };
  }

  if (intent.type === 'close') {
    const pay_order_no = ctx.pay_order_no;
    const out_order_no = ctx.out_order_no;
    if (!pay_order_no && !out_order_no) {
      return {
        handled: true,
        content: '没有可关闭的订单上下文。请先下单，或提供会话内刚创建的单号。',
        context: ctx,
        tools,
        steps,
      };
    }
    const params: Record<string, unknown> = {
      ...(pay_order_no ? { pay_order_no } : {}),
      ...(out_order_no ? { out_order_no } : {}),
    };
    if (!cfg.require_confirm_close) {
      steps.push(`直接执行 ${TOOL_LABELS.counter_order_close}`);
      const result = await callTool('counter_order_close', 'counter_order_close', params, credentials);
      tools.push(result);
      ctx = mergeContext(ctx, result);
      return {
        handled: true,
        content: formatToolBlock(result),
        context: ctx,
        tools,
        steps,
        suggestions: ['查一下刚才那笔支付状态'],
      };
    }
    ctx.pending = {
      action: 'counter_order_close',
      params,
      summary: `关单：pay_order_no=${pay_order_no || '—'} / out_order_no=${out_order_no || '—'}`,
    };
    steps.push('等待确认关单');
    return {
      handled: true,
      content: `即将关闭订单：\n- pay_order_no：\`${pay_order_no || '—'}\`\n- out_order_no：\`${out_order_no || '—'}\`\n\n请确认是否执行：`,
      context: ctx,
      tools,
      steps,
      suggestions: ['确认', '取消'],
    };
  }

  if (intent.type === 'refund') {
    const out_order_no = ctx.out_order_no;
    if (!out_order_no) {
      return {
        handled: true,
        content:
          '退款需要原商户订单号。请先在本 Skill 下完成支付成功的下单，或确保上下文中有 `out_order_no`。',
        context: ctx,
        tools,
        steps,
      };
    }
    let amount = intent.amount ?? ctx.total_amount ?? 1;
    if (amount > maxAmount) {
      return {
        handled: true,
        content: `演示退款金额上限为 ${maxAmount} 分`,
        context: ctx,
        tools,
        steps,
      };
    }
    const out_refund_no = genOutRefundNo();
    const params: Record<string, unknown> = {
      out_refund_no,
      refund_amount: String(amount),
      refund_reason: 'OxAgent收银台体验退款',
      origin_out_order_no: out_order_no,
    };
    if (!cfg.require_confirm_refund) {
      steps.push(`直接执行 ${TOOL_LABELS.refund_create}`);
      const result = await callTool('refund_create', 'refund_create', params, credentials);
      tools.push(result);
      ctx = mergeContext(ctx, result);
      return {
        handled: true,
        content: formatToolBlock(result),
        context: ctx,
        tools,
        steps,
        suggestions: ['查退款状态'],
      };
    }
    ctx.pending = {
      action: 'refund_create',
      params,
      summary: `退款 ${amount} 分，原单 ${out_order_no}`,
    };
    steps.push('等待确认退款');
    return {
      handled: true,
      content: `即将发起退款（api：\`refund_create\`）：\n- 原单 out_order_no：\`${out_order_no}\`\n- 退款金额：**${amount}** 分\n- 退款单号：\`${out_refund_no}\`\n\n说明：原单需为支付成功；测试环境未真实支付时退款会失败，属预期。\n\n请确认是否执行：`,
      context: ctx,
      tools,
      steps,
      suggestions: ['确认', '取消'],
    };
  }

  if (intent.type === 'refund_query') {
    const out_refund_no = ctx.out_refund_no;
    const refund_no = ctx.refund_no;
    if (!out_refund_no && !refund_no) {
      return {
        handled: true,
        content: '还没有退款单号。请先完成退款，或确认会话上下文中有退款记录。',
        context: ctx,
        tools,
        steps,
      };
    }
    steps.push(`调用 ${TOOL_LABELS.refund_query}`);
    const query = await callTool('refund_query', 'refund_query', {
      ...(out_refund_no ? { out_refund_no } : {}),
      ...(refund_no ? { refund_no } : {}),
    }, credentials);
    tools.push(query);
    ctx = mergeContext(ctx, query);
    return {
      handled: true,
      content: formatToolBlock(query),
      context: ctx,
      tools,
      steps,
    };
  }

  return { handled: false };
}

export function skillToolDisplayName(tool: string): string {
  return TOOL_LABELS[tool] || tool;
}
