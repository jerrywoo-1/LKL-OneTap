/**
 * Agent 长任务 Job 辅助：跨轮计划 + 确认点（HITL）
 * 类型定义见 `@/lib/skills/types`。
 */
import type {
  AgentJob,
  AgentJobStatus,
  AgentJobStep,
  AgentJobStepStatus,
  SkillPendingAction,
} from '@/lib/skills/types';

export type {
  AgentJob,
  AgentJobStatus,
  AgentJobStep,
  AgentJobStepStatus,
};

export function newJobId(): string {
  return `job_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`;
}

export function touchJob(job: AgentJob): AgentJob {
  return { ...job, updatedAt: new Date().toISOString() };
}

/** 将 job.pending 同步到上下文顶层，供确认条使用 */
export function syncPendingFromJob<
  T extends { pending?: SkillPendingAction | null; job?: AgentJob | null },
>(ctx: T): T {
  if (ctx.job?.pending) {
    return { ...ctx, pending: ctx.job.pending };
  }
  if (ctx.job && ctx.job.status !== 'awaiting_confirm') {
    return { ...ctx, pending: ctx.pending ?? null };
  }
  return ctx;
}

export function clearJob<
  T extends { pending?: SkillPendingAction | null; job?: AgentJob | null },
>(ctx: T, status: 'cancelled' | 'completed' | 'failed' = 'cancelled'): T {
  if (!ctx.job) {
    return { ...ctx, pending: null, job: null };
  }
  return {
    ...ctx,
    pending: null,
    job: touchJob({
      ...ctx.job,
      status,
      pending: null,
    }),
  };
}

export function formatJobProgress(job: AgentJob): string {
  const lines = job.steps.map((s, i) => {
    const mark =
      s.status === 'done'
        ? '✅'
        : s.status === 'failed'
          ? '❌'
          : s.status === 'awaiting_confirm'
            ? '⏸'
            : s.status === 'running'
              ? '▶️'
              : s.status === 'skipped'
                ? '⏭'
                : '⬜';
    const note = s.note ? ` — ${s.note}` : '';
    return `${i + 1}. ${mark} ${s.label}${note}`;
  });
  return [`**任务进度**（${job.status}）`, '', ...lines].join('\n');
}

export function parseAgentJob(raw: unknown): AgentJob | null {
  if (!raw || typeof raw !== 'object') return null;
  const o = raw as Record<string, unknown>;
  if (typeof o.id !== 'string' || typeof o.skillId !== 'string') return null;
  if (!Array.isArray(o.steps)) return null;
  const steps: AgentJobStep[] = [];
  for (const item of o.steps) {
    if (!item || typeof item !== 'object') continue;
    const s = item as Record<string, unknown>;
    if (typeof s.id !== 'string' || typeof s.toolId !== 'string') continue;
    steps.push({
      id: s.id,
      toolId: s.toolId,
      label: typeof s.label === 'string' ? s.label : s.toolId,
      status: (typeof s.status === 'string'
        ? s.status
        : 'pending') as AgentJobStepStatus,
      note: typeof s.note === 'string' ? s.note : undefined,
    });
  }
  let pending: SkillPendingAction | null = null;
  if (o.pending && typeof o.pending === 'object') {
    const p = o.pending as Record<string, unknown>;
    if (typeof p.action === 'string' && p.params && typeof p.params === 'object') {
      pending = {
        action: p.action,
        params: p.params as Record<string, unknown>,
        summary: typeof p.summary === 'string' ? p.summary : '',
      };
    }
  }
  const status = (
    typeof o.status === 'string' ? o.status : 'running'
  ) as AgentJobStatus;
  return {
    id: o.id,
    goal: typeof o.goal === 'string' ? o.goal : '',
    skillId: o.skillId,
    status,
    steps,
    cursor: Number.isFinite(Number(o.cursor))
      ? Math.max(0, Math.floor(Number(o.cursor)))
      : 0,
    pollSpentMs: Number.isFinite(Number(o.pollSpentMs))
      ? Math.max(0, Math.floor(Number(o.pollSpentMs)))
      : 0,
    autoResumeCount: Number.isFinite(Number(o.autoResumeCount))
      ? Math.max(0, Math.floor(Number(o.autoResumeCount)))
      : 0,
    pending,
    createdAt:
      typeof o.createdAt === 'string' ? o.createdAt : new Date().toISOString(),
    updatedAt:
      typeof o.updatedAt === 'string' ? o.updatedAt : new Date().toISOString(),
  };
}
