/**
 * Skill 单工具执行（组装 Skill / AgentLoop 共用）
 */
import {
  applyCaptureToContext,
  buildParamsFromToolDef,
  normalizeNbillTaskType,
} from '@/lib/skills/build-tool-params';
import { executeFileLoaderTool } from '@/lib/skills/execute-file-loader';
import {
  executeSpreadsheetHtmlReportTool,
  isSpreadsheetHtmlReportTool,
} from '@/lib/skills/artifact/execute-spreadsheet-html-report';
import {
  executeSpreadsheetQaTool,
  isSpreadsheetQaTool,
} from '@/lib/skills/artifact/execute-spreadsheet-qa';
import {
  executeSpreadsheetCompareReportTool,
  isSpreadsheetCompareReportTool,
} from '@/lib/skills/artifact/execute-spreadsheet-compare-report';
import {
  executeLinkReaderTool,
  isLinkReaderTool,
} from '@/lib/skills/artifact/execute-link-reader';
import {
  executeViaPlatformDebug,
  extractBizPayload,
  looksLikeNbillTaskId,
} from '@/lib/skills/execute-via-debug';
import { normalizeSummaryUrls } from '@/lib/skills/normalize-checkout-url';
import {
  isNbillAskForTaskTool,
  isNbillAskRateLimited,
  isNbillAskTemplateMissing,
  tryReuseNbillAskTask,
} from '@/lib/skills/recon-ask-reuse';
import { nbillTaskIdsMatch } from '@/lib/lakala-json';
import { recordSkillInvocation } from '@/lib/skills/skill-invocation-log';
import type { SkillToolDefinition } from '@/lib/skills/skill-definition';
import { assertLakalaHttpToolAllowed } from '@/lib/skills/skill-connector-gate';
import { getSkillDefinition } from '@/lib/skills/skill-definition-store';
import type {
  SkillContext,
  SkillCredentialBinding,
  SkillToolResult,
} from '@/lib/skills/types';
import { resolveSkillExecutionCredentials } from '@/lib/credentials/resolve-credentials';
import { resolveCredentialParamValue } from '@/lib/credentials/field-schema';

function nbillRowsFromResponse(data: unknown): Record<string, unknown>[] {
  if (!data || typeof data !== 'object') return [];
  const root = data as Record<string, unknown>;
  const resp = (root.respData ?? root.resp_data) as
    | Record<string, unknown>
    | undefined;
  const list = resp && Array.isArray(resp.list) ? resp.list : [];
  return list.filter(
    (row): row is Record<string, unknown> =>
      Boolean(row) && typeof row === 'object'
  );
}

