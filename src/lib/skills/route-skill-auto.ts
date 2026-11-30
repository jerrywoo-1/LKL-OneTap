/**
 * Skill Auto 路由（LLM 主路径）：
 * 1) 硬拦截：待确认/续跑、能力清单、文档讲解
 * 2) 默认 LLM 选 Skill（含对话历史）
 * 3) 模型不可用/失败/低置信 none 时，再关键词启发式降级
 */
import { filterByAgentSkillScope } from '@/lib/ai-agent-skill-scope';
import { resolveAgentSkillScopeForChannel } from '@/lib/ai-agent-skill-scope-server';
import type { HistoryItem } from '@/lib/rag/resolve-followup';
import type { RagProviderConfig } from '@/lib/rag/types';
import { requestLlmRoutePlan } from '@/lib/skills/orchestration-plan';
import type { SkillDefinition } from '@/lib/skills/skill-definition';
import { listSkillDefinitions } from '@/lib/skills/skill-definition-store';
import { listEnabledSkillIdsForUser } from '@/lib/skills/user-enable-store';
import { messageWantsHtmlReport } from '@/lib/skills/html-report-intent';
import {
  historySuggestsReconBill,
  messageLooksLikeReconDateFollowup,
  messageWantsReconBill,
} from '@/lib/skills/recon-bill-intent';
import { intentForReconciliation } from '@/lib/skills/skill-turn-intent';
import { OPEN_LAST_DELIVERY_ACTION } from '@/lib/skills/skill-delivery-persist';
import type { SkillContext } from '@/lib/skills/types';

export { AUTO_SKILL_ID, isAutoSkillId } from '@/lib/skills/constants';

export type SkillRouteMethod = 'pending' | 'trigger' | 'llm' | 'none';

export type SkillRouteResult = {
  skillId: string | null;
  reason: string;
  method: SkillRouteMethod;
};

/** 文档/对接讲解：硬拦截，不进 Skill */
const EXPLAIN_RE =
  /怎么用|如何对接|参数说明|什么意思|文档|字段含义|接口说明|怎么接入|对接流程|SDK|签名|加密/;

/** 能力清单 / 对比 / 元问题：硬拦截，走 RAG */
const CAPABILITY_RE =
  /还能做|能做什么|可以做什么|有哪些能力|有哪些操作|哪些交付|交付类|除了.+还|还可以做|你能做|支持哪些|都会什么|技能列表|skill\s*列表/i;

const WEAK_TRIGGERS = new Set([
  '收银台',
  '下单',
  '查询',
  '查一下',
  '查下',
  '支付',
  '订单',
  '退款',
  '退货',
  '确认',
  '取消',
  '账单',
]);

type ScoreDetail = {
  skill: SkillDefinition;
  score: number;
  strongHits: number;
};

function isWeakTrigger(word: string): boolean {
  return WEAK_TRIGGERS.has(word.trim().toLowerCase()) || word.trim().length <= 2;
}

function scoreSkill(def: SkillDefinition, message: string): ScoreDetail {
  const t = message.trim().toLowerCase();
  let score = 0;
  let strongHits = 0;
  if (!t) return { skill: def, score: 0, strongHits: 0 };

  for (const tool of def.tools) {
    for (const w of tool.triggers || []) {
      const needle = w.trim().toLowerCase();
      if (!needle || !t.includes(needle)) continue;
      if (isWeakTrigger(needle)) {
        score += 1;
      } else {
        strongHits += 1;
        score += Math.max(3, Math.min(8, Math.ceil(needle.length / 2)));
      }
    }
  }
  return { skill: def, score, strongHits };
}

function tryRouteSkill(
  skills: SkillDefinition[],
  skillId: string,
  reason: string
): SkillRouteResult | null {
  if (!skills.some((s) => s.id === skillId)) return null;
  return { skillId, reason, method: 'trigger' };
}

/**
 * 模型失败或判定 none 后的启发式降级（不再作为主路径）。
 */
