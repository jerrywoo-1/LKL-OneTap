/**
 * AgentLoop：感知槽位 → Memory →（每轮）重规划 → 执行 → 写回 Memory
 *
 * - 规划默认走 LLM + 工具目录 + Memory；启发式仅降级
 * - require_confirm 的写操作挂起 job
 * - 业务策略在 Skill.instructions / agent 配置，不写死场景分支
 */
import { randomUUID } from 'crypto';
import { resolveCredentialParamValue } from '@/lib/credentials/field-schema';
import { resolveSkillExecutionCredentials } from '@/lib/credentials/resolve-credentials';
import type { RagProviderConfig } from '@/lib/rag/types';
import {
  clearJob,
  formatJobProgress,
  newJobId,
  parseAgentJob,
  syncPendingFromJob,
  touchJob,
  type AgentJob,
  type AgentJobStep,
} from '@/lib/skills/agent-job';
import {
  clearDeliveryArtifactsFromContext,
  extractSlotsFromUserMessage,
  hydrateContextFromMemory,
  mergeSlotsIntoContext,
  messageWantsNewDelivery,
  recordToolResultInMemory,
  syncContextFieldsIntoMemory,
  tryServeArtifactFromMemory,
} from '@/lib/skills/agent-memory';
import {
  readSessionArtifacts,
  registerArtifactFromContext,
} from '@/lib/skills/session-artifacts';
import { OPEN_LAST_DELIVERY_ACTION } from '@/lib/skills/skill-delivery-persist';
import {
  isValidReportPublicUrl,
  normalizeUploadPath,
  reportPublicAssetUrl,
} from '@/lib/skills/report-public-url';
import { reportPublicFileExists } from '@/lib/skills/report-public-file';
import {
  applyQuotedFileToSkillContext,
  extractUploadFileFromText,
  splitQuotedChatMessage,
} from '@/lib/chat-message-quote';
import {
  resolveNextSuggestions,
  type SuggestionGate,
} from '@/lib/skills/skill-next-suggestions';
import {
  CHAIN_RE,
  collectTriggeredTools,
  extractTaskIdFromMessage,
  inferFilePipelineTools,
  inferReconDeliveryPipeline,
  messageHasTaskIdHint,
  messageLooksLikeDateOrTypeSlotFill,
  messageWantsFilePipeline,
  messageWantsForceReask,
  messageWantsReconDelivery,
  preflightCheckForReconciliation,
  resolveToolOrchestrationPlan,
  trimFilePipelineByContext,
} from '@/lib/skills/orchestration-plan';
import { skillInputFieldsFromKeys } from '@/lib/skills/open-api-field-policy';
import {
  buildFillInputRequest,
  buildUploadInputRequest,
  partitionMissingInputKeys,
} from '@/lib/skills/skill-input-request';
import { parseBillDatesFromText, parseTaskTypeFromText } from '@/lib/skills/parse-skill-input';
import { messageWantsHtmlReport } from '@/lib/skills/html-report-intent';
import { classifyTaskStatus } from '@/lib/skills/skill-task-status';
import {
  resolveSkillAgentPolicy,
  type SkillDefinition,
  type SkillToolDefinition,
} from '@/lib/skills/skill-definition';
import {
  heuristicSkillTurnIntent,
  intentForReconciliation,
  intentShouldEnterAgentLoop,
  resolveSkillTurnIntent,
} from '@/lib/skills/skill-turn-intent';
import {
  isSkillAutoContinue,
  isSkillCancel,
  isSkillConfirm,
  isSkillContinue,
  isSkillRestart,
} from '@/lib/skills/confirm-intent';
import { executeSkillTool } from '@/lib/skills/execute-skill-tool';
import { looksLikeNbillTaskId } from '@/lib/skills/execute-via-debug';
import {
  buildParamsFromToolDef,
  normalizeNbillTaskType,
} from '@/lib/skills/build-tool-params';
import { normalizeCheckoutUrl } from '@/lib/skills/normalize-checkout-url';
import {
  describeMissingForUser,
  recoverContextForTool,
} from '@/lib/skills/recover-skill-context';
import {
  isNbillAskForTaskTool,
  tryReuseNbillAskTask,
} from '@/lib/skills/recon-ask-reuse';
import { recordSkillInvocation } from '@/lib/skills/skill-invocation-log';
import {
  buildCodedReconTools,
  canAutoResumeReconJob,
  defaultTaskTypeForDownloadCenterSkill,
  isReconWorkflowSkill,
  reconPollSliceMs,
} from '@/lib/skills/recon-workflow';
import {
  classifyStepOutcome,
  type StepOutcome,
} from '@/lib/skills/step-outcome';
import {
  AgentTrace,
  buildObservation,
  shouldEscalate,
  type EscalationDecision,
  type EscalationHandler,
  type ToolObservation,
} from '@/lib/skills/agent-observation';
import { evaluateTerminalGate } from '@/lib/skills/terminal-gate';
import { detectReconClarifyNeed } from '@/lib/skills/recon-clarify';
import type {
  SkillContext,
  SkillCredentialBinding,
  SkillToolResult,
  SkillTurnResult,
} from '@/lib/skills/types';

const MAX_STEPS_PER_TURN = 10;
/** 申请成功后稍等再查，给下载中心入库时间 */
const AFTER_ASK_SETTLE_MS = 4000;

/** 工具执行器签名；测试/回放可注入假实现，生产用 executeSkillTool */
export type SkillToolExecutor = (params: {
  skillId: string;
  tool: SkillToolDefinition;
  context: SkillContext;
  maxAmountFen: number;
  overrides?: Record<string, unknown>;
  credentials?: SkillCredentialBinding | null;
}) => Promise<{ result: SkillToolResult; context: SkillContext }>;

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function pipelineTailMatches(
  job: AgentJob,
  tools: SkillToolDefinition[]
): boolean {
  if (!tools.length || job.steps.length < tools.length) return false;
  const tail = job.steps.slice(-tools.length);
  return tail.every((s, i) => s.toolId === tools[i]!.id);
}

/**
 * L3：步骤跑完时校验终态产物。缺产物则尽量续接文件管线，仍缺则保持 running（可「继续」），绝不假成功。
 */
function sealOrExtendJob(params: {
  job: AgentJob;
  ctx: SkillContext;
  def: SkillDefinition;
  stepsLog: string[];
  blocks: string[];
  emit: (step: string, toolName?: string) => void;
}): { job: AgentJob; stopTurn: boolean } {
  let { job } = params;
  if (job.cursor < job.steps.length) {
    return { job, stopTurn: false };
  }

  const gate = evaluateTerminalGate(params.ctx, params.def);
  if (gate.ok) {
    job = { ...job, status: 'completed' };
    return { job, stopTurn: false };
  }

  params.stepsLog.push(`L3 终态门闩未通过：${gate.reason}`);
  params.emit(params.stepsLog[params.stepsLog.length - 1]!);
  console.warn('[agent-loop] L3 gate failed', {
    jobId: job.id,
    skillId: params.def.id,
    reason: gate.reason,
  });

  const extra = trimFilePipelineByContext(
    inferFilePipelineTools(params.def),
    params.ctx as Record<string, unknown>
  );
  if (extra.length && !pipelineTailMatches(job, extra)) {
    job = {
      ...job,
      status: 'running',
      steps: [...job.steps, ...toSteps(extra)],
    };
    params.stepsLog.push(
      `L3：续接交付管线 ${extra.map((t) => t.label).join(' → ')}`
    );
    params.emit(params.stepsLog[params.stepsLog.length - 1]!);
    return { job, stopTurn: false };
  }

  job = { ...job, status: 'running' };
  params.blocks.push(
    [
      '',
      '---',
      `**交付未完成（L3）**：${gate.message}`,
      '可点「继续」再试拉取/加载，或重新描述账单条件。',
    ].join('\n')
  );
  return { job, stopTurn: true };
}

function buildChatPreview(
  ctx: SkillContext
): SkillTurnResult['chatPreview'] | undefined {
  const bag = ctx as Record<string, unknown>;
  const reportUrlRaw =
    typeof bag.reportPublicUrl === 'string' ? bag.reportPublicUrl.trim() : '';
  const reportUrl =
    isValidReportPublicUrl(reportUrlRaw) && reportPublicFileExists(reportUrlRaw)
      ? reportPublicAssetUrl(reportUrlRaw)
      : '';
  const reportTitle =
    typeof bag.reportTitle === 'string' && bag.reportTitle.trim()
      ? bag.reportTitle.trim()
      : typeof bag.reportFileName === 'string' && bag.reportFileName.trim()
        ? bag.reportFileName.trim()
        : '表格 HTML 报告';
  if (reportUrl) {
    return {
      type: 'link',
      title: reportTitle,
      url: reportUrl,
    };
  }
  const fileUrl = bag.filePublicUrl;
  const fileName = bag.fileName;
  if (typeof fileUrl === 'string' && fileUrl.trim()) {
    return {
      type: 'spreadsheet',
      title:
        typeof fileName === 'string' && fileName.trim()
          ? fileName.trim()
          : '对账文件预览',
      url: fileUrl.trim(),
    };
  }
  return undefined;
}

function deliveryFooter(
  ctx: SkillContext,
  jobStatus: string,
  opts?: { autoContinue?: boolean; terminalAsk?: boolean }
): string {
  const bag = ctx as Record<string, unknown>;
  const reportUrlRaw =
    typeof bag.reportPublicUrl === 'string' ? bag.reportPublicUrl.trim() : '';
  const reportUrl =
    isValidReportPublicUrl(reportUrlRaw) && reportPublicFileExists(reportUrlRaw)
      ? normalizeUploadPath(reportUrlRaw)
      : '';
  const reportTitle =
    typeof bag.reportTitle === 'string' && bag.reportTitle.trim()
      ? bag.reportTitle.trim()
      : '表格 HTML 报告';
  const fileUrl =
    typeof bag.filePublicUrl === 'string' ? bag.filePublicUrl.trim() : '';
  const fileName =
    typeof bag.fileName === 'string' && bag.fileName.trim()
      ? bag.fileName.trim()
      : '对账文件';

  if (jobStatus === 'completed' && (reportUrl || fileUrl)) {
    const lines = [
      '## 交付完成',
      '产物已就绪，点击下方卡片可在右侧打开预览。',
      '',
    ];
    if (reportUrl) lines.push(`[${reportTitle}](${reportUrl})`);
    if (fileUrl) lines.push(`[${fileName}](${fileUrl})`);
    return lines.join('\n');
  }
  if (jobStatus === 'completed') {
    return '任务步骤已跑完。若尚未生成文件，请检查查询是否返回 filePath。';
  }
  if (jobStatus === 'failed') {
    return opts?.terminalAsk
      ? '任务已停止。再点「继续」不会恢复这一步。请根据上面的原因调整后重新开始。'
      : '任务已停止（某步失败）。可点「继续」从失败步重试，或重新描述目标。';
  }
  if (jobStatus === 'running') {
    const bag2 = ctx as Record<string, unknown>;
    const hasFile =
      typeof bag2.filePublicUrl === 'string' && bag2.filePublicUrl.trim();
    const hasReport =
      typeof bag2.reportPublicUrl === 'string' && bag2.reportPublicUrl.trim();
    if (!hasFile && !hasReport) {
      return opts?.autoContinue
        ? '交付尚未完成。系统会自动继续查询，不必点「继续」。'
        : '交付尚未完成（终态产物未就绪）。可点「继续」接着拉取/加载，勿当作已成功。';
    }
    return opts?.autoContinue
      ? '本轮步骤未全部跑完，系统会自动接着执行。'
      : '本轮步骤未全部跑完，可点「继续」接着交付。';
  }
  return '';
}

function formatToolBlock(tool: SkillToolDefinition, r: SkillToolResult): string {
  if (!r.ok) {
    const emptyHint =
      r.summary &&
      typeof r.summary.message === 'string' &&
      /未查到任务|列表为空|未找到任务/.test(r.summary.message);
    if (emptyHint) {
      const lines = [
        `### ${tool.label}`,
        `网关成功（\`${r.code || '—'}\`），但未查到任务明细`,
        `- \`message\`：${r.summary!.message}`,
      ];
      if (r.summary!.queryFilters) {
        lines.push(`- \`queryFilters\`：${String(r.summary!.queryFilters)}`);
      }
      if (r.error) lines.push(r.error);
      return lines.join('\n');
    }
    const base = `### ${tool.label}\n失败：\`${r.code || '—'}\` ${r.error || r.msg || ''}`;
    return base + explainGatewayFailure(r.code, r.error || r.msg);
  }
  const lines = Object.entries(r.summary || {}).map(([k, v]) => {
    if (typeof v === 'string' && /^https?:\/\//i.test(v)) {
      return `- \`${k}\`：${normalizeCheckoutUrl(v)}`;
    }
    return `- \`${k}\`：${typeof v === 'string' ? v : JSON.stringify(v)}`;
  });
  return `### ${tool.label}\n成功（\`${r.code}\`）\n${lines.join('\n') || '（无摘要字段：接口未返回可展示的任务明细）'}`;
}

