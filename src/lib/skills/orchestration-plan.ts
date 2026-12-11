/**
 * 显式编排计划：短 JSON + 校验 + 失败回退规则
 *
 * 模型只填计划；代码校验 skillId / toolId，不合法则退回触发词启发式。
 */
import { chatCompletion, chatCompletionResult } from '@/lib/rag/openai-compatible';
import type { HistoryItem } from '@/lib/rag/resolve-followup';
import type { RagProviderConfig } from '@/lib/rag/types';
import {
  formatMemoryForPlanner,
  formatToolCatalogForPlanner,
  formatToolIdsForPlanner,
} from '@/lib/skills/agent-memory';
import {
  extractJsonObject,
  extractModelThinking,
  previewModelJsonFailure,
} from '@/lib/skills/parse-model-json';
import {
  isNbillAskForTaskTool,
} from '@/lib/skills/recon-ask-reuse';
import { normalizeNbillTaskType } from '@/lib/skills/build-tool-params';
import {
  intentForReconciliation,
  INTENT_FIRST_TOOL,
  type ReconRouteIntent,
} from '@/lib/skills/skill-turn-intent';
import {
  resolveSkillAgentPolicy,
  type SkillDefinition,
  type SkillToolDefinition,
} from '@/lib/skills/skill-definition';
import type { SkillContext } from '@/lib/skills/types';

export const MAX_ORCH_PLAN_STEPS = 8;

export type OrchestrationIntent =
  | 'none'
  | 'skill_help'
  | 'execute'
  | 'multi_step';

export type OrchestrationPlanStep = {
  toolId: string;
  /** 预留：模型可填，当前执行仍以组参逻辑为准 */
  args?: Record<string, unknown>;
};

export type OrchestrationPlan = {
  intent: OrchestrationIntent;
  skillId: string | null;
  steps: OrchestrationPlanStep[];
  confidence: number;
  source: 'llm' | 'heuristic' | 'pending' | 'none';
  reason: string;
  /** 模型思考过程（供气泡展示） */
  modelThinking?: string;
};

const CHAIN_RE =
  /然后|接着|再(?!次)|并且|同时|先.+再|做完|之后|后加载|下一步|多步|连续|一口气|一次性|获取文件|加载文件|打开预览|拉取文件/;

/** 用户明确要拿文件 / 加载 / 预览（查完后应链式 OSS → file_loader） */
export function messageWantsFilePipeline(message: string): boolean {
  return /获取文件|加载文件|打开预览|拉取文件|下载凭证|右侧预览|加载对账|打开对账|预览对账|下载预览|下载并预览|预览出来|拉取.*预览|成功.*下载|下载出来/.test(
    message
  );
}

/** 对账场景：要自动交付产物（申请或查询后一路跑到预览） */
export function messageWantsReconDelivery(message: string): boolean {
  if (messageWantsFilePipeline(message)) return true;
  // 动态 import 避免环：本文件较底层，直接内联与 recon-bill-intent 对齐的核心词
  return /生成对账|申请对账|对账单|交易对账|下载中心|查.*对账|查.*账单|对账任务|TRAN_DETAIL|获取.*账单|下载.*账单|下载.*预览|昨天的账单|今天的账单|交易汇总|交易明细|账单的状态|任务的状态/i.test(
    message
  );
}

