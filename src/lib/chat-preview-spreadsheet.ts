/**
 * 轻量解析：CSV / 简单 xlsx（首表前 N 行），供右侧预览。
 * 不引入 sheetjs；xlsx 用已有 jszip 抽 sharedStrings + sheet1。
 */
import { readFile } from 'fs/promises';
import path from 'path';
import JSZip from 'jszip';

const MAX_ROWS = 80;
const MAX_COLS = 40;

export type SpreadsheetPreviewData = {
  title: string;
  sheetName: string;
  rows: string[][];
  truncated: boolean;
  source: 'csv' | 'xlsx' | 'text';
};

function splitCsvLine(line: string): string[] {
  const out: string[] = [];
  let cur = '';
  let inQuotes = false;
  for (let i = 0; i < line.length; i++) {
    const ch = line[i];
    if (ch === '"') {
      if (inQuotes && line[i + 1] === '"') {
        cur += '"';
        i++;
      } else {
        inQuotes = !inQuotes;
      }
      continue;
    }
    if (ch === ',' && !inQuotes) {
      out.push(cur);
      cur = '';
      continue;
    }
    cur += ch;
  }
  out.push(cur);
  return out;
}

function parseCsv(text: string): string[][] {
  const lines = text.replace(/^\uFEFF/, '').split(/\r?\n/).filter((l) => l.length > 0);
  const rows = lines.slice(0, MAX_ROWS + 1).map((l) =>
    splitCsvLine(l).slice(0, MAX_COLS).map((c) => c.trim())
  );
  return rows;
}

function colLettersToIndex(ref: string): number {
  const m = ref.match(/^([A-Z]+)/i);
  if (!m) return 0;
  const letters = m[1].toUpperCase();
  let n = 0;
  for (let i = 0; i < letters.length; i++) {
    n = n * 26 + (letters.charCodeAt(i) - 64);
  }
  return Math.max(0, n - 1);
}

function decodeXmlEntities(s: string): string {
  return s
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&amp;/g, '&');
}

function parseSharedStrings(xml: string): string[] {
  const out: string[] = [];
  const siRe = /<si\b[^>]*>([\s\S]*?)<\/si>/gi;
  let m: RegExpExecArray | null;
  while ((m = siRe.exec(xml))) {
    const parts = [...m[1].matchAll(/<t[^>]*>([\s\S]*?)<\/t>/gi)].map((x) =>
      decodeXmlEntities(x[1])
    );
    out.push(parts.join('') || '');
  }
  return out;
}

function parseSheetRows(xml: string, shared: string[]): string[][] {
  const rows: string[][] = [];
  const rowRe = /<row\b[^>]*>([\s\S]*?)<\/row>/gi;
  let rowMatch: RegExpExecArray | null;
  while ((rowMatch = rowRe.exec(xml)) && rows.length < MAX_ROWS) {
    const rowXml = rowMatch[1];
    const cells: string[] = [];
    const cellRe = /<c\b([^>]*)>([\s\S]*?)<\/c>|<c\b([^>]*)\/>/gi;
    let cMatch: RegExpExecArray | null;
    while ((cMatch = cellRe.exec(rowXml))) {
      const attrs = cMatch[1] || cMatch[3] || '';
      const body = cMatch[2] || '';
      const refM = attrs.match(/\br="([A-Z]+\d+)"/i);
      const col = refM ? colLettersToIndex(refM[1]) : cells.length;
      if (col >= MAX_COLS) continue;
      while (cells.length < col) cells.push('');
      const typeM = attrs.match(/\bt="([^"]+)"/);
      const t = typeM?.[1] || '';
      let value = '';
      const vM = body.match(/<v[^>]*>([\s\S]*?)<\/v>/i);
      const isM = body.match(/<is\b[^>]*>([\s\S]*?)<\/is>/i);
      if (t === 's' && vM) {
        const idx = Number(vM[1]);
        value = Number.isFinite(idx) ? shared[idx] ?? '' : '';
      } else if (t === 'inlineStr' && isM) {
        const parts = [...isM[1].matchAll(/<t[^>]*>([\s\S]*?)<\/t>/gi)].map((x) =>
          decodeXmlEntities(x[1])
        );
        value = parts.join('');
      } else if (vM) {
        value = decodeXmlEntities(vM[1]);
      }
      cells[col] = value;
    }
    if (cells.some((c) => c !== '')) rows.push(cells);
  }
  return rows;
}

