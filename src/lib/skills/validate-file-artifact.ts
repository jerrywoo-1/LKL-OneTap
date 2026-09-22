/**
 * 对账文件落地后的可读性校验（L3 产物侧）。
 * 复用 chat-preview-spreadsheet 的 jszip 解析，不引入 sheetjs。
 */
import { stat } from 'fs/promises';
import path from 'path';
import { loadSpreadsheetPreviewFromFile } from '@/lib/chat-preview-spreadsheet';

const FILE_VALIDATION = {
  /** 过小视为空壳 / 损坏下载 */
  minSizeBytes: 2048,
  /** 至少一个非空行（含表头） */
  minDataRows: 1,
};

export type FileArtifactValidation =
  | {
      ok: true;
      meta: { size: number; rowCount: number; sheetName?: string; source?: string };
    }
  | { ok: false; reason: string };

export async function validateFileArtifact(
  absPath: string,
  opts?: { minSizeBytes?: number; minDataRows?: number }
): Promise<FileArtifactValidation> {
  const minSize = opts?.minSizeBytes ?? FILE_VALIDATION.minSizeBytes;
  const minRows = opts?.minDataRows ?? FILE_VALIDATION.minDataRows;
  const base = path.basename(absPath);

  let size = 0;
  try {
    const st = await stat(absPath);
    size = st.size;
  } catch (e) {
    const msg = e instanceof Error ? e.message : String(e);
    return { ok: false, reason: `FILE_MISSING:${msg}` };
  }

  if (size < minSize) {
    return { ok: false, reason: `SIZE_TOO_SMALL:${size}` };
  }

  const lower = base.toLowerCase();
  const looksSpreadsheet =
    /\.(xlsx|xls|csv|tsv|txt)$/i.test(lower) ||
    // 下载中心偶发无后缀；仍尝试按 OOXML/文本解析
    !path.extname(base);

  if (!looksSpreadsheet) {
    // 非表格类：仅校验大小
    return { ok: true, meta: { size, rowCount: 0 } };
  }

  try {
    const preview = await loadSpreadsheetPreviewFromFile(absPath);
    const rowCount = preview.rows.length;
    if (rowCount < minRows) {
      return { ok: false, reason: `NO_DATA_ROWS:${rowCount}` };
    }
    return {
      ok: true,
      meta: {
        size,
        rowCount,
        sheetName: preview.sheetName,
        source: preview.source,
      },
    };
  } catch (e) {
    const msg = e instanceof Error ? e.message : String(e);
    return { ok: false, reason: `UNREADABLE:${msg}` };
  }
}