export function messageHasTaskIdHint(message: string): boolean {
  // 勿把 /uploads/…/1788…_文件名 里的时间戳当成 taskId
  if (/\/uploads\//i.test(message)) {
    return (
      /(?:^|[\s&?])task(?:Id|_id)\s*[=:：]\s*\S+/i.test(message) ||
      /(?:任务(?:\s*Id)?|taskId|task_id)\s*[:：#]?\s*\d{10,}/i.test(message)
    );
  }
  return (
    /(?:^|[\s&?])task(?:Id|_id)\s*[=:：]\s*\S+/i.test(message) ||
    /(?:任务(?:\s*Id)?|taskId|task_id|状态)[^\d]{0,16}\d{10,}|(?<![\d.])\d{13,24}(?![\d.])/i.test(
      message
    )
  );
}

/**
 * 用户明确要求重新申请/生成任务（即使 context 里还有旧 taskId 也要清掉再 ask）。
 */
export function messageWantsForceReask(message: string): boolean {
  const t = String(message || '').trim();
  if (!t) return false;
  return /重新申请|再申请|换条件申请|强制申请|不要复用|重新生成|再生成|重新创建|生成一个任务|创建新任务|新开任务|没有任务|无任务\s*[Ii][Dd]|没有\s*taskId|无\s*taskId/i.test(
    t
  );
}

/**
 * 仅补日期/类型槽位（如「2026年8月的」），本身不含完整「申请对账单」话术。
 */
export function messageLooksLikeDateOrTypeSlotFill(message: string): boolean {
  const t = String(message || '').trim();
  if (!t || t.length > 64) return false;
  if (messageWantsForceReask(t)) return false;
  if (/申请|生成|查询|下载|加载|预览|OSS|凭证/.test(t) && /对账|账单|任务/.test(t)) {
    return false;
  }
  if (/\d{4}\s*年\s*\d{1,2}\s*月/.test(t)) return true;
  if (/^(昨天|今天|前天|上月|本月)的?$/.test(t)) return true;
  if (normalizeNbillTaskType(t)) return true;
  if (/^(交易)?(明细|汇总|按日汇总|按商户汇总)$/.test(t)) return true;
  return false;
}

/**
 * T05（意图路由版）：按 GENERATE/QUERY/REPLAY 校正工具序列。
 * - GENERATE：首步必须 askForTask（即使 context 有旧 taskId 也允许新建）
 * - QUERY：禁止 askForTask；有 taskId 精查，无则创建日窗查询管线
 * - 不再「一律有 taskId 就禁 ask」
 */
export function preflightCheckForReconciliation(params: {
  tools: SkillToolDefinition[];
  message: string;
  def: SkillDefinition;
  context?: Record<string, unknown> | null;
  /** 已算好的路由意图；缺省则现场计算 */
  routeIntent?: ReconRouteIntent;
}): {
  tools: SkillToolDefinition[];
  intent: ReconRouteIntent;
  notes: string[];
  /** 非空表示需上层特殊处理（如 REPLAY） */
  error?: string;
  hint?: string;
} {
  const { def, message, context } = params;
  const slots = {
    ...(context || {}),
  };
  const intent =
    params.routeIntent || intentForReconciliation(message, slots);
  const notes: string[] = [`路由意图：${intent}→首步 ${INTENT_FIRST_TOOL[intent]}`];
  let tools = [...(params.tools || [])];

  const ask = inferAskWriteTool(def);
  const filePipe = inferFilePipelineTools(def);
  const firstId = tools[0]?.id || '';

  if (intent === 'REPLAY' || intent === 'REPORT') {
    return {
      tools: [],
      intent,
      notes,
      error: intent === 'REPLAY' ? 'ROUTE_REPLAY' : 'ROUTE_REPORT',
      hint:
        intent === 'REPLAY'
          ? '打开已交付产物，不走申请/查询管线'
          : 'handoff 至 spreadsheet-html-report',
    };
  }

  if (intent === 'GENERATE') {
    // 生成路径：忽略旧 taskId 裁剪，强制从申请起完整管线
    const rest = trimFilePipelineByContext(filePipe, null, {
      forceFromStart: true,
    }).filter((t) => !isNbillAskForTaskTool(t));
    if (!ask) {
      notes.push('GENERATE：Skill 无申请工具，保持原计划');
      return { tools, intent, notes };
    }
    const needsFix =
      !tools.length ||
      !isNbillAskForTaskTool(tools[0]!) ||
      firstId === 'nbill_query_task_list' ||
      /query_task_list/i.test(firstId);
    if (needsFix) {
      tools = [ask, ...rest].slice(0, MAX_ORCH_PLAN_STEPS);
      notes.push('T05：GENERATE 首步强制 askForTask（非 query）');
    } else {
      // 已有 ask，去掉后续误插的重复 ask
      const [head, ...tail] = tools;
      tools = [head!, ...tail.filter((t) => !isNbillAskForTaskTool(t))].slice(
        0,
        MAX_ORCH_PLAN_STEPS
      );
    }
    return { tools, intent, notes };
  }

  // QUERY：禁 ask；首步应为 query
  const withoutAsk = tools.filter((t) => !isNbillAskForTaskTool(t));
  if (withoutAsk.length !== tools.length) {
    notes.push('T05：QUERY 已移除 askForTask');
  }
  tools = withoutAsk;
  const queryPipe = trimFilePipelineByContext(filePipe, context);
  if (
    !tools.length ||
    isNbillAskForTaskTool(tools[0]!) ||
    (ask && tools[0]?.id === ask.id)
  ) {
    tools = (queryPipe.length ? queryPipe : filePipe).filter(
      (t) => !isNbillAskForTaskTool(t)
    );
    notes.push('T05：QUERY 首步强制 query→OSS→load');
  }
  if (!tools.length) {
    return {
      tools: [],
      intent,
      notes,
      error: 'QUERY_WITHOUT_TASKID_USE_DATEFROM',
      hint: '无可用查询管线；请提供 taskId 或改口「重新生成」走申请',
    };
  }
  return { tools, intent, notes };
}

/** @deprecated 使用 preflightCheckForReconciliation；保留别名避免旧调用崩 */
export function applyTaskIdAliveGuardWithDef(
  tools: SkillToolDefinition[],
  message: string,
  def: SkillDefinition,
  context?: Record<string, unknown> | null
): { tools: SkillToolDefinition[]; note?: string } {
  const r = preflightCheckForReconciliation({
    tools,
    message,
    def,
    context,
  });
  return {
    tools: r.tools,
    note: r.notes.join('｜') || undefined,
  };
}

/**
 * 配置驱动：查询(capture filePath) → OSS(omit filePath + capture STS) → file_loader。
 * HTML 报告由独立产物型 Skill 承担，不串进对账文件管线。
 */
export function inferFilePipelineTools(
  def: SkillDefinition
): SkillToolDefinition[] {
  const query =
    def.tools.find(
      (t) =>
        t.side_effect === 'read' &&
        !t.require_confirm &&
        Boolean(t.params?.taskId || t.params?.task_id) &&
        (t.capture || []).includes('filePath')
    ) ||
    def.tools.find(
      (t) =>
        /query_task_list|queryTaskList/i.test(t.id) ||
        /queryTaskList/i.test(t.api_path || '')
    );
  const oss =
    def.tools.find(
      (t) =>
        t.side_effect === 'read' &&
        !t.require_confirm &&
        (t.omit_fields || []).includes('filePath') &&
        (t.capture || []).includes('securityToken')
    ) ||
    def.tools.find(
      (t) =>
        /oss_token|ossToken/i.test(t.id) ||
        /ossTokenRequest/i.test(t.api_path || '')
    );
  const load =
    def.tools.find((t) => t.executor === 'file_loader') ||
    def.tools.find((t) => /load_file|file_loader|recon_load/i.test(t.id));
  return [query, oss, load].filter(
    (t): t is SkillToolDefinition => Boolean(t)
  );
}

/** 申请写工具（对账生成） */
export function inferAskWriteTool(
  def: SkillDefinition
): SkillToolDefinition | null {
  return (
    def.tools.find(
      (t) =>
        t.side_effect === 'write' &&
        (t.capture || []).some((k) => k === 'taskId' || k === 'data')
    ) || null
  );
}

/**
 * 对账自动交付管线：按意图路由表决定是否先 ask。
 * GENERATE → ask + query→oss→load；QUERY → 仅只读管线。
 */
export function inferReconDeliveryPipeline(
  def: SkillDefinition,
  message: string,
  context?: Record<string, unknown> | null
): SkillToolDefinition[] {
  const filePipe = inferFilePipelineTools(def);
  if (!filePipe.length) return [];

  const intent = intentForReconciliation(message, context || {});
  if (intent === 'REPLAY' || intent === 'REPORT') return [];

  const hasLoadedFile = Boolean(
    typeof context?.filePublicUrl === 'string' &&
      String(context.filePublicUrl).trim()
  );
  // 会话已有落地文件：勿因话术里的「生成」再跑 query→oss→load（引用气泡常见）
  if (hasLoadedFile && intent !== 'GENERATE') return [];
  if (hasLoadedFile && intent === 'GENERATE') {
    // 明确重新申请才走 ask；否则当已交付
    if (!/重新生成|重新申请|再申请|新建|重新弄/.test(message)) return [];
  }

  if (intent === 'GENERATE') {
    const ask = inferAskWriteTool(def);
    const rest = trimFilePipelineByContext(filePipe, null, {
      forceFromStart: true,
    }).filter((t) => !isNbillAskForTaskTool(t));
    if (ask) return [ask, ...rest].slice(0, MAX_ORCH_PLAN_STEPS);
    return rest.slice(0, MAX_ORCH_PLAN_STEPS);
  }

  // QUERY
  const forceFromStart =
    /查/.test(message) && messageHasTaskIdHint(message);
  return trimFilePipelineByContext(filePipe, context, { forceFromStart })
    .filter((t) => !isNbillAskForTaskTool(t))
    .slice(0, MAX_ORCH_PLAN_STEPS);
}

/**
 * 按会话进度裁剪管线。
 * forceFromStart：用户话术明确要求重新查询时，不跳过查询步（避免沿用过期 filePath）。
 */
export function trimFilePipelineByContext(
  pipeline: SkillToolDefinition[],
  context: Record<string, unknown> | null | undefined,
  opts?: { forceFromStart?: boolean }
): SkillToolDefinition[] {
  if (!pipeline.length) return [];
  if (opts?.forceFromStart) return pipeline;
  const ctx = context || {};
  const hasSts = Boolean(ctx.securityToken && ctx.accessKeyId && ctx.bucketName);
  const hasPath = Boolean(
    typeof ctx.filePath === 'string' && String(ctx.filePath).trim()
  );
  const hasLoadedFile = Boolean(
    typeof ctx.filePublicUrl === 'string' && String(ctx.filePublicUrl).trim()
  );
  const loadIdx = pipeline.findIndex((t) => t.executor === 'file_loader');
  const ossIdx = pipeline.findIndex((t) =>
    (t.capture || []).includes('securityToken')
  );
  // 文件已落地：对账管线完成（报告改走独立产物 Skill）
  if (hasLoadedFile) return [];
  if (hasSts && hasPath && loadIdx >= 0) return pipeline.slice(loadIdx);
  if (hasPath && ossIdx >= 0) return pipeline.slice(ossIdx);
  return pipeline;
}

function normalizeIntent(raw: unknown): OrchestrationIntent {
  const s = String(raw || '')
    .trim()
    .toLowerCase();
  if (s === 'skill_help' || s === 'help') return 'skill_help';
  if (s === 'execute' || s === 'run' || s === 'action') return 'execute';
  if (s === 'multi_step' || s === 'multistep' || s === 'plan') return 'multi_step';
  return 'none';
}

/** 按触发词命中工具（同分多候选时可供用户选择） */
function collectTriggeredTools(
  def: SkillDefinition,
  message: string
): SkillToolDefinition[] {
  const t = message.trim();
  const tLower = t.toLowerCase();
  if (!t) return [];

  type Hit = { tool: SkillToolDefinition; index: number; score: number };
  const hits: Hit[] = [];

  for (const tool of def.tools) {
    let bestIdx = -1;
    let bestLen = 0;
    const consider = (needle: string, idx: number) => {
      if (idx < 0) return;
      const len = needle.length;
      // 更长触发词优先；同长度取更靠前
      if (bestIdx < 0 || len > bestLen || (len === bestLen && idx < bestIdx)) {
        bestIdx = idx;
        bestLen = len;
      }
    };

    for (const w of tool.triggers || []) {
      const needle = w.trim();
      if (!needle) continue;
      consider(needle, tLower.indexOf(needle.toLowerCase()));
    }
    if (tool.label?.trim()) {
      consider(tool.label.trim(), t.indexOf(tool.label.trim()));
    }
    if (bestIdx >= 0) {
      hits.push({ tool, index: bestIdx, score: bestLen });
    }
  }

  // 已有 taskId（话术或仅补参）：勿把申请写操作拼进计划，除非明确要求重新申请
  const hasTaskId = messageHasTaskIdHint(t);
  const statusOnly =
    (hasTaskId || /查|状态|进度|好了没|完成了吗|再查/.test(t)) &&
    (hasTaskId || /(?:任务|taskId)[^\d]{0,16}\d{10,}|\d{13,24}/i.test(t)) &&
    !/申请|生成|重新申请|再申请|创建任务/.test(t);

  hits.sort((a, b) => {
    if (b.score !== a.score) return b.score - a.score;
    return a.index - b.index;
  });

  const seen = new Set<string>();
  const out: SkillToolDefinition[] = [];
  for (const h of hits) {
    if (seen.has(h.tool.id)) continue;
    if (statusOnly && h.tool.side_effect === 'write') continue;
    seen.add(h.tool.id);
    out.push(h.tool);
  }
  return out;
}

/** 解析原始 JSON → 未校验计划 */
export function parseOrchestrationPlanRaw(raw: unknown): {
  intent: OrchestrationIntent;
  skillId: string | null;
  steps: OrchestrationPlanStep[];
  confidence: number;
} | null {
  if (!raw || typeof raw !== 'object') return null;
  const o = raw as Record<string, unknown>;
  const intent = normalizeIntent(o.intent);
  const skillId =
    typeof o.skillId === 'string' && o.skillId.trim()
      ? o.skillId.trim()
      : o.skillId === null
        ? null
        : null;

  const steps: OrchestrationPlanStep[] = [];
  const stepsRaw = Array.isArray(o.steps)
    ? o.steps
    : Array.isArray(o.tool_ids)
      ? (o.tool_ids as unknown[]).map((id) => ({ toolId: id }))
      : [];

  for (const step of stepsRaw) {
    if (!step || typeof step !== 'object') {
      if (typeof step === 'string' && step.trim()) {
        steps.push({ toolId: step.trim() });
      }
      continue;
    }
    const s = step as Record<string, unknown>;
    const toolId =
      typeof s.toolId === 'string'
        ? s.toolId.trim()
        : typeof s.tool_id === 'string'
          ? s.tool_id.trim()
          : typeof s.id === 'string'
            ? s.id.trim()
            : '';
    if (!toolId) continue;
    const args =
      s.args && typeof s.args === 'object' && !Array.isArray(s.args)
        ? (s.args as Record<string, unknown>)
        : undefined;
    steps.push(args ? { toolId, args } : { toolId });
    if (steps.length >= MAX_ORCH_PLAN_STEPS) break;
  }

  const confidence = Number(o.confidence);
  return {
    intent,
    skillId,
    steps,
    confidence: Number.isFinite(confidence) ? confidence : 0,
  };
}

/** 校验 Auto 路由：skillId 必须在候选中 */
export function validateRoutePlan(
  plan: {
    intent: OrchestrationIntent;
    skillId: string | null;
    confidence: number;
  },
  skills: SkillDefinition[],
  minConfidence = 0.7
): OrchestrationPlan {
  if (plan.intent === 'none' || !plan.skillId || plan.confidence < minConfidence) {
    return {
      intent: 'none',
      skillId: null,
      steps: [],
      confidence: plan.confidence,
      source: 'llm',
      reason: `路由判定 ${plan.intent}（confidence=${plan.confidence}）`,
    };
  }
  if (!skills.some((s) => s.id === plan.skillId)) {
    return {
      intent: 'none',
      skillId: null,
      steps: [],
      confidence: plan.confidence,
      source: 'llm',
      reason: `未知 Skill：${plan.skillId}`,
    };
  }
  if (plan.intent !== 'execute' && plan.intent !== 'skill_help' && plan.intent !== 'multi_step') {
    return {
      intent: 'none',
      skillId: null,
      steps: [],
      confidence: plan.confidence,
      source: 'llm',
      reason: `意图不明：${plan.intent}`,
    };
  }
  return {
    intent: plan.intent,
    skillId: plan.skillId,
    steps: [],
    confidence: plan.confidence,
    source: 'llm',
    reason: `路由模型 ${plan.intent} → ${plan.skillId}（confidence=${plan.confidence}）`,
  };
}

/**
 * 校验多步工具计划：只保留 Skill 内合法 toolId，去重保序
 */
export function validateToolSteps(
  def: SkillDefinition,
  steps: OrchestrationPlanStep[]
): SkillToolDefinition[] {
  const byId = new Map(def.tools.map((t) => [t.id, t]));
  const out: SkillToolDefinition[] = [];
  for (const step of steps) {
    const tool = byId.get(step.toolId);
    if (!tool) continue;
    if (out.some((x) => x.id === tool.id)) continue;
    out.push(tool);
    if (out.length >= MAX_ORCH_PLAN_STEPS) break;
  }
  return out;
}

/** 从模型叙述中按「出现顺序」回收 Skill 内 toolId */
function recoverToolIdsFromText(
  text: string,
  def: SkillDefinition
): string[] {
  const raw = String(text || '');
  if (!raw.trim()) return [];
  const ids = def.tools.map((t) => t.id).filter(Boolean);
  const hits: { id: string; index: number }[] = [];
  for (const id of ids) {
    const idx = raw.indexOf(id);
    if (idx >= 0) hits.push({ id, index: idx });
  }
  hits.sort((a, b) => a.index - b.index);
  const ordered = hits.map((h) => h.id);
  // 有 taskId 语境时去掉申请写工具，避免误加重申请
  const hasTask =
    /taskId\s*[=:：]?\s*\d{10,}/i.test(raw) ||
    /已有 taskId|Memory 已有 taskId|勿重复申请/i.test(raw);
  const filtered = hasTask
    ? ordered.filter((id) => {
        const t = def.tools.find((x) => x.id === id);
        return t && t.side_effect !== 'write';
      })
    : ordered;
  return (filtered.length ? filtered : ordered).slice(0, MAX_ORCH_PLAN_STEPS);
}

/** 触发词启发式工具序列 */
export function buildHeuristicToolPlan(
  def: SkillDefinition,
  message: string,
  context?: Record<string, unknown> | null
): OrchestrationPlan {
  const route = intentForReconciliation(message, context || {});
  let tools = collectTriggeredTools(def, message).slice(0, MAX_ORCH_PLAN_STEPS);
  let reasonExtra = '';

  // 对账 Skill：直接按意图路由表建管线（优先于触发词）
  if (def.id === 'recon-download-center' || inferAskWriteTool(def)) {
    const routed = inferReconDeliveryPipeline(def, message, context);
    if (routed.length) {
      tools = routed;
      reasonExtra = `；路由 ${route} ${tools.map((t) => t.id).join('→')}`;
    }
  } else if (
    messageWantsFilePipeline(message) ||
    messageWantsReconDelivery(message)
  ) {
    const delivery = inferReconDeliveryPipeline(def, message, context);
    if (delivery.length >= 1) {
      tools = delivery;
      reasonExtra = `；交付管线 ${tools.map((t) => t.id).join('→')}`;
    }
  }

  const checked = preflightCheckForReconciliation({
    tools,
    message,
    def,
    context,
    routeIntent: route,
  });
  tools = checked.tools;
  if (checked.notes.length) {
    reasonExtra += `｜${checked.notes.join('；')}`;
  }

  return {
    intent: tools.length >= 2 ? 'multi_step' : tools.length === 1 ? 'execute' : 'none',
    skillId: def.id,
    steps: tools.map((t) => ({ toolId: t.id })),
    confidence: tools.length ? 0.85 : 0,
    source: 'heuristic',
    reason:
      tools.length >= 2
        ? `触发词序列 ${tools.map((t) => t.id).join('→')}${reasonExtra}`
        : tools.length === 1
          ? `单工具触发 ${tools[0].id}${reasonExtra}`
          : `未命中触发词${reasonExtra}`,
  };
}

/** 从话术抽取下载中心 taskId（含句首裸数字） */
export function extractTaskIdFromMessage(message: string): string {
  const t = String(message || '').trim();
  if (!t) return '';
  const labeled = t.match(
    /(?:任务(?:\s*[Ii][Dd])?|taskId|task_id)\s*[:：#]?\s*(\d{10,})/i
  );
  if (labeled?.[1]) return labeled[1];
  const leading = t.match(/^(\d{13,24})(?!\d)/);
  if (leading?.[1]) return leading[1];
  const bare = t.match(/(?<![\d.])(\d{13,24})(?![\d.])/);
  return bare?.[1] || '';
}

export function messageLooksMultiStep(message: string): boolean {
  return (
    CHAIN_RE.test(message) ||
    messageWantsFilePipeline(message) ||
    messageWantsReconDelivery(message)
  );
}

function pipelineCreds(config: RagProviderConfig): {
  apiKey: string;
  baseUrl: string;
  model: string;
} | null {
  const apiKey = config.pipeline_api_key || config.api_key;
  const baseUrl = config.pipeline_base_url || config.base_url;
  const model = config.pipeline_chat_model || config.chat_model;
  if (!apiKey || !baseUrl || !model) return null;
  return { apiKey, baseUrl, model };
}

/** Auto：模型输出路由计划并校验 */
export async function requestLlmRoutePlan(params: {
  message: string;
  skills: SkillDefinition[];
  config: RagProviderConfig;
  history?: HistoryItem[];
  /** 低于此置信度视为 none（默认 0.55，略宽于写操作规划） */
  minConfidence?: number;
}): Promise<OrchestrationPlan> {
  const creds = pipelineCreds(params.config);
  if (!creds) {
    return {
      intent: 'none',
      skillId: null,
      steps: [],
      confidence: 0,
      source: 'none',
      reason: '无可用路由模型',
    };
  }

  const catalog = params.skills.map((s) => {
    const triggers = s.tools
      .flatMap((t) => t.triggers || [])
      .filter((w) => w.trim().length > 2)
      .slice(0, 6)
      .join('、');
    return `- id=${s.id} | ${s.displayName} | ${(s.description || '').slice(0, 120)} | 参考触发：${triggers || '无'}`;
  });

  const recent = (params.history || [])
    .slice(-6)
    .map((h) => `${h.role}: ${String(h.content || '').slice(0, 160)}`)
    .join('\n');

  try {
    const raw = await chatCompletion({
      baseUrl: creds.baseUrl,
      apiKey: creds.apiKey,
      model: creds.model,
      temperature: 0,
      // 推理模型会先消耗思考 token；180 会截断 JSON，导致 Auto 路由降级
      maxTokens: 1000,
      messages: [
        {
          role: 'system',
          content: [
            '你是开放平台 Skill 路由器。根据用户意图选择 Skill，不要依赖关键词字面匹配。',
            '只输出一行合法 JSON（不要 Markdown）：',
            '{"intent":"execute","skillId":"recon-download-center","steps":[],"confidence":0.9}',
            'intent 只能是 execute | skill_help | multi_step | none；confidence 为 0~1 小数。',
            '规则：',
            '1. 先读候选 Skill 的 description，再参考「参考触发」；口语同义（如「获取账单」≈对账下载）应选对应 Skill',
            '2. none：能力清单、对比、纯文档讲解、闲聊、不调用开放平台 → skillId=null',
            '3. execute / multi_step：用户要执行业务动作（下单、查支付、拉账单/对账、出 HTML 报告等）→ 选 skillId',
            '4. skill_help：只问某个 Skill 怎么用 → 该 skillId，steps=[]',
            '5. skillId 必须在候选中；没把握则 none（勿猜测）',
            '6. steps 可空，由后续执行器规划工具',
            '7. 「获取/下载/生成账单、昨天的账单、交易汇总/明细」→ recon-download-center；结算(STL_)→ lakala-settle；分账(SEP_)→ lakala-split',
            '8. 要 HTML/可视化表格报告且语境已有文件 → spreadsheet-html-report；否则申请账单仍用对应下载中心产品组',
            '9. 用户只补日期且最近对话在谈账单/对账 → recon-download-center（结算/分账语境保持对应 Skill）',
            '10. 会话已有表格/账单文件，用户要分析、总结、解读、统计、趋势 → spreadsheet-qa',
            '11. 没有文件却要分析账单 → 先下载中心产品组取数，不要直接选分析类 Skill',
          ].join('\n'),
        },
        {
          role: 'user',
          content: [
            '候选 Skill：',
            catalog.join('\n'),
            recent ? `最近对话：\n${recent}` : '',
            `用户消息：${params.message}`,
            'JSON：',
          ]
            .filter(Boolean)
            .join('\n'),
        },
      ],
    });

    const parsed = parseOrchestrationPlanRaw(extractJsonObject(raw));
    if (!parsed) {
      return {
        intent: 'none',
        skillId: null,
        steps: [],
        confidence: 0,
        source: 'llm',
        reason: '路由计划无法解析',
      };
    }
    return validateRoutePlan(
      parsed,
      params.skills,
      params.minConfidence ?? 0.55
    );
  } catch (e) {
    const msg = e instanceof Error ? e.message : '路由失败';
    return {
      intent: 'none',
      skillId: null,
      steps: [],
      confidence: 0,
      source: 'none',
      reason: `路由模型调用失败：${msg}`,
    };
  }
}

/** 已选 Skill 内：多步工具计划（默认 LLM + Memory；启发式仅降级） */
export async function resolveToolOrchestrationPlan(params: {
  message: string;
  definition: SkillDefinition;
  config: RagProviderConfig;
  /** 会话 context：Memory / 槽位 */
  context?: Record<string, unknown> | null;
  /** @deprecated 忽略；保留参数兼容旧调用 */
  preferHeuristicFirst?: boolean;
}): Promise<{
  tools: SkillToolDefinition[];
  plan: OrchestrationPlan;
}> {
  const def = params.definition;
  const policy = resolveSkillAgentPolicy(def);
  const heuristic = buildHeuristicToolPlan(
    def,
    params.message,
    params.context
  );
  const heuristicTools = validateToolSteps(def, heuristic.steps);
  const creds = pipelineCreds(params.config);

  const preferLlm = policy.prefer_llm_plan;
  const allowHeuristic = policy.allow_heuristic_fallback;

  // 仅当明确关闭 LLM，或无模型凭证时，直接用启发式
  if (!preferLlm || !creds) {
    return {
      tools: heuristicTools,
      plan: {
        ...heuristic,
        reason: !creds
          ? heuristicTools.length
            ? `规划：触发词降级（无 pipeline 模型）`
            : heuristic.reason
          : `规划：启发式（prefer_llm_plan=false）`,
      },
    };
  }

  const catalog = formatToolCatalogForPlanner(def);
  const toolIdsLine = formatToolIdsForPlanner(def);
  const memoryText = formatMemoryForPlanner(
    def,
    (params.context || {}) as SkillContext
  );
  const strategy = String(def.instructions || '')
    .trim()
    .slice(0, 600);

  const runPlanLlm = async (compact: boolean) =>
    chatCompletionResult({
      baseUrl: creds!.baseUrl,
      apiKey: creds!.apiKey,
      model: creds!.model,
      temperature: 0,
      maxTokens: compact ? 320 : 500,
      signal: AbortSignal.timeout(20_000),
      messages: [
        {
          role: 'system',
          content: [
            'Skill 任务规划器。只输出一行 JSON。',
            `示例：{"intent":"multi_step","skillId":"${def.id}","steps":[{"toolId":"..."}],"confidence":0.9}`,
            'intent：multi_step | execute | none',
            '规则：steps 只能用工具目录 id，最多 8 步；无 taskId 要账单→先申请再查询/OSS/加载；已有 taskId 勿重复申请；无法判断→none。',
          ].join('\n'),
        },
        {
          role: 'user',
          content: compact
            ? [
                `Skill：${def.displayName}（${def.id}）`,
                memoryText,
                toolIdsLine,
                '',
                `用户：${params.message}`,
                '只回 JSON 一行。',
              ].join('\n')
            : [
                `Skill：${def.displayName}（id=${def.id}）`,
                '',
                '工具目录：',
                catalog || '（无工具）',
                '',
                memoryText,
                '',
                strategy ? `策略要点：\n${strategy}` : '',
                '',
                `用户：${params.message}`,
                '只回 JSON 一行。',
              ]
                .filter(Boolean)
                .join('\n'),
        },
      ],
    });

  try {
    let result = await runPlanLlm(false);
    let raw = result.content;
    let thinking = extractModelThinking(raw, result.reasoningContent);
    let parsed = parseOrchestrationPlanRaw(extractJsonObject(raw));
    if (!parsed) {
      result = await runPlanLlm(true);
      raw = result.content;
      thinking =
        extractModelThinking(raw, result.reasoningContent) || thinking;
      parsed = parseOrchestrationPlanRaw(extractJsonObject(raw));
    }

    if (!parsed) {
      // 模型写了思考并点名 toolId，但没吐出 JSON：从叙述里回收步骤
      const recoveredIds = recoverToolIdsFromText(
        `${thinking || ''}\n${raw}`,
        def
      );
      if (recoveredIds.length) {
        parsed = {
          intent: recoveredIds.length >= 2 ? 'multi_step' : 'execute',
          skillId: def.id,
          steps: recoveredIds.map((toolId) => ({ toolId })),
          confidence: 0.7,
        };
      }
    }

    if (!parsed) {
      if (!allowHeuristic) {
        return {
          tools: [],
          plan: {
            intent: 'none',
            skillId: def.id,
            steps: [],
            confidence: 0,
            source: 'llm',
            reason: `规划：LLM 输出无法解析｜${previewModelJsonFailure(raw)}`,
            modelThinking: thinking || undefined,
          },
        };
      }
      return {
        tools: heuristicTools,
        plan: {
          ...heuristic,
          reason: `规划：LLM 无法解析，回退启发式｜${previewModelJsonFailure(raw)}`,
          modelThinking: thinking || undefined,
        },
      };
    }

    const tools = validateToolSteps(def, parsed.steps);
    if (tools.length >= 1) {
      return {
        tools,
        plan: {
          intent: tools.length >= 2 ? 'multi_step' : 'execute',
          skillId: def.id,
          steps: tools.map((t) => ({ toolId: t.id })),
          confidence: parsed.confidence || 0.8,
          source: 'llm',
          reason: `规划：LLM ${tools.map((t) => t.id).join('→')}`,
          modelThinking: thinking || undefined,
        },
      };
    }

    if (!allowHeuristic) {
      return {
        tools: [],
        plan: {
          intent: 'none',
          skillId: def.id,
          steps: [],
          confidence: parsed.confidence || 0,
          source: 'llm',
          reason: '规划：LLM 未给出合法工具步骤',
          modelThinking: thinking || undefined,
        },
      };
    }

    return {
      tools: heuristicTools,
      plan: {
        ...heuristic,
        reason: `规划：LLM 步骤无效，回退启发式｜${heuristic.reason}`,
        modelThinking: thinking || undefined,
      },
    };
  } catch (e) {
    const msg = e instanceof Error ? e.message : String(e);
    if (!allowHeuristic) {
      return {
        tools: [],
        plan: {
          intent: 'none',
          skillId: def.id,
          steps: [],
          confidence: 0,
          source: 'none',
          reason: `规划：LLM 调用失败（${msg.slice(0, 80)}）`,
        },
      };
    }
    return {
      tools: heuristicTools,
      plan: {
        ...heuristic,
        reason: `规划：LLM 失败回退启发式（${msg.slice(0, 60)}）`,
      },
    };
  }
}

export { collectTriggeredTools, CHAIN_RE, pipelineCreds };

/** 规划模型健康探测：配置是否齐全 + 可选试调 JSON */
export async function probePlannerModel(params: {
  config: RagProviderConfig;
  live?: boolean;
}): Promise<{
  configured: boolean;
  model: string | null;
  baseUrl: string | null;
  liveOk: boolean | null;
  latencyMs: number | null;
  sample: string | null;
  error: string | null;
}> {
  const creds = pipelineCreds(params.config);
  if (!creds) {
    return {
      configured: false,
      model: null,
      baseUrl: null,
      liveOk: null,
      latencyMs: null,
      sample: null,
      error: '未配置 pipeline 对话模型（pipeline_* 或默认 chat 凭证）',
    };
  }

  const base = {
    configured: true,
    model: creds.model,
    baseUrl: creds.baseUrl,
  };

  if (!params.live) {
    return {
      ...base,
      liveOk: null,
      latencyMs: null,
      sample: null,
      error: null,
    };
  }

  const t0 = Date.now();
  try {
    const raw = await chatCompletion({
      baseUrl: creds.baseUrl,
      apiKey: creds.apiKey,
      model: creds.model,
      temperature: 0,
      maxTokens: 80,
      signal: AbortSignal.timeout(12_000),
      messages: [
        {
          role: 'system',
          content:
            '只输出一行 JSON：{"intent":"none","skillId":null,"steps":[],"confidence":0}',
        },
        {
          role: 'user',
          content: '健康检查：请按 system 格式回复，不要解释。',
        },
      ],
    });
    const parsed = parseOrchestrationPlanRaw(extractJsonObject(raw));
    const latencyMs = Date.now() - t0;
    if (!parsed) {
      return {
        ...base,
        liveOk: false,
        latencyMs,
        sample: String(raw || '').slice(0, 200),
        error: '模型已响应但无法解析为规划 JSON',
      };
    }
    return {
      ...base,
      liveOk: true,
      latencyMs,
      sample: JSON.stringify({
        intent: parsed.intent,
        steps: parsed.steps.length,
        confidence: parsed.confidence,
      }),
      error: null,
    };
  } catch (e) {
    return {
      ...base,
      liveOk: false,
      latencyMs: Date.now() - t0,
      sample: null,
      error: e instanceof Error ? e.message : String(e),
    };
  }
}