async function parseXlsxBuffer(buf: Buffer): Promise<{
  sheetName: string;
  rows: string[][];
  truncated: boolean;
}> {
  const zip = await JSZip.loadAsync(buf);
  const sharedXml = await zip.file('xl/sharedStrings.xml')?.async('string');
  const shared = sharedXml ? parseSharedStrings(sharedXml) : [];

  let sheetPath = 'xl/worksheets/sheet1.xml';
  let sheetName = 'Sheet1';
  const wb = await zip.file('xl/workbook.xml')?.async('string');
  if (wb) {
    const sheetM = wb.match(/<sheet\b[^>]*name="([^"]+)"[^>]*\/?>/i);
    if (sheetM) sheetName = decodeXmlEntities(sheetM[1]);
  }
  // workbook 里 rId 映射较繁，默认 sheet1
  if (!zip.file(sheetPath)) {
    const names = Object.keys(zip.files).filter((n) =>
      /^xl\/worksheets\/sheet\d+\.xml$/i.test(n)
    );
    if (names[0]) sheetPath = names[0];
  }
  const sheetXml = await zip.file(sheetPath)?.async('string');
  if (!sheetXml) {
    throw new Error('无法解析 Excel 工作表');
  }
  const rows = parseSheetRows(sheetXml, shared);
  return {
    sheetName,
    rows,
    truncated: rows.length >= MAX_ROWS,
  };
}

/** 仅允许 public/uploads/recon 下的相对路径 */
export function resolveReconUploadAbs(publicUrlOrRel: string): string | null {
  const raw = publicUrlOrRel.trim();
  // 浏览器 / URL 解析后常为 percent-encoding，磁盘文件名是解码后的中文
  let decoded = raw;
  try {
    decoded = decodeURIComponent(raw);
  } catch {
    decoded = raw;
  }
  const rel = decoded.startsWith('/') ? decoded.slice(1) : decoded;
  if (!rel.startsWith('uploads/recon/')) return null;
  const base = path.basename(rel);
  if (!base || base === '.' || base === '..' || base.includes('..')) return null;
  return path.join(process.cwd(), 'public', 'uploads', 'recon', base);
}

export async function loadSpreadsheetPreviewFromFile(
  absPath: string,
  titleHint?: string
): Promise<SpreadsheetPreviewData> {
  const buf = await readFile(absPath);
  const base = path.basename(absPath);
  const lower = base.toLowerCase();
  const title = titleHint || base;

  const isZipOoxml =
    buf.length >= 4 &&
    buf[0] === 0x50 &&
    buf[1] === 0x4b &&
    buf[2] === 0x03 &&
    buf[3] === 0x04;

  if (lower.endsWith('.csv') || lower.endsWith('.txt') || lower.endsWith('.tsv')) {
    const text = buf.toString('utf8');
    const rows =
      lower.endsWith('.tsv')
        ? text
            .replace(/^\uFEFF/, '')
            .split(/\r?\n/)
            .filter(Boolean)
            .slice(0, MAX_ROWS)
            .map((l) => l.split('\t').slice(0, MAX_COLS))
        : parseCsv(text);
    return {
      title,
      sheetName: 'data',
      rows,
      truncated: rows.length >= MAX_ROWS,
      source: lower.endsWith('.csv') ? 'csv' : 'text',
    };
  }

  if (
    lower.endsWith('.xlsx') ||
    lower.endsWith('.xls') ||
    // 下载中心常落无后缀 OOXML
    isZipOoxml
  ) {
    if (lower.endsWith('.xls') && !lower.endsWith('.xlsx') && !isZipOoxml) {
      throw new Error('暂不支持旧版 .xls，请使用 .xlsx 或下载后本地打开');
    }
    const parsed = await parseXlsxBuffer(buf);
    return {
      title,
      sheetName: parsed.sheetName,
      rows: parsed.rows,
      truncated: parsed.truncated,
      source: 'xlsx',
    };
  }

  throw new Error('不支持的文件类型');
}
