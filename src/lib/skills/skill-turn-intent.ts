/**
 * 每轮用户话术的意图分类：默认 LLM；无模型/解析失败时启发式降级。
 * 关键词匹配不再作为主路径。
 */
import { chatCompletionResult } from '@/lib/rag/openai-compatible';
import type { RagProviderConfig } from '@/lib/rag/types';
import {
  formatMemoryForIntent,
  messageWantsExistingArtifact,
  messageWantsNewDelivery,
} from '@/lib/skills/agent-memory';
import {
  isSkillCancel,
  isSkillConfirm,
  isSkillContinue,
  isSkillRestart,
} from '@/lib/skills/confirm-intent';
import {
  parseBillDatesFromText,
  parseTaskTypeFromText,
} from '@/lib/skills/parse-skill-input';
import {
  normalizeNbillTaskType,
  normalizeYyyyMMdd,
} from '@/lib/skills/build-tool-params';
import {
  messageHasTaskIdHint,
  pipelineCreds,
} from '@/lib/skills/orchestration-plan';
import {
  extractJsonObject,
  extractModelThinking,
  previewModelJsonFailure,
} from '@/lib/skills/parse-model-json';
import {
  resolveSkillAgentPolicy,
  type SkillDefinition,
} from '@/lib/skills/skill-definition';
import type { SkillContext } from '@/lib/skills/types';

export type SkillTurnIntentKind =
  | 'replay_artifact'
  | 'new_delivery'
  | 'continue_job'
  | 'query_status'
  | 'confirm'
  | 'cancel'
  | 'execute_tools'
  | 'help'
  | 'other';

export type SkillTurnIntent = {
  kind: SkillTurnIntentKind;
  confidence: number;
  source: 'llm' | 'heuristic';
  reason: string;
  /** 模型/启发式抽出的槽位 */
  slots: Record<string, string>;
  /** 建议工具 id（可空，交给后续规划器） */
  toolIds: string[];
  /** 模型思考过程（供气泡展示） */
  modelThinking?: string;
};

const INTENT_KINDS = new Set<string>([
  'replay_artifact',
  'new_delivery',
  'continue_job',
  'query_status',
  'confirm',
  'cancel',
  'execute_tools',
  'help',
  'other',
]);

function normalizeSlots(raw: unknown): Record<string, string> {
  if (!raw || typeof raw !== 'object') return {};
  const out: Record<string, string> = {};
  for (const [k, v] of Object.entries(raw as Record<string, unknown>)) {
    if (v == null || v === '') continue;
    const key = String(k).trim();
    if (!key) continue;
    out[key] = String(v).trim().slice(0, 200);
  }
  if (out.taskType) {
    const nt = normalizeNbillTaskType(out.taskType);
    if (nt) out.taskType = nt;
  }
  if (out.startDate) {
    const nd = normalizeYyyyMMdd(out.startDate);
    if (nd) out.startDate = nd;
  }
  if (out.endDate) {
    const nd = normalizeYyyyMMdd(out.endDate);
    if (nd) out.endDate = nd;
  }
  return out;
}

function mergeHeuristicSlots(
  message: string,
  slots: Record<string, string>
): Record<string, string> {
  const next = { ...slots };
  if (!next.taskType) {
    const tt = parseTaskTypeFromText(message);
    if (tt) next.taskType = tt;
  }
  if (!next.startDate || !next.endDate) {
    const dates = parseBillDatesFromText(message);
    if (dates.startDate && !next.startDate) next.startDate = dates.startDate;
    if (dates.endDate && !next.endDate) next.endDate = dates.endDate;
  }
  return next;
}

