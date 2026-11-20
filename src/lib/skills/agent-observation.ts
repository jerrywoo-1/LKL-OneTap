/**
 * Agent 观察层：把每次工具结果归一化成可判定的 Observation，并记录可回放轨迹。
 *
 * 目的：把「执行完就算」改成「执行 → 观察 → 再决策」。默认不改变任何行为：
 * 只有 Skill 显式配置 `agent.escalate_on` 且调用方注入 escalate 处理器时才生效。
 */
import type {
  AgentEscalationTrigger,
  SkillDefinition,
  SkillToolDefinition,
} from '@/lib/skills/skill-definition';
import type { SkillContext, SkillToolResult } from '@/lib/skills/types';
import { classifyTaskStatus } from '@/lib/skills/skill-task-status';

export type ObservationStatus = 'done' | 'progress' | 'fail' | 'unknown';

export type ToolObservation = {
  seq: number;
  at: string;
  toolId: string;
  label: string;
  ok: boolean;
  code?: string;
  /** 任务状态归类；无 status 字段的只读工具按 ok 归为 done/fail */
  status: ObservationStatus;
  /** 原始 status 字符串，便于排查未识别状态 */
  rawStatus?: string;
  hasFile: boolean;
  /** 本次新写入 context 的键 */
  producedKeys: string[];
  message?: string;
  /** 用于识别“同一结果的重复查询” */
  fingerprint: string;
  repeatCount: number;
};

export type EscalationDecision =
  | { kind: 'ask_user'; question: string; reason: string }
  | { kind: 'retry'; reason: string }
  | { kind: 'continue'; reason: string };

export type EscalationHandler = (input: {
  definition: SkillDefinition;
  context: SkillContext;
  observation: ToolObservation;
  recent: ToolObservation[];
}) => Promise<EscalationDecision | null>;

function nonEmpty(value: unknown): boolean {
  if (value === undefined || value === null) return false;
  return String(value).trim() !== '';
}

/** 本次执行把哪些 capture 键从空写成了非空 */
export function producedKeysOf(
  tool: SkillToolDefinition,
  before: Record<string, unknown>,
  context: SkillContext
): string[] {
  const bag = context as Record<string, unknown>;
  return (tool.capture || []).filter(
    (key) => nonEmpty(bag[key]) && !nonEmpty(before[key])
  );
}

export function buildObservation(params: {
  seq: number;
  tool: SkillToolDefinition;
  result: SkillToolResult;
  context: SkillContext;
  /** 执行前的 context 快照 */
  before: Record<string, unknown>;
  previous?: ToolObservation | null;
}): ToolObservation {
  const { tool, result, context, before, previous } = params;
  const bag = context as Record<string, unknown>;
  const rawStatus =
    result.summary?.status === undefined || result.summary?.status === null
      ? undefined
      : String(result.summary.status);
  const status: ObservationStatus = result.ok
    ? rawStatus === undefined
      ? 'done'
      : classifyTaskStatus(rawStatus)
    : 'fail';
  const hasFile = nonEmpty(bag.filePublicUrl) || nonEmpty(bag.filePath);
  const fingerprint = [
    tool.id,
    status,
    rawStatus ?? '',
    result.ok ? 'ok' : 'fail',
    result.code ?? '',
    hasFile ? 'file' : 'nofile',
  ].join('|');
  const repeatCount =
    previous && previous.fingerprint === fingerprint ? previous.repeatCount + 1 : 1;

  return {
    seq: params.seq,
    at: new Date().toISOString(),
    toolId: tool.id,
    label: tool.label,
    ok: result.ok,
    code: result.code,
    status,
    rawStatus,
    hasFile,
    producedKeys: producedKeysOf(tool, before, context),
    message: result.error || result.msg,
    fingerprint,
    repeatCount,
  };
}

/**
 * 是否需要升级给模型/用户。
 * - unknown_status：接口返回了未识别的任务状态（最容易被硬编码轮询拖死）
 * - repeated_empty：同一结果连续出现且仍无文件
 */
export function shouldEscalate(
  triggers: AgentEscalationTrigger[] | undefined,
  observation: ToolObservation
): boolean {
  if (!triggers?.length) return false;
  const has = (t: AgentEscalationTrigger) => triggers.includes(t);
  if (has('unknown_status') && observation.status === 'unknown' && !observation.hasFile) {
    return true;
  }
  if (has('repeated_empty') && observation.repeatCount >= 3 && !observation.hasFile) {
    return true;
  }
  return false;
}

/**
 * 默认升级策略：不调模型，直接把异常转成一个具体问题。
 * 后续可替换为「模型读观察+工具目录后决定继续/重试/换路」。
 */
export function createAskOnAnomalyEscalator(): EscalationHandler {
  return async ({ observation, context }) => {
    const taskId = String(
      (context as Record<string, unknown>).taskId || ''
    ).trim();
    const taskPart = taskId ? `，任务 \`${taskId}\`` : '';
    if (observation.status === 'unknown') {
      return {
        kind: 'ask_user',
        reason: `未识别状态 ${observation.rawStatus}`,
        question: [
          `接口返回了未识别状态 **${observation.rawStatus}**（${observation.label}）${taskPart}。`,
          '要继续等待，还是按原条件重新申请？',
        ].join(''),
      };
    }
    if (observation.repeatCount >= 3 && !observation.hasFile) {
      return {
        kind: 'ask_user',
        reason: `连续 ${observation.repeatCount} 次查询结果相同且无文件`,
        question: `已连续 ${observation.repeatCount} 次查询结果相同且未拿到文件${taskPart}。要继续等待，还是按原条件重新申请？`,
      };
    }
    return { kind: 'continue', reason: '无需升级' };
  };
}

export type AgentTraceEvent = {
  at: string;
  type: 'observation' | 'escalation' | 'decision' | 'final';
  data: Record<string, unknown>;
};

/** 轻量、可 JSON 序列化的回合轨迹（不落库，由调用方决定去向） */
export class AgentTrace {
  readonly events: AgentTraceEvent[] = [];

  push(type: AgentTraceEvent['type'], data: Record<string, unknown>): void {
    this.events.push({ at: new Date().toISOString(), type, data });
  }

  toJSON(): { events: AgentTraceEvent[] } {
    return { events: this.events };
  }
}
