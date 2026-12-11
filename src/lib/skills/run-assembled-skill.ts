/**
 * 组装型 Skill：确认/单工具；意图与多步编排优先走 AgentLoop。
 */
import { tryServeArtifactFromMemory } from '@/lib/skills/agent-memory';
import {
  formatJobProgress,
  newJobId,
  syncPendingFromJob,
  touchJob,
} from '@/lib/skills/agent-job';
import {
  buildParamsFromToolDef,
  listMissingSkillContextParams,
} from '@/lib/skills/build-tool-params';
import { normalizeCheckoutUrl } from '@/lib/skills/normalize-checkout-url';
import { executeSkillTool } from '@/lib/skills/execute-skill-tool';
import { clearDeliveryArtifactsFromContext } from '@/lib/skills/agent-memory';
import {
  collectTriggeredTools,
  messageWantsFilePipeline,
} from '@/lib/skills/orchestration-plan';
import { extractContextHintsFromMessage } from '@/lib/skills/parse-skill-input';
import {
  describeMissingForUser,
  recoverContextForTool,
} from '@/lib/skills/recover-skill-context';
import { classifyTaskStatus } from '@/lib/skills/skill-task-status';
import { resolveNextSuggestions } from '@/lib/skills/skill-next-suggestions';
import type { SkillDefinition, SkillToolDefinition } from '@/lib/skills/skill-definition';
import type {
  SkillContext,
  SkillCredentialBinding,
  SkillToolResult,
  SkillTurnResult,
} from '@/lib/skills/types';
import type { RagProviderConfig } from '@/lib/rag/types';

import {
  isSkillCancel,
  isSkillConfirm,
} from '@/lib/skills/confirm-intent';

function toolsFromSuggestionLabels(
  def: SkillDefinition,
  labels: string[]
): SkillToolDefinition[] {
  const out: SkillToolDefinition[] = [];
  const seen = new Set<string>();
  for (const label of labels) {
    const needle = label.trim();
    if (!needle) continue;
    const tool = def.tools.find(
      (t) =>
        t.label === needle ||
        (t.triggers || []).some((w) => w.trim() === needle)
    );
    if (!tool || seen.has(tool.id)) continue;
    seen.add(tool.id);
    out.push(tool);
  }
  return out;
}

/**
 * Assembled 降级路径：按 label / 触发词弱匹配工具。
 * 主路径在 AgentLoop（模型意图+规划）；此处仅 AgentLoop 未接管时使用。
 */
function findToolByMessage(
  def: SkillDefinition,
  message: string
): SkillToolDefinition | null {
  const t = message.trim();
  if (!t) return null;

  // 带任务 Id 的查询意图：只走查询，勿命中「对账任务」等申请触发词
  // 勿把 /uploads/…/1788…_文件名 里的时间戳当成 taskId
  const hasTaskIdToken =
    /(?:任务|taskId)\s*[:：#]?\s*\d{10,}|(?:任务|taskId|状态)[^\d/\s]{0,12}\d{10,}/i.test(
      t
    ) && !/\/uploads\//i.test(t);
  const queryIntent = /查|状态|进度|好了没|完成了吗|再查/.test(t);
  const askIntent = /申请|生成|重新申请|再申请|创建任务/.test(t);
  if (hasTaskIdToken && queryIntent && !askIntent) {
    const byTaskId = def.tools.find(
      (tool) =>
        tool.side_effect === 'read' &&
        (tool.params?.taskId?.type === 'context' ||
          tool.params?.task_id?.type === 'context')
    );
    if (byTaskId) return byTaskId;
  }

  // 最长触发词 / 标签优先，避免短词「对账任务」抢走「查询对账任务」
  type Hit = { tool: SkillToolDefinition; score: number; index: number };
  const hits: Hit[] = [];
  for (const tool of def.tools) {
    if (t === tool.label || t === tool.id || t === tool.api_id) {
      return tool;
    }
    let bestScore = 0;
    let bestIdx = -1;
    const consider = (needle: string, idx: number) => {
      if (idx < 0 || !needle) return;
      if (needle.length > bestScore || (needle.length === bestScore && idx < bestIdx)) {
        bestScore = needle.length;
        bestIdx = idx;
      }
    };
    consider(tool.label, t.includes(tool.label) ? t.indexOf(tool.label) : -1);
    for (const w of tool.triggers || []) {
      const needle = w?.trim();
      if (!needle) continue;
      consider(needle, t.includes(needle) ? t.indexOf(needle) : -1);
    }
    if (bestScore > 0) hits.push({ tool, score: bestScore, index: bestIdx });
  }
  hits.sort((a, b) => b.score - a.score || a.index - b.index);
  if (hits[0]) return hits[0].tool;

  // 兜底：对账查询话术（防止触发词未同步到库时落到「未识别」）
  if (/查/.test(t) && /对账|下载任务|taskId|任务/.test(t)) {
    const byTaskId = def.tools.find(
      (tool) =>
        tool.side_effect === 'read' &&
        (tool.params?.taskId?.type === 'context' ||
          tool.params?.task_id?.type === 'context')
    );
    if (byTaskId) return byTaskId;
  }

  const m = t.match(/^(?:调用|执行)\s*(.+)$/);
  if (m) {
    const name = m[1].trim();
    return (
      def.tools.find(
        (tool) => tool.label === name || tool.id === name || tool.api_id === name
      ) || null
    );
  }

  if (/再查|查一下进度|查进度/.test(t)) {
    const byTaskId = def.tools.find(
      (tool) =>
        tool.side_effect === 'read' &&
        (tool.params?.taskId?.type === 'context' ||
          tool.params?.task_id?.type === 'context')
    );
    if (byTaskId) return byTaskId;
  }

  return null;
}