/** 仅确认/取消等强信号 + 无模型时的粗分；不作主路径 */
export function heuristicSkillTurnIntent(
  message: string,
  ctx: SkillContext | null | undefined
): SkillTurnIntent {
  const t = message.trim();
  if (isSkillConfirm(t)) {
    return {
      kind: 'confirm',
      confidence: 1,
      source: 'heuristic',
      reason: '意图：确认（启发式）',
      slots: {},
      toolIds: [],
    };
  }
  if (isSkillCancel(t)) {
    return {
      kind: 'cancel',
      confidence: 1,
      source: 'heuristic',
      reason: '意图：取消（启发式）',
      slots: {},
      toolIds: [],
    };
  }
  if (isSkillRestart(t)) {
    return {
      kind: 'new_delivery',
      confidence: 0.7,
      source: 'heuristic',
      reason: '意图：重新开始→新交付（启发式）',
      slots: mergeHeuristicSlots(t, {}),
      toolIds: [],
    };
  }
  if (isSkillContinue(t) || (ctx?.job && /继续|接着|重试/.test(t))) {
    return {
      kind: 'continue_job',
      confidence: 0.75,
      source: 'heuristic',
      reason: '意图：续跑任务（启发式）',
      slots: {},
      toolIds: [],
    };
  }

  // 对账路由表：GENERATE/QUERY/REPLAY 优先于泛化关键词
  const slots0 = mergeHeuristicSlots(t, {});
  const route = intentForReconciliation(t, {
    ...((ctx || {}) as Record<string, unknown>),
    ...slots0,
  });
  if (route === 'GENERATE') {
    return {
      kind: 'new_delivery',
      confidence: 0.85,
      source: 'heuristic',
      reason: `意图：对账路由 GENERATE→${INTENT_FIRST_TOOL.GENERATE}`,
      slots: slots0,
      toolIds: [INTENT_FIRST_TOOL.GENERATE],
    };
  }
  if (route === 'REPLAY') {
    return {
      kind: 'replay_artifact',
      confidence: 0.8,
      source: 'heuristic',
      reason: '意图：对账路由 REPLAY',
      slots: {},
      toolIds: [],
    };
  }
  if (route === 'REPORT') {
    return {
      kind: 'execute_tools',
      confidence: 0.8,
      source: 'heuristic',
      reason: '意图：对账路由 REPORT→handoff',
      slots: slots0,
      toolIds: [],
    };
  }

  // 话术带 taskId + 查/下载/预览：续跑交付，勿走 new_delivery（避免清掉 Id）
  if (
    messageHasTaskIdHint(t) &&
    /查|状态|进度|下载|预览|加载|filePath|好了没|成功/.test(t)
  ) {
    return {
      kind: 'execute_tools',
      confidence: 0.85,
      source: 'heuristic',
      reason: '意图：带 taskId 查询/交付（启发式）',
      slots: mergeHeuristicSlots(t, {}),
      toolIds: [INTENT_FIRST_TOOL.QUERY],
    };
  }
  if (route === 'QUERY') {
    return {
      kind: 'query_status',
      confidence: 0.7,
      source: 'heuristic',
      reason: `意图：对账路由 QUERY→${INTENT_FIRST_TOOL.QUERY}`,
      slots: mergeHeuristicSlots(t, {}),
      toolIds: [INTENT_FIRST_TOOL.QUERY],
    };
  }
  if (messageWantsNewDelivery(t) && !messageHasTaskIdHint(t)) {
    return {
      kind: 'new_delivery',
      confidence: 0.7,
      source: 'heuristic',
      reason: '意图：新交付（启发式降级）',
      slots: mergeHeuristicSlots(t, {}),
      toolIds: [INTENT_FIRST_TOOL.GENERATE],
    };
  }
  if (messageWantsExistingArtifact(t)) {
    return {
      kind: 'replay_artifact',
      confidence: 0.65,
      source: 'heuristic',
      reason: '意图：产物回放（启发式降级）',
      slots: {},
      toolIds: [],
    };
  }
  if (/帮助|能做什么|怎么用/.test(t)) {
    return {
      kind: 'help',
      confidence: 0.7,
      source: 'heuristic',
      reason: '意图：帮助（启发式）',
      slots: {},
      toolIds: [],
    };
  }
  return {
    kind: 'other',
    confidence: 0.3,
    source: 'heuristic',
    reason: '意图：未识别（启发式）',
    slots: mergeHeuristicSlots(t, {}),
    toolIds: [],
  };
}
function parseIntentRaw(raw: unknown): SkillTurnIntent | null {
  if (!raw || typeof raw !== 'object') return null;
  const o = raw as Record<string, unknown>;
  const kindRaw = String(o.intent || o.kind || '').trim();
  if (!INTENT_KINDS.has(kindRaw)) return null;
  const toolIds = Array.isArray(o.toolIds)
    ? o.toolIds.map((x) => String(x).trim()).filter(Boolean).slice(0, 8)
    : Array.isArray(o.steps)
      ? o.steps
          .map((s) => {
            if (!s || typeof s !== 'object') return '';
            return String((s as { toolId?: string }).toolId || '').trim();
          })
          .filter(Boolean)
          .slice(0, 8)
      : [];
  const confidence = Number(o.confidence);
  return {
    kind: kindRaw as SkillTurnIntentKind,
    confidence: Number.isFinite(confidence) ? Math.min(1, Math.max(0, confidence)) : 0.7,
    source: 'llm',
    reason: `意图：LLM ${kindRaw}`,
    slots: normalizeSlots(o.slots),
    toolIds,
  };
}

/**
 * 每轮必跑：优先 pipeline 模型意图分类。
 */