function routeByHeuristicFallback(params: {
  message: string;
  skills: SkillDefinition[];
  history?: HistoryItem[];
  context?: SkillContext | null;
}): SkillRouteResult | null {
  const { message, skills, history, context } = params;

  if (
    message === OPEN_LAST_DELIVERY_ACTION ||
    message === '打开上次对账文件'
  ) {
    const fromJob = context?.job?.skillId;
    if (fromJob && skills.some((s) => s.id === fromJob)) {
      return tryRouteSkill(skills, fromJob, `打开上次交付 → ${fromJob}`);
    }
    return tryRouteSkill(
      skills,
      'recon-download-center',
      '打开上次交付 → recon-download-center'
    );
  }

  // 已有表格/账单文件时，「分析/总结/解读」应进表格问答，而不是报告 Skill
  const ctxBag = (context || {}) as Record<string, unknown>;
  const hasFileForAnalysis = Boolean(
    ctxBag.filePublicUrl || ctxBag.fileLocalPath
  );
  if (
    hasFileForAnalysis &&
    /分析|总结|解读|统计|趋势|环比|同比|洞察/.test(message) &&
    /表格|账单|流水|数据|明细|文件|excel|xlsx|csv/i.test(message) &&
    !messageWantsHtmlReport(message)
  ) {
    return tryRouteSkill(
      skills,
      'spreadsheet-qa',
      '降级：表格分析话术 → spreadsheet-qa'
    );
  }

  // 「生成某月账单 + html」应先走下载中心产品组（文件交付后再 composes 出报告）
  const settleish = /结算|STL_/i.test(message);
  const splitish = /分账|SEP_/i.test(message);
  const billish =
    /账单|对账|明细|汇总|流水|TRAN_|下载中心|交易|结算|分账|STL_|SEP_/i.test(
      message
    );
  if (
    billish &&
    intentForReconciliation(
      message,
      (context || {}) as Record<string, unknown>
    ) === 'GENERATE'
  ) {
    const target = splitish
      ? 'lakala-split'
      : settleish
        ? 'lakala-settle'
        : 'recon-download-center';
    return tryRouteSkill(
      skills,
      target,
      `降级：账单生成意图 → ${target}`
    );
  }

  if (messageWantsHtmlReport(message)) {
    return tryRouteSkill(
      skills,
      'spreadsheet-html-report',
      '降级：产物报告话术 → spreadsheet-html-report'
    );
  }

  if (messageWantsReconBill(message)) {
    const target = splitish
      ? 'lakala-split'
      : settleish
        ? 'lakala-settle'
        : 'recon-download-center';
    return tryRouteSkill(
      skills,
      target,
      `降级：账单/对账话术 → ${target}`
    );
  }

  if (
    messageLooksLikeReconDateFollowup(message) &&
    historySuggestsReconBill(history)
  ) {
    return tryRouteSkill(
      skills,
      'recon-download-center',
      '降级：账单日期补全 → recon-download-center'
    );
  }

  // 收单产品组：扫码 vs 收银台
  if (
    /主扫|被扫|付款码|聚合扫码|扫码支付|micropay|preorder|收款二维码/i.test(
      message
    )
  ) {
    return tryRouteSkill(
      skills,
      'lakala-scanpay',
      '降级：聚合扫码话术 → lakala-scanpay'
    );
  }
  if (
    /收银台|counter_url|收银台下单|收银台测试单|查支付状态|收银台退款/i.test(
      message
    )
  ) {
    return tryRouteSkill(
      skills,
      'counter-checkout',
      '降级：收银台话术 → counter-checkout'
    );
  }

  const scored = skills
    .map((s) => scoreSkill(s, message))
    .sort((a, b) => b.score - a.score);
  const best = scored[0];
  const second = scored[1];
  if (
    best &&
    best.strongHits > 0 &&
    best.score >= 5 &&
    (!second || best.score > second.score + 2)
  ) {
    return {
      skillId: best.skill.id,
      reason: `降级：强触发 ${best.skill.id}（score=${best.score}）`,
      method: 'trigger',
    };
  }

  return null;
}

async function routeByLlm(params: {
  message: string;
  skills: SkillDefinition[];
  config: RagProviderConfig;
  history?: HistoryItem[];
}): Promise<SkillRouteResult & { llmFailed: boolean }> {
  const plan = await requestLlmRoutePlan({
    ...params,
    minConfidence: 0.55,
  });
  const llmFailed =
    plan.source === 'none' ||
    plan.reason.includes('无法解析') ||
    plan.reason.includes('调用失败') ||
    plan.reason.includes('无可用路由模型');

  if (!plan.skillId) {
    return {
      skillId: null,
      reason: plan.reason,
      method: 'none',
      llmFailed,
    };
  }
  return {
    skillId: plan.skillId,
    reason: plan.reason,
    method: 'llm',
    llmFailed: false,
  };
}

