/**
 * 对账交付离线回放：真实 AgentLoop + 假网关，验证
 *  1) 「账单 + HTML」路由与组合就绪度
 *  2) 正常交付的观察轨迹
 *  3) 未识别任务状态下：旧行为（盲轮询） vs 新行为（升级询问）
 *  4) 文件就绪后 handoff 到 HTML 报告
 *
 * 用法：node_modules/.bin/tsx scripts/agent-replay/replay-recon.ts
 */
import {
  seedReconDownloadCenterDefinition,
  seedSpreadsheetHtmlReportDefinition,
  type AgentEscalationTrigger,
  type SkillDefinition,
} from '@/lib/skills/skill-definition';
import type { RagProviderConfig } from '@/lib/rag/types';
import type { SkillContext, SkillToolResult } from '@/lib/skills/types';
import { applyCaptureToContext } from '@/lib/skills/build-tool-params';
import { parseBillDatesFromText } from '@/lib/skills/parse-skill-input';
import { messageWantsHtmlReport } from '@/lib/skills/html-report-intent';
import { intentForReconciliation } from '@/lib/skills/skill-turn-intent';
import {
  isComposeTargetReady,
  messageMatchesComposeRef,
} from '@/lib/skills/skill-compose';
import { tryRunAgentLoop } from '@/lib/skills/agent-loop';
import { AgentTrace, createAskOnAnomalyEscalator } from '@/lib/skills/agent-observation';

const MESSAGE = '帮我生成2026年9月的账单，并生成html';
const NO_LLM_CONFIG = {
  api_key: '',
  base_url: '',
  chat_model: '',
} as unknown as RagProviderConfig;

type Fixture = {
  ok: boolean;
  code?: string;
  summary?: Record<string, unknown>;
  error?: string;
};

function fakeGateway(script: Record<string, Fixture[]>) {
  const cursor: Record<string, number> = {};
  return async ({
    tool,
    context,
  }: {
    tool: { id: string; api_id: string; capture?: string[] };
    context: SkillContext;
  }) => {
    const list = script[tool.id] || [{ ok: true, code: '000000', summary: {} }];
    const i = cursor[tool.id] ?? 0;
    cursor[tool.id] = i + 1;
    const fixture = list[Math.min(i, list.length - 1)]!;
    const result: SkillToolResult = {
      tool: tool.id,
      apiId: tool.api_id,
      ok: fixture.ok,
      code: fixture.code,
      summary: fixture.summary,
      error: fixture.error,
      msg: fixture.error,
    };
    const next =
      fixture.ok && tool.capture?.length && fixture.summary
        ? applyCaptureToContext(context, tool.capture, fixture.summary)
        : { ...context, pending: null };
    return { result, context: next };
  };
}

function reconJobContext(
  pendingAsk = true
): SkillContext {
  const now = new Date().toISOString();
  const pending = {
    action: 'nbill_ask_for_task',
    params: {
      taskType: 'TRAN_DETAIL',
      startDate: '20260901',
      endDate: '20260930',
    },
    summary: '请求对账单 (nbill_ask_for_task)',
  };
  return {
    startDate: '20260901',
    endDate: '20260930',
    taskType: 'TRAN_DETAIL',
    pending: pendingAsk ? pending : null,
    job: {
      id: 'job_replay_202609',
      goal: MESSAGE,
      skillId: 'recon-download-center',
      status: pendingAsk ? 'awaiting_confirm' : 'running',
      steps: [
        {
          id: 's1',
          toolId: 'nbill_ask_for_task',
          label: '请求对账单',
          status: pendingAsk ? 'awaiting_confirm' : 'done',
        },
        { id: 's2', toolId: 'nbill_query_task_list', label: '查询对账任务', status: 'pending' },
        {
          id: 's3',
          toolId: 'nbill_oss_token_request',
          label: '获取对账文件下载凭证',
          status: 'pending',
        },
        { id: 's4', toolId: 'recon_load_file', label: '拉取文件并打开预览', status: 'pending' },
      ],
      cursor: pendingAsk ? 0 : 1,
      pending: pendingAsk ? pending : null,
      createdAt: now,
      updatedAt: now,
    },
  };
}

const HAPPY_SCRIPT: Record<string, Fixture[]> = {
  nbill_ask_for_task: [
    { ok: true, code: '000000', summary: { taskId: '2026090100000000001' } },
  ],
  nbill_query_task_list: [
    {
      ok: true,
      code: '000000',
      summary: {
        taskId: '2026090100000000001',
        status: 'PROCESSING',
        message: '任务处理中',
      },
    },
    {
      ok: true,
      code: '000000',
      summary: {
        taskId: '2026090100000000001',
        status: 'DONE',
        filePath: '/nbill/20260901/2026090100000000001.xlsx',
        fileName: '2026090100000000001.xlsx',
      },
    },
  ],
  nbill_oss_token_request: [
    {
      ok: true,
      code: '000000',
      summary: {
        requestId: 'req_1',
        securityToken: 'sts-token',
        accessKeyId: 'ak',
        accessKeySecret: 'sk',
        bucketName: 'nbill',
        endPoint: 'oss-cn-hangzhou.aliyuncs.com',
        regionId: 'cn-hangzhou',
        filePath: '/nbill/20260901/2026090100000000001.xlsx',
        fileName: '2026090100000000001.xlsx',
      },
    },
  ],
  recon_load_file: [
    {
      ok: true,
      code: '000000',
      summary: {
        filePublicUrl: '/uploads/recon/2026090100000000001.xlsx',
        fileName: '2026090100000000001.xlsx',
        fileSize: 24576,
      },
    },
  ],
};