export async function resolveSkillTurnIntent(params: {
  message: string;
  definition: SkillDefinition;
  config: RagProviderConfig;
  context?: SkillContext | null;
}): Promise<SkillTurnIntent> {
  const def = params.definition;
  const policy = resolveSkillAgentPolicy(def);
  const heuristic = heuristicSkillTurnIntent(params.message, params.context);
  const creds = pipelineCreds(params.config);

  if (!policy.prefer_llm_plan || !creds) {
    return {
      ...heuristic,
      reason: !creds
        ? `${heuristic.reason}（无 pipeline 模型）`
        : `${heuristic.reason}（prefer_llm_plan=false）`,
    };
  }

  // 强信号话术：跳过 LLM，避免推理模型输出「我们需要判断…」导致无法解析
  if (
    heuristic.confidence >= 0.75 &&
    (heuristic.kind === 'confirm' ||
      heuristic.kind === 'cancel' ||
      heuristic.kind === 'continue_job' ||
      heuristic.kind === 'execute_tools')
  ) {
    return {
      ...heuristic,
      reason: `${heuristic.reason}（跳过 LLM）`,
    };
  }

  const memoryText = formatMemoryForIntent(def, params.context);

  const runIntentLlm = async (compact: boolean) =>
    chatCompletionResult({
      baseUrl: creds!.baseUrl,
      apiKey: creds!.apiKey,
      model: creds!.model,
      temperature: 0,
      maxTokens: compact ? 280 : 400,
      signal: AbortSignal.timeout(20_000),
      messages: [
        {
          role: 'system',
          content: [
            '意图分类器。输出一行 JSON，不要 Markdown。',
            '格式：{"intent":"execute_tools","confidence":0.9,"slots":{},"toolIds":[]}',
            'intent：replay_artifact|new_delivery|continue_job|query_status|confirm|cancel|execute_tools|help|other',
            '规则摘要：无 taskId 的申请/获取账单→new_delivery；有 taskId 且查/下载/预览→execute_tools；仅继续→continue_job；仅确认→confirm。',
            'slots 可含 startDate/endDate/taskType/taskId；confidence 用 0~1 小数。',
          ].join('\n'),
        },
        {
          role: 'user',
          content: compact
            ? [
                memoryText,
                '',
                `用户：${params.message}`,
                '只回 JSON 一行。',
              ].join('\n')
            : [
                `Skill：${def.displayName}（${def.id}）`,
                memoryText,
                '',
                `用户：${params.message}`,
                '只回 JSON 一行。',
              ].join('\n'),
        },
      ],
    });

  try {
    let result = await runIntentLlm(false);
    let raw = result.content;
    let thinking = extractModelThinking(raw, result.reasoningContent);
    let parsed = parseIntentRaw(extractJsonObject(raw));
    if (!parsed) {
      result = await runIntentLlm(true);
      raw = result.content;
      thinking =
        extractModelThinking(raw, result.reasoningContent) || thinking;
      parsed = parseIntentRaw(extractJsonObject(raw));
    }

    if (!parsed) {
      if (!policy.allow_heuristic_fallback) {
        return {
          kind: 'other',
          confidence: 0,
          source: 'llm',
          reason: `意图：LLM 无法解析｜${previewModelJsonFailure(raw)}`,
          slots: {},
          toolIds: [],
          modelThinking: thinking || undefined,
        };
      }
      return {
        ...heuristic,
        reason: `意图：LLM 无法解析，回退启发式｜${previewModelJsonFailure(raw)}`,
        modelThinking: thinking || undefined,
      };
    }

    return {
      ...parsed,
      slots: mergeHeuristicSlots(params.message, parsed.slots),
      reason: parsed.reason,
      modelThinking: thinking || undefined,
    };
  } catch (e) {
    const msg = e instanceof Error ? e.message : String(e);
    if (!policy.allow_heuristic_fallback) {
      return {
        kind: 'other',
        confidence: 0,
        source: 'llm',
        reason: `意图：LLM 失败（${msg.slice(0, 80)}）`,
        slots: {},
        toolIds: [],
      };
    }
    return {
      ...heuristic,
      reason: `意图：LLM 失败回退启发式（${msg.slice(0, 60)}）`,
    };
  }
}

export function intentShouldEnterAgentLoop(kind: SkillTurnIntentKind): boolean {
  return (
    kind === 'new_delivery' ||
    kind === 'continue_job' ||
    kind === 'query_status' ||
    kind === 'execute_tools' ||
    kind === 'confirm' ||
    kind === 'cancel'
  );
}

/** 财务对账：意图 → 首步工具路由（T05 前置） */
export type ReconRouteIntent = 'GENERATE' | 'QUERY' | 'REPLAY' | 'REPORT';

/** 意图 → 首步工具 id（逻辑名；实际 tool.id 由规划器按 Skill 定义解析） */
export const INTENT_FIRST_TOOL: Record<ReconRouteIntent, string> = {
  GENERATE: 'nbill_ask_for_task',
  QUERY: 'nbill_query_task_list',
  REPLAY: '__replay_artifact__',
  REPORT: '__handoff_report__',
};

