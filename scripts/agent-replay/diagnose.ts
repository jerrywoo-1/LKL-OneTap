/**
 * 离线诊断：给定用户话术，打印「路由 / 意图 / 组合 handoff / 计划管线」决策链。
 * 不连网关、不写库；只调用纯函数与种子定义。
 *
 * 用法：node_modules/.bin/tsx scripts/agent-replay/diagnose.ts "帮我生成2026年9月的账单，并生成html"
 */
import {
  seedReconDownloadCenterDefinition,
  seedSpreadsheetHtmlReportDefinition,
} from '@/lib/skills/skill-definition';
import { parseBillDatesFromText } from '@/lib/skills/parse-skill-input';
import { messageWantsHtmlReport } from '@/lib/skills/html-report-intent';
import {
  heuristicSkillTurnIntent,
  intentForReconciliation,
} from '@/lib/skills/skill-turn-intent';
import { messageMatchesComposeRef } from '@/lib/skills/skill-compose';
import { buildCodedReconTools } from '@/lib/skills/recon-workflow';
import { listMissingSkillContextParams } from '@/lib/skills/build-tool-params';
import { messageWantsReconDelivery } from '@/lib/skills/orchestration-plan';

const message =
  process.argv[2] || '帮我生成2026年9月的账单，并生成html';

const recon = seedReconDownloadCenterDefinition();
const report = seedSpreadsheetHtmlReportDefinition();

const dates = parseBillDatesFromText(message);
const slots = { ...dates, taskType: 'TRAN_DETAIL' };
const wantsHtml = messageWantsHtmlReport(message);
const wantsDelivery = messageWantsReconDelivery(message);
const reconIntent = intentForReconciliation(message, slots);
const turnIntent = heuristicSkillTurnIntent(message, { ...slots });

const composeRef = (recon.composes || []).find((ref) =>
  messageMatchesComposeRef(ref, message)
);

const reportReadiness = report.tools.map((tool) => ({
  tool: tool.id,
  missing: listMissingSkillContextParams(tool, {}),
}));

const reconPlan = buildCodedReconTools({
  def: recon,
  message,
  context: slots,
  routeIntent: reconIntent,
});

const line = (k: string, v: unknown) =>
  console.log(`${k.padEnd(26, ' ')} ${typeof v === 'string' ? v : JSON.stringify(v)}`);

console.log('=== 输入 ===');
line('message', message);
console.log('\n=== 路由/意图 ===');
line('账单区间', dates);
line('messageWantsHtmlReport', wantsHtml);
line('messageWantsReconDelivery', wantsDelivery);
line('intentForReconciliation', reconIntent);
line('turnIntent.kind', `${turnIntent.kind}（${turnIntent.reason}）`);
line('会进 AgentLoop?', ['new_delivery', 'continue_job', 'query_status', 'execute_tools', 'confirm', 'cancel'].includes(turnIntent.kind));
console.log('\n=== 组合 handoff ===');
line('composes 命中', composeRef ? `→ ${composeRef.skill_id}` : '无');
line('handoff 时 context', composeRef ? Object.fromEntries((composeRef.pass_context || []).map((k) => [k, (slots as Record<string, unknown>)[k] ?? null])) : '—');
console.log('\n=== 目标 Skill 就绪度（空 context） ===');
line('spreadsheet-html-report', reportReadiness);
console.log('\n=== 若留在 recon：代码编排管线 ===');
line('routeIntent', reconPlan.error ? `error=${reconPlan.error}` : 'ok');
line('tools', reconPlan.tools.map((t) => `${t.id}${t.require_confirm ? '(confirm)' : ''}`));
line('notes', reconPlan.notes);

console.log('\n=== 意图矩阵（同话术，不同会话文件状态）===');
const ctxCases: Array<{ name: string; ctx: Record<string, unknown> }> = [
  { name: '空 context', ctx: {} },
  {
    name: '已有 8 月文件',
    ctx: {
      filePublicUrl: '/uploads/recon/202608.xlsx',
      startDate: '20260801',
      endDate: '20260831',
    },
  },
  {
    name: '已有同区间文件',
    ctx: {
      filePublicUrl: '/uploads/recon/202609.xlsx',
      startDate: '20260901',
      endDate: '20260930',
    },
  },
];
for (const c of ctxCases) {
  const merged = { ...c.ctx, taskType: 'TRAN_DETAIL' };
  console.log(
    c.name.padEnd(14, ' '),
    intentForReconciliation(message, merged),
    '| HTML 就绪',
    report.tools.some(
      (t) => listMissingSkillContextParams(t, merged).length === 0
    )
  );
}

console.log('\n=== 结论 ===');
if (composeRef && reportReadiness.some((r) => r.missing.length > 0)) {
  if (reconIntent === 'GENERATE') {
    console.log(
      '目标 Skill 未就绪 + 意图 GENERATE：resolveComposeHandoff(deferUntilReady) 会跳过本次 handoff，先跑上表 recon 管线；交付后再组合出报告。'
    );
  } else {
    console.log(
      '目标 Skill 未就绪且意图非 GENERATE：handoff 仍会发生（由产物 Skill 提示补文件）。'
    );
  }
} else if (reconIntent === 'REPORT') {
  console.log('意图被判为 REPORT：即使不 handoff，recon 也不会走 GENERATE 管线。');
} else {
  console.log('路由与管线一致。');
}
