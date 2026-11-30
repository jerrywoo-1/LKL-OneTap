/**
 * 商户账单拉取：代码工作流（不交给模型排工具顺序）。
 * 步骤固定为 申请 → 查询 → OSS → 加载校验。
 * 单次对话请求只轮询一个时间片，未完成则由前端自动续跑。
 */
import {
  inferFilePipelineTools,
  inferReconDeliveryPipeline,
  preflightCheckForReconciliation,
} from '@/lib/skills/orchestration-plan';
import {
  isNbillAskForTaskTool,
  isNbillAskRateLimited,
  isNbillAskTemplateMissing,
} from '@/lib/skills/recon-ask-reuse';
import { classifyTaskStatus } from '@/lib/skills/skill-task-status';
import { registerStepOutcomePolicy } from '@/lib/skills/step-outcome';
import type { SkillDefinition } from '@/lib/skills/skill-definition';
import type { ReconRouteIntent } from '@/lib/skills/skill-turn-intent';

export const RECON_WORKFLOW_SKILL_ID = 'recon-download-center';

/** 下载中心产品组：共用申请→查询→OSS→加载工作流 */
export const DOWNLOAD_CENTER_PRODUCT_SKILL_IDS = [
  'recon-download-center',
  'lakala-settle',
  'lakala-split',
] as const;

export type DownloadCenterProductSkillId =
  (typeof DOWNLOAD_CENTER_PRODUCT_SKILL_IDS)[number];

/** 单次 HTTP 请求内的查询时间片，避免一次请求睡满 3 分钟后停住 */
export const RECON_TURN_SLICE_MS = 22_000;

/** 自动续跑上限；用尽后保留 running，等用户点「继续」（会重置时长） */
export const RECON_AUTO_RESUME_MAX = 8;

export function isReconWorkflowSkill(skillId: string | null | undefined): boolean {
  if (!skillId) return false;
  return (DOWNLOAD_CENTER_PRODUCT_SKILL_IDS as readonly string[]).includes(
    skillId
  );
}

/** 产品组缺省 taskType（用户未指明明细/汇总时） */
export function defaultTaskTypeForDownloadCenterSkill(
  skillId: string | null | undefined
): string {
  if (skillId === 'lakala-settle') return 'STL_DETAIL';
  if (skillId === 'lakala-split') return 'SEP_TRAN_DETAIL';
  return 'TRAN_DETAIL';
}

/** 本轮还能轮询多久。spent 达到总上限时返回 0。 */
export function reconPollSliceMs(params: {
  spentMs: number;
  maxDurationMs: number;
  turnSliceMs?: number;
}): number {
  const remain = Math.max(0, params.maxDurationMs - Math.max(0, params.spentMs));
  const slice = params.turnSliceMs ?? RECON_TURN_SLICE_MS;
  return Math.min(remain, Math.max(0, slice));
}

export function canAutoResumeReconJob(
  job: {
    status?: string;
    pollSpentMs?: number;
    autoResumeCount?: number;
  },
  maxDurationMs: number
): boolean {
  if (job.status !== 'running') return false;
  if ((job.pollSpentMs || 0) >= maxDurationMs) return false;
  if ((job.autoResumeCount || 0) >= RECON_AUTO_RESUME_MAX) return false;
  return true;
}

export function buildCodedReconTools(params: {
  def: SkillDefinition;
  message: string;
  context: Record<string, unknown> | null;
  routeIntent: ReconRouteIntent;
}): {
  tools: SkillDefinition['tools'];
  notes: string[];
  error?: string;
} {
  const seeded = inferReconDeliveryPipeline(
    params.def,
    params.message,
    params.routeIntent === 'GENERATE' ? null : params.context
  );
  const checked = preflightCheckForReconciliation({
    tools: seeded,
    message: params.message,
    def: params.def,
    context: params.context,
    routeIntent: params.routeIntent,
  });
  return {
    tools: checked.tools,
    notes: ['账单工作流：代码编排，不使用模型规划', ...checked.notes],
    error: checked.error,
  };
}

/**
 * 申请失败后的恢复方式。确认分支和执行循环共用，避免「继续」再打一次 askForTask。
 * - switch_query：100001，改查已有任务
 * - terminal：缺模板或网关 OP90001，再申请不会成功
 * - retry：其它失败，允许从失败步重试
 */
export type ReconAskFailureKind = 'switch_query' | 'terminal' | 'retry';

export function classifyReconAskFailure(result: {
  code?: string;
  msg?: string;
  error?: string;
}): ReconAskFailureKind {
  if (isNbillAskTemplateMissing(result)) return 'terminal';
  if (isNbillAskRateLimited(result)) return 'switch_query';
  const text = `${result.code || ''} ${result.msg || ''} ${result.error || ''}`;
  if (/OP90001/i.test(text)) return 'terminal';
  return 'retry';
}

const ASK_TERMINAL_MESSAGE =
  '这一步再点「继续」会重复同一次申请，无法恢复。请核对账单类型、凭证和环境后重新描述，或点「重新开始」。';

registerStepOutcomePolicy(RECON_WORKFLOW_SKILL_ID, ({ definition, tool, result, context }) => {
  if (isNbillAskForTaskTool(tool)) {
    const kind = classifyReconAskFailure(result);
    if (kind === 'switch_query') {
      const toolIds = reconQueryPipeline(definition).map((item) => item.id);
      if (!toolIds.length) {
        return {
          kind: 'terminal',
          reason: 'switch_unavailable',
          message: '同条件限流，且没有可改走的查询步骤。请稍后点「重新开始」。',
        };
      }
      return {
        kind: 'switch_path',
        reason: '100001',
        message: '同条件 30 分钟限流（100001）。已改为查询已有任务，不再重复申请。',
        toolIds,
      };
    }
    if (kind === 'terminal') {
      return {
        kind: 'terminal',
        reason: 'ask_terminal',
        message: ASK_TERMINAL_MESSAGE,
      };
    }
    return null;
  }

  if ((tool.capture || []).includes('filePath')) {
    const bag = context || {};
    if (typeof bag.filePath === 'string' && bag.filePath.trim()) return null;
    const text = `${result.error || ''} ${result.msg || ''} ${
      typeof result.summary?.message === 'string' ? result.summary.message : ''
    }`;
    if (/未查到任务|列表为空|查不到|未找到任务|仍在入库|自动轮询/.test(text)) {
      return { kind: 'wait', reason: 'empty_list' };
    }
    if (result.ok) {
      const statusKind = classifyTaskStatus(result.summary?.status);
      if (statusKind === 'fail') {
        return {
          kind: 'terminal',
          reason: 'task_failed',
          message: '对账任务失败，无法继续拉取文件。请核对条件后重新开始。',
        };
      }
      if (statusKind === 'progress' || statusKind === 'unknown') {
        return { kind: 'wait', reason: 'in_progress' };
      }
    }
  }
  return null;
});

/** 限流后应改走的只读管线（查询 → OSS → 加载） */
export function reconQueryPipeline(def: SkillDefinition): SkillDefinition['tools'] {
  return inferFilePipelineTools(def).filter(
    (t) => !/askForTask|ask_for_task/i.test(`${t.id} ${t.api_path || ''}`)
  );
}
