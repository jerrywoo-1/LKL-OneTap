/**
 * 平台编排合同：工具返回之后，下一步只能是这几类。
 * 确认、执行循环、点「继续」都先分类，再改任务状态。
 * 技能只注册自己的失败策略，不往 AgentLoop 里加场景分支。
 *
 * 问人（缺槽位、写操作确认）发生在调用之前，不在这里。
 * 等待（轮询未完成）仍由执行循环处理，后续收进 wait。
 */
import type { SkillDefinition, SkillToolDefinition } from '@/lib/skills/skill-definition';

export type StepOutcome =
  | { kind: 'advance' }
  | { kind: 'wait'; reason: string }
  | {
      kind: 'switch_path';
      reason: string;
      message: string;
      toolIds: string[];
    }
  | { kind: 'terminal'; reason: string; message: string }
  | { kind: 'retry_step'; reason: string };

export type StepOutcomeInput = {
  definition: SkillDefinition;
  tool: SkillToolDefinition;
  result: {
    ok: boolean;
    code?: string;
    msg?: string;
    error?: string;
    summary?: Record<string, unknown>;
  };
  context?: Record<string, unknown> | null;
};

type StepOutcomePolicy = (input: StepOutcomeInput) => StepOutcome | null;

const policies = new Map<string, StepOutcomePolicy>();

/** 技能模块在加载时登记。返回 null 表示用平台默认。 */
export function registerStepOutcomePolicy(
  skillId: string,
  policy: StepOutcomePolicy
): void {
  policies.set(skillId, policy);
}

/**
 * 成功则前进。失败先问技能策略；没有策略时允许重试当前步。
 * 未登记的技能保持原行为，避免一次改完全部交付。
 */
export function classifyStepOutcome(input: StepOutcomeInput): StepOutcome {
  const custom = policies.get(input.definition.id)?.(input) ?? null;
  if (custom) return custom;
  if (input.result.ok) return { kind: 'advance' };
  return {
    kind: 'retry_step',
    reason: input.result.code || input.result.error || input.result.msg || 'tool_failed',
  };
}