/** 轮询结束后给用户的精简说明（不把每次空查询全文刷进气泡） */
function formatEmptyQueryPollSummary(opts: {
  toolLabel: string;
  taskId: string;
  pollCount: number;
  elapsedSec: number;
  lastResult: SkillToolResult;
  canContinue: boolean;
  /** 将由前端静默再发一轮 */
  autoContinue?: boolean;
}): string {
  const filters =
    typeof opts.lastResult.summary?.queryFilters === 'string'
      ? opts.lastResult.summary.queryFilters
      : '';
  const lines = [
    `### ${opts.toolLabel}`,
    `已自动查询 **${opts.pollCount}** 次（约 ${opts.elapsedSec} 秒），仍未查到任务。`,
  ];
  if (opts.taskId) lines.push(`- 任务 Id：\`${opts.taskId}\``);
  if (filters) lines.push(`- 条件：${filters}`);
  lines.push('');
  lines.push(
    opts.autoContinue
      ? '任务可能仍在入库。系统会自动继续查询，不必点「继续」。若长时间仍为空，请核对凭证 **userId（商户号）** 与 **环境（测试/生产）**。'
      : opts.canContinue
        ? '可点「继续」再查，或稍后再试。若长期为空，请核对凭证 **userId（商户号）** 与 **环境（测试/生产）** 后点「重新开始」。'
        : '请核对凭证 userId 与环境后，重新描述账单条件再申请。'
  );
  return lines.join('\n');
}

export function shouldEnterAgentLoop(params: {
  message: string;
  definition: SkillDefinition;
  context: SkillContext | null;
}): boolean {
  const job = params.context?.job;
  if (
    job &&
    (job.status === 'running' ||
      job.status === 'awaiting_confirm' ||
      job.status === 'awaiting_input')
  ) {
    return true;
  }
  // 失败任务点「继续/重试/重新开始」仍进 Loop
  if (
    job &&
    job.status === 'failed' &&
    (isSkillContinue(params.message) || isSkillRestart(params.message))
  ) {
    return true;
  }
  if (params.context?.pending) {
    // 有顶层 pending 但无 job：仍走旧路径确认，不强制进 Loop
    if (isSkillConfirm(params.message) || isSkillCancel(params.message)) {
      return false;
    }
  }
  const tools = collectTriggeredTools(params.definition, params.message);
  if (tools.length >= 2) return true;
  if (CHAIN_RE.test(params.message) && tools.length >= 1) return true;

  // 「查询 + 获取/加载文件」或对账交付话术：进 Loop 跑完整管线
  if (
    messageWantsReconDelivery(params.message) &&
    (tools.length >= 1 ||
      messageHasTaskIdHint(params.message) ||
      /查|任务|状态|申请|生成|对账/.test(params.message))
  ) {
    return true;
  }

  // 会话已有对账进度，用户要「继续/加载/完成」→ 进 Loop 让模型编排补齐
  const ctx = params.context;
  const hasProgress = Boolean(
    ctx?.taskId ||
      ctx?.filePath ||
      ctx?.securityToken ||
      (ctx as Record<string, unknown> | null | undefined)?.bucketName
  );
  if (
    hasProgress &&
    /继续|接着|完成|加载|下载文件|搞定|自动|往下|下一步|阻塞|失败了|重试/.test(
      params.message
    )
  ) {
    return true;
  }
  return false;
}

/** 用户仅在补槽位（如单独发 TRAN_DETAIL / 昨天），应续跑失败任务而非重规划清空 */
function messageLooksLikeSlotFill(message: string): boolean {
  const t = message.trim();
  if (!t || t.length > 48) return false;
  if (isSkillConfirm(t) || isSkillCancel(t) || isSkillContinue(t) || isSkillRestart(t)) {
    return false;
  }
  if (messageWantsForceReask(t)) return false;
  if (normalizeNbillTaskType(t)) return true;
  if (
    /^(TRAN_|STL_|BILL_|D0_|SEP_|ADJ_|FAV_)[A-Z0-9_]+$/i.test(t)
  ) {
    return true;
  }
  const dates = parseBillDatesFromText(t);
  if (dates.startDate && /昨天|今天|前天|昨日|今日|上月|本月|\d{1,2}\s*月/.test(t)) {
    return true;
  }
  if (/^(taskType|task_type|startDate|endDate)\s*=/i.test(t)) return true;
  // 失败任务后的补参：键值、商户号、版本号默认值。不要当成新目标把任务清掉。
  if (/版本号|用默认|默认值/.test(t)) return true;
  if (/^[A-Za-z_][\w]{0,40}\s*[:：=]\s*\S+/.test(t)) return true;
  if (/^822[A-Za-z0-9]{6,}$/.test(t)) return true;
  if (/^\d+\.\d+$/.test(t)) return true;
  return false;
}

/** 失败步是否因缺 taskId（应改走申请，勿原地重试查询） */
function failedDueToMissingTaskId(job: AgentJob | null | undefined): boolean {
  if (!job) return false;
  const step =
    job.steps.find((s) => s.status === 'failed') ||
    job.steps[Math.min(job.cursor, Math.max(0, job.steps.length - 1))];
  if (!step) return false;
  const note = String(step.note || '');
  return /缺字段:\s*taskId|缺少.*taskId|taskId/i.test(note) &&
    !/ask_for_task|申请/i.test(step.toolId + step.label);
}

/** 用户发了明确新目标（非确认/取消/纯继续）→ 应丢弃旧 job / pending 重开 */
function messageLooksLikeNewGoal(
  message: string,
  def: SkillDefinition,
  ctx?: SkillContext | null
): boolean {
  if (isSkillConfirm(message) || isSkillCancel(message) || isSkillContinue(message)) {
    return false;
  }
  if (messageWantsForceReask(message)) return true;
  if (messageLooksLikeSlotFill(message)) return false;
  // 「重新开始」在 Loop 入口单独处理，不算普通新目标
  // 进行中勿因短查询词整段重开；仅明确「重新申请 / 新任务 / 完整交付」才算新目标
  if (/重新申请|再申请|新任务|换个商户|换日期|重新生成|再生成/.test(message)) {
    return true;
  }
  if (messageWantsFilePipeline(message)) return true;
  if (
    /申请|生成/.test(message) &&
    /对账|对账单|TRAN_DETAIL|任务/i.test(message) &&
    !messageHasTaskIdHint(message)
  ) {
    return true;
  }
  if (
    messageHasTaskIdHint(message) &&
    messageWantsReconDelivery(message) &&
    /加载|获取文件|打开预览/.test(message)
  ) {
    return true;
  }

  // 话术命中的工具与当前待确认 / 进行中步骤无关 → 视为换题
  const pendingAction =
    ctx?.job?.pending?.action || ctx?.pending?.action || '';
  const pendingSummary =
    ctx?.job?.pending?.summary || ctx?.pending?.summary || '';
  const pendingLabel =
    def.tools.find((t) => t.id === pendingAction)?.label || '';
  const triggered = collectTriggeredTools(def, message);
  if (triggered.length >= 1) {
    if (pendingAction && !triggered.some((t) => t.id === pendingAction)) {
      return true;
    }
    if (ctx?.job?.steps?.length) {
      const jobToolIds = new Set(ctx.job.steps.map((s) => s.toolId));
      if (!triggered.some((t) => jobToolIds.has(t.id))) {
        return true;
      }
    }
  }
  // 触发词未命中，但话术也不像在续当前确认 → 仍视为换题
  if (
    (pendingAction || pendingSummary) &&
    message.trim().length >= 4 &&
    /帮我|请|创建|查询|开通|绑定|注册|弄一下|处理|办理/.test(message)
  ) {
    const mentionsPending =
      (pendingLabel && message.includes(pendingLabel)) ||
      (pendingSummary && message.includes(pendingSummary.slice(0, 6)));
    if (!mentionsPending) return true;
  }

  return false;
}

function discardStaleTaskForNewGoal(
  ctx: SkillContext,
  reason: string
): { ctx: SkillContext; note: string } {
  const summary =
    ctx.job?.pending?.summary ||
    ctx.pending?.summary ||
    ctx.job?.goal ||
    '旧任务';
  let next = clearDeliveryArtifactsFromContext(ctx);
  next = { ...next, job: null, pending: null };
  return {
    ctx: next,
    note: `丢弃旧任务（${summary}）：${reason}`,
  };
}

function resumeFailedJob(job: AgentJob): AgentJob {
  const steps = job.steps.map((s) => ({ ...s }));
  // 以第一个 failed 为准（确认失败时勿误把 cursor 前移）
  let idx = steps.findIndex((s) => s.status === 'failed');
  if (idx < 0) {
    idx = Math.min(Math.max(0, job.cursor), Math.max(0, steps.length - 1));
  }
  if (steps[idx]?.status === 'failed') {
    steps[idx] = { ...steps[idx], status: 'pending', note: undefined };
  }
  return touchJob({
    ...job,
    steps,
    cursor: Math.max(0, idx),
    status: 'running',
    pending: null,
  });
}

function explainGatewayFailure(code?: string, error?: string): string {
  const text = `${code || ''} ${error || ''}`;
  if (/OP90001/i.test(text)) {
    return [
      '',
      '**说明**：`OP90001` 来自拉卡拉开放平台网关（常见：上游异常、签名/证书与环境不匹配、或必填参数不符合档案）。',
      '若本 Skill 走「平台体验参数」：请到运营台「体验参数配置」核对 AppID、证书序列号、私钥是否为**同一套测试证书**，并与测试网关匹配。',
      '若走用户凭证组合：请核对「开发参数.env」与 AppID/证书同属测试或生产；也可到「调试」用同一参数试跑。',
      '核对后再点「重新开始」。重复点「继续」不会绕过这次网关错误。',
    ].join('\n');
  }
  return '';
}

function toSteps(tools: SkillToolDefinition[]): AgentJobStep[] {
  return tools.map((t) => ({
    id: randomUUID().slice(0, 8),
    toolId: t.id,
    label: t.label,
    status: 'pending' as const,
  }));
}

function findTool(def: SkillDefinition, toolId: string): SkillToolDefinition | null {
  return def.tools.find((t) => t.id === toolId) || null;
}

function outcomeFromFailedStep(
  def: SkillDefinition,
  job: AgentJob | null | undefined
): StepOutcome | null {
  if (!job) return null;
  const step = job.steps.find((s) => s.status === 'failed');
  if (!step) return null;
  const tool = findTool(def, step.toolId);
  if (!tool) return { kind: 'retry_step', reason: step.note || 'tool_missing' };
  return classifyStepOutcome({
    definition: def,
    tool,
    result: { ok: false, code: step.note, msg: step.note, error: step.note },
  });
}

/** 策略给出改道工具后：当前步记完成，游标切到新工具序列。 */
function applySwitchPath(
  job: AgentJob,
  def: SkillDefinition,
  outcome: Extract<StepOutcome, { kind: 'switch_path' }>
): AgentJob | null {
  const pipe = outcome.toolIds
    .map((id) => findTool(def, id))
    .filter((tool): tool is SkillToolDefinition => Boolean(tool));
  if (!pipe.length) return null;
  const steps = job.steps.map((s) => ({ ...s }));
  const failedIdx = steps.findIndex((s) => s.status === 'failed');
  const idx =
    failedIdx >= 0
      ? failedIdx
      : Math.min(Math.max(0, job.cursor), Math.max(0, steps.length - 1));
  const cur = steps[idx];
  if (cur) {
    cur.status = 'done';
    cur.note = outcome.reason;
  }
  const nextId = steps[idx + 1]?.toolId;
  const nextSteps =
    nextId === pipe[0]!.id
      ? steps
      : [...steps.slice(0, idx + 1), ...toSteps(pipe)];
  if (idx + 1 >= nextSteps.length) return null;
  return touchJob({
    ...job,
    steps: nextSteps,
    cursor: idx + 1,
    status: 'running',
    pending: null,
  });
}

