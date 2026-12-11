/**
 * Skill 阻塞自愈：缺会话字段时，按「谁能 capture 该字段」自动补跑前置只读工具。
 * 确定性优先；仍缺关键要素时返回需用户介入的说明。
 */
import { listMissingSkillContextParams } from '@/lib/skills/build-tool-params';
import { executeSkillTool } from '@/lib/skills/execute-skill-tool';
import type { SkillDefinition, SkillToolDefinition } from '@/lib/skills/skill-definition';
import type {
  SkillContext,
  SkillCredentialBinding,
  SkillToolResult,
} from '@/lib/skills/types';

const MAX_RECOVERY_STEPS = 4;

function ctxMissing(
  tool: SkillToolDefinition,
  ctx: SkillContext
): string[] {
  return listMissingSkillContextParams(tool, ctx);
}

function contextReady(tool: SkillToolDefinition, ctx: SkillContext): boolean {
  return ctxMissing(tool, ctx).length === 0;
}

/**
 * 找能产出 missing 字段、且自身 context 已齐（或不依赖仍缺字段）的只读工具。
 */
function findRecoveryTool(
  def: SkillDefinition,
  target: SkillToolDefinition,
  missing: string[],
  ctx: SkillContext,
  alreadyTried: Set<string>
): SkillToolDefinition | null {
  const miss = new Set(missing);
  const candidates = def.tools.filter((t) => {
    if (t.id === target.id) return false;
    if (alreadyTried.has(t.id)) return false;
    if (t.side_effect !== 'read') return false;
    if (t.require_confirm) return false;
    const caps = t.capture || [];
    if (!caps.some((k) => miss.has(k))) return false;
    // 自身所需 context 必须已齐（避免死循环）
    return contextReady(t, ctx);
  });
  // 优先 capture 覆盖更多缺失字段的
  candidates.sort((a, b) => {
    const score = (t: SkillToolDefinition) =>
      (t.capture || []).filter((k) => miss.has(k)).length;
    return score(b) - score(a);
  });
  return candidates[0] || null;
}

export type RecoveryResult = {
  ctx: SkillContext;
  tools: SkillToolResult[];
  steps: string[];
  contentBlocks: string[];
  /** 仍缺、需用户介入 */
  stillMissing: string[];
  recovered: boolean;
};

/**
 * 为目标工具补齐 context；成功时 stillMissing 为空。
 */
export async function recoverContextForTool(params: {
  definition: SkillDefinition;
  target: SkillToolDefinition;
  context: SkillContext;
  credentials?: SkillCredentialBinding | null;
  formatBlock: (tool: SkillToolDefinition, r: SkillToolResult) => string;
  /** 测试/回放注入；缺省用真实执行器 */
  executeTool?: typeof executeSkillTool;
}): Promise<RecoveryResult> {
  const def = params.definition;
  const target = params.target;
  const runTool = params.executeTool ?? executeSkillTool;
  let ctx = { ...params.context };
  const tools: SkillToolResult[] = [];
  const steps: string[] = [];
  const contentBlocks: string[] = [];
  const tried = new Set<string>();

  for (let i = 0; i < MAX_RECOVERY_STEPS; i++) {
    const missing = ctxMissing(target, ctx);
    if (!missing.length) {
      return {
        ctx,
        tools,
        steps,
        contentBlocks,
        stillMissing: [],
        recovered: tools.length > 0,
      };
    }

    const helper = findRecoveryTool(def, target, missing, ctx, tried);
    if (!helper) {
      return {
        ctx,
        tools,
        steps,
        contentBlocks,
        stillMissing: missing,
        recovered: false,
      };
    }

    tried.add(helper.id);
    steps.push(`自愈补跑：${helper.label}（补齐 ${missing.join('/')}）`);
    const followed = await runTool({
      skillId: def.id,
      tool: helper,
      context: ctx,
      maxAmountFen: def.max_amount_fen,
      credentials: params.credentials,
    });
    tools.push(followed.result);
    ctx = followed.context;
    contentBlocks.push(params.formatBlock(helper, followed.result));
    if (!followed.result.ok) {
      return {
        ctx,
        tools,
        steps,
        contentBlocks,
        stillMissing: ctxMissing(target, ctx),
        recovered: false,
      };
    }
  }

  return {
    ctx,
    tools,
    steps,
    contentBlocks,
    stillMissing: ctxMissing(target, ctx),
    recovered: false,
  };
}

/** 面向用户的缺项说明（不堆内部字段名清单时尽量可读） */
export function describeMissingForUser(missing: string[]): string {
  const labels: Record<string, string> = {
    taskId: '任务 Id',
    filePath: '对账文件路径（需任务成功）',
    fileName: '文件名',
    filePublicUrl: '已落地的表格文件（filePublicUrl）',
    fileLocalPath: '本地文件路径',
    'filePublicUrl|fileLocalPath': '已落地的表格文件（引用交付 / filePublicUrl）',
    securityToken: 'OSS 临时令牌',
    accessKeyId: 'OSS AccessKeyId',
    accessKeySecret: 'OSS AccessKeySecret',
    bucketName: 'OSS Bucket',
    endPoint: 'OSS Endpoint',
    regionId: 'OSS 区域',
    startDate: '账单开始日期',
    endDate: '账单结束日期',
    orgCode: '机构代码 orgCode',
    merCupNo: '银联商户号 merCupNo',
    merInnerNo: '内部商户号 merInnerNo',
    'merCupNo|merInnerNo': '银联商户号或内部商户号（至少一个）',
    receiverNo: '分账接收方编号 receiverNo',
    receiverName: '接收方名称',
    contactMobile: '联系手机号',
    acctNo: '结算账号',
    acctName: '结算账户名',
    acctTypeCode: '账户类型',
    acctCertificateType: '证件类型',
    acctCertificateNo: '证件号',
    acctOpenBankCode: '开户行号',
    acctOpenBankName: '开户行名称',
    acctClearBankCode: '清算行号',
    entrustFileName: '委托书文件名',
    entrustFilePath: '委托书文件路径',
    retUrl: '回调地址 retUrl',
    remark: '解绑说明 remark',
    ruleName: '规则名称',
    ruleType: '规则类型',
    ruleDetails: '规则明细 ruleDetails',
    ruleId: '规则编号 ruleId',
    'applyId|outReqNo': '规则申请号 applyId 或 outReqNo（至少一个）',
  };
  const lines = missing.map((k) => `- ${labels[k] || k}`);
  const needsFile =
    missing.some((k) => k.includes('filePublicUrl') || k.includes('fileLocalPath')) &&
    !missing.includes('filePath');
  const filePathMissing = missing.includes('filePath');
  const reconish = missing.some((k) =>
    /taskId|filePath|filePublic|fileLocal|startDate|endDate|securityToken|accessKey|bucketName|endPoint|regionId/i.test(
      k
    )
  );
  return [
    '当前还缺以下关键信息，无法继续自动执行：',
    ...lines,
    '',
    needsFile
      ? '请先引用含交付文件的助手消息，或先用对账 Skill 拉取表格到会话（filePublicUrl）。'
      : filePathMissing
        ? '查询未返回 filePath（常见原因：任务 Id 在当前凭证 user_id / 环境下不存在，或任务尚未生成文件）。请换环境、核对下载中心 user_id，或重新「申请对账单」。'
        : reconish
          ? '请先完成「查询对账任务」（成功且有文件）并「获取下载凭证」，或把任务 Id / 日期等关键信息发我。'
          : '把上面缺的字段发我。缺了不会用空值去调接口。',
  ].join('\n');
}