/**
 * 对账话术意图二分：GENERATE / QUERY / REPLAY / REPORT。
 * 生成类必须先 askForTask，禁止一股脑走查询。
 *
 * @param slots 仅作「日期/类型已齐」兜底；确认/继续等操作话术勿用槽位抬升为 GENERATE
 */
export function intentForReconciliation(
  userText: string,
  slots?: Record<string, unknown> | null
): ReconRouteIntent {
  const raw = String(userText || '').trim();
  if (!raw) return 'QUERY';

  // 确认/取消/继续：不看槽位，避免把「继续查询」误判成 GENERATE 并清掉 taskId
  if (
    /^(确认|确认执行|取消|继续|接着|重试|重新开始)([。.!！]?)$/i.test(raw) ||
    /^(确认|取消|继续)/.test(raw) && raw.length <= 12
  ) {
    if (/继续|接着|重试/.test(raw)) return 'QUERY';
    return 'QUERY';
  }

  // REPORT 与 GENERATE 同时出现时（如「生成9月账单并生成html」）：先交付账单再出报告。
  // 仅当「已有同区间文件」或话术明确指向已有文件时，才直接走 REPORT。
  const wantsReport = /报告|可视化|html|分析/i.test(raw);
  const billAsk =
    /生成|申请|拉一份|下载|获取|导出|给我/.test(raw) &&
    /账单|对账|明细|汇总|流水/.test(raw);
  const hasPeriod =
    /\d{4}\s*年\s*\d{1,2}\s*月|\d{1,2}\s*月|昨天|今天|前天|上月|本月|\d{4}[-/]\d{1,2}/.test(
      raw
    );
  const refsExistingFile = /刚才|之前|已有|这份|该文件|根据.*文件|上传|引用/.test(
    raw
  );
  const slotsBag = (slots || {}) as Record<string, unknown>;
  const hasSourceFile = Boolean(slotsBag.filePublicUrl || slotsBag.fileLocalPath);
  const ctxStart = String(slotsBag.startDate || '');
  const ctxEnd = String(slotsBag.endDate || '');
  const reqDates = parseBillDatesFromText(raw);
  const periodMismatch = Boolean(
    reqDates.startDate &&
      (reqDates.startDate !== ctxStart || reqDates.endDate !== ctxEnd)
  );
  if (wantsReport) {
    if (
      billAsk &&
      hasPeriod &&
      (!hasSourceFile || periodMismatch) &&
      !refsExistingFile
    ) {
      return 'GENERATE';
    }
    // REPORT 优先
    return 'REPORT';
  }

  // 明确生成/新建/没有任务 id 也要建 → GENERATE（最高优先）
  if (
    /重新生成|重新弄|新建|申请|没有.*任务.*[Ii][Dd]|没有\s*taskId|无\s*taskId|重新.*一个任务|生成一个任务|再生成|重新申请|再申请|生成|下载|拉一份|帮我出/i.test(
      raw
    )
  ) {
    return 'GENERATE';
  }

  // 澄清补答：仅「2026年8月的」等日期 → 仍走生成
  if (
    /\d{4}\s*年\s*\d{1,2}\s*月/.test(raw) &&
    !/查询|看看|状态|进度|刚才的任务|继续|确认/.test(raw)
  ) {
    return 'GENERATE';
  }

  // 打开/回放已交付
  if (/打开|查看上次|之前那份|回放|直接看|上次交付/.test(raw)) {
    return 'REPLAY';
  }

  // 查询/追踪
  if (/查询|看看|刚才|状态|进度|那个任务|上一步|再查|继续/.test(raw)) {
    return 'QUERY';
  }

  // 有日期/类型槽位且没说查询 → 默认生成（仅当话术本身像账单诉求）
  const bag = slots || {};
  if (
    (bag.startDate || bag.endDate || bag.taskType) &&
    /账单|对账|TRAN_|明细|汇总|生成|申请|下载/i.test(raw)
  ) {
    return 'GENERATE';
  }

  // 含账单/对账且非纯查询词 → 偏向生成
  if (/账单|对账|TRAN_/i.test(raw) && !/查询|状态|进度|继续/.test(raw)) {
    return 'GENERATE';
  }

  return 'QUERY';
}

/** 对账路由意图 → 对话层 SkillTurnIntentKind（便于 AgentLoop 分支） */
export function reconRouteToTurnKind(
  route: ReconRouteIntent
): SkillTurnIntentKind {
  switch (route) {
    case 'GENERATE':
      return 'new_delivery';
    case 'QUERY':
      return 'query_status';
    case 'REPLAY':
      return 'replay_artifact';
    case 'REPORT':
      return 'execute_tools';
    default:
      return 'other';
  }
}
