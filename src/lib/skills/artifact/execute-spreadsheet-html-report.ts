/**
 * 产物型 Skill「表格 HTML 报告」工具：render_html_report
 * 读取会话中已落地的表格文件，生成可视化 HTML（与对账编排 Skill 解耦）。
 */
import { mkdir, writeFile } from 'fs/promises';
import path from 'path';
import type { SkillToolDefinition } from '@/lib/skills/skill-definition';
import type { SkillContext, SkillToolResult } from '@/lib/skills/types';
import { applyCaptureToContext } from '@/lib/skills/build-tool-params';
import { resolveReconUploadAbs } from '@/lib/chat-preview-spreadsheet';
import { buildSpreadsheetHtmlReport } from '@/lib/skills/artifact/build-spreadsheet-html-report';
import { recordSkillInvocation } from '@/lib/skills/skill-invocation-log';
import { registerArtifactFromContext } from '@/lib/skills/session-artifacts';
import { SPREADSHEET_HTML_REPORT_SKILL_ID } from '@/lib/skills/constants';

const REPORT_UPLOAD_DIR = path.join(
  process.cwd(),
  'public',
  'uploads',
  'reports'
);

export { SPREADSHEET_HTML_REPORT_SKILL_ID };

export function isSpreadsheetHtmlReportTool(
  tool: SkillToolDefinition
): boolean {
  return (
    tool.id === 'render_html_report' ||
    tool.api_id === 'render_html_report'
  );
}

function ctxVal(ctx: SkillContext, key: string): unknown {
  return (ctx as Record<string, unknown>)[key];
}

function resolveSourceAbs(context: SkillContext): {
  abs: string | null;
  error?: string;
} {
  const local = ctxVal(context, 'fileLocalPath');
  if (typeof local === 'string' && local.trim()) {
    const uploadsRoot = path.join(process.cwd(), 'public', 'uploads');
    const resolved = path.resolve(local.trim());
    if (
      resolved.startsWith(uploadsRoot + path.sep) ||
      resolved === uploadsRoot
    ) {
      return { abs: resolved };
    }
  }
  const pub = ctxVal(context, 'filePublicUrl');
  if (typeof pub === 'string' && pub.trim()) {
    const abs = resolveReconUploadAbs(pub.trim());
    if (abs) return { abs };
    // 兼容其它 uploads 子目录
    let decoded = pub.trim();
    try {
      decoded = decodeURIComponent(decoded);
    } catch {
      /* ignore */
    }
    const rel = decoded.startsWith('/') ? decoded.slice(1) : decoded;
    if (rel.startsWith('uploads/') && !rel.includes('..')) {
      const candidate = path.join(process.cwd(), 'public', rel);
      return { abs: candidate };
    }
    return { abs: null, error: `无法解析文件路径：${pub}` };
  }
  return {
    abs: null,
    error:
      '生成报告缺少 filePublicUrl / fileLocalPath。请先用对账等 Skill 拉取表格文件，再使用本 Skill。',
  };
}

export async function executeSpreadsheetHtmlReportTool(params: {
  skillId: string;
  tool: SkillToolDefinition;
  context: SkillContext;
}): Promise<{ result: SkillToolResult; context: SkillContext }> {
  const { skillId, tool } = params;
  let context = params.context;

  const source = resolveSourceAbs(context);
  if (!source.abs) {
    void recordSkillInvocation({
      skillId,
      toolName: tool.id,
      apiId: tool.api_id || tool.id,
      ok: false,
      code: 'HTML_REPORT_NO_FILE',
    });
    return {
      result: {
        tool: tool.id,
        apiId: tool.api_id || tool.id,
        ok: false,
        code: 'HTML_REPORT_NO_FILE',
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
    const taskType =
      typeof ctxVal(context, 'taskType') === 'string'
        ? String(ctxVal(context, 'taskType'))
        : '';
    const report = await buildSpreadsheetHtmlReport({
      absPath: source.abs,
      title: `${fileName.replace(/\.(xlsx|xls|csv|tsv)$/i, '')} · 报告`,
      subtitle: taskType
        ? `来源 taskType=${taskType} · 产物 Skill「表格 HTML 报告」`
        : '产物 Skill「表格 HTML 报告」',
    });

    await mkdir(REPORT_UPLOAD_DIR, { recursive: true });
    const safeBase = fileName
      .replace(/[^\w.\u4e00-\u9fff-]+/g, '_')
      .replace(/\.(xlsx|xls|csv|tsv)$/i, '')
      .slice(0, 120);
    const outName = `${Date.now()}_${safeBase || 'table-report'}.html`;
    const absOut = path.join(REPORT_UPLOAD_DIR, outName);
    await writeFile(absOut, report.html, 'utf8');

    const reportPublicUrl = `/uploads/reports/${outName}`;
    const respData: Record<string, unknown> = {
      reportPublicUrl,
      reportFileName: outName,
      reportTitle: report.title,
      reportRowCount: report.rowCount,
      filePublicUrl: ctxVal(context, 'filePublicUrl'),
      fileName,
    };

    void recordSkillInvocation({
      skillId,
      toolName: tool.id,
      apiId: tool.api_id || tool.id,
      ok: true,
      code: '000000',
    });

    const summaryKeys = tool.capture?.length
      ? tool.capture
      : Object.keys(respData);
    const summary = Object.fromEntries(
      summaryKeys
        .filter((k) => respData[k] !== undefined && respData[k] !== null)
        .map((k) => [k, respData[k]])
    );

    context = applyCaptureToContext(context, tool.capture, respData);
    context = registerArtifactFromContext(context, {
      skillId,
      kind: 'spreadsheet',
    });

    return {
      result: {
        tool: tool.id,
        apiId: tool.api_id || tool.id,
        ok: true,
        code: '000000',
        msg: 'HTML 报告已生成',
        summary,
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
      code: 'HTML_REPORT_FAILED',
    });
    return {
      result: {
        tool: tool.id,
        apiId: tool.api_id || tool.id,
        ok: false,
        code: 'HTML_REPORT_FAILED',
        error: `生成 HTML 报告失败：${message}`,
      },
      context,
    };
  }
}