/** Auto 模式下选择要进入的 Skill；null 表示走普通 RAG */
export async function routeSkillForMessage(params: {
  message: string;
  context?: SkillContext | null;
  config: RagProviderConfig;
  history?: HistoryItem[];
  /** 登录用户；传入时仅在用户已开通的 Skill 中路由 */
  ownerUserId?: string | null;
  /** 当前专家；白名单模式下仅在允许的 Skill 中路由 */
  channelCode?: string | null;
}): Promise<SkillRouteResult> {
  const message = params.message.trim();
  const all = await listSkillDefinitions();
  let skills = all.filter((s) => s.enabled);
  if (params.ownerUserId) {
    const enabledIds = await listEnabledSkillIdsForUser(params.ownerUserId);
    skills = skills.filter((s) => enabledIds.has(s.id));
  }
  const skillScope = await resolveAgentSkillScopeForChannel(params.channelCode);
  skills = filterByAgentSkillScope(skills, skillScope);

  if (!skills.length) {
    return {
      skillId: null,
      reason:
        skillScope.mode === 'skill_allowlist'
          ? '当前专家未开放可用 Skill（或未开通白名单内技能）'
          : params.ownerUserId
            ? '无已开通 Skill（请到「工具 → 技能」开通）'
            : '无已启用 Skill',
      method: 'none',
    };
  }

  // —— 硬动作：待确认 / 任务续跑（不经模型）——
  const pendingAction =
    params.context?.pending?.action || params.context?.job?.pending?.action;
  if (pendingAction) {
    const hit = skills.find((s) => s.tools.some((t) => t.id === pendingAction));
    if (hit) {
      return {
        skillId: hit.id,
        reason: `存在待确认动作 ${pendingAction} → ${hit.id}`,
        method: 'pending',
      };
    }
  }

  const activeJob = params.context?.job;
  if (
    activeJob &&
    (activeJob.status === 'running' ||
      activeJob.status === 'awaiting_confirm' ||
      activeJob.status === 'failed') &&
    skills.some((s) => s.id === activeJob.skillId)
  ) {
    return {
      skillId: activeJob.skillId,
      reason: `续跑任务 ${activeJob.id}（${activeJob.status}）→ ${activeJob.skillId}`,
      method: 'pending',
    };
  }

  if (!message) {
    return { skillId: null, reason: '空消息', method: 'none' };
  }

  // —— 硬拦截：能力/讲解 → RAG ——
  if (CAPABILITY_RE.test(message)) {
    return {
      skillId: null,
      reason: '能力/对比类问题，不进单个 Skill',
      method: 'none',
    };
  }
  if (EXPLAIN_RE.test(message)) {
    return {
      skillId: null,
      reason: '讲解/文档类问题，不进 Skill',
      method: 'none',
    };
  }

  // 「打开上次交付」：确定性硬动作
  if (
    message === OPEN_LAST_DELIVERY_ACTION ||
    message === '打开上次对账文件'
  ) {
    const hard = routeByHeuristicFallback({
      message,
      skills,
      history: params.history,
      context: params.context,
    });
    if (hard) return hard;
  }

  // —— 主路径：LLM 路由 ——
  const llm = await routeByLlm({
    message,
    skills,
    config: params.config,
    history: params.history,
  });
  if (llm.skillId) {
    return {
      skillId: llm.skillId,
      reason: llm.reason,
      method: 'llm',
    };
  }

  // —— 降级：模型失败或 none 时用启发式 ——
  const fallback = routeByHeuristicFallback({
    message,
    skills,
    history: params.history,
    context: params.context,
  });
  if (fallback) {
    return {
      ...fallback,
      reason: `${llm.llmFailed ? '路由模型未给出有效结果' : '路由模型未命中'}｜${fallback.reason}`,
    };
  }

  return {
    skillId: null,
    reason: llm.reason || '模型未选 Skill 且无启发式命中',
    method: 'none',
  };
}
