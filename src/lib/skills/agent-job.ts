/**
 * Agent 长任务 Job 辅助：跨轮计划 + 确认点（HITL）
 * 类型定义见 `@/lib/skills/types`。
 */
import type {
  AgentJob,
  AgentJobStatus,
  AgentJobStep,
  AgentJobStepStatus,
  SkillInputField,
  SkillPendingAction,
  SkillUploadSlot,
  SkillUserChoice,
  SkillUserRequest,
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
            : s.status === 'awaiting_confirm' || s.status === 'awaiting_input'
            ? '⏸'
            : s.status === 'running'
              ? '▶️'
              : s.status === 'skipped'
                ? '⏭'
                : '⬜';
    const note = s.note ? ` — ${s.note}` : '';
    return `${i + 1}. ${mark} ${s.label}${note}`;
  });
  const waitingKind = job.inputRequest?.kind;
  const statusText =
    job.status === 'awaiting_input'
      ? waitingKind === 'choose'
        ? '暂停，等待选择'
        : waitingKind === 'upload'
          ? '暂停，等待上传'
          : '暂停，等待补参'
      : job.status === 'awaiting_confirm'
        ? '待确认'
        : job.status;
  return [`**任务进度**（${statusText}）`, '', ...lines].join('\n');
}

function parseInputRequest(raw: unknown): AgentJob['inputRequest'] {
  if (!raw || typeof raw !== 'object') return null;
  const o = raw as Record<string, unknown>;
  const kind: SkillUserRequest['kind'] =
    o.kind === 'choose'
      ? 'choose'
      : o.kind === 'upload'
        ? 'upload'
        : 'fill';

  const fields: SkillInputField[] = [];
  if (Array.isArray(o.fields)) {
    for (const item of o.fields) {
      if (!item || typeof item !== 'object') continue;
      const field = item as Record<string, unknown>;
      if (typeof field.key !== 'string' || !field.key.trim()) continue;
      fields.push({
        key: field.key.trim(),
        label:
          typeof field.label === 'string' && field.label.trim()
            ? field.label.trim()
            : field.key.trim(),
        description:
          typeof field.description === 'string' ? field.description : '',
      });
    }
  }

  const choices: SkillUserChoice[] = [];
  if (Array.isArray(o.choices)) {
    for (const item of o.choices) {
      if (!item || typeof item !== 'object') continue;
      const c = item as Record<string, unknown>;
      if (typeof c.id !== 'string' || !c.id.trim()) continue;
      if (typeof c.label !== 'string' || !c.label.trim()) continue;
      const values =
        c.values && typeof c.values === 'object' && !Array.isArray(c.values)
          ? Object.fromEntries(
              Object.entries(c.values as Record<string, unknown>)
                .filter(([, v]) => typeof v === 'string')
                .map(([k, v]) => [k, String(v)])
            )
          : undefined;
      choices.push({
        id: c.id.trim(),
        label: c.label.trim(),
        description:
          typeof c.description === 'string' ? c.description : undefined,
        toolId: typeof c.toolId === 'string' ? c.toolId : undefined,
        values,
      });
    }
  }

  if (kind === 'choose') {
    if (!choices.length) return null;
    return {
      kind: 'choose',
      title:
        typeof o.title === 'string' && o.title.trim()
          ? o.title.trim()
          : '请选择执行方案',
      description:
        typeof o.description === 'string' ? o.description : undefined,
      toolId: typeof o.toolId === 'string' ? o.toolId : undefined,
      toolLabel: typeof o.toolLabel === 'string' ? o.toolLabel : undefined,
      choices,
    };
  }

  if (kind === 'upload') {
    const slots: SkillUploadSlot[] = [];
    if (Array.isArray(o.slots)) {
      for (const item of o.slots) {
        if (!item || typeof item !== 'object') continue;
        const slot = item as Record<string, unknown>;
        if (typeof slot.id !== 'string' || !slot.id.trim()) continue;
        if (typeof slot.label !== 'string' || !slot.label.trim()) continue;
        const keys = Array.isArray(slot.keys)
          ? slot.keys
              .map((key) => String(key ?? '').trim())
              .filter(Boolean)
          : [];
        if (!keys.length) continue;
        slots.push({
          id: slot.id.trim(),
          label: slot.label.trim(),
          description:
            typeof slot.description === 'string'
              ? slot.description
              : undefined,
          keys,
          accept: typeof slot.accept === 'string' ? slot.accept : undefined,
          required: slot.required !== false,
        });
      }
    }
    if (!fields.length && !slots.length) return null;
    const maxFiles =
      typeof o.maxFiles === 'number' && o.maxFiles > 0
        ? Math.min(8, Math.floor(o.maxFiles))
        : Math.max(1, slots.length || 1);
    return {
      kind: 'upload',
      title:
        typeof o.title === 'string' && o.title.trim()
          ? o.title.trim()
          : '请上传文件后继续',
      description:
        typeof o.description === 'string' ? o.description : undefined,
      toolId: typeof o.toolId === 'string' ? o.toolId : undefined,
      toolLabel: typeof o.toolLabel === 'string' ? o.toolLabel : undefined,
      fields: fields.length
        ? fields
        : slots.map((slot) => ({
            key: slot.keys[0] || slot.id,
            label: slot.label,
            description: slot.description || '',
          })),
      slots: slots.length ? slots : undefined,
      accept: typeof o.accept === 'string' ? o.accept : undefined,
      maxFiles,
    };
  }

  if (!fields.length) return null;
  return {
    kind: 'fill',
    title:
      typeof o.title === 'string' && o.title.trim()
        ? o.title.trim()
        : '补齐参数后继续',
    description:
      typeof o.description === 'string' ? o.description : undefined,
    toolId: typeof o.toolId === 'string' ? o.toolId : undefined,
    toolLabel:
      typeof o.toolLabel === 'string'
        ? o.toolLabel
        : typeof o.toolId === 'string'
          ? o.toolId
          : undefined,
    fields,
  };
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
    inputRequest: parseInputRequest(o.inputRequest),
    createdAt:
      typeof o.createdAt === 'string' ? o.createdAt : new Date().toISOString(),
    updatedAt:
      typeof o.updatedAt === 'string' ? o.updatedAt : new Date().toISOString(),
  };
}