const UNKNOWN_SCRIPT: Record<string, Fixture[]> = {
  ...HAPPY_SCRIPT,
  nbill_query_task_list: [
    {
      ok: true,
      code: '000000',
      summary: {
        taskId: '2026090100000000001',
        status: 'QUEUED_V2',
        message: '任务已受理',
      },
    },
  ],
};

function withFastPoll(
  def: SkillDefinition,
  escalateOn?: AgentEscalationTrigger[]
): SkillDefinition {
  return {
    ...def,
    agent: {
      ...def.agent,
      ...(escalateOn ? { escalate_on: escalateOn } : {}),
      poll: {
        maxDurationMs: 6000,
        baseIntervalMs: 400,
        backoffFactor: 1.5,
        maxIntervalMs: 800,
      },
    },
  };
}

function printTrace(name: string, trace: AgentTrace, ms: number) {
  console.log(`\n===== ${name}（${ms}ms）=====`);
  for (const e of trace.events) {
    const d = e.data;
    const brief: Record<string, unknown> = {};
    for (const key of [
      'seq',
      'toolId',
      'ok',
      'status',
      'rawStatus',
      'hasFile',
      'producedKeys',
      'repeatCount',
      'decision',
      'jobId',
      'contentLength',
    ]) {
      if (d[key] !== undefined) brief[key] = d[key];
    }
    console.log(`- ${e.type}: ${JSON.stringify(brief)}`);
  }
}

async function main() {
  const recon = seedReconDownloadCenterDefinition();
  const report = seedSpreadsheetHtmlReportDefinition();
  const dates = parseBillDatesFromText(MESSAGE);
  const slots = { ...dates, taskType: 'TRAN_DETAIL' };

  console.log('=== 1. 路由 / 组合就绪度 ===');
  console.log('区间            ', dates);
  console.log('要 HTML         ', messageWantsHtmlReport(MESSAGE));
  console.log('recon 意图      ', intentForReconciliation(MESSAGE, slots));
  const composeRef = (recon.composes || []).find((r) =>
    messageMatchesComposeRef(r, MESSAGE)
  );
  console.log('composes 命中   ', composeRef ? `→ ${composeRef.skill_id}` : '无');
  console.log('HTML 目标就绪   ', {
    empty: isComposeTargetReady(report, {}),
    withFile: isComposeTargetReady(report, {
      filePublicUrl: '/uploads/recon/x.xlsx',
    }),
  });

  console.log('\n=== 2. 正常交付（确认 → 申请 → 查询/轮询 → OSS → 加载）===');
  const traceA = new AgentTrace();
  const startedA = Date.now();
  const turnA = await tryRunAgentLoop({
    definition: withFastPoll(recon, []),
    message: '确认',
    context: reconJobContext(true),
    config: NO_LLM_CONFIG,
    trace: traceA,
    deps: { executeTool: fakeGateway(HAPPY_SCRIPT) },
  });
  printTrace('正常交付', traceA, Date.now() - startedA);
  const ctxA = turnA?.context;
  console.log('交付结果', {
    job: ctxA?.job?.status,
    filePublicUrl: (ctxA as Record<string, unknown> | undefined)?.filePublicUrl,
  });

  console.log('\n=== 3A. 未识别状态：旧行为（无升级，盲轮询）===');
  const traceB1 = new AgentTrace();
  const startedB1 = Date.now();
  const turnB1 = await tryRunAgentLoop({
    definition: withFastPoll(recon, []),
    message: '确认',
    context: reconJobContext(true),
    config: NO_LLM_CONFIG,
    trace: traceB1,
    deps: { executeTool: fakeGateway(UNKNOWN_SCRIPT) },
  });
  printTrace('未识别状态 / 无升级', traceB1, Date.now() - startedB1);
  console.log('结果', {
    job: turnB1?.context?.job?.status,
    autoContinue: turnB1?.autoContinue,
    polls: traceB1.events.filter((e) => e.type === 'observation').length,
  });

  console.log('\n=== 3B. 未识别状态：新行为（升级询问）===');
  const traceB2 = new AgentTrace();
  const startedB2 = Date.now();
  const turnB2 = await tryRunAgentLoop({
    definition: withFastPoll(recon),
    message: '确认',
    context: reconJobContext(true),
    config: NO_LLM_CONFIG,
    trace: traceB2,
    escalate: createAskOnAnomalyEscalator(),
    deps: { executeTool: fakeGateway(UNKNOWN_SCRIPT) },
  });
  printTrace('未识别状态 / 升级', traceB2, Date.now() - startedB2);
  console.log('结果', { job: turnB2?.context?.job?.status });
  console.log('给用户的话\n', turnB2?.content);

  console.log('\n=== 4. 文件就绪后 handoff 到 HTML ===');
  if (!ctxA?.filePublicUrl) {
    console.log('跳过：上一步没有拿到文件');
    process.exit(0);
  }
  const traceC = new AgentTrace();
  const startedC = Date.now();
  const turnC = await tryRunAgentLoop({
    definition: report,
    message: MESSAGE,
    context: ctxA,
    config: NO_LLM_CONFIG,
    trace: traceC,
    deps: {
      executeTool: fakeGateway({
        render_html_report: [
          {
            ok: true,
            code: '000000',
            summary: {
              reportPublicUrl: '/uploads/reports/202609.xlsx.html',
              reportFileName: '202609.xlsx.html',
              reportTitle: '2026-09 对账报告',
              reportRowCount: 1280,
            },
          },
        ],
      }),
    },
  });
  printTrace('HTML 报告', traceC, Date.now() - startedC);
  console.log('结果', {
    job: turnC?.context?.job?.status,
    reportPublicUrl: (turnC?.context as Record<string, unknown> | undefined)
      ?.reportPublicUrl,
  });

  process.exit(0);
}

void main().catch((err) => {
  console.error(err);
  process.exit(1);
});