/**
 * 尝试以 AgentLoop 处理本轮；返回 null 表示未接管，调用方走原 Skill。
 */
export async function tryRunAgentLoop(params: {
  definition: SkillDefinition;
  message: string;
  context?: SkillContext | null;
  credentials?: SkillCredentialBinding | null;
  config: RagProviderConfig;
  /** 任务执行进度回调（供「任务执行过程」实时展示） */
  onProgress?: (event: {
    step: string;
    phase?: 'understanding' | 'tool' | 'reasoning' | 'answering';
    toolName?: string;
  }) => void;
  /** 回合轨迹（可选）；调用方决定落库/打印 */
  trace?: AgentTrace;
  /** 观察层升级处理器（可选）；仅当 Skill 配置了 escalate_on 时被调用 */
  escalate?: EscalationHandler;
  /** 测试/回放注入；缺省用真实执行器 */
  deps?: { executeTool?: SkillToolExecutor };
}): Promise<SkillTurnResult | null> {
  const def = params.definition;
  const message = params.message.trim();
  const runTool: SkillToolExecutor =
    params.deps?.executeTool ?? executeSkillTool;
  let ctx: SkillContext = { ...(params.context || {}) };
  if (ctx.job && !parseAgentJob(ctx.job)) {
    ctx.job = null;
  }
  // 兼容旧会话：仅有工作槽位文件时补进产物登记
  if (
    !readSessionArtifacts(ctx).length &&
    typeof (ctx as Record<string, unknown>).filePublicUrl === 'string'
  ) {
    ctx = registerArtifactFromContext(ctx, { skillId: def.id });
  }

  const emit = (
    step: string,
    toolName?: string,
    phase?: 'understanding' | 'tool' | 'reasoning' | 'answering'
  ) => {
    const inferred: 'understanding' | 'tool' | 'reasoning' | 'answering' =
      phase ||
      (step.startsWith('模型思考')
        ? 'reasoning'
        : step.startsWith('意图') || step.startsWith('规划')
          ? 'understanding'
          : 'tool');
    params.onProgress?.({
      step,
      phase: inferred,
      toolName: toolName || step.replace(/^执行：/, '').slice(0, 40),
    });
  };

  const suggest = (
    turnSummary: string,
    opts?: { gate?: SuggestionGate | null; context?: SkillContext }
  ) =>
    resolveNextSuggestions({
      definition: def,
      config: params.config,
      context: opts?.context ?? ctx,
      userMessage: message,
      turnSummary,
      gate: opts?.gate,
      jobStatus: (opts?.context ?? ctx).job?.status,
    });

  // —— 每轮先模型意图（关键词/触发词不作主路径）——
  // 「打开上次交付」：本地确定性回放，不走意图模型
  if (
    message === OPEN_LAST_DELIVERY_ACTION ||
    message === '打开上次对账文件'
  ) {
    const served = tryServeArtifactFromMemory({
      message: '把刚刚生成的文件给我',
      context: ctx,
      skillLabel: def.displayName,
      force: true,
    });
    if (served) {
      return {
        handled: true,
        content: served.content,
        context: served.context,
        tools: [],
        steps: ['打开上次交付', ...served.steps],
        suggestions:
          served.suggestions ||
          (await suggest(served.content.slice(0, 400), {
            context: served.context,
          })),
        chatPreview: served.chatPreview,
      };
    }
    return {
      handled: true,
      content:
        '当前会话没有可打开的交付文件。请先生成对账单，或确认文件仍在服务器上。',
      context: ctx,
      tools: [],
      steps: ['打开上次交付：无产物'],
      suggestions: await suggest('无交付产物可打开'),
    };
  }

  // —— 引用气泡：先落 filePublicUrl，意图只用「本轮用户话术」——
  const quoteSplit = splitQuotedChatMessage(message);
  const quoteBodyForFile = quoteSplit.hasQuote
    ? quoteSplit.quoteBody
    : message;
  const quotedUpload = extractUploadFileFromText(quoteBodyForFile);
  if (quotedUpload) {
    const withFile = applyQuotedFileToSkillContext(ctx, quoteBodyForFile, {
      skillId: def.id,
    });
    if (withFile) {
      ctx = withFile;
      emit(
        `引用交付文件：${quotedUpload.fileName || quotedUpload.filePublicUrl}`,
        '引用',
        'understanding'
      );
    }
  }
  /** 意图/槽位用：有引用时忽略助手旧文案里的「生成/下载/taskId」 */
  const intentMessage = quoteSplit.hasQuote
    ? quoteSplit.userText ||
      (quotedUpload
        ? messageWantsHtmlReport(quoteSplit.userText)
          ? '根据引用文件生成 HTML 报告'
          : '打开引用的账单文件'
        : message)
    : message;
  const forceKeepQuotedFile =
    Boolean(quotedUpload) &&
    !/重新生成|重新申请|再申请|新建任务|重新弄一份/.test(
      quoteSplit.userText || ''
    );

  let turnIntent = await resolveSkillTurnIntent({
    message: intentMessage,
    definition: def,
    config: params.config,
    context: ctx,
  });
  // 确认/继续/取消：硬闸启发式，避免 LLM 误判 new_delivery 清掉 taskId
  if (
    isSkillConfirm(intentMessage) ||
    isSkillCancel(intentMessage) ||
    isSkillContinue(intentMessage)
  ) {
    const gate = heuristicSkillTurnIntent(intentMessage, ctx);
    if (gate.kind !== turnIntent.kind) {
      turnIntent = {
        ...gate,
        reason: `${gate.reason}（覆盖 LLM：${turnIntent.kind}）`,
      };
    } else {
      turnIntent = { ...gate, reason: turnIntent.reason };
    }
  } else if (
    forceKeepQuotedFile &&
    (turnIntent.kind === 'new_delivery' ||
      turnIntent.kind === 'query_status' ||
      turnIntent.kind === 'execute_tools')
  ) {
    const preferReport =
      messageWantsHtmlReport(intentMessage) ||
      /对比|差异|问答|解读|分析|汇总/.test(intentMessage);
    turnIntent = {
      kind: preferReport ? 'execute_tools' : 'replay_artifact',
      confidence: Math.max(turnIntent.confidence, 0.9),
      source: turnIntent.source,
      reason: `引用已含交付文件→${preferReport ? '用文件继续（勿重查）' : '产物回放'}（原 ${turnIntent.kind}）`,
      slots: {},
      toolIds: [],
      modelThinking: turnIntent.modelThinking,
    };
  } else if (
    !forceKeepQuotedFile &&
    messageWantsNewDelivery(intentMessage) &&
    !messageHasTaskIdHint(intentMessage) &&
    (turnIntent.kind === 'query_status' || turnIntent.kind === 'other')
  ) {
    // 「再查昨天明细」易被判成查进度；强制新交付并清旧 taskId
    turnIntent = {
      kind: 'new_delivery',
      confidence: Math.max(turnIntent.confidence, 0.75),
      source: turnIntent.source,
      reason: `意图：新交付（覆盖 ${turnIntent.kind}：账单/明细话术）`,
      slots: turnIntent.slots,
      toolIds: turnIntent.toolIds,
      modelThinking: turnIntent.modelThinking,
    };
  }
  // 已有表格 + 要 HTML 报告：禁止产物回放，必须走工具生成
  {
    const hasFile =
      typeof (ctx as Record<string, unknown>).filePublicUrl === 'string' &&
      String((ctx as Record<string, unknown>).filePublicUrl).trim();
    if (
      messageWantsHtmlReport(intentMessage) &&
      hasFile &&
      turnIntent.kind !== 'execute_tools'
    ) {
      turnIntent = {
        kind: 'execute_tools',
        confidence: Math.max(turnIntent.confidence, 0.95),
        source: turnIntent.source,
        reason: `已有文件 + HTML 报告话术 → 执行产物工具（覆盖 ${turnIntent.kind}）`,
        slots: {},
        toolIds: turnIntent.toolIds?.length
          ? turnIntent.toolIds
          : ['render_html_report'],
        modelThinking: turnIntent.modelThinking,
      };
    }
  }
  emit(turnIntent.reason, '意图识别', 'understanding');
  if (turnIntent.modelThinking) {
    emit(`模型思考（意图）：${turnIntent.modelThinking}`, '意图识别', 'reasoning');
  }

  // 合并意图槽位 + 话术槽位（有引用文件时只用本轮 userText，避免旧 taskId/日期污染）
  {
    const slotSource = forceKeepQuotedFile ? intentMessage : message;
    const slots = {
      ...extractSlotsFromUserMessage(def, slotSource),
      ...turnIntent.slots,
    };
    if (!(slots as Record<string, string>).taskType) {
      const tt = parseTaskTypeFromText(slotSource);
      if (tt) slots.taskType = tt;
    }
    // 对账交付话术（含「再查昨天明细」）且仍无类型：缺省 TRAN_DETAIL
    if (
      !(slots as Record<string, string>).taskType &&
      (turnIntent.kind === 'new_delivery' ||
        messageWantsNewDelivery(slotSource)) &&
      (isReconWorkflowSkill(def.id) ||
        def.category === 'recon' ||
        def.category === '对账结算' ||
        /对账|账单|结算|分账|nbill/i.test(def.id + def.displayName))
    ) {
      const fallback = defaultTaskTypeForDownloadCenterSkill(def.id);
      slots.taskType = fallback;
      emit(`缺省 taskType=${fallback}（未指明明细/汇总）`, '槽位');
    }
    if (slots.taskType) {
      const nt = normalizeNbillTaskType(slots.taskType);
      if (nt) slots.taskType = nt;
    }
    if (!slots.startDate || !slots.endDate) {
      const dates = parseBillDatesFromText(slotSource);
      if (dates.startDate && !slots.startDate) slots.startDate = dates.startDate;
      if (dates.endDate && !slots.endDate) slots.endDate = dates.endDate;
    }
    if (!forceKeepQuotedFile && !(slots as Record<string, string>).taskId) {
      const tid = extractTaskIdFromMessage(slotSource);
      if (tid) slots.taskId = tid;
    }

    const prevStart = String(
      (ctx as Record<string, unknown>).startDate || ''
    ).trim();
    const prevEnd = String((ctx as Record<string, unknown>).endDate || '').trim();
    const dateChanged =
      !forceKeepQuotedFile &&
      ((slots.startDate && prevStart && slots.startDate !== prevStart) ||
        (slots.endDate && prevEnd && slots.endDate !== prevEnd));

    if (turnIntent.kind === 'new_delivery' || dateChanged) {
      ctx = clearDeliveryArtifactsFromContext(ctx);
      ctx.job = null;
      ctx.pending = null;
    }
    // 清槽后若本轮引用了文件，重新写回（避免「新交付」把引用文件清掉）
    if (quotedUpload && forceKeepQuotedFile) {
      const restored = applyQuotedFileToSkillContext(ctx, quoteBodyForFile, {
        skillId: def.id,
      });
      if (restored) ctx = restored;
    }
    const failedNote = (() => {
      const job = ctx.job;
      if (!job || job.status !== 'failed') return '';
      const step =
        job.steps.find((s) => s.status === 'failed') ||
        job.steps[Math.min(job.cursor, Math.max(0, job.steps.length - 1))];
      return String(step?.note || '');
    })();
    const missingFields = (
      failedNote.match(/缺字段[:：]\s*(.+)/)?.[1] || ''
    )
      .split(/[,，、]/)
      .map((s) => s.trim())
      .filter(Boolean);
    const bare = slotSource.trim();
    const versionTalk = /版本号|用默认|默认值/.test(bare);
    if (
      !versionTalk &&
      missingFields.length === 1 &&
      !missingFields[0]!.includes('|') &&
      !(slots as Record<string, string>)[missingFields[0]!] &&
      /^[A-Za-z0-9_.-]{2,64}$/.test(bare)
    ) {
      (slots as Record<string, string>)[missingFields[0]!] = bare;
    }
    ctx = mergeSlotsIntoContext(ctx, slots);
    ctx = hydrateContextFromMemory(ctx, def);
    // 引用文件优先：hydrate 可能从 Memory 灌回旧 taskId，再清一次并写回文件
    if (forceKeepQuotedFile && quotedUpload) {
      const restored = applyQuotedFileToSkillContext(ctx, quoteBodyForFile, {
        skillId: def.id,
      });
      if (restored) ctx = restored;
    }
    ctx = syncContextFieldsIntoMemory(ctx, def);
  }

  if (turnIntent.kind === 'replay_artifact') {
    const served = tryServeArtifactFromMemory({
      message,
      context: ctx,
      skillLabel: def.displayName,
      force: true,
    });
    if (served) {
      return {
        handled: true,
        content: served.content,
        context: served.context,
        tools: [],
        steps: [turnIntent.reason, ...served.steps],
        suggestions:
          served.suggestions?.length
            ? served.suggestions
            : await suggest(served.content.slice(0, 400), {
                context: served.context,
              }),
        chatPreview: served.chatPreview,
      };
    }
    // 无产物可回放 → 当作新交付
    turnIntent = {
      ...turnIntent,
      kind: 'new_delivery',
      reason: `${turnIntent.reason}→无产物，改新交付`,
    };
    ctx = clearDeliveryArtifactsFromContext(ctx);
  }

  if (turnIntent.kind === 'help') {
    return {
      handled: true,
      content: [
        `已启用 **${def.displayName}**。`,
        def.description || '',
        '',
        '可直接说：生成某月/昨天的交易汇总对账单并打开预览；或「打开6月账单」从本会话产物登记取回；或查询任务状态。',
      ]
        .filter(Boolean)
        .join('\n'),
      context: ctx,
      tools: [],
      steps: [turnIntent.reason],
      suggestions: await suggest(
        `帮助说明：${def.displayName}`
      ),
    };
  }

  // T04：下载中心产品组低置信澄清（禁止静默默认年月/类型）
  if (
    isReconWorkflowSkill(def.id) &&
    (turnIntent.kind === 'new_delivery' || turnIntent.kind === 'execute_tools') &&
    !isSkillContinue(message) &&
    !isSkillConfirm(message) &&
    !looksLikeNbillTaskId((ctx as Record<string, unknown>).taskId) &&
    !messageHasTaskIdHint(message) &&
    !ctx.pendingClarify
  ) {
    const clarify = detectReconClarifyNeed(message, {
      skillId: def.id,
      context: ctx as Record<string, unknown>,
    });
    if (clarify) {
      const monthMatch = message.match(/(?:^|[^\d])([1-9]|1[0-2])\s*月/);
      const nowYear = new Date().getFullYear();
      const clarifySuggestions =
        clarify.reason === 'DATE_AMBIGUOUS' && monthMatch
          ? [
              `${nowYear}年${monthMatch[1]}月`,
              `${nowYear - 1}年${monthMatch[1]}月`,
            ]
          : clarify.reason === 'TASKTYPE_UNCLEAR'
            ? ['交易明细', '按日汇总', '按商户汇总']
            : clarify.reason === 'TOO_VAGUE'
              ? ['昨天的交易明细', '2026年9月按日汇总']
              : [];
      return {
        handled: true,
        content: ['需要补充一下信息再继续：', '', clarify.prompt].join('\n'),
        context: {
          ...ctx,
          pendingClarify: {
            reason: clarify.reason,
            originalMessage: message,
          },
        },
        tools: [],
        steps: [turnIntent.reason, `澄清：${clarify.reason}`],
        suggestions: clarifySuggestions.length
          ? clarifySuggestions
          : await suggest(clarify.prompt, { context: ctx }),
      };
    }
  }

  // 澄清续答 / 下载中心 GENERATE 路由：确保进入 AgentLoop（勿被 other 挡回 RAG）
  if (
    isReconWorkflowSkill(def.id) &&
    (ctx.pendingClarify ||
      intentForReconciliation(intentMessage, ctx as Record<string, unknown>) ===
        'GENERATE')
  ) {
    if (
      forceKeepQuotedFile
    ) {
      /* 引用文件在手：勿抬升为 GENERATE */
    } else if (
      turnIntent.kind === 'other' ||
      (ctx.pendingClarify && turnIntent.kind === 'query_status')
    ) {
      turnIntent = {
        ...turnIntent,
        kind: 'new_delivery',
        reason: `${turnIntent.reason}→对账路由 GENERATE`,
        confidence: Math.max(turnIntent.confidence, 0.8),
      };
    }
  }

  // 换题时先清旧确认 / 旧 job / 工作槽位，再决定是否进 Loop，避免串台
  let staleDiscardNote = '';
  if (
    !isSkillConfirm(message) &&
    !isSkillCancel(message) &&
    !isSkillRestart(message) &&
    (Boolean(ctx.pending) || Boolean(ctx.job)) &&
    messageLooksLikeNewGoal(message, def, ctx)
  ) {
    const discarded = discardStaleTaskForNewGoal(ctx, '用户换了新目标');
    ctx = discarded.ctx;
    staleDiscardNote = discarded.note;
  }

  if (
    !intentShouldEnterAgentLoop(turnIntent.kind) &&
    !shouldEnterAgentLoop({ message, definition: def, context: ctx })
  ) {
    // 即使不进 Loop，也要把清掉的上下文回传，避免前端仍挂着旧 pending
    if (staleDiscardNote) {
      return {
        handled: false,
        context: ctx,
        steps: [staleDiscardNote],
      };
    }
    return null;
  }

  const agentPolicy = resolveSkillAgentPolicy(def);
  const toolsAcc: SkillToolResult[] = [];
  const stepsLog: string[] = [
    `AgentLoop：${def.displayName}`,
    turnIntent.reason,
    ...(turnIntent.modelThinking
      ? [`模型思考（意图）：${turnIntent.modelThinking}`]
      : []),
    ...(staleDiscardNote ? [staleDiscardNote] : []),
  ];
  const blocks: string[] = [];
  emit(stepsLog[0]!);
  if (staleDiscardNote) emit(staleDiscardNote);

  // 待确认且未换题：仍要求先确认/取消
  if (ctx.job?.status === 'awaiting_confirm' && ctx.job.pending) {
    if (!isSkillConfirm(message) && !isSkillCancel(message)) {
      return {
        handled: true,
        content: [
          `当前任务暂停在：**${ctx.job.pending.summary}**`,
          '',
          formatJobProgress(ctx.job),
          '',
          '请先点「确认执行」或「取消」，再继续其它指令。',
        ].join('\n'),
        context: syncPendingFromJob(ctx),
        tools: toolsAcc,
        steps: [...stepsLog, '等待确认中（忽略新指令）'],
        suggestions: await suggest('等待用户确认写操作', { gate: 'confirm' }),
      };
    }
  }

  // 每轮重规划：非确认/取消/纯继续时，打断旧 job（含进行中），用新话术+Memory 再规划
  let restartGoal = '';
  /** 澄清补答拼回完整目标（含「重新生成8月账单」+「2026年8月的」） */
  let clarifyResumeGoal = '';
  if (ctx.pendingClarify?.originalMessage) {
    const pending = ctx.pendingClarify;
    if (
      messageLooksLikeDateOrTypeSlotFill(message) ||
      messageLooksLikeSlotFill(message) ||
      /\d{4}\s*年/.test(message)
    ) {
      clarifyResumeGoal = `${pending.originalMessage} ${message}`.trim();
      ctx = { ...ctx, pendingClarify: null };
      stepsLog.push(
        `澄清补答：「${pending.originalMessage.slice(0, 48)}」+「${message.slice(0, 32)}」`
      );
      emit(stepsLog[stepsLog.length - 1]!);
      turnIntent = {
        ...turnIntent,
        kind: 'new_delivery',
        reason: `${turnIntent.reason}→澄清补答后 GENERATE`,
      };
      ctx = clearDeliveryArtifactsFromContext(ctx);
      ctx.job = null;
      ctx.pending = null;
    }
  }

  const routeIntent = intentForReconciliation(
    clarifyResumeGoal || message,
    ctx as Record<string, unknown>
  );
  // 仅用户话术明确「重新生成/申请」时清空旧 taskId；确认/继续绝不能清
  const userWantsNewAsk =
    routeIntent === 'GENERATE' &&
    !isSkillConfirm(message) &&
    !isSkillContinue(message) &&
    !isSkillCancel(message) &&
    (/重新生成|再生成|申请|生成|没有.*任务|新建|拉一份|帮我出|下载/.test(
      clarifyResumeGoal || message
    ) ||
      Boolean(clarifyResumeGoal));
  if (userWantsNewAsk) {
    if (looksLikeNbillTaskId((ctx as Record<string, unknown>).taskId)) {
      ctx = clearDeliveryArtifactsFromContext(ctx);
      stepsLog.push('GENERATE：已清空旧 taskId，走申请管线');
      emit(stepsLog[stepsLog.length - 1]!);
    }
    turnIntent = {
      ...turnIntent,
      kind: 'new_delivery',
      reason: `${turnIntent.reason}｜路由 GENERATE`,
    };
  }

  const forceReask =
    messageWantsForceReask(message) ||
    (routeIntent === 'GENERATE' &&
      /没有.*任务|重新生成|再生成/.test(message));
  const missingIdFail = (() => {
    const job = ctx.job;
    if (!job || job.status !== 'failed') return false;
    const step =
      job.steps.find((s) => s.status === 'failed') ||
      job.steps[Math.min(job.cursor, Math.max(0, job.steps.length - 1))];
    if (!step) return false;
    return (
      /缺字段:\s*taskId|缺少.*taskId|taskId/i.test(String(step.note || '')) &&
      !isNbillAskForTaskTool({
        id: step.toolId,
        label: step.label,
        api_id: step.toolId,
        side_effect: 'read',
        require_confirm: false,
        params: {},
      })
    );
  })();

  const slotFillRetry =
    !forceReask &&
    !clarifyResumeGoal &&
    !missingIdFail &&
    routeIntent !== 'GENERATE' &&
    messageLooksLikeSlotFill(message) &&
    ctx.job?.status === 'failed';

  if ((missingIdFail || (forceReask && ctx.job)) && ctx.job) {
    restartGoal =
      clarifyResumeGoal ||
      `${ctx.job.goal || ''} ${message}`.trim() ||
      message;
    stepsLog.push(
      missingIdFail
        ? `缺 taskId：改走 GENERATE 申请（「${String(restartGoal).slice(0, 48)}」）`
        : `强制重申请：丢弃旧任务`
    );
    emit(stepsLog[stepsLog.length - 1]!);
    ctx.job = null;
    ctx.pending = null;
    ctx = clearDeliveryArtifactsFromContext(ctx);
  }

  if (isSkillRestart(message) && ctx.job?.goal) {
    restartGoal = String(ctx.job.goal).trim();
    stepsLog.push(`重新开始：沿用目标「${restartGoal.slice(0, 80)}」`);
    emit(stepsLog[stepsLog.length - 1]!);
    ctx.job = null;
    ctx.pending = null;
  } else if (
    agentPolicy.replan_every_turn &&
    ctx.job &&
    ctx.job.status !== 'awaiting_confirm' &&
    ctx.job.status !== 'awaiting_input' &&
    !slotFillRetry &&
    !isSkillConfirm(message) &&
    !isSkillCancel(message) &&
    !isSkillContinue(message) &&
    !isSkillRestart(message)
  ) {
    stepsLog.push(`重规划：新话术打断旧任务（${ctx.job.status}）`);
    emit(stepsLog[stepsLog.length - 1]!);
    ctx.job = null;
    ctx.pending = null;
  } else if (
    ctx.job &&
    messageLooksLikeNewGoal(message, def, ctx) &&
    !isSkillConfirm(message) &&
    !isSkillCancel(message) &&
    !isSkillRestart(message)
  ) {
    const discarded = discardStaleTaskForNewGoal(ctx, '用户新目标');
    ctx = discarded.ctx;
    stepsLog.push(discarded.note);
    emit(discarded.note);
  }

  // —— 取消 ——
  if (isSkillCancel(message) && (ctx.job || ctx.pending)) {
    const summary = ctx.job?.pending?.summary || ctx.pending?.summary || '待确认操作';
    ctx = clearJob(ctx, 'cancelled');
    ctx.job = null;
    ctx.pending = null;
    return {
      handled: true,
      content: `已取消任务，未执行 **${summary}**。`,
      context: ctx,
      tools: toolsAcc,
      steps: [...stepsLog, '用户取消'],
      suggestions: await suggest(`用户取消：${summary}`),
    };
  }

  if (
    ctx.job?.status === 'awaiting_input' &&
    !messageLooksLikeNewGoal(message, def, ctx)
  ) {
    const paused = ctx.job;
    const bag = ctx as Record<string, unknown>;
    const chosenToolId =
      typeof bag.__chosenToolId === 'string' ? bag.__chosenToolId.trim() : '';
    let steps = paused.steps.map((s, i) =>
      i === paused.cursor ? { ...s, status: 'pending' as const, note: undefined } : s
    );
    if (chosenToolId) {
      const chosen = def.tools.find((t) => t.id === chosenToolId);
      if (chosen) {
        steps = toSteps([chosen]);
        delete bag.__chosenToolId;
        stepsLog.push(`已选方案：${chosen.label}`);
        emit(stepsLog[stepsLog.length - 1]!);
      }
    }
    ctx.job = touchJob({
      ...paused,
      steps,
      cursor: 0,
      status: 'running',
      inputRequest: null,
      pending: null,
    });
    ctx.pending = null;
    stepsLog.push(
      paused.inputRequest?.kind === 'choose'
        ? '选定方案后继续原任务'
        : paused.inputRequest?.kind === 'upload'
          ? '上传文件后继续原任务'
          : '补参后继续原任务'
    );
    emit(stepsLog[stepsLog.length - 1]!);
  }

  // —— 失败任务：点「继续/重试」或补参后自动从失败步恢复 ——
  if (
    (isSkillContinue(message) || slotFillRetry) &&
    ctx.job?.status === 'failed'
  ) {
    const failedOutcome = outcomeFromFailedStep(def, ctx.job);
    if (failedOutcome?.kind === 'switch_path') {
      const diverted = applySwitchPath(ctx.job, def, failedOutcome);
      if (diverted) {
        ctx.job = diverted;
        ctx.pending = null;
        stepsLog.push(`续跑：${failedOutcome.message}`);
        emit(stepsLog[stepsLog.length - 1]!);
      } else {
        ctx.job = resumeFailedJob(ctx.job);
        ctx.pending = null;
        stepsLog.push('续跑：从失败步骤重试');
      }
    } else if (failedOutcome?.kind === 'terminal' && !slotFillRetry) {
      return {
        handled: true,
        content: [formatJobProgress(ctx.job), '', failedOutcome.message].join('\n'),
        context: ctx,
        tools: toolsAcc,
        steps: [...stepsLog, `终态失败：${failedOutcome.reason}`],
        suggestions: await suggest(failedOutcome.message, { gate: 'restart' }),
      };
    } else {
      ctx.job = resumeFailedJob(ctx.job);
      ctx.pending = null;
      stepsLog.push(
        slotFillRetry ? '补参后自动续跑：从失败步骤重试' : '续跑：从失败步骤重试'
      );
    }
  } else if (isSkillContinue(message) && ctx.job?.status === 'running') {
    if (
      agentPolicy.runtime === 'workflow' &&
      !isSkillAutoContinue(message)
    ) {
      ctx.job = { ...ctx.job, pollSpentMs: 0, autoResumeCount: 0 };
      stepsLog.push('用户继续：重置查询时长后接着跑');
      emit(stepsLog[stepsLog.length - 1]!);
    }
    if (ctx.job.cursor < ctx.job.steps.length) {
      stepsLog.push('续跑：继续未完成步骤');
    } else {
      stepsLog.push('续跑：终态未交付，尝试补齐管线');
    }
  }

  // —— 确认并继续 ——
  if (isSkillConfirm(message) && (ctx.job?.pending || ctx.pending)) {
    const pending = ctx.job?.pending || ctx.pending!;
    const tool = findTool(def, pending.action);
    if (!tool) {
      ctx = clearJob(ctx, 'failed');
      ctx.pending = null;
      return {
        handled: true,
        content: '待确认工具已不存在，任务已结束。请重新描述目标。',
        context: ctx,
        tools: toolsAcc,
        steps: [...stepsLog, '确认失败：工具缺失'],
      };
    }

    stepsLog.push(`确认执行：${tool.label}`);
    const beforeConfirm = { ...(ctx as Record<string, unknown>) };
    const { result, context: next } = await runTool({
      skillId: def.id,
      tool,
      context: ctx,
      maxAmountFen: def.max_amount_fen,
      overrides: { ...pending.params, __userMessage: message },
      credentials: params.credentials,
    });
    toolsAcc.push(result);
    ctx = recordToolResultInMemory({
      ctx: next,
      def,
      tool,
      result,
    });
    blocks.push(formatToolBlock(tool, result));
    params.trace?.push('observation', {
      ...buildObservation({
        seq: 0,
        tool,
        result,
        context: ctx,
        before: beforeConfirm,
      }),
      phase: 'confirm',
    });

    if (ctx.job) {
      const job = { ...ctx.job, steps: [...ctx.job.steps] };
      const cur = job.steps[job.cursor];
      if (cur) {
        cur.status = result.ok ? 'done' : 'failed';
        cur.note = result.ok ? result.code || 'ok' : result.error || result.msg;
      }
      job.pending = null;
      const outcome = classifyStepOutcome({ definition: def, tool, result });
      if (outcome.kind === 'advance') {
        job.cursor = job.cursor + 1;
        job.status = 'running';
        ctx.job = touchJob(job);
        ctx.pending = null;
      } else if (outcome.kind === 'switch_path') {
        const diverted = applySwitchPath(touchJob(job), def, outcome);
        if (!diverted) {
          job.status = 'failed';
          ctx.job = touchJob(job);
          ctx.pending = null;
          return {
            handled: true,
            content: `${blocks.join('\n\n')}\n\n${formatJobProgress(ctx.job)}\n\n改道失败：没有可执行的后续工具。请点「重新开始」。`,
            context: syncPendingFromJob(ctx),
            tools: toolsAcc,
            steps: stepsLog,
            suggestions: await suggest('改道失败', { gate: 'restart' }),
          };
        }
        ctx.job = diverted;
        ctx.pending = null;
        blocks.push(`### ${tool.label}\n${outcome.message}`);
        stepsLog.push(`改道：${outcome.reason}`);
        emit(stepsLog[stepsLog.length - 1]!, tool.label);
      } else if (outcome.kind === 'terminal') {
        job.status = 'failed';
        ctx.job = touchJob(job);
        ctx.pending = null;
        return {
          handled: true,
          content: `${blocks.join('\n\n')}\n\n${formatJobProgress(ctx.job)}\n\n${outcome.message}`,
          context: syncPendingFromJob(ctx),
          tools: toolsAcc,
          steps: stepsLog,
          suggestions: await suggest(outcome.message, { gate: 'restart' }),
        };
      } else {
        // 失败留在当前步，便于「继续」重试，勿前移 cursor
        job.status = 'failed';
        ctx.job = touchJob(job);
        ctx.pending = null;
        return {
          handled: true,
          content: `${blocks.join('\n\n')}\n\n${formatJobProgress(ctx.job)}\n\n步骤失败，任务已停止。可点「继续」重试本步，或「重新开始」。`,
          context: syncPendingFromJob(ctx),
          tools: toolsAcc,
          steps: stepsLog,
          suggestions: await suggest('步骤失败，任务已停止', { gate: 'failed' }),
        };
      }
    } else {
      ctx.pending = null;
      const outcome = classifyStepOutcome({ definition: def, tool, result });
      if (outcome.kind === 'switch_path') {
        const pipe = outcome.toolIds
          .map((id) => findTool(def, id))
          .filter((item): item is SkillToolDefinition => Boolean(item));
        if (!pipe.length) {
          return {
            handled: true,
            content: `${blocks.join('\n\n')}\n\n改道失败：没有可执行的后续工具。请点「重新开始」。`,
            context: ctx,
            tools: toolsAcc,
            steps: stepsLog,
            suggestions: await suggest('改道失败', { gate: 'restart' }),
          };
        }
        const now = new Date().toISOString();
        ctx.job = {
          id: newJobId(),
          goal: outcome.reason,
          skillId: def.id,
          status: 'running',
          steps: toSteps(pipe),
          cursor: 0,
          pending: null,
          createdAt: now,
          updatedAt: now,
        };
        blocks.push(`### ${tool.label}\n${outcome.message}`);
        stepsLog.push(`改道：${outcome.reason}`);
        emit(stepsLog[stepsLog.length - 1]!, tool.label);
      } else if (outcome.kind === 'terminal') {
        return {
          handled: true,
          content: `${blocks.join('\n\n')}\n\n${outcome.message}`,
          context: ctx,
          tools: toolsAcc,
          steps: stepsLog,
          suggestions: await suggest(outcome.message, { gate: 'restart' }),
        };
      } else if (outcome.kind === 'advance') {
        ctx = recordToolResultInMemory({
          ctx,
          def,
          tool,
          result,
        });
        const cont = await resolveToolOrchestrationPlan({
          message: '根据当前会话 Memory，继续完成尚未完成的步骤直至交付',
          definition: def,
          config: params.config,
          context: ctx as Record<string, unknown>,
        });
        let forced = cont.tools.filter((t) => t.id !== tool.id);
        if (!forced.length) {
          forced = inferReconDeliveryPipeline(
            def,
            '拉取文件并打开预览',
            ctx as Record<string, unknown>
          ).filter((t) => t.id !== tool.id);
        }
        if (forced.length) {
          const now = new Date().toISOString();
          ctx.job = {
            id: newJobId(),
            goal: '确认后继续交付',
            skillId: def.id,
            status: 'running',
            steps: toSteps(forced),
            cursor: 0,
            pending: null,
            createdAt: now,
            updatedAt: now,
          };
          stepsLog.push(
            `确认后续：${forced.map((t) => t.label).join(' → ')}（${cont.plan.reason}）`
          );
          emit(stepsLog[stepsLog.length - 1]!);
        } else {
          return {
            handled: true,
            content: `${blocks.join('\n\n')}\n\n操作已完成。`,
            context: ctx,
            tools: toolsAcc,
            steps: stepsLog,
            suggestions: await suggest('写操作确认后已完成', { context: ctx }),
            chatPreview: buildChatPreview(ctx),
          };
        }
      } else {
        return {
          handled: true,
          content: `${blocks.join('\n\n')}\n\n操作失败。`,
          context: ctx,
          tools: toolsAcc,
          steps: stepsLog,
          suggestions: await suggest('写操作确认后失败', { context: ctx }),
        };
      }
    }
  } else if (
    !ctx.job ||
    ctx.job.status === 'completed' ||
    ctx.job.status === 'cancelled' ||
    ctx.job.status === 'failed'
  ) {
    // 「重新开始」/澄清补答：用原目标重开计划
    const priorGoal = restartGoal || clarifyResumeGoal;
    const planMessage =
      priorGoal || (forceKeepQuotedFile ? intentMessage : message);
    if (priorGoal && !stepsLog.some((s) => s.startsWith('重新开始：') || s.startsWith('澄清补答'))) {
      stepsLog.push(`规划目标：「${priorGoal.slice(0, 80)}」`);
    }

    const planRoute = intentForReconciliation(
      planMessage,
      ctx as Record<string, unknown>
    );

    // 账单：代码工作流。其它 Skill 仍走 LLM 规划。
    let { tools: planned, plan } = isReconWorkflowSkill(def.id)
      ? (() => {
          const coded = buildCodedReconTools({
            def,
            message: planMessage,
            context: ctx as Record<string, unknown>,
            routeIntent: planRoute,
          });
          return {
            tools: coded.tools,
            plan: {
              intent: 'multi_step' as const,
              skillId: def.id,
              steps: coded.tools.map((t) => ({ toolId: t.id })),
              confidence: 0.95,
              source: 'heuristic' as const,
              reason: coded.notes.join('；') || '账单工作流',
              modelThinking: undefined as string | undefined,
            },
          };
        })()
      : await resolveToolOrchestrationPlan({
          message: planMessage,
          definition: def,
          config: params.config,
          context: ctx as Record<string, unknown>,
        });
    {
      const checked = preflightCheckForReconciliation({
        tools: planned,
        message: planMessage,
        def,
        context: ctx as Record<string, unknown>,
        routeIntent: planRoute,
      });
      planned = checked.tools;
      if (!isReconWorkflowSkill(def.id)) {
        for (const n of checked.notes) stepsLog.push(n);
      } else if (!stepsLog.some((s) => s.includes('账单工作流'))) {
        stepsLog.push('账单工作流：代码编排，不使用模型规划');
      }
      if (checked.error === 'ROUTE_REPLAY') {
        // 交给上方 replay 已处理；此处若落到规划则再试产物回放
        const served = tryServeArtifactFromMemory({
          message: planMessage,
          context: ctx,
          skillLabel: def.displayName,
          force: true,
        });
        if (served) {
          return {
            handled: true,
            content: served.content,
            context: served.context,
            tools: [],
            steps: [...stepsLog, ...served.steps],
            suggestions: served.suggestions,
            chatPreview: served.chatPreview,
          };
        }
      }
      if (checked.notes.length) {
        plan = {
          ...plan,
          reason: `${plan.reason}｜${checked.notes.join('；')}`,
        };
      }
      // GENERATE 且计划仍空/首步非 ask：强制交付管线
      if (
        planRoute === 'GENERATE' &&
        (!planned.length || !isNbillAskForTaskTool(planned[0]!))
      ) {
        const forced = inferReconDeliveryPipeline(
          def,
          planMessage,
          null // 忽略旧 taskId
        );
        if (forced.length) {
          planned = forced;
          stepsLog.push(
            `GENERATE 兜底管线：${forced.map((t) => t.id).join('→')}`
          );
        }
      }
    }
    stepsLog.push(plan.reason);
    emit(plan.reason, '规划', 'understanding');
    if (plan.modelThinking) {
      stepsLog.push(`模型思考（规划）：${plan.modelThinking}`);
      emit(`模型思考（规划）：${plan.modelThinking}`, '规划', 'reasoning');
    }

    // 「继续」但无残留 job：账单用代码管线；其它 Skill 再请规划器
    if (planned.length < 1 && isSkillContinue(message)) {
      const cont = isReconWorkflowSkill(def.id)
        ? {
            tools: [] as SkillToolDefinition[],
            plan: {
              reason: '账单续跑：不调用模型规划',
            },
          }
        : await resolveToolOrchestrationPlan({
            message: '根据当前会话 Memory，继续完成尚未完成的步骤',
            definition: def,
            config: params.config,
            context: ctx as Record<string, unknown>,
          });
      if (cont.tools.length) {
        planned = cont.tools;
        stepsLog.push(cont.plan.reason);
      } else {
        const forced = trimFilePipelineByContext(
          inferFilePipelineTools(def),
          ctx as Record<string, unknown>
        );
        if (forced.length >= 1) {
          planned = forced;
          stepsLog.push(
            `续跑降级：${forced.map((t) => t.id).join('→')}`
          );
        }
      }
    }

    // 重新开始 / 带 taskId 交付 / 计划仍空：启发式交付管线兜底
    if (
      planned.length < 1 &&
      (Boolean(priorGoal) ||
        turnIntent.kind === 'new_delivery' ||
        turnIntent.kind === 'execute_tools' ||
        turnIntent.kind === 'query_status' ||
        messageHasTaskIdHint(planMessage) ||
        messageWantsReconDelivery(planMessage))
    ) {
      const forced = inferReconDeliveryPipeline(
        def,
        planMessage,
        ctx as Record<string, unknown>
      );
      const pipe =
        forced.length >= 1
          ? forced
          : messageHasTaskIdHint(planMessage) ||
              Boolean((ctx as Record<string, unknown>).taskId)
            ? inferFilePipelineTools(def).filter((t) => t.side_effect !== 'write')
            : [];
      if (pipe.length >= 1) {
        planned = pipe;
        stepsLog.push(
          `启发式降级管线：${pipe.map((t) => t.id).join('→')}`
        );
      }
    }

    if (planned.length < 1) {
      // 表格分析：已有文件时直接落 analyze_spreadsheet，
      // 避免「分析总结」被当成未识别工具
      const qaTool = def.tools.find(
        (t) => t.id === 'analyze_spreadsheet' || t.api_id === 'analyze_spreadsheet'
      );
      const hasFileForQa =
        typeof (ctx as Record<string, unknown>).filePublicUrl === 'string' &&
        String((ctx as Record<string, unknown>).filePublicUrl).trim();
      if (
        qaTool &&
        hasFileForQa &&
        /分析|总结|解读|统计|趋势|环比|同比/.test(planMessage)
      ) {
        planned = [qaTool];
        stepsLog.push(`分析降级：直接执行 ${qaTool.id}`);
      }
    }

    if (planned.length < 1) {
      // 产物型单工具 / 已有文件要出 HTML：直接落工具，避免空计划回退「未匹配」
      const htmlTool = def.tools.find(
        (t) =>
          t.id === 'render_html_report' ||
          (t.capture || []).includes('reportPublicUrl')
      );
      const hasFile =
        typeof (ctx as Record<string, unknown>).filePublicUrl === 'string' &&
        String((ctx as Record<string, unknown>).filePublicUrl).trim();
      if (
        htmlTool &&
        hasFile &&
        (messageWantsHtmlReport(planMessage) ||
          /生成\s*HTML|HTML\s*报告|可视化报告/i.test(planMessage) ||
          def.tools.length === 1)
      ) {
        planned = [htmlTool];
        stepsLog.push(`产物降级：直接执行 ${htmlTool.id}`);
      }
    }

    // 多候选 / 空计划歧义：先走输入区 choose，避免退回气泡 chips
    {
      const triggered = collectTriggeredTools(def, planMessage);
      if (planned.length < 1 && triggered.length === 1) {
        planned = triggered;
        stepsLog.push(`触发词降级：直接执行 ${triggered[0]!.id}`);
      }
      const canAskChoose =
        !priorGoal &&
        !isReconWorkflowSkill(def.id) &&
        !isSkillContinue(message) &&
        triggered.length >= 2;
      if (canAskChoose) {
        const firstPlanned = planned[0] ?? null;
        const pool = firstPlanned
          ? [
              firstPlanned,
              ...triggered.filter((t) => t.id !== firstPlanned.id),
            ]
          : triggered;
        const choices = pool
          .filter(
            (tool, index, arr) =>
              arr.findIndex((item) => item.id === tool.id) === index
          )
          .slice(0, 4)
          .map((tool) => ({
            id: tool.id,
            label: tool.label,
            description:
              (tool.triggers || []).slice(0, 2).join(' / ') || undefined,
            toolId: tool.id,
          }));
        const ambiguous =
          choices.length >= 2 &&
          (planned.length < 1 ||
            choices.some((c) => c.toolId !== firstPlanned?.id));
        if (ambiguous) {
          const anchor = firstPlanned || triggered[0]!;
          const now = new Date().toISOString();
          const placeholder = toSteps([anchor]);
          placeholder[0] = {
            ...placeholder[0]!,
            status: 'awaiting_input',
            note: '待选择执行方案',
          };
          const paused = touchJob({
            id: newJobId(),
            goal: planMessage.slice(0, 200),
            skillId: def.id,
            status: 'awaiting_input',
            steps: placeholder,
            cursor: 0,
            pending: null,
            inputRequest: {
              kind: 'choose',
              title: '请选择执行方案',
              description: '命中多个可执行步骤，选一个后在本任务上继续。',
              toolLabel: anchor.label,
              choices,
            },
            createdAt: now,
            updatedAt: now,
          });
          ctx.job = paused;
          ctx.pending = null;
          stepsLog.push(
            `暂停选择：${choices.map((c) => c.label).join(' / ')}`
          );
          emit(stepsLog[stepsLog.length - 1]!);
          return {
            handled: true,
            content: [
              '当前目标有多种执行方式，请先选一个方案。',
              '选定后会沿着这次任务继续，不会重新开始。',
              '',
              formatJobProgress(paused),
            ].join('\n'),
            context: syncPendingFromJob(ctx),
            tools: toolsAcc,
            steps: stepsLog,
            suggestions: [],
          };
        }
      }
    }

    if (planned.length < 1) {
      return null;
    }
    // 单步也由 Loop 执行（保持 job 状态可续跑）
    // 产物型单工具（HTML 报告 / 表格分析）不得在此丢弃，否则会回退到闲聊并编造假报告链接
    const single = planned[0]!;
    const isArtifactSingleStep =
      planned.length === 1 &&
      (single.id === 'render_html_report' ||
        single.id === 'render_compare_html_report' ||
        single.id === 'analyze_spreadsheet' ||
        (single.capture || []).includes('reportPublicUrl') ||
        messageWantsHtmlReport(planMessage) ||
        def.tools.length === 1);
    if (
      planned.length === 1 &&
      !isArtifactSingleStep &&
      plan.source !== 'llm' &&
      turnIntent.kind !== 'new_delivery' &&
      turnIntent.kind !== 'query_status' &&
      turnIntent.kind !== 'continue_job' &&
      turnIntent.kind !== 'execute_tools' &&
      !messageWantsFilePipeline(planMessage) &&
      !messageWantsReconDelivery(planMessage) &&
      !isSkillContinue(message) &&
      !priorGoal
    ) {
      return null;
    }

    const now = new Date().toISOString();
    const job: AgentJob = {
      id: newJobId(),
      goal: planMessage.slice(0, 200),
      skillId: def.id,
      status: 'running',
      steps: toSteps(planned),
      cursor: 0,
      pending: null,
      createdAt: now,
      updatedAt: now,
    };
    ctx.job = job;
    ctx.pending = null;
    stepsLog.push(
      `计划 ${planned.length} 步：${planned.map((t) => t.label).join(' → ')}`
    );
    emit(stepsLog[stepsLog.length - 1]!);
  }

  // —— 执行循环 ——
  let executed = 0;
  let autoContinue = false;
  let agentReplans = 0;
  const observations: ToolObservation[] = [];
  let escalationUsed = false;
  while (ctx.job && ctx.job.status === 'running' && executed < MAX_STEPS_PER_TURN) {
    const job = { ...ctx.job, steps: [...ctx.job.steps] };
    if (job.cursor >= job.steps.length) {
      const sealed = sealOrExtendJob({
        job,
        ctx,
        def,
        stepsLog,
        blocks,
        emit: (step, toolName) => emit(step, toolName),
      });
      ctx.job = touchJob(sealed.job);
      if (sealed.stopTurn || sealed.job.status === 'completed') break;
      continue;
    }
    const step = { ...job.steps[job.cursor] };
    const tool = findTool(def, step.toolId);
    if (!tool) {
      step.status = 'failed';
      step.note = '工具不存在';
      job.steps[job.cursor] = step;
      job.status = 'failed';
      ctx.job = touchJob(job);
      break;
    }

    if (tool.require_confirm) {
      const built = await buildParamsFromToolDef({
        tool,
        context: ctx,
        maxAmountFen: def.max_amount_fen,
        profileId: params.credentials?.profileId ?? null,
        ownerUserId: params.credentials?.ownerUserId,
        gatewayEnv: params.credentials?.gatewayEnv ?? null,
      });
      if (built.error) {
        step.status = 'failed';
        step.note = built.error;
        job.steps[job.cursor] = step;
        job.status = 'failed';
        ctx.job = touchJob(job);
        blocks.push(`### ${tool.label}\n无法组参：${built.error}`);
        break;
      }
      const pending = {
        action: tool.id,
        params: built.params,
        summary: `${tool.label} (${tool.api_id})`,
      };
      step.status = 'awaiting_confirm';
      job.steps[job.cursor] = step;
      job.status = 'awaiting_confirm';
      job.pending = pending;
      ctx.job = touchJob(job);
      ctx.pending = pending;
      stepsLog.push(`等待确认：${tool.label}`);

      const preview = Object.entries(built.params)
        .slice(0, 8)
        .map(
          ([k, v]) =>
            `- **${k}**：\`${typeof v === 'string' ? v : JSON.stringify(v)}\``
        )
        .join('\n');

      return {
        handled: true,
        content: [
          blocks.length ? blocks.join('\n\n') + '\n\n' : '',
          formatJobProgress(ctx.job),
          '',
          `即将调用 **${tool.label}**（\`${tool.api_id}\`）：`,
          preview,
          '',
          '请确认是否继续（确认后将执行本步并尽量完成本轮剩余步骤）：',
        ]
          .filter(Boolean)
          .join('\n'),
        context: syncPendingFromJob(ctx),
        tools: toolsAcc,
        steps: stepsLog,
        suggestions: await suggest(
          `待确认：${pending.summary || tool.label}`,
          { gate: 'confirm' }
        ),
      };
    }

    step.status = 'running';
    job.steps[job.cursor] = step;
    ctx.job = touchJob(job);
    stepsLog.push(`执行：${tool.label}`);
    emit(stepsLog[stepsLog.length - 1]!, tool.label);

    // 缺会话字段时先自愈补齐，再执行本步
    {
      ctx = hydrateContextFromMemory(ctx, def);
      // 同轮上一步申请结果若有 taskId，先写回（避免确认后续跑丢 Id）
      if (!looksLikeNbillTaskId((ctx as Record<string, unknown>).taskId)) {
        for (let i = toolsAcc.length - 1; i >= 0; i--) {
          const r = toolsAcc[i];
          if (!r?.ok) continue;
          const id =
            looksLikeNbillTaskId(r.summary?.taskId) ||
            looksLikeNbillTaskId(r.summary?.data) ||
            looksLikeNbillTaskId(r.summary?.id);
          if (id) {
            ctx = { ...ctx, taskId: id };
            stepsLog.push(`从上一步工具结果恢复 taskId：${id}`);
            emit(stepsLog[stepsLog.length - 1]!, tool.label);
            break;
          }
        }
      }
      // 查询缺 taskId：按申请条件查列表回收（避免申请已成功却无法续跑）
      if (
        !looksLikeNbillTaskId((ctx as Record<string, unknown>).taskId) &&
        (tool.params?.taskId?.type === 'context' ||
          (tool.capture || []).includes('filePath'))
      ) {
        const askTool =
          def.tools.find((t) => isNbillAskForTaskTool(t)) || null;
        if (askTool) {
          const reused = await tryReuseNbillAskTask({
            askTool,
            askParams: {
              taskType: (ctx as Record<string, unknown>).taskType,
              startDate: (ctx as Record<string, unknown>).startDate,
              endDate: (ctx as Record<string, unknown>).endDate,
              userId: (ctx as Record<string, unknown>).userId,
              systemCode: 'nbill',
              merIds: (ctx as Record<string, unknown>).merIds,
              orgNos: (ctx as Record<string, unknown>).orgNos,
            },
            context: ctx,
            credentials: params.credentials,
          });
          if (reused && looksLikeNbillTaskId(reused.context.taskId)) {
            ctx = recordToolResultInMemory({
              ctx: reused.context,
              def,
              tool: askTool,
              result: reused.result,
            });
            stepsLog.push(
              `自愈回收 taskId：${String((ctx as Record<string, unknown>).taskId)}`
            );
            emit(stepsLog[stepsLog.length - 1]!, tool.label);
            blocks.push(formatToolBlock(askTool, reused.result));
          }
        }
      }

      const wantsOrg = Object.prototype.hasOwnProperty.call(
        tool.params || {},
        'orgCode'
      );
      if (
        wantsOrg &&
        !String((ctx as Record<string, unknown>).orgCode || '').trim()
      ) {
        const resolved = await resolveSkillExecutionCredentials({
          ownerUserId: params.credentials?.ownerUserId || 'platform',
          profileId: params.credentials?.profileId ?? null,
        });
        const org =
          resolved.credentials?.org_no ||
          (resolved.credentials
            ? resolveCredentialParamValue('orgCode', resolved.credentials.paramMap)
            : '');
        if (org) {
          const next = { ...(ctx as Record<string, unknown>) };
          next.orgCode = org;
          ctx = next as SkillContext;
          stepsLog.push('机构号已从连接器凭证填入');
          emit(stepsLog[stepsLog.length - 1]!, tool.label);
        }
      }

      const recovered = await recoverContextForTool({
        definition: def,
        target: tool,
        context: ctx,
        credentials: params.credentials,
        formatBlock: formatToolBlock,
        executeTool: params.deps?.executeTool,
      });
      if (recovered.tools.length) {
        toolsAcc.push(...recovered.tools);
        stepsLog.push(...recovered.steps);
        ctx = recovered.ctx;
        blocks.push(...recovered.contentBlocks);
        executed += recovered.tools.length;
      }
      if (recovered.stillMissing.length) {
        const { uploadKeys, fillKeys } = partitionMissingInputKeys(
          recovered.stillMissing
        );
        // 文件类缺项优先走 upload；其余下一轮再 fill
        const inputRequest =
          uploadKeys.length > 0
            ? buildUploadInputRequest({
                toolId: tool.id,
                toolLabel: tool.label,
                uploadKeys,
              })
            : buildFillInputRequest({
                toolId: tool.id,
                toolLabel: tool.label,
                fillKeys,
              });
        const fields = inputRequest.fields || [];
        const steps = [...job.steps];
        steps[job.cursor] = {
          ...step,
          status: 'awaiting_input',
          note:
            inputRequest.kind === 'upload'
              ? `待上传：${fields.map((field) => field.label).join('、')}`
              : `待补参数：${fields.map((field) => field.label).join('、')}`,
        };
        const paused = touchJob({
          ...job,
          steps,
          status: 'awaiting_input',
          pending: null,
          inputRequest,
        });
        ctx.job = paused;
        ctx.pending = null;
        stepsLog.push(
          inputRequest.kind === 'upload'
            ? `暂停上传：${fields.map((field) => field.key).join(',')}`
            : `暂停补参：${fields.map((field) => field.key).join(',')}`
        );
        emit(stepsLog[stepsLog.length - 1]!, tool.label);
        return {
          handled: true,
          content: [
            inputRequest.kind === 'upload'
              ? `**${tool.label}** 已暂停，还需要上传文件（${fields
                  .map((field) => field.label)
                  .join('、')}）。`
              : `**${tool.label}** 已暂停，还缺 ${fields
                  .map((field) => field.label)
                  .join('、')}。`,
            inputRequest.kind === 'upload'
              ? '请在输入框上方上传。提交后会沿着这次任务继续，不会重新开始。'
              : '请在下方补齐。提交后会沿着这次任务继续，不会重新开始。',
            '',
            formatJobProgress(paused),
          ].join('\n'),
          context: syncPendingFromJob(ctx),
          tools: toolsAcc,
          steps: stepsLog,
          suggestions: [],
        };
      }
    }

    const beforeExec = { ...(ctx as Record<string, unknown>) };
    const { result, context: next } = await runTool({
      skillId: def.id,
      tool,
      context: ctx,
      maxAmountFen: def.max_amount_fen,
      overrides: { __userMessage: message },
      credentials: params.credentials,
    });
    toolsAcc.push(result);
    ctx = recordToolResultInMemory({
      ctx: next,
      def,
      tool,
      result,
    });
    const asksForInput =
      !result.ok &&
      (Boolean(result.missingFields?.length) ||
        /缺字段[:：]/.test(String(result.error || '')));
    if (!asksForInput) {
      blocks.push(formatToolBlock(tool, result));
    }
    executed += 1;

    // —— 观察层：把工具结果归一化，异常时升级给模型/用户（默认不启用）——
    const observation = buildObservation({
      seq: observations.length + 1,
      tool,
      result,
      context: ctx,
      before: beforeExec,
      previous: observations[observations.length - 1] || null,
    });
    observations.push(observation);
    params.trace?.push('observation', { ...observation });

    if (
      !escalationUsed &&
      params.escalate &&
      shouldEscalate(agentPolicy.escalate_on, observation)
    ) {
      escalationUsed = true;
      let decision: EscalationDecision | null = null;
      try {
        decision = await params.escalate({
          definition: def,
          context: ctx,
          observation,
          recent: observations,
        });
      } catch (err) {
        stepsLog.push(
          `升级失败：${err instanceof Error ? err.message : String(err)}`
        );
      }
      params.trace?.push('escalation', { observation, decision });

      if (decision?.kind === 'ask_user') {
        if (ctx.job) {
          const paused = { ...ctx.job, steps: [...ctx.job.steps] };
          const cur = { ...paused.steps[paused.cursor] };
          cur.status = 'pending';
          cur.note = observation.rawStatus || observation.status;
          paused.steps[paused.cursor] = cur;
          paused.status = 'running';
          paused.pending = null;
          ctx.job = touchJob(paused);
          ctx.pending = null;
        }
        stepsLog.push(`升级询问：${decision.reason}`);
        return {
          handled: true,
          content: [
            blocks.join('\n\n'),
            decision.question,
            ctx.job ? formatJobProgress(ctx.job) : '',
          ]
            .filter(Boolean)
            .join('\n\n'),
          context: syncPendingFromJob(ctx),
          tools: toolsAcc,
          steps: stepsLog,
          suggestions: ['继续', '重新开始'],
        };
      }
      if (decision?.kind === 'retry') {
        stepsLog.push(`升级重试：${decision.reason}`);
        emit(stepsLog[stepsLog.length - 1]!, tool.label);
        continue;
      }
      stepsLog.push(`升级继续：${decision?.reason || '未给出决策'}`);
    }

    let lastResult = result;

    const ctxTaskId = () => {
      const v = (ctx as Record<string, unknown>).taskId;
      if (typeof v === 'string' || typeof v === 'number') {
        const s = String(v).trim();
        if (s) return s;
      }
      const fromSummary = lastResult.summary?.taskId;
      if (typeof fromSummary === 'string' || typeof fromSummary === 'number') {
        const s = String(fromSummary).trim();
        return /^\d{10,}$/.test(s) ? s : '';
      }
      return '';
    };
    if (!looksLikeNbillTaskId((ctx as Record<string, unknown>).taskId)) {
      const sid = ctxTaskId();
      if (sid) ctx = { ...ctx, taskId: sid };
    }
    const isEmptyListResult = (r: SkillToolResult) =>
      /未查到任务|列表为空|查不到|未找到任务|仍在入库|自动轮询/.test(
        String(r.error || r.summary?.message || '')
      );
    const queryNeedsAutoPoll = (r: SkillToolResult) => {
      const outcome = classifyStepOutcome({
        definition: def,
        tool,
        result: r,
        context: ctx as Record<string, unknown>,
      });
      if (outcome.kind === 'wait') return Boolean(ctxTaskId()) && !ctx.filePath;
      if (!(tool.capture || []).includes('filePath')) return false;
      if (!ctxTaskId()) return false;
      if (ctx.filePath) return false;
      if (!r.ok && isEmptyListResult(r)) return true;
      if (!r.ok) return false;
      const kind = classifyTaskStatus(r.summary?.status);
      if (kind === 'fail') return false;
      if (kind === 'done' && !ctx.filePath) return false;
      return kind === 'progress' || kind === 'unknown' || !ctx.filePath;
    };

    // 对账查询：本请求只轮询一个时间片；未完成则自动续跑，不在一次请求里睡满总时长
    let pollCount = 0;
    let pollElapsedMs = 0;
    const pollCfg = agentPolicy.poll;
    const spentBefore = ctx.job?.pollSpentMs || 0;
    const sliceMs =
      agentPolicy.runtime === 'workflow'
        ? reconPollSliceMs({
            spentMs: spentBefore,
            maxDurationMs: pollCfg.maxDurationMs,
          })
        : pollCfg.maxDurationMs;
    if (queryNeedsAutoPoll(lastResult) && sliceMs > 0) {
      // 轮询过程只进 steps 进度，不把每次空查询长文刷进用户气泡
      if (isEmptyListResult(lastResult) && blocks.length) {
        blocks.pop();
      }
      stepsLog.push(`轮询使用 taskId=${ctxTaskId()}`);
      emit(stepsLog[stepsLog.length - 1]!, tool.label);
      if (isEmptyListResult(lastResult)) {
        stepsLog.push(`等待入库后开始轮询（${AFTER_ASK_SETTLE_MS / 1000}s）`);
        emit(stepsLog[stepsLog.length - 1]!, tool.label);
        await sleep(AFTER_ASK_SETTLE_MS);
      }
      const pollStarted = Date.now();
      const pollDeadline = pollStarted + sliceMs;
      let interval = pollCfg.baseIntervalMs;
      while (Date.now() < pollDeadline) {
        if (!queryNeedsAutoPoll(lastResult)) break;
        pollCount += 1;
        stepsLog.push(
          `自动轮询查询（#${pollCount}，间隔 ${Math.round(interval / 100) / 10}s）`
        );
        emit(stepsLog[stepsLog.length - 1]!, tool.label);
        await sleep(interval);
        const polled = await runTool({
          skillId: def.id,
          tool,
          context: ctx,
          maxAmountFen: def.max_amount_fen,
          credentials: params.credentials,
        });
        toolsAcc.push(polled.result);
        ctx = recordToolResultInMemory({
          ctx: polled.context,
          def,
          tool,
          result: polled.result,
        });
        if (
          !looksLikeNbillTaskId((ctx as Record<string, unknown>).taskId) &&
          ctxTaskId()
        ) {
          ctx = { ...ctx, taskId: ctxTaskId() };
        }
        lastResult = polled.result;
        // 仅终态有意义的结果写入气泡：拿到 filePath / 非「列表为空」的失败
        if (ctx.filePath || (lastResult.ok && !isEmptyListResult(lastResult))) {
          blocks.push(formatToolBlock(tool, lastResult));
        } else if (!lastResult.ok && !isEmptyListResult(lastResult)) {
          blocks.push(formatToolBlock(tool, lastResult));
        }
        if (ctx.filePath) {
          stepsLog.push('轮询完成：已拿到 filePath');
          emit(stepsLog[stepsLog.length - 1]!, tool.label);
          break;
        }
        if (
          lastResult.ok &&
          classifyTaskStatus(lastResult.summary?.status) === 'fail'
        ) {
          break;
        }
        if (!lastResult.ok && !isEmptyListResult(lastResult)) {
          break;
        }
        interval = Math.min(
          interval * pollCfg.backoffFactor,
          pollCfg.maxIntervalMs
        );
      }
      pollElapsedMs = Date.now() - pollStarted;
    }

    if (ctx.job && pollElapsedMs > 0) {
      ctx.job = {
        ...ctx.job,
        pollSpentMs: (ctx.job.pollSpentMs || 0) + pollElapsedMs,
      };
    }

    const pollElapsedSec = () =>
      Math.max(
        1,
        Math.round(((ctx.job?.pollSpentMs || pollElapsedMs) || 1000) / 1000)
      );

    const job2 = ctx.job
      ? { ...ctx.job, steps: [...ctx.job.steps] }
      : job;
    const missingFromResult = lastResult.missingFields?.length
      ? lastResult.missingFields
      : !lastResult.ok
        ? skillInputFieldsFromKeys(
            ((lastResult.error || '').match(/缺字段[:：]\s*([^\n]+)/)?.[1] || '')
              .split(/[,，、]/)
              .map((item) => item.trim())
              .filter(Boolean)
          )
        : [];
    if (!lastResult.ok && missingFromResult.length) {
      const missingKeys = missingFromResult.map((field) => field.key);
      const { uploadKeys, fillKeys } = partitionMissingInputKeys(missingKeys);
      const inputRequest =
        uploadKeys.length > 0
          ? buildUploadInputRequest({
              toolId: tool.id,
              toolLabel: tool.label,
              uploadKeys,
            })
          : buildFillInputRequest({
              toolId: tool.id,
              toolLabel: tool.label,
              fillKeys,
              fields: missingFromResult.filter((field) =>
                fillKeys.some(
                  (key) =>
                    key === field.key || key.split('|').includes(field.key)
                )
              ),
            });
      const fields = inputRequest.fields || missingFromResult;
      const steps = [...job2.steps];
      steps[job2.cursor] = {
        ...steps[job2.cursor],
        status: 'awaiting_input',
        note:
          inputRequest.kind === 'upload'
            ? `待上传：${fields.map((field) => field.label).join('、')}`
            : `待补参数：${fields.map((field) => field.label).join('、')}`,
      };
      const paused = touchJob({
        ...job2,
        steps,
        status: 'awaiting_input',
        pending: null,
        inputRequest,
      });
      ctx.job = paused;
      ctx.pending = null;
      stepsLog.push(
        inputRequest.kind === 'upload'
          ? `暂停上传：${fields.map((field) => field.key).join(',')}`
          : `暂停补参：${fields.map((field) => field.key).join(',')}`
      );
      emit(stepsLog[stepsLog.length - 1]!, tool.label);
      blocks.push(
        [
          inputRequest.kind === 'upload'
            ? `**${tool.label}** 已暂停，还需要上传文件（${fields
                .map((field) => field.label)
                .join('、')}）。`
            : `**${tool.label}** 已暂停，还缺 ${fields
                .map((field) => field.label)
                .join('、')}。`,
          inputRequest.kind === 'upload'
            ? '请在输入框上方上传。提交后会沿着这次任务继续，不会重新开始。'
            : '请在下方补齐。提交后会沿着这次任务继续，不会重新开始。',
          '',
          formatJobProgress(paused),
        ].join('\n')
      );
      break;
    }
    const st = { ...job2.steps[job2.cursor] };
    st.status = lastResult.ok ? 'done' : 'failed';
    st.note = lastResult.ok
      ? String(
          lastResult.summary?.status ||
            (ctx.filePath ? 'ok' : lastResult.code || 'ok')
        )
      : lastResult.error || lastResult.msg;
    job2.steps[job2.cursor] = st;
    const armAutoResume = () => {
      if (agentPolicy.runtime !== 'workflow') return false;
      if (!canAutoResumeReconJob(job2, pollCfg.maxDurationMs)) return false;
      job2.autoResumeCount = (job2.autoResumeCount || 0) + 1;
      autoContinue = true;
      return true;
    };
    if (!lastResult.ok) {
      const outcome = classifyStepOutcome({
        definition: def,
        tool,
        result: lastResult,
      });
      if (
        outcome.kind === 'switch_path' &&
        !looksLikeNbillTaskId((ctx as Record<string, unknown>).taskId)
      ) {
        const diverted = applySwitchPath(job2, def, outcome);
        if (diverted) {
          ctx.job = diverted;
          blocks.push(`### ${tool.label}\n${outcome.message}`);
          stepsLog.push(`改道：${outcome.reason}`);
          emit(stepsLog[stepsLog.length - 1]!, tool.label);
          continue;
        }
      }
      if (
        outcome.kind === 'retry_step' &&
        agentPolicy.runtime === 'agent' &&
        agentReplans < 1
      ) {
        agentReplans += 1;
        const cont = await resolveToolOrchestrationPlan({
          message: `上一步 ${tool.label}（${tool.id}）失败：${outcome.reason}。改选后续工具完成目标，不要重复刚刚失败的同一次调用。`,
          definition: def,
          config: params.config,
          context: ctx as Record<string, unknown>,
        });
        const nextTools = cont.tools.filter((item) => item.id !== tool.id);
        if (nextTools.length) {
          st.status = 'failed';
          st.note = outcome.reason.slice(0, 180);
          job2.steps[job2.cursor] = st;
          job2.steps = [
            ...job2.steps.slice(0, job2.cursor + 1),
            ...toSteps(nextTools),
          ];
          job2.cursor += 1;
          job2.status = 'running';
          ctx.job = touchJob(job2);
          stepsLog.push(
            `有界 Agent 改选：${nextTools.map((item) => item.label).join(' → ')}`
          );
          emit(stepsLog[stepsLog.length - 1]!, tool.label);
          continue;
        }
      }
      const emptyFail = isEmptyListResult(lastResult);
      // 超时仍空：保持 running。账单在时长内自动续跑，不立刻当永久失败
      if (emptyFail && ctxTaskId() && (tool.capture || []).includes('filePath')) {
        st.status = 'pending';
        st.note = '任务生成中（查询仍空）';
        job2.steps[job2.cursor] = st;
        const willResume = armAutoResume();
        job2.status = 'running';
        ctx.job = touchJob(job2);
        blocks.push(
          formatEmptyQueryPollSummary({
            toolLabel: tool.label,
            taskId: ctxTaskId(),
            pollCount: Math.max(pollCount, 1),
            elapsedSec: pollElapsedSec(),
            lastResult,
            canContinue: true,
            autoContinue: willResume,
          })
        );
        stepsLog.push(
          willResume ? '轮询时间片结束：自动续跑' : '轮询超时：查询仍空'
        );
        emit(stepsLog[stepsLog.length - 1]!, tool.label);
        break;
      }
      job2.status = 'failed';
      ctx.job = touchJob(job2);
      if (emptyFail && (tool.capture || []).includes('filePath')) {
        blocks.push(
          formatEmptyQueryPollSummary({
            toolLabel: tool.label,
            taskId: ctxTaskId(),
            pollCount: Math.max(pollCount, 1),
            elapsedSec: pollElapsedSec(),
            lastResult,
            canContinue: false,
          })
        );
        stepsLog.push('空查询：引导重新申请交付');
      }
      break;
    }
    // 查询成功但无 filePath：轮询已尽力；区分终态无文件 vs 仍处理中
    if (
      (tool.capture || []).includes('filePath') &&
      !ctx.filePath &&
      job2.cursor + 1 < job2.steps.length
    ) {
      const statusKind = classifyTaskStatus(lastResult.summary?.status);
      if (statusKind === 'progress' || statusKind === 'unknown') {
        st.status = 'pending';
        st.note = String(lastResult.summary?.status || '处理中');
        job2.steps[job2.cursor] = st;
        const willResume = armAutoResume();
        job2.status = 'running';
        ctx.job = touchJob(job2);
        blocks.push(
          [
            `### ${tool.label}`,
            `任务仍在生成（尚无文件路径），已查询约 ${pollElapsedSec()} 秒。`,
            ctxTaskId() ? `- 任务 Id：\`${ctxTaskId()}\`` : '',
            '',
            willResume
              ? '系统会自动继续查询，不必点「继续」。'
              : '可点「继续」接着拉取。',
          ]
            .filter(Boolean)
            .join('\n')
        );
        stepsLog.push(
          willResume ? '轮询时间片结束：仍无 filePath，自动续跑' : '轮询超时：仍无 filePath'
        );
        emit(stepsLog[stepsLog.length - 1]!, tool.label);
        break;
      }
      st.note = String(
        lastResult.summary?.message || lastResult.code || '无 filePath'
      );
      job2.steps[job2.cursor] = st;
      job2.status = 'failed';
      ctx.job = touchJob(job2);
      blocks.push(
        '查询未返回 filePath，无法自动拉取文件。请核对任务 Id / 凭证 user_id / 环境后重试。'
      );
      break;
    }
    job2.cursor += 1;
    if (job2.cursor >= job2.steps.length) {
      const sealed = sealOrExtendJob({
        job: job2,
        ctx,
        def,
        stepsLog,
        blocks,
        emit: (step, toolName) => emit(step, toolName),
      });
      ctx.job = touchJob(sealed.job);
      if (sealed.stopTurn) break;
      if (sealed.job.status === 'completed') {
        // fall through to emit then loop will exit or seal again
      }
    } else {
      ctx.job = touchJob(job2);
    }
    emit(
      `${tool.label} → ${lastResult.ok ? '成功' : '失败'}${
        lastResult.code ? ` (${lastResult.code})` : ''
      }`,
      tool.label
    );
  }

  if (!ctx.job) {
    return null;
  }

  // 只有声明了终态产物的 Skill 才输出「交付完成」页脚/预览；
  // 否则表格问答这类只读 Skill 会复用会话里上一笔交付，误显示成新的交付。
  const requiresArtifact = agentPolicy.required_artifact_keys.length > 0;
  const chatPreview = requiresArtifact ? buildChatPreview(ctx) : undefined;
  const terminalAsk = outcomeFromFailedStep(def, ctx.job)?.kind === 'terminal';
  const footer = requiresArtifact
    ? deliveryFooter(ctx, ctx.job.status, { autoContinue, terminalAsk })
    : '';
  const content = [blocks.join('\n\n'), '', formatJobProgress(ctx.job), footer && `\n${footer}`]
    .filter(Boolean)
    .join('\n');
  const suggestions = await suggest(content.slice(0, 800), {
    context: syncPendingFromJob(ctx),
    gate: terminalAsk ? 'restart' : undefined,
  });

  if (agentPolicy.required_artifact_keys.length > 0) {
    const keys = agentPolicy.required_artifact_keys;
    const delivered =
      ctx.job.status === 'completed' &&
      keys.every((key) => {
        const value = (ctx as Record<string, unknown>)[key];
        return typeof value === 'string' ? value.trim().length > 0 : value != null && value !== '';
      });
    const settled =
      ctx.job.status === 'completed' ||
      ctx.job.status === 'failed' ||
      (ctx.job.status === 'running' && !autoContinue);
    if (settled) {
      void recordSkillInvocation({
        skillId: def.id,
        toolName: '__delivery__',
        apiId: 'agent_run',
        ok: delivered,
        code: delivered
          ? 'DELIVERED'
          : ctx.job.status === 'failed'
            ? 'FAILED'
            : 'BLOCKED',
      });
    }
  }

  params.trace?.push('final', {
    jobId: ctx.job.id,
    status: ctx.job.status,
    stepCount: ctx.job.steps.length,
    hasFile: Boolean((ctx as Record<string, unknown>).filePublicUrl),
    contentLength: content.length,
  });

  return {
    handled: true,
    content,
    context: syncPendingFromJob(ctx),
    tools: toolsAcc,
    steps: stepsLog,
    suggestions,
    chatPreview,
    autoContinue: autoContinue || undefined,
  };
}
