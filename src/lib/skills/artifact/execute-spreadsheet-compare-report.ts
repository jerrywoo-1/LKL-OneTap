/**
 * 产物型 Skill「表格对比报告」：render_compare_html_report
 */
import path from 'path';
import { mkdir, writeFile } from 'fs/promises';
import type { SkillToolDefinition } from '@/lib/skills/skill-definition';
import type { SkillContext, SkillToolResult } from '@/lib/skills/types';
import { applyCaptureToContext } from '@/lib/skills/build-tool-params';
import { buildSpreadsheetCompareHtml } from '@/lib/skills/artifact/build-spreadsheet-compare-html';
import { resolveCompareUploadSources } from '@/lib/skills/artifact/resolve-upload-source';
import { recordSkillInvocation } from '@/lib/skills/skill-invocation-log';
import { registerArtifactFromContext } from '@/lib/skills/session-artifacts';
import { SPREADSHEET_COMPARE_REPORT_SKILL_ID } from '@/lib/skills/constants';

const REPORT_UPLOAD_DIR = path.join(
  process.cwd(),
  'public',
  'uploads',
  'reports'
);

export { SPREADSHEET_COMPARE_REPORT_SKILL_ID };

export function isSpreadsheetCompareReportTool(
  tool: SkillToolDefinition
): boolean {
  return (
    tool.id === 'render_compare_html_report' ||
    tool.api_id === 'render_compare_html_report'
  );
}

export async function executeSpreadsheetCompareReportTool(params: {
  skillId: string;
  tool: SkillToolDefinition;
  context: SkillContext;
}): Promise<{ result: SkillToolResult; context: SkillContext }> {
  const { skillId, tool } = params;
  let context = params.context;
  const sources = resolveCompareUploadSources(context);
  if (!sources.a || !sources.b) {
    void recordSkillInvocation({
      skillId,
      toolName: tool.id,
      apiId: tool.api_id || tool.id,
      ok: false,
      code: 'COMPARE_REPORT_NO_FILE',
    });
    return {
      result: {
        tool: tool.id,
        apiId: tool.api_id || tool.id,
        ok: false,
        code: 'COMPARE_REPORT_NO_FILE',
        error: sources.error || '缺少对比文件',
      },
      context,
    };
  }

  try {
    const report = await buildSpreadsheetCompareHtml({
      absPathA: sources.a.abs,
      absPathB: sources.b.abs,
      labelA: sources.a.label,
      labelB: sources.b.label,
    });

    await mkdir(REPORT_UPLOAD_DIR, { recursive: true });
    const safeBase = `${sources.a.label}_vs_${sources.b.label}`
      .replace(/[^\w.\u4e00-\u9fff-]+/g, '_')
      .slice(0, 100);
    const outName = `${Date.now()}_${safeBase || 'compare-report'}.html`;
    const absOut = path.join(REPORT_UPLOAD_DIR, outName);
    await writeFile(absOut, report.html, 'utf8');

    const reportPublicUrl = `/uploads/reports/${outName}`;
    const respData: Record<string, unknown> = {
      reportPublicUrl,
      reportFileName: outName,
      reportTitle: report.title,
      reportRowCount: report.rowCountA + report.rowCountB,
      compareRowCountA: report.rowCountA,
      compareRowCountB: report.rowCountB,
      filePublicUrl: sources.a.publicUrl,
      filePublicUrlB: sources.b.publicUrl,
    };

    void recordSkillInvocation({
      skillId,
      toolName: tool.id,
      apiId: tool.api_id || tool.id,
      ok: true,
      code: '000000',
    });

    context = applyCaptureToContext(context, tool.capture, respData);
    context = registerArtifactFromContext(context, {
      skillId,
      kind: 'html_report',
    });

    return {
      result: {
        tool: tool.id,
        apiId: tool.api_id || tool.id,
        ok: true,
        code: '000000',
        msg: '对比 HTML 报告已生成',
        summary: {
          reportPublicUrl,
          reportTitle: report.title,
          compareRowCountA: report.rowCountA,
          compareRowCountB: report.rowCountB,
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
      code: 'COMPARE_REPORT_FAILED',
    });
    return {
      result: {
        tool: tool.id,
        apiId: tool.api_id || tool.id,
        ok: false,
        code: 'COMPARE_REPORT_FAILED',
        error: `生成对比报告失败：${message}`,
      },
      context,
    };
  }
}
