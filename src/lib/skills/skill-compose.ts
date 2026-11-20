/**
 * Skill 组合引用：A 声明 composes → B，话术命中时 handoff（换 Skill、传 context），
 * 不把 B 的 tools 嵌进 A。
 */
import type {
  SkillComposeRef,
  SkillDefinition,
} from '@/lib/skills/skill-definition';
import {
  getSkillDefinition,
  isSkillEnabled,
} from '@/lib/skills/skill-definition-store';
import type { SkillContext } from '@/lib/skills/types';
import { listMissingSkillContextParams } from '@/lib/skills/build-tool-params';
import {
  isReconAskBlockedForHtmlReport,
  messageWantsHtmlReport,
} from '@/lib/skills/html-report-intent';

export {
  HTML_REPORT_INTENT_RE,
  messageWantsHtmlReport,
} from '@/lib/skills/html-report-intent';

export function messageMatchesComposeRef(
  ref: SkillComposeRef,
  message: string
): boolean {
  const t = message.trim();
  if (!t) return false;

  if (ref.when === 'html_report') {
    if (messageWantsHtmlReport(t)) return true;
  }

  for (const w of ref.triggers || []) {
    const needle = w.trim();
    if (needle && t.toLowerCase().includes(needle.toLowerCase())) {
      if (ref.when === 'html_report' && isReconAskBlockedForHtmlReport(t)) {
        continue;
      }
      return true;
    }
  }

  // 仅 skill_id、无 when/triggers：不自动匹配（避免误跳）
  return false;
}

/** handoff 时裁剪 context；始终丢掉 job/pending，避免续跑源 Skill 任务 */
export function applyComposePassContext(
  context: SkillContext | null | undefined,
  passKeys?: string[]
): SkillContext {
  const src = { ...(context || {}) } as Record<string, unknown>;
  delete src.job;
  delete src.pending;

  if (!passKeys?.length) {
    return src as SkillContext;
  }

  const out: Record<string, unknown> = {};
  for (const key of passKeys) {
    const k = key.trim();
    if (!k) continue;
    if (src[k] !== undefined) out[k] = src[k];
  }
  return out as SkillContext;
}

export type ComposeHandoffResult = {
  fromSkillId: string;
  target: SkillDefinition;
  context: SkillContext;
  reason: string;
  compose: SkillComposeRef;
};

/**
 * 目标 Skill 是否已具备执行条件（任一工具所需 context 齐备）。
 * 用于避免「文件还没生成就 handoff 到产物 Skill」。
 */
export function isComposeTargetReady(
  target: SkillDefinition,
  context: SkillContext | null | undefined
): boolean {
  const tools = target.tools || [];
  if (!tools.length) return true;
  return tools.some(
    (tool) => listMissingSkillContextParams(tool, context).length === 0
  );
}

/**
 * 若当前 Skill 声明了 composes 且话术命中，返回目标 Skill（须已启用）。
 *
 * @param deferUntilReady 目标尚未就绪时先留在源 Skill（如先申请账单，交付后再出报告）
 */
export async function resolveComposeHandoff(params: {
  from: SkillDefinition;
  message: string;
  context?: SkillContext | null;
  deferUntilReady?: boolean;
}): Promise<ComposeHandoffResult | null> {
  const refs = params.from.composes;
  if (!refs?.length) return null;

  for (const ref of refs) {
    if (!messageMatchesComposeRef(ref, params.message)) continue;
    if (ref.skill_id === params.from.id) continue;

    const target = await getSkillDefinition(ref.skill_id);
    if (!target) continue;
    if (!(await isSkillEnabled(ref.skill_id))) continue;
    if (params.deferUntilReady && !isComposeTargetReady(target, params.context)) {
      continue;
    }

    return {
      fromSkillId: params.from.id,
      target,
      context: applyComposePassContext(params.context, ref.pass_context),
      reason: `composes → ${ref.skill_id}（${ref.when || 'triggers'}）`,
      compose: ref,
    };
  }

  return null;
}

export function normalizeComposes(raw: unknown): SkillComposeRef[] | undefined {
  if (!Array.isArray(raw)) return undefined;
  const out: SkillComposeRef[] = [];
  for (const item of raw) {
    if (!item || typeof item !== 'object') continue;
    const o = item as Record<string, unknown>;
    const skill_id = String(o.skill_id || o.skillId || '').trim();
    if (!skill_id || skill_id.length > 64) continue;
    const whenRaw = String(o.when || '').trim();
    const when = whenRaw === 'html_report' ? 'html_report' : undefined;
    const triggers = Array.isArray(o.triggers)
      ? o.triggers.map((x) => String(x).trim()).filter(Boolean).slice(0, 32)
      : undefined;
    const pass_context = Array.isArray(o.pass_context)
      ? o.pass_context.map((x) => String(x).trim()).filter(Boolean).slice(0, 64)
      : Array.isArray(o.passContext)
        ? o.passContext.map((x) => String(x).trim()).filter(Boolean).slice(0, 64)
        : undefined;
    if (!when && !(triggers && triggers.length)) {
      // 允许仅 skill_id 入库，但运行时不会自动匹配
      out.push({ skill_id, pass_context });
      continue;
    }
    out.push({
      skill_id,
      when,
      triggers: triggers?.length ? triggers : undefined,
      pass_context: pass_context?.length ? pass_context : undefined,
    });
  }
  return out.length ? out.slice(0, 16) : undefined;
}
