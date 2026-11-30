/**
 * 下载中心 askForTask 遇 100001（同条件 30 分钟限流）时，复用已有任务。
 * 行为对齐 WorkBuddy lakala_statement.py 已验证逻辑。
 */
import {
  executeViaPlatformDebug,
  extractBizPayload,
} from '@/lib/skills/execute-via-debug';
import type { SkillToolDefinition } from '@/lib/skills/skill-definition';
import type {
  SkillContext,
  SkillCredentialBinding,
  SkillToolResult,
} from '@/lib/skills/types';
import { applyCaptureToContext } from '@/lib/skills/build-tool-params';
import { resolveSkillExecutionCredentials } from '@/lib/credentials/resolve-credentials';
import { resolveCredentialParamValue } from '@/lib/credentials/field-schema';

function yyyyMMddToday(): string {
  const d = new Date();
  const p = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}${p(d.getMonth() + 1)}${p(d.getDate())}`;
}

function asStr(v: unknown): string {
  if (v === undefined || v === null) return '';
  if (Array.isArray(v)) return v.map((x) => String(x).trim()).filter(Boolean).join(',');
  return String(v).trim();
}

export function isNbillAskRateLimited(result: {
  code?: string;
  msg?: string;
  error?: string;
}): boolean {
  const text = `${result.code || ''} ${result.msg || ''} ${result.error || ''}`;
  // 网关多用 100001，但「未找到模板」等不是 30 分钟限流，勿误触发复用/勿再次申请
  if (/未找到模板|模板信息/.test(text)) return false;
  if (/三十分钟内不能下载两次|30\s*分钟内不能下载|不能下载两次/.test(text)) {
    return true;
  }
  return (
    /100001/.test(text) &&
    /三十分钟|不能下载两次|重复申请|重复下载/.test(text)
  );
}

/** 该商户/环境未配置该 taskType 的下载中心模板 */
export function isNbillAskTemplateMissing(result: {
  code?: string;
  msg?: string;
  error?: string;
}): boolean {
  const text = `${result.code || ''} ${result.msg || ''} ${result.error || ''}`;
  return /未找到模板|模板信息/.test(text);
}

export function isNbillAskForTaskTool(tool: SkillToolDefinition): boolean {
  return (
    tool.id === 'nbill_ask_for_task' ||
    /askForTask/i.test(tool.api_path || '') ||
    /ask_for_task/i.test(tool.api_id)
  );
}

type TaskRow = Record<string, unknown>;

function pickList(resp: Record<string, unknown> | null | undefined): TaskRow[] {
  if (!resp) return [];
  const list = resp.list;
  if (Array.isArray(list)) return list as TaskRow[];
  if (Array.isArray(resp.data)) return resp.data as TaskRow[];
  return [];
}

/**
 * ask 被限流后：按 taskType + 账单起止日匹配最近任务并写入 context.taskId。
 * 也可用于「申请成功但未带回 taskId」时的回收。
 */
export async function tryReuseNbillAskTask(options: {
  askTool: SkillToolDefinition;
  askParams: Record<string, unknown>;
  context: SkillContext;
  credentials?: SkillCredentialBinding | null;
}): Promise<{ result: SkillToolResult; context: SkillContext } | null> {
  const { askTool, askParams, credentials } = options;
  let context = options.context;

  const taskType = asStr(askParams.taskType || context.taskType) || 'TRAN_DETAIL';
  const startDate = asStr(askParams.startDate || context.startDate);
  const endDate = asStr(askParams.endDate || context.endDate);
  let userId = asStr(
    askParams.userId || (context as Record<string, unknown>).userId
  );
  let merIds = asStr(
    askParams.merIds || (context as Record<string, unknown>).merIds
  );
  let orgNos = asStr(
    askParams.orgNos || (context as Record<string, unknown>).orgNos
  );

  if ((!userId || !merIds) && credentials) {
    const cred = await resolveSkillExecutionCredentials({
      ownerUserId: credentials.ownerUserId || 'platform',
      profileId: credentials.profileId ?? null,
    });
    if (cred.credentials) {
      if (!userId) {
        userId =
          asStr(
            resolveCredentialParamValue('userId', cred.credentials.paramMap)
          ) || asStr(cred.credentials.merchant_no);
      }
      if (!merIds) {
        merIds =
          asStr(
            resolveCredentialParamValue('merIds', cred.credentials.paramMap)
          ) || asStr(cred.credentials.merchant_no);
      }
      if (!orgNos) {
        orgNos = asStr(
          resolveCredentialParamValue('orgNos', cred.credentials.paramMap)
        );
      }
    }
  }

  if (!userId || !startDate || !endDate) return null;

  const queryBody: Record<string, unknown> = {
    userId,
    systemCode: asStr(askParams.systemCode) || 'nbill',
    taskType,
    // dateFrom/dateTo：任务创建日维度；账单日起 ~ 今天
    dateFrom: startDate,
    dateTo: yyyyMMddToday(),
    page: '1',
    size: '20',
  };
  if (merIds) queryBody.merIds = merIds;
  // 与申请一致：有商户号则不传机构号
  if (orgNos && !merIds) queryBody.orgNos = orgNos;

  const res = await executeViaPlatformDebug({
    apiId: 'nbill_query_task_list',
    apiPath: '/api/v2/nbill/queryTaskList',
    bodyParams: queryBody,
    profileId: credentials?.profileId ?? null,
    ownerUserId: credentials?.ownerUserId,
    gatewayEnv: credentials?.gatewayEnv ?? null,
  });
  const biz = extractBizPayload(res.data);
  const ok = Boolean(
    res.success && (biz.code === '000000' || biz.code === '0000')
  );
  if (!ok) return null;

  const items = pickList(biz.resp_data);
  const cand = items.filter(
    (t) =>
      asStr(t.taskType) === taskType &&
      asStr(t.startDate) === startDate &&
      asStr(t.endDate) === endDate &&
      asStr(t.taskId)
  );
  if (!cand.length) return null;

  cand.sort((a, b) =>
    asStr(b.createTm).localeCompare(asStr(a.createTm))
  );
  const task = cand[0]!;
  const taskId = asStr(task.taskId);

  context = applyCaptureToContext(context, askTool.capture, {
    ...task,
    taskId,
    taskType,
    startDate,
    endDate,
    merIds: merIds || task.merIds,
    orgNos: orgNos || task.orgNos,
  });

  const summary = {
    taskId,
    status: task.status,
    message: `已回收任务 Id（${asStr(task.status) || '—'}）`,
    startDate,
    endDate,
    taskType,
    filePath: task.filePath,
    fileName: task.fileName,
  };

  return {
    context,
    result: {
      tool: askTool.id,
      apiId: askTool.api_id,
      ok: true,
      code: '000000',
      msg: '复用已有任务',
      summary,
    },
  };
}
