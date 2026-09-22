/**
 * 产物型 Skill「表格问答」：analyze_spreadsheet
 */
import path from 'path';
import type { SkillToolDefinition } from '@/lib/skills/skill-definition';
import type { SkillContext, SkillToolResult } from '@/lib/skills/types';
import { applyCaptureToContext } from '@/lib/skills/build-tool-params';
import { analyzeSpreadsheetFile } from '@/lib/skills/artifact/analyze-spreadsheet';
import { resolvePrimaryUploadSource } from '@/lib/skills/artifact/resolve-upload-source';
import { recordSkillInvocation } from '@/lib/skills/skill-invocation-log';
import { SPREADSHEET_QA_SKILL_ID } from '@/lib/skills/constants';

export { SPREADSHEET_QA_SKILL_ID };

export function isSpreadsheetQaTool(tool: SkillToolDefinition): boolean {
  return tool.id === 'analyze_spreadsheet' || tool.api_id === 'analyze_spreadsheet';
}

function ctxVal(ctx: SkillContext, key: string): unknown {
  return (ctx as Record<string, unknown>)[key];
}

export async function executeSpreadsheetQaTool(params: {
  skillId: string;
  tool: SkillToolDefinition;
  context: SkillContext;
}): Promise<{ result: SkillToolResult; context: SkillContext }> {
  const { skillId, tool } = params;
  let context = params.context;
  const source = resolvePrimaryUploadSource(context);
  if (!source.abs) {
    void recordSkillInvocation({
      skillId,
      toolName: tool.id,
      apiId: tool.api_id || tool.id,
      ok: false,
      code: 'SPREADSHEET_QA_NO_FILE',
    });
    return {
      result: {
        tool: tool.id,
        apiId: tool.api_id || tool.id,
        ok: false,
        code: 'SPREADSHEET_QA_NO_FILE',
        error: source.error || '缺少源文件',
      },
      context,
    };
  }

  try {
    const fileName =
      (typeof ctxVal(context, 'fileName') === 'string' &&
        String(ctxVal(context, 'fileName')).trim()) ||
      path.basename(source.abs);
    const analysis = await analyzeSpreadsheetFile(source.abs);
    analysis.fileName = fileName;

    const respData: Record<string, unknown> = {
      sheetAnalysisMarkdown: analysis.markdown,
      sheetRowCount: analysis.rowCount,
      sheetHeaders: analysis.headers.join(', '),
      sheetAmountTotal: analysis.totalAmount,
      sheetDayFrom: analysis.dayRange?.from,
      sheetDayTo: analysis.dayRange?.to,
      fileName,
      filePublicUrl: source.publicUrl || ctxVal(context, 'filePublicUrl'),
    };

    void recordSkillInvocation({
      skillId,
      toolName: tool.id,
      apiId: tool.api_id || tool.id,
      ok: true,
      code: '000000',
    });

    context = applyCaptureToContext(context, tool.capture, respData);

    return {
      result: {
        tool: tool.id,
        apiId: tool.api_id || tool.id,
        ok: true,
        code: '000000',
        msg: '表格画像已生成，请据此回答用户，勿编造未出现的数字或链接',
        summary: {
          sheetRowCount: analysis.rowCount,
          sheetHeaders: analysis.headers.slice(0, 12).join(', '),
          sheetAmountTotal: analysis.totalAmount,
          sheetAnalysisMarkdown: analysis.markdown.slice(0, 6000),
        },
      },
      context,
    };
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    void recordSkillInvocation({
      skillId,
      toolName: tool.id,
      apiId: tool.api_id || tool.id,
      ok: false,
      code: 'SPREADSHEET_QA_FAILED',
    });
    return {
      result: {
        tool: tool.id,
        apiId: tool.api_id || tool.id,
        ok: false,
        code: 'SPREADSHEET_QA_FAILED',
        error: `表格分析失败：${message}`,
      },
      context,
    };
  }
}