async function executeTool(
  skillId: string,
  tool: SkillToolDefinition,
  context: SkillContext,
  maxAmountFen: number,
  overrides?: Record<string, unknown>,
  credentials?: SkillCredentialBinding | null
): Promise<{ result: SkillToolResult; context: SkillContext }> {
  return executeSkillTool({
    skillId,
    tool,
    context,
    maxAmountFen,
    overrides,
    credentials,
  });
}

function redactSummaryValue(key: string, value: unknown): unknown {
  if (typeof value !== 'string') return value;
  if (
    /secret|token|password|private_key|accesskey/i.test(key) &&
    value.length > 8
  ) {
    return `${value.slice(0, 4)}…${value.slice(-4)}`;
  }
  return value;
}

function formatResult(tool: SkillToolDefinition, r: SkillToolResult): string {
  if (!r.ok) {
    const detail = r.error || r.msg || '';
    return `### ${tool.label}\n失败：\`${r.code || '—'}\` \`${detail}\``;
  }
  const summary = r.summary || {};
  const status = summary.status != null ? String(summary.status) : '';
  const message =
    summary.message != null
      ? String(summary.message)
      : summary.msg != null
        ? String(summary.msg)
        : '';
  const kind = classifyTaskStatus(status);
  const headline =
    kind === 'done'
      ? '任务已完成'
      : kind === 'fail'
        ? '任务失败'
        : kind === 'progress'
          ? '任务处理中'
          : status
            ? `状态：${status}`
            : null;

  const preferOrder = [
    'taskId',
    'status',
    'message',
    'filePath',
    'fileName',
    'fileUrl',
    'downloadUrl',
    'bucketName',
    'endPoint',
    'expiration',
    'filePublicUrl',
    'fileSize',
    'filePreview',
    'contentType',
    'startDate',
    'endDate',
    'taskType',
  ];
  const keys = [
    ...preferOrder.filter((k) => summary[k] !== undefined),
    ...Object.keys(summary).filter((k) => !preferOrder.includes(k)),
  ];
  const lines = keys.map((k) => {
    const raw = redactSummaryValue(k, summary[k]);
    if (typeof raw === 'string' && /^https?:\/\//i.test(raw)) {
      return `- \`${k}\`：${normalizeCheckoutUrl(raw)}`;
    }
    return `- \`${k}\`：${typeof raw === 'string' ? raw : JSON.stringify(raw)}`;
  });

  const parts = [
    `### ${tool.label}`,
    `成功（\`${r.code}\`）${headline ? ` · **${headline}**` : ''}`,
  ];
  if (message && kind === 'fail') {
    parts.push(`原因：${message}`);
  }
  parts.push(
    lines.join('\n') ||
      (summary.message
        ? `- \`message\`：${String(summary.message)}`
        : '（无摘要字段：接口未返回可展示的任务明细，请确认任务 Id 与商户凭证是否匹配）')
  );
  if (kind === 'done' && (summary.filePath || summary.fileUrl || summary.downloadUrl)) {
    parts.push('文件已就绪，将继续获取下载凭证并拉取本地文件。');
  } else if (summary.filePublicUrl) {
    const name =
      typeof summary.fileName === 'string' && summary.fileName.trim()
        ? summary.fileName.trim()
        : '对账文件';
    parts.push(`本地已就绪：[${name}](${String(summary.filePublicUrl)})`);
  } else if (kind === 'progress') {
    parts.push('生成中，将自动再查进度。');
  }
  return parts.filter(Boolean).join('\n');
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function contextValue(
  ctx: SkillContext,
  key: string
): unknown {
  return (ctx as Record<string, unknown>)[key];
}

function contextParamSatisfied(
  tool: SkillToolDefinition,
  ctx: SkillContext
): { ok: boolean; missing: string[] } {
  const missing = listMissingSkillContextParams(tool, ctx);
  return { ok: missing.length === 0, missing };
}

/**
 * 刚跑完的工具之后，找出「只读 + 所需 context 已齐」的后续工具（配置驱动，不写死业务名）。
 */
function findFollowUpReadTools(
  def: SkillDefinition,
  justRan: SkillToolDefinition,
  ctx: SkillContext
): SkillToolDefinition[] {
  return def.tools.filter((t) => {
    if (t.id === justRan.id) return false;
    if (t.side_effect !== 'read') return false;
    if (t.require_confirm) return false;
    const ctxParams = Object.values(t.params || {}).filter((s) => s.type === 'context');
    if (!ctxParams.length) return false;
    return contextParamSatisfied(t, ctx).ok;
  });
}

function continuityFooter(
  justRan: SkillToolDefinition,
  ctx: SkillContext,
  followUps: SkillToolDefinition[],
  result?: SkillToolResult
): string {
  const taskId = contextValue(ctx, 'taskId');
  const lines: string[] = [];
  if (typeof taskId === 'string' && taskId.trim()) {
    lines.push(`会话已记住任务 Id：\`${taskId.trim()}\`。`);
  } else if (typeof taskId === 'number') {
    lines.push(`会话已记住任务 Id：\`${taskId}\`。`);
  }
  const kind = classifyTaskStatus(result?.summary?.status);
  if (kind === 'progress') {
    lines.push('任务仍在处理，可直接点「再查一次」；无需再贴单号。');
  } else if (kind === 'done') {
    const path =
      result?.summary?.filePath ||
      result?.summary?.fileUrl ||
      result?.summary?.downloadUrl ||
      contextValue(ctx, 'filePath');
    if (path) {
      lines.push('文件路径已写入会话；将继续获取凭证并拉取本地文件。');
    } else {
      lines.push('任务已完成；若需重新申请，点下方生成类选项。');
    }
  } else if (contextValue(ctx, 'filePublicUrl')) {
    const url = String(contextValue(ctx, 'filePublicUrl'));
    const name =
      typeof contextValue(ctx, 'fileName') === 'string' &&
      String(contextValue(ctx, 'fileName')).trim()
        ? String(contextValue(ctx, 'fileName')).trim()
        : '对账文件';
    lines.push(`对账文件已拉取，点击卡片可打开预览：[${name}](${url})`);
  } else if (contextValue(ctx, 'securityToken') || contextValue(ctx, 'bucketName')) {
    lines.push(
      'OSS 临时凭证已写入会话（摘要已脱敏）。将继续拉取文件到本地。'
    );
  } else if (kind === 'fail') {
    lines.push('可改日期后重新申请，或检查凭证/报表配置。');
  } else if (followUps.length) {
    const names = followUps.map((t) => `「${t.label}」`).join('、');
    lines.push(`可继续 ${names}（点下方选项即可，无需再贴单号）。`);
  } else if (justRan.side_effect === 'write') {
    lines.push('可点下方选项继续本 Skill 的下一步。');
  }
  return lines.length ? `\n\n${lines.join('\n')}` : '';
}

/** 只读且 capture 含 status：进行中时自动再查，减少来回确认 */
async function autoPollWhileInProgress(params: {
  def: SkillDefinition;
  tool: SkillToolDefinition;
  result: SkillToolResult;
  ctx: SkillContext;
  tools: SkillToolResult[];
  steps: string[];
  credentials: SkillCredentialBinding | null;
  maxRounds?: number;
  intervalMs?: number;
}): Promise<{
  result: SkillToolResult;
  ctx: SkillContext;
  tools: SkillToolResult[];
  steps: string[];
  extraContent: string;
}> {
  let { result, ctx, tools, steps } = params;
  const extra: string[] = [];
  const maxRounds = params.maxRounds ?? 5;
  const intervalMs = params.intervalMs ?? 2000;
  const canPoll =
    params.tool.side_effect === 'read' &&
    (params.tool.capture || []).includes('status') &&
    contextParamSatisfied(params.tool, ctx).ok;

  if (!canPoll || !result.ok) {
    return { result, ctx, tools, steps, extraContent: '' };
  }

  for (let i = 0; i < maxRounds; i++) {
    if (classifyTaskStatus(result.summary?.status) !== 'progress') break;
    steps.push(`自动再查（${i + 1}/${maxRounds}）`);
    await sleep(intervalMs);
    const followed = await executeTool(
      params.def.id,
      params.tool,
      ctx,
      params.def.max_amount_fen,
      undefined,
      params.credentials
    );
    tools = [...tools, followed.result];
    ctx = followed.context;
    result = followed.result;
    extra.push(formatResult(params.tool, followed.result));
    if (!followed.result.ok) break;
  }

  return {
    result,
    ctx,
    tools,
    steps,
    extraContent: extra.length ? `\n\n${extra.join('\n\n')}` : '',
  };
}

async function finishToolTurn(params: {
  def: SkillDefinition;
  tool: SkillToolDefinition;
  result: SkillToolResult;
  ctx: SkillContext;
  tools: SkillToolResult[];
  steps: string[];
  credentials: SkillCredentialBinding | null;
  config?: RagProviderConfig | null;
  userMessage?: string;
  /** 写操作成功后自动续跑一条只读后续（体验连续） */
  autoFollowUp?: boolean;
}): Promise<SkillTurnResult> {
  const { def, tool, credentials } = params;
  let { result, ctx, tools, steps } = params;
  let content = formatResult(tool, result);
  let lastTool = tool;

  const runNextReadFollowUp = async (): Promise<boolean> => {
    if (!result.ok) return false;
    const nextTool = findFollowUpReadTools(def, lastTool, ctx)[0];
    if (!nextTool) return false;
    steps.push(`自动续跑：${nextTool.label}`);
    const followed = await executeTool(
      def.id,
      nextTool,
      ctx,
      def.max_amount_fen,
      undefined,
      credentials
    );
    tools = [...tools, followed.result];
    ctx = followed.context;
    result = followed.result;
    lastTool = nextTool;
    content += `\n\n${formatResult(nextTool, followed.result)}`;
    return true;
  };

  // 写成功或查询成功后：同轮链式续跑只读后续（查 → OSS → 加载），上限 3 步
  const MAX_READ_CHAIN = 3;
  if (params.autoFollowUp && result.ok) {
    for (let i = 0; i < MAX_READ_CHAIN; i++) {
      const ran = await runNextReadFollowUp();
      if (!ran) break;
      if (lastTool.side_effect === 'read') {
        const polled = await autoPollWhileInProgress({
          def,
          tool: lastTool,
          result,
          ctx,
          tools,
          steps,
          credentials,
        });
        result = polled.result;
        ctx = polled.ctx;
        tools = polled.tools;
        steps = polled.steps;
        content += polled.extraContent;
      }
    }
  } else if (result.ok && tool.side_effect === 'read') {
    const polled = await autoPollWhileInProgress({
      def,
      tool,
      result,
      ctx,
      tools,
      steps,
      credentials,
    });
    result = polled.result;
    ctx = polled.ctx;
    tools = polled.tools;
    steps = polled.steps;
    content += polled.extraContent;
    for (let i = 0; i < MAX_READ_CHAIN; i++) {
      const ran = await runNextReadFollowUp();
      if (!ran) break;
    }
  }

  const followUps = result.ok ? findFollowUpReadTools(def, lastTool, ctx) : [];
  content += continuityFooter(lastTool, ctx, followUps, result);
  const fileUrl = contextValue(ctx, 'filePublicUrl');
  const fileName = contextValue(ctx, 'fileName');
  const chatPreview =
    result.ok && typeof fileUrl === 'string' && fileUrl.trim()
      ? {
          type: 'spreadsheet' as const,
          title:
            typeof fileName === 'string' && fileName.trim()
              ? fileName.trim()
              : '对账文件预览',
          url: String(fileUrl).trim(),
        }
      : undefined;
  const suggestions = params.config
    ? await resolveNextSuggestions({
        definition: def,
        config: params.config,
        context: ctx,
        userMessage: params.userMessage,
        turnSummary: content.slice(0, 800),
      })
    : def.tools.map((t) => t.label).slice(0, 4);
  return {
    handled: true,
    content,
    context: ctx,
    tools,
    steps,
    suggestions,
    chatPreview,
  };
}

export async function runAssembledSkillTurn(params: {
  definition: SkillDefinition;
  message: string;
  context?: SkillContext | null;
  credentials?: SkillCredentialBinding | null;
  config?: RagProviderConfig | null;
}): Promise<SkillTurnResult> {
  const def = params.definition;
  const message = params.message.trim();
  let ctx: SkillContext = { ...(params.context || {}) };
  const tools: SkillToolResult[] = [];
  const steps: string[] = [`Skill：${def.displayName}`];
  const credentials = params.credentials ?? null;
  const config = params.config ?? null;

  const suggest = (turnSummary: string, gate?: 'confirm' | null) =>
    config
      ? resolveNextSuggestions({
          definition: def,
          config,
          context: ctx,
          userMessage: message,
          turnSummary,
          gate: gate ?? null,
        })
      : Promise.resolve(
          gate === 'confirm'
            ? ['确认', '取消']
            : def.tools.map((t) => t.label).slice(0, 4)
        );

  if (!def.enabled) {
    return {
      handled: true,
      content: `Skill「${def.displayName}」已停用。请在管理端启用。`,
      context: ctx,
      tools,
      steps,
    };
  }

  if (!def.tools.length) {
    // 指导类：交由上层注入 instructions 后走知识库对话
    return { handled: false };
  }

  // 换题：清掉无关的待确认 / 工作槽，避免收银台确认、旧对账文件串到新话术
  if (
    ctx.pending &&
    !isSkillConfirm(message) &&
    !isSkillCancel(message)
  ) {
    const triggered = collectTriggeredTools(def, message);
    if (
      triggered.length >= 1 &&
      !triggered.some((t) => t.id === ctx.pending!.action)
    ) {
      const oldSummary = ctx.pending.summary || '写操作';
      ctx = {
        ...clearDeliveryArtifactsFromContext(ctx),
        pending: null,
        job: null,
      };
      steps.push(`丢弃旧待确认：${oldSummary}`);
    }
  }

  if (isSkillCancel(message) && ctx.pending) {
    const summary = ctx.pending.summary;
    ctx.pending = null;
    steps.push('用户取消待确认操作');
    return {
      handled: true,
      content: `已取消 **${summary || '待确认操作'}**，未执行任何写操作。`,
      context: ctx,
      tools,
      steps,
      suggestions: await suggest(`已取消：${summary || '待确认操作'}`),
    };
  }

  if (isSkillConfirm(message) && ctx.pending) {
    const pendingTool = def.tools.find((t) => t.id === ctx.pending!.action);
    if (!pendingTool) {
      ctx.pending = null;
      return {
        handled: true,
        content: '待确认工具已不存在，请重新选择。',
        context: ctx,
        tools,
        steps,
        suggestions: await suggest('待确认工具不存在'),
      };
    }
    steps.push(`确认执行：${pendingTool.label}`);
    const { result, context: next } = await executeTool(
      def.id,
      pendingTool,
      ctx,
      def.max_amount_fen,
      ctx.pending.params,
      credentials
    );
    tools.push(result);
    ctx = { ...next, pending: null };
    return finishToolTurn({
      def,
      tool: pendingTool,
      result,
      ctx,
      tools,
      steps,
      credentials,
      config,
      userMessage: message,
      autoFollowUp: true,
    });
  }

  const tool = findToolByMessage(def, message);
  if (!tool) {
    // AgentLoop 已做意图；此处仅兜底：有产物且像回放时再试一次
    const served = tryServeArtifactFromMemory({
      message,
      context: ctx,
      skillLabel: def.displayName,
      force: false,
    });
    if (served) {
      steps.push(...served.steps);
      return {
        handled: true,
        content: served.content,
        context: served.context,
        tools,
        steps,
        suggestions:
          served.suggestions?.length
            ? served.suggestions
            : await suggest(served.content.slice(0, 400)),
        chatPreview: served.chatPreview,
      };
    }
    if (/帮助|能做什么|怎么用|skill/i.test(message) || !message) {
      steps.push('展示用法');
      const hasTask = Boolean(contextValue(ctx, 'taskId'));
      return {
        handled: true,
        content: [
          `已启用 **${def.displayName}**（网关随凭证环境；参数来自凭证组合）。`,
          '',
          def.description || '',
          '',
          hasTask
            ? `当前会话已有任务 Id：\`${String(contextValue(ctx, 'taskId'))}\`，可直接查询状态。`
            : '可点击下方工具选项执行，或输入工具名称。',
          `写操作${def.tools.some((t) => t.require_confirm) ? '可能需要确认' : '将直接执行'}。`,
        ]
          .filter(Boolean)
          .join('\n'),
        context: ctx,
        tools,
        steps,
        suggestions: await suggest(`帮助：${def.displayName}`),
      };
    }
    steps.push('未匹配工具');
    const triggered = collectTriggeredTools(def, message);
    const suggestionLabels = await suggest('未匹配到工具');
    const chooseTools = (
      triggered.length >= 2
        ? triggered
        : toolsFromSuggestionLabels(def, suggestionLabels)
    )
      .filter(
        (tool, index, arr) =>
          arr.findIndex((item) => item.id === tool.id) === index
      )
      .slice(0, 4);
    if (chooseTools.length >= 2) {
      const anchor = chooseTools[0]!;
      const now = new Date().toISOString();
      const paused = touchJob({
        id: newJobId(),
        goal: message.slice(0, 200),
        skillId: def.id,
        status: 'awaiting_input',
        steps: [
          {
            id: `pick_${anchor.id}`,
            toolId: anchor.id,
            label: anchor.label,
            status: 'awaiting_input',
            note: '待选择执行方案',
          },
        ],
        cursor: 0,
        pending: null,
        inputRequest: {
          kind: 'choose',
          title: '请选择要调用的工具',
          description: '未唯一识别工具，选一项后继续执行。',
          toolLabel: anchor.label,
          choices: chooseTools.map((tool) => ({
            id: tool.id,
            label: tool.label,
            description:
              (tool.triggers || []).slice(0, 2).join(' / ') || undefined,
            toolId: tool.id,
          })),
        },
        createdAt: now,
        updatedAt: now,
      });
      ctx.job = paused;
      ctx.pending = null;
      steps.push(
        `暂停选择：${chooseTools.map((t) => t.label).join(' / ')}`
      );
      return {
        handled: true,
        content: [
          '未唯一识别要调用的工具，请先选一个方案。',
          '选定后会沿着这次任务继续。',
          '',
          formatJobProgress(paused),
        ].join('\n'),
        context: syncPendingFromJob(ctx),
        tools,
        steps,
        suggestions: [],
      };
    }
    return {
      handled: true,
      content: `未识别要调用的工具。请点选下方选项，或输入工具名称（如「${def.tools[0]?.label}」）。`,
      context: ctx,
      tools,
      steps,
      suggestions: suggestionLabels,
    };
  }

  const messageHints = extractContextHintsFromMessage(tool, message);
  if (Object.keys(messageHints).length) {
    ctx = { ...ctx, ...messageHints };
    steps.push(
      `话术解析：${Object.entries(messageHints)
        .map(([k, v]) => `${k}=${v}`)
        .join('，')}`
    );
  }

  if (tool.require_confirm) {
    const built = await buildParamsFromToolDef({
      tool,
      context: ctx,
      overrides: messageHints,
      maxAmountFen: def.max_amount_fen,
      profileId: credentials?.profileId ?? null,
      ownerUserId: credentials?.ownerUserId,
      gatewayEnv: credentials?.gatewayEnv ?? null,
    });
    if (built.error) {
      return {
        handled: true,
        content: built.error,
        context: ctx,
        tools,
        steps,
        suggestions: await suggest(built.error.slice(0, 400)),
      };
    }
    ctx.pending = {
      action: tool.id,
      params: built.params,
      summary: `${tool.label} (${tool.api_id})`,
    };
    steps.push(`等待确认：${tool.label}`);
    const envHint =
      built.env === 'prod' ? '生产网关真实调用' : '测试环境';
    return {
      handled: true,
      content: `准备执行 **${tool.label}**（${envHint}）。请在下方确认条操作——确认不会新增对话轮次。`,
      context: ctx,
      tools,
      steps,
      suggestions: await suggest(`待确认：${tool.label}`, 'confirm'),
    };
  }

  // 阻塞自愈：缺 context 时先补跑能产出这些字段的前置只读工具，再执行目标
  let prefixContent = '';
  if (tool.side_effect === 'read') {
    const gate = contextParamSatisfied(tool, ctx);
    if (!gate.ok) {
      steps.push(`检测到缺字段：${gate.missing.join('、')}，尝试自愈`);
      const recovered = await recoverContextForTool({
        definition: def,
        target: tool,
        context: ctx,
        credentials,
        formatBlock: formatResult,
      });
      tools.push(...recovered.tools);
      steps.push(...recovered.steps);
      ctx = recovered.ctx;
      if (recovered.contentBlocks.length) {
        prefixContent = `${recovered.contentBlocks.join('\n\n')}\n\n`;
      }
      if (recovered.stillMissing.length) {
        return {
          handled: true,
          content:
            prefixContent + describeMissingForUser(recovered.stillMissing),
          context: ctx,
          tools,
          steps,
          suggestions: await suggest(
            `缺少上下文：${recovered.stillMissing.join('、')}`
          ),
        };
      }
    }
  }

  steps.push(`调用 ${tool.label}`);
  const { result, context: next } = await executeTool(
    def.id,
    tool,
    ctx,
    def.max_amount_fen,
    Object.keys(messageHints).length ? messageHints : undefined,
    credentials
  );
  tools.push(result);
  ctx = next;

  // 执行失败且像缺字段：再自愈一次后重试目标工具
  if (
    !result.ok &&
    /缺少会话字段|missing_context/i.test(String(result.error || ''))
  ) {
    steps.push('目标失败后再次自愈并重试');
    const recovered = await recoverContextForTool({
      definition: def,
      target: tool,
      context: ctx,
      credentials,
      formatBlock: formatResult,
    });
    tools.push(...recovered.tools);
    steps.push(...recovered.steps);
    ctx = recovered.ctx;
    if (recovered.contentBlocks.length) {
      prefixContent += `${recovered.contentBlocks.join('\n\n')}\n\n`;
    }
    if (!recovered.stillMissing.length) {
      const retry = await executeTool(
        def.id,
        tool,
        ctx,
        def.max_amount_fen,
        undefined,
        credentials
      );
      tools.push(retry.result);
      ctx = retry.context;
      const finished = await finishToolTurn({
        def,
        tool,
        result: retry.result,
        ctx,
        tools,
        steps,
        credentials,
        config,
        userMessage: message,
        autoFollowUp:
          tool.side_effect === 'write' || messageWantsFilePipeline(message),
      });
      return {
        ...finished,
        content: prefixContent + (finished.content || ''),
      };
    }
    return {
      handled: true,
      content: prefixContent + describeMissingForUser(recovered.stillMissing),
      context: ctx,
      tools,
      steps,
      suggestions: await suggest(
        `缺少上下文：${recovered.stillMissing.join('、')}`
      ),
    };
  }

  const finished = await finishToolTurn({
    def,
    tool,
    result,
    ctx,
    tools,
    steps,
    credentials,
    config,
    userMessage: message,
    autoFollowUp:
      tool.side_effect === 'write' || messageWantsFilePipeline(message),
  });
  return {
    ...finished,
    content: prefixContent + (finished.content || ''),
  };
}

/** 管理端试跑（跳过对话确认） */
export async function tryRunSkillTool(params: {
  definition: SkillDefinition;
  toolId: string;
  overrides?: Record<string, unknown>;
  context?: SkillContext | null;
}): Promise<{
  result: SkillToolResult;
  context: SkillContext;
  requestParams: Record<string, unknown>;
}> {
  const tool = params.definition.tools.find(
    (t) => t.id === params.toolId || t.api_id === params.toolId
  );
  if (!tool) {
    return {
      result: {
        tool: params.toolId,
        apiId: params.toolId,
        ok: false,
        error: '工具不存在',
      },
      context: params.context || {},
      requestParams: {},
    };
  }
  const built = await buildParamsFromToolDef({
    tool,
    context: params.context,
    overrides: params.overrides,
    maxAmountFen: params.definition.max_amount_fen,
  });
  if (built.error) {
    return {
      result: {
        tool: tool.id,
        apiId: tool.api_id,
        ok: false,
        error: built.error,
      },
      context: params.context || {},
      requestParams: {},
    };
  }
  const { result, context } = await executeTool(
    params.definition.id,
    tool,
    params.context || {},
    params.definition.max_amount_fen,
    built.params
  );
  return { result, context, requestParams: built.params };
}
