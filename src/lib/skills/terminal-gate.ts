/**
 * L3 终态门闩：job 进入 completed 前，按 Skill.agent.required_artifact_keys 校验会话产物。
 * 无配置则放行（收银台等 Skill 不受影响）。
 */
import type { SkillDefinition } from '@/lib/skills/skill-definition';
import { resolveSkillAgentPolicy } from '@/lib/skills/skill-definition';
import type { SkillContext } from '@/lib/skills/types';

export type TerminalGateResult =
  | { ok: true }
  | { ok: false; reason: string; message: string };

function ctxTrimmed(ctx: SkillContext, key: string): string {
  const v = (ctx as Record<string, unknown>)[key];
  if (typeof v === 'string') return v.trim();
  if (typeof v === 'number' && Number.isFinite(v)) return String(v);
  return '';
}

/** 是否配置了终态产物门闩 */
export function skillRequiresTerminalArtifact(
  def: Pick<SkillDefinition, 'agent'> & { id?: string }
): boolean {
  return resolveSkillAgentPolicy(def).required_artifact_keys.length > 0;
}

/**
 * 校验 context 是否已具备 Skill 声明的终态产物。
 * 缺键 → ok:false，调用方不得标记 completed（应保持 running 并尽量续接管线）。
 */
export function evaluateTerminalGate(
  ctx: SkillContext,
  def: Pick<SkillDefinition, 'agent' | 'displayName'> & { id?: string }
): TerminalGateResult {
  const keys = resolveSkillAgentPolicy(def).required_artifact_keys;
  if (!keys.length) return { ok: true };

  const missing: string[] = [];
  for (const key of keys) {
    if (!ctxTrimmed(ctx, key)) missing.push(key);
  }
  if (!missing.length) return { ok: true };

  const reason = `MISSING_ARTIFACT:${missing.join(',')}`;
  return {
    ok: false,
    reason,
    message: `任务步骤已跑完，但尚未交付终态产物（缺 ${missing.join('、')}）。不会标记为完成。`,
  };
}