function yyyyMMddDaysAgoLocal(days: number): string {
  const d = new Date();
  d.setDate(d.getDate() - days);
  const p = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}${p(d.getMonth() + 1)}${p(d.getDate())}`;
}

export async function executeSkillTool(params: {
  skillId: string;
  tool: SkillToolDefinition;
  context: SkillContext;
  maxAmountFen: number;
  overrides?: Record<string, unknown>;
  credentials?: SkillCredentialBinding | null;
}): Promise<{ result: SkillToolResult; context: SkillContext }> {
  const { skillId, tool, maxAmountFen, overrides, credentials } = params;

  if (tool.executor === 'file_loader') {
    return executeFileLoaderTool({
      skillId,
      tool,
      context: params.context,
    });
  }

  // 产物型 Skill：表格 → HTML 报告（非平台通用执行器、非对账编排）
  if (isSpreadsheetHtmlReportTool(tool)) {
    return executeSpreadsheetHtmlReportTool({
      skillId,
      tool,
      context: params.context,
    });
  }
  if (isSpreadsheetQaTool(tool)) {
    return executeSpreadsheetQaTool({
      skillId,
      tool,
      context: params.context,
    });
  }
  if (isSpreadsheetCompareReportTool(tool)) {
    return executeSpreadsheetCompareReportTool({
      skillId,
      tool,
      context: params.context,
    });
  }
  if (isLinkReaderTool(tool)) {
    return executeLinkReaderTool({
      skillId,
      tool,
      context: params.context,
      overrides,
    });
  }

  let context = params.context;
  const credOpts = {
    profileId: credentials?.profileId ?? null,
    ownerUserId: credentials?.ownerUserId,
    gatewayEnv: credentials?.gatewayEnv ?? null,
  };

  // platform_debug = lakala-open HTTP 适配：须声明连接器且用户侧就绪
  {
    const def = await getSkillDefinition(skillId);
    const lakalaGate = await assertLakalaHttpToolAllowed({
      skillId,
      def,
      tool,
      ownerUserId: credentials?.ownerUserId,
    });
    if (!lakalaGate.ok) {
      return {
        result: {
          tool: tool.id,
          apiId: tool.api_id,
          ok: false,
          error: lakalaGate.error || '拉卡拉开放平台连接器未就绪',
        },
        context,
      };
    }
  }

  const built = await buildParamsFromToolDef({
    tool,
    context,
    overrides,
    maxAmountFen,
    ...credOpts,
  });
  if (built.error) {
    return {
      result: {
        tool: tool.id,
        apiId: tool.api_id,
        ok: false,
        error: built.error,
      },
      context,
    };
  }

  // 组参后再强制规范 taskType，避免会话里残留 TRANSUMDATE 等无下划线枚举
  if (built.params.taskType != null) {
    const nt = normalizeNbillTaskType(built.params.taskType);
    if (nt) built.params.taskType = nt;
  }
  if (context.taskType) {
    const nt = normalizeNbillTaskType(context.taskType);
    if (nt && nt !== context.taskType) {
      context = { ...context, taskType: nt };
    }
  }

  const contextScalars: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(context as Record<string, unknown>)) {
    if (value == null || value === '' || typeof value === 'object') continue;
    if (
      key === 'filePreview' ||
      key === 'sheetAnalysisMarkdown' ||
      key === 'linkContent'
    ) {
      continue;
    }
    contextScalars[key] = value;
  }
  const res = await executeViaPlatformDebug({
    apiId: tool.api_id,
    apiPath: tool.api_path,
    bodyParams: { ...contextScalars, ...built.params },
    ...credOpts,
  });
  const preferTaskId =
    built.params.taskId != null
      ? String(built.params.taskId)
      : context.taskId != null
        ? String(context.taskId)
        : null;
  let biz = extractBizPayload(res.data, { preferTaskId });
  let ok = Boolean(
    res.success && (biz.code === '000000' || biz.code === '0000')
  );
  void recordSkillInvocation({
    skillId,
    toolName: tool.id,
    apiId: tool.api_id,
    ok,
    code: biz.code,
  });

  const summaryKeys = tool.capture?.length
    ? tool.capture
    : Object.keys(biz.resp_data || {}).slice(0, 12);
  const preferSummaryKeys = [
    'taskId',
    'status',
    'message',
    'filePath',
    'fileName',
    'fileUrl',
    'downloadUrl',
    'startDate',
    'endDate',
    'taskType',
  ];
  const keysForSummary = tool.capture?.length
    ? summaryKeys
    : [
        ...preferSummaryKeys.filter((k) => biz.resp_data?.[k] !== undefined),
        ...summaryKeys.filter((k) => !preferSummaryKeys.includes(k)),
      ].slice(0, 12);

  const summary = biz.resp_data
    ? normalizeSummaryUrls(
        Object.fromEntries(
          keysForSummary
            .filter(
              (k) =>
                biz.resp_data![k] !== undefined && biz.resp_data![k] !== null
            )
            .map((k) => [k, biz.resp_data![k]])
        )
      )
    : undefined;

  // 空 list：附带实际查询条件，便于核对 userId / 环境 / taskId
  if (
    summary &&
    typeof summary.message === 'string' &&
    /未查到任务|列表为空|未找到任务/.test(summary.message)
  ) {
    const filters = [
      'taskId',
      'userId',
      'taskType',
      'merIds',
      'orgNos',
      'systemCode',
      'dateFrom',
      'dateTo',
    ]
      .filter((k) => built.params[k] != null && built.params[k] !== '')
      .map((k) => `\`${k}=${JSON.stringify(built.params[k])}\``)
      .join('，');
    if (filters) {
      summary.queryFilters = filters;
    }
  }

  const emptyListBlocked =
    Boolean(summary?.message) &&
    /未查到任务|列表为空|未找到任务/.test(String(summary?.message));

  let result: SkillToolResult = {
    tool: tool.id,
    apiId: tool.api_id,
    ok: ok && !emptyListBlocked,
    code: biz.code,
    msg: biz.msg || res.error,
    summary,
    error: ok
      ? emptyListBlocked
        ? [
            String(summary?.message || '未查到任务记录'),
            summary?.queryFilters
              ? `查询条件：${String(summary.queryFilters)}`
              : '',
            '请核对：下载中心 userId 应为商户号（勿填平台登录名）、环境(test/prod)是否匹配；旧任务可用「重新开始」按正确 userId 再申请。',
          ]
            .filter(Boolean)
            .join('\n')
        : undefined
      : res.error || biz.msg || '调用失败',
    missingFields: res.missingFields,
  };

  // 查询空列表：多组 userId / 去掉 taskType / 放宽创建日 再查（对齐 WorkBuddy 排查）
  const isNbillQueryTool =
    /queryTaskList/i.test(tool.api_path || '') ||
    /query_task_list/i.test(tool.id);
  if (!result.ok && emptyListBlocked && isNbillQueryTool && credentials) {
    const keepId =
      looksLikeNbillTaskId(built.params.taskId) ||
      looksLikeNbillTaskId(context.taskId);
    const idDate = String(keepId || '').match(/^(\d{8})/)?.[1] || '';
    const todayPad = (n: number) => String(n).padStart(2, '0');
    const now = new Date();
    const todayStr = `${now.getFullYear()}${todayPad(now.getMonth() + 1)}${todayPad(now.getDate())}`;
    const freshlyCreated = Boolean(
      idDate && idDate >= yyyyMMddDaysAgoLocal(2) && idDate <= todayStr
    );

    // 申请响应里的 taskId 若曾被 JSON 数字截断，按 Id 精查会永远空。
    // 先按创建日拉列表，用 Number 精度把截断值对回真实任务。
    if (keepId) {
      const widened = await executeViaPlatformDebug({
        apiId: tool.api_id,
        apiPath: tool.api_path,
        bodyParams: {
          userId: built.params.userId,
          systemCode: built.params.systemCode || 'nbill',
          dateFrom: idDate || undefined,
          dateTo: todayStr,
          page: '1',
          size: '50',
        },
        ...credOpts,
      });
      const widenedBiz = extractBizPayload(widened.data);
      const rows = nbillRowsFromResponse(widened.data);
      const start = String(context.startDate || '');
      const end = String(context.endDate || '');
      const hits = rows.filter((row) =>
        nbillTaskIdsMatch(keepId, row.taskId ?? row.task_id)
      );
      const periodHits = hits.filter(
        (row) =>
          (!start || String(row.startDate || '') === start) &&
          (!end || String(row.endDate || '') === end)
      );
      const pool = periodHits.length ? periodHits : hits;
      const row =
        pool.find((item) => item.filePath || item.file_path) || pool[0];
      if (
        widened.success &&
        (widenedBiz.code === '000000' || widenedBiz.code === '0000') &&
        row
      ) {
        const retrySummary = normalizeSummaryUrls(
          Object.fromEntries(
            [
              'taskId',
              'status',
              'message',
              'filePath',
              'fileName',
              'taskType',
              'startDate',
              'endDate',
            ]
              .filter((k) => row[k] != null)
              .map((k) => [k, row[k]])
          )
        );
        result = {
          tool: tool.id,
          apiId: tool.api_id,
          ok: true,
          code: widenedBiz.code,
          msg: widenedBiz.msg,
          summary: {
            ...retrySummary,
            queryFilters: `taskId 精度对齐 ${keepId} → ${String(row.taskId || '')}`,
          },
        };
        if (tool.capture?.length) {
          context = applyCaptureToContext(context, tool.capture, row);
        }
      }
    }

    // 刚申请的 taskId：只轻量再试（去 merIds），保留 Id 交给 AgentLoop 轮询，避免同轮打爆网关
    if (!result.ok && freshlyCreated && keepId) {
      const lean: Record<string, unknown> = {
        ...built.params,
        taskId: keepId,
        dateFrom: idDate,
        dateTo: todayStr,
        size: '50',
      };
      delete lean.taskType;
      delete lean.merIds;
      delete lean.orgNos;
      delete lean.mer_ids;
      delete lean.org_nos;
      const leanRes = await executeViaPlatformDebug({
        apiId: tool.api_id,
        apiPath: tool.api_path,
        bodyParams: lean,
        ...credOpts,
      });
      const leanBiz = extractBizPayload(leanRes.data, { preferTaskId: keepId });
      const leanOk = Boolean(
        leanRes.success &&
          (leanBiz.code === '000000' || leanBiz.code === '0000')
      );
      const leanMsg = String(leanBiz.resp_data?.message || '');
      const leanEmpty =
        /未查到任务记录|返回列表为空|列表为空|列表中未找到任务 Id/.test(leanMsg);
      if (leanOk && leanBiz.resp_data && !leanEmpty && leanBiz.resp_data.taskId) {
        const retrySummary = normalizeSummaryUrls(
          Object.fromEntries(
            [
              'taskId',
              'status',
              'message',
              'filePath',
              'fileName',
              'taskType',
              'startDate',
              'endDate',
            ]
              .filter((k) => leanBiz.resp_data![k] != null)
              .map((k) => [k, leanBiz.resp_data![k]])
          )
        );
        result = {
          tool: tool.id,
          apiId: tool.api_id,
          ok: true,
          code: leanBiz.code,
          msg: leanBiz.msg,
          summary: {
            ...retrySummary,
            queryFilters: `lean taskId merIds=(omit) dateFrom=${idDate}`,
          },
        };
        if (tool.capture?.length) {
          context = applyCaptureToContext(
            context,
            tool.capture,
            leanBiz.resp_data
          );
        }
      } else {
        result = {
          ...result,
          error: [
            String(result.error || result.summary?.message || '未查到任务记录'),
            '',
            '任务可能仍在入库/生成中，将自动轮询查询；请稍候。',
          ].join('\n'),
        };
        if (!looksLikeNbillTaskId(context.taskId)) {
          context = { ...context, taskId: keepId };
        }
      }
    } else if (!result.ok) {
    const cred = await resolveSkillExecutionCredentials({
      ownerUserId: credentials.ownerUserId || 'platform',
      profileId: credentials.profileId ?? null,
    });
    const merchantNo = cred.credentials?.merchant_no?.trim() || '';
    const rawUid = cred.credentials
      ? String(
          resolveCredentialParamValue('userId', cred.credentials.paramMap) || ''
        ).trim()
      : '';
    const curUid = String(built.params.userId || '').trim();
    const userIds = [...new Set([curUid, merchantNo, rawUid].filter(Boolean))];

    const today = new Date();
    const p = (n: number) => String(n).padStart(2, '0');
    const to = `${today.getFullYear()}${p(today.getMonth() + 1)}${p(today.getDate())}`;
    const fromD = new Date(today);
    fromD.setDate(fromD.getDate() - 30);
    const from = `${fromD.getFullYear()}${p(fromD.getMonth() + 1)}${p(fromD.getDate())}`;

    const retryBodies: Record<string, unknown>[] = [];
    for (const uid of userIds) {
      // 1) 去掉 taskType（有 taskId 时默认枚举最易滤空）
      const noType: Record<string, unknown> = { ...built.params, userId: uid };
      delete noType.taskType;
      retryBodies.push(noType);
      // 2) 显式试 TRAN_SUM_DATE / TRAN_DETAIL
      for (const tt of ['TRAN_SUM_DATE', 'TRAN_DETAIL'] as const) {
        retryBodies.push({ ...built.params, userId: uid, taskType: tt });
      }
      // 3) 放宽 31 天创建日 + 无 taskType
      retryBodies.push({
        ...noType,
        dateFrom: from,
        dateTo: to,
        size: '50',
      });
      // 4) 仅用 taskId 前缀日~今天
      const rowIdDate = String(built.params.taskId || '')
        .trim()
        .match(/^(\d{8})/)?.[1];
      if (rowIdDate) {
        retryBodies.push({
          ...noType,
          dateFrom: rowIdDate,
          dateTo: to,
          size: '50',
        });
      }
      // 5) 精查 taskId：去掉 merIds/orgNos（凭证商户号与下载中心过滤不一致时易空）
      if (built.params.taskId) {
        const lean: Record<string, unknown> = {
          ...noType,
          dateFrom: rowIdDate || from,
          dateTo: to,
          size: '50',
        };
        delete lean.merIds;
        delete lean.orgNos;
        delete lean.mer_ids;
        delete lean.org_nos;
        retryBodies.push(lean);
      }
    }

    // 去重（同参不重复打）
    const seenBody = new Set<string>();
    const uniqueBodies = retryBodies.filter((body) => {
      const key = JSON.stringify({
        userId: body.userId,
        taskType: body.taskType ?? null,
        dateFrom: body.dateFrom,
        dateTo: body.dateTo,
        taskId: body.taskId,
        merIds: body.merIds ?? null,
        orgNos: body.orgNos ?? null,
      });
      if (seenBody.has(key)) return false;
      seenBody.add(key);
      return true;
    });

    for (const body of uniqueBodies) {
      if (body.taskType != null) {
        const nt = normalizeNbillTaskType(body.taskType);
        if (nt) body.taskType = nt;
      }
      const retryRes = await executeViaPlatformDebug({
        apiId: tool.api_id,
        apiPath: tool.api_path,
        bodyParams: body,
        ...credOpts,
      });
      const preferTaskId =
        body.taskId != null
          ? String(body.taskId)
          : context.taskId != null
            ? String(context.taskId)
            : null;
      const retryBiz = extractBizPayload(retryRes.data, { preferTaskId });
      const retryOk = Boolean(
        retryRes.success &&
          (retryBiz.code === '000000' || retryBiz.code === '0000')
      );
      const retryMsg = String(retryBiz.resp_data?.message || '');
      const stillEmpty =
        /未查到任务记录|返回列表为空|列表为空/.test(retryMsg) ||
        (Boolean(preferTaskId) &&
          /列表中未找到任务 Id/.test(retryMsg));
      if (
        retryOk &&
        retryBiz.resp_data &&
        !stillEmpty &&
        retryBiz.resp_data.taskId
      ) {
        const retrySummary = normalizeSummaryUrls(
          Object.fromEntries(
            [
              'taskId',
              'status',
              'message',
              'filePath',
              'fileName',
              'taskType',
              'startDate',
              'endDate',
            ]
              .filter((k) => retryBiz.resp_data![k] != null)
              .map((k) => [k, retryBiz.resp_data![k]])
          )
        );
        result = {
          tool: tool.id,
          apiId: tool.api_id,
          ok: true,
          code: retryBiz.code,
          msg: retryBiz.msg,
          summary: {
            ...retrySummary,
            queryFilters: `retry userId=${JSON.stringify(body.userId)} taskType=${JSON.stringify(body.taskType ?? '(omit)')} merIds=${body.merIds == null ? '(omit)' : 'set'}`,
          },
        };
        if (tool.capture?.length) {
          context = applyCaptureToContext(
            context,
            tool.capture,
            retryBiz.resp_data
          );
        }
        break;
      }
    }

    if (!result.ok) {
      result = {
        ...result,
        error: [
          result.error,
          '',
          keepId
            ? '此 taskId 暂查不到。将保留任务 Id 继续轮询；若长期为空请核对 userId/环境，或重新申请。'
            : '请核对：下载中心 userId 应为商户号、环境(test/prod)是否匹配。',
        ]
          .filter(Boolean)
          .join('\n'),
      };
      // 仅清理「明显过期」的 taskId（创建日前缀早于 14 天）
      if (context.taskId && idDate && idDate < yyyyMMddDaysAgoLocal(14)) {
        const { taskId: _drop, ...rest } = context as SkillContext & {
          taskId?: string;
        };
        void _drop;
        context = rest as SkillContext;
      } else if (keepId && !looksLikeNbillTaskId(context.taskId)) {
        context = { ...context, taskId: keepId };
      }
    }
    } // end else !freshlyCreated
  }

  // 未找到模板：多数商户只配汇总或只配明细，自动改试另一常见类型一次
  if (
    !result.ok &&
    isNbillAskForTaskTool(tool) &&
    isNbillAskTemplateMissing(result)
  ) {
    const cur =
      normalizeNbillTaskType(built.params.taskType) ||
      normalizeNbillTaskType(context.taskType) ||
      'TRAN_DETAIL';
    const alt = cur === 'TRAN_SUM_DATE' ? 'TRAN_DETAIL' : 'TRAN_SUM_DATE';
    const retryBody = { ...built.params, taskType: alt };
    const retryRes = await executeViaPlatformDebug({
      apiId: tool.api_id,
      apiPath: tool.api_path,
      bodyParams: retryBody,
      ...credOpts,
    });
    const retryBiz = extractBizPayload(retryRes.data);
    const retryOk = Boolean(
      retryRes.success &&
        (retryBiz.code === '000000' || retryBiz.code === '0000')
    );
    if (retryOk) {
      built.params = retryBody;
      biz = retryBiz;
      ok = true;
      const retrySummary =
        normalizeSummaryUrls(
          Object.fromEntries(
            [
              'taskId',
              'status',
              'message',
              'filePath',
              'fileName',
              'taskType',
              'startDate',
              'endDate',
            ]
              .filter((k) => retryBiz.resp_data?.[k] != null)
              .map((k) => [k, retryBiz.resp_data![k]])
          )
        ) || {};
      result = {
        tool: tool.id,
        apiId: tool.api_id,
        ok: true,
        code: retryBiz.code,
        msg: retryBiz.msg,
        summary: {
          ...retrySummary,
          taskType: alt,
          switchedTaskTypeFrom: cur,
          message:
            String(retrySummary.message || retryBiz.msg || '') ||
            `已改用 ${alt} 申请（原 ${cur} 无模板）`,
        },
      };
      context = { ...context, taskType: alt };
    } else {
      result = {
        ...result,
        error: [
          result.error || result.msg || '该任务类型未找到模板信息',
          '',
          `已尝试 ${cur} 与 ${alt}，均无下载中心模板。请在商户下载中心确认已开通对应账单类型，或改口明确「交易汇总」/「交易明细」。`,
        ].join('\n'),
        code: result.code || retryBiz.code || '100001',
      };
    }
  }

  // 同条件 30 分钟限流：复用已有任务（对齐 WorkBuddy）
  if (
    !result.ok &&
    isNbillAskForTaskTool(tool) &&
    isNbillAskRateLimited(result)
  ) {
    const reused = await tryReuseNbillAskTask({
      askTool: tool,
      askParams: built.params,
      context,
      credentials,
    });
    if (reused) {
      void recordSkillInvocation({
        skillId,
        toolName: tool.id,
        apiId: tool.api_id,
        ok: true,
        code: 'REUSE_100001',
      });
      return reused;
    }
    // 100001 且无法复用：勿让上层再盲着重试申请，引导精查
    result = {
      ...result,
      error:
        (result.error || result.msg || '同条件 30 分钟内不可重复申请') +
        '。请改用查询任务列表精查已有任务，勿再次申请。',
      code: result.code || '100001',
    };
  }

  if (result.ok) {
    if (biz.resp_data) {
      context = applyCaptureToContext(context, tool.capture, biz.resp_data);
    }
    // askForTask：必须以「本次响应」的 taskId 为准，禁止沿用会话里旧 Id
    if (isNbillAskForTaskTool(tool)) {
      const bag = (biz.resp_data || {}) as Record<string, unknown>;
      const picked =
        looksLikeNbillTaskId(bag.taskId) ||
        looksLikeNbillTaskId(bag.data) ||
        looksLikeNbillTaskId(bag.id) ||
        looksLikeNbillTaskId(result.summary?.taskId) ||
        looksLikeNbillTaskId(result.summary?.data);
      const staleBefore = looksLikeNbillTaskId(context.taskId);
      if (picked) {
        context = { ...context, taskId: picked };
        result = {
          ...result,
          summary: {
            ...(result.summary || {}),
            taskId: picked,
            ...(staleBefore && staleBefore !== picked
              ? { replacedStaleTaskId: staleBefore }
              : {}),
          },
        };
      } else if (staleBefore) {
        // 响应里没有可解析 Id：丢掉旧 taskId，避免下一步拿旧单去轮询
        const { taskId: _drop, ...rest } = context as SkillContext & {
          taskId?: string;
        };
        void _drop;
        context = rest as SkillContext;
      }
    }
    if (tool.capture?.length) {
      const fromReq: Record<string, unknown> = {};
      for (const key of tool.capture) {
        const cur = (context as Record<string, unknown>)[key];
        if (cur !== undefined && cur !== null && cur !== '') continue;
        const v = built.params[key];
        if (v !== undefined && v !== null && v !== '') fromReq[key] = v;
      }
      if (Object.keys(fromReq).length) {
        context = applyCaptureToContext(context, Object.keys(fromReq), fromReq);
      }
    }
  }

  // 申请成功但未带回 taskId：按条件查列表复用；仍无则降为失败，避免下一步「缺 taskId」
  if (
    result.ok &&
    isNbillAskForTaskTool(tool) &&
    !looksLikeNbillTaskId(context.taskId)
  ) {
    const reused = await tryReuseNbillAskTask({
      askTool: tool,
      askParams: built.params,
      context,
      credentials,
    });
    if (reused && looksLikeNbillTaskId(reused.context.taskId)) {
      void recordSkillInvocation({
        skillId,
        toolName: tool.id,
        apiId: tool.api_id,
        ok: true,
        code: 'RECOVER_TASK_ID',
      });
      return reused;
    }
    result = {
      ...result,
      ok: false,
      error:
        '申请返回成功，但未解析到 taskId。请点「继续」重试，或重新描述账单条件再申请。',
    };
  }

  // askForTask 成功摘要：优先展示 taskId
  if (
    result.ok &&
    isNbillAskForTaskTool(tool) &&
    looksLikeNbillTaskId(context.taskId)
  ) {
    const tid = looksLikeNbillTaskId(context.taskId);
    result = {
      ...result,
      summary: {
        taskId: tid,
        ...(result.summary || {}),
      },
    };
  }

  return { result, context };
}
