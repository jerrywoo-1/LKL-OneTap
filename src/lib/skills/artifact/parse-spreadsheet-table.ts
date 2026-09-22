/**
 * 表格文件解析（xlsx via jszip / csv / tsv）— 产物型 Skill 共用。
 */
import { readFile } from 'fs/promises';
import JSZip from 'jszip';

export const SPREADSHEET_MAX_ROWS = 4000;
export const SPREADSHEET_MAX_COLS = 48;

export function toNum(v: unknown): number | null {
  if (v == null || v === '') return null;
  const n = Number(String(v).replace(/[,¥￥\s]/g, ''));
  return Number.isFinite(n) ? n : null;
}

function colLettersToIndex(ref: string): number {
  const m = ref.match(/^([A-Z]+)/i);
  if (!m) return 0;
  let n = 0;
  for (const ch of m[1].toUpperCase()) {
    n = n * 26 + (ch.charCodeAt(0) - 64);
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
  while (
    (rowMatch = rowRe.exec(xml)) &&
    rows.length < SPREADSHEET_MAX_ROWS
  ) {
    const rowXml = rowMatch[1];
    const cells: string[] = [];
    const cellRe = /<c\b([^>]*)>([\s\S]*?)<\/c>|<c\b([^>]*)\/>/gi;
    let cMatch: RegExpExecArray | null;
    while ((cMatch = cellRe.exec(rowXml))) {
      const attrs = cMatch[1] || cMatch[3] || '';
      const body = cMatch[2] || '';
      const refM = attrs.match(/\br="([A-Z]+\d+)"/i);
      const col = refM ? colLettersToIndex(refM[1]) : cells.length;
      if (col >= SPREADSHEET_MAX_COLS) continue;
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
        value = [...isM[1].matchAll(/<t[^>]*>([\s\S]*?)<\/t>/gi)]
          .map((x) => decodeXmlEntities(x[1]))
          .join('');
      } else if (vM) {
        value = decodeXmlEntities(vM[1]);
      }
      cells[col] = value;
    }
    if (cells.some((c) => c !== '')) rows.push(cells);
  }
  return rows;
}

export async function parseXlsxRows(buf: Buffer): Promise<string[][]> {
  const zip = await JSZip.loadAsync(buf);
  const sharedXml = await zip.file('xl/sharedStrings.xml')?.async('string');
  const shared = sharedXml ? parseSharedStrings(sharedXml) : [];
  let sheetPath = 'xl/worksheets/sheet1.xml';
  if (!zip.file(sheetPath)) {
    const names = Object.keys(zip.files).filter((n) =>
      /^xl\/worksheets\/sheet\d+\.xml$/i.test(n)
    );
    if (names[0]) sheetPath = names[0];
  }
  const sheetXml = await zip.file(sheetPath)?.async('string');
  if (!sheetXml) throw new Error('无法解析 Excel 工作表');
  return parseSheetRows(sheetXml, shared);
}

export function parseCsvRows(text: string): string[][] {
  const lines = text.replace(/^\uFEFF/, '').split(/\r?\n/).filter(Boolean);
  return lines.slice(0, SPREADSHEET_MAX_ROWS).map((line) => {
    const out: string[] = [];
    let cur = '';
    let inQ = false;
    for (let i = 0; i < line.length; i++) {
      const ch = line[i];
      if (ch === '"') {
        if (inQ && line[i + 1] === '"') {
          cur += '"';
          i++;
        } else inQ = !inQ;
        continue;
      }
      if (ch === ',' && !inQ) {
        out.push(cur.trim());
        cur = '';
        continue;
      }
      cur += ch;
    }
    out.push(cur.trim());
    return out.slice(0, SPREADSHEET_MAX_COLS);
  });
}

export async function loadSpreadsheetRows(absPath: string): Promise<string[][]> {
  const buf = await readFile(absPath);
  const lower = absPath.toLowerCase();
  if (lower.endsWith('.csv') || lower.endsWith('.txt')) {
    return parseCsvRows(buf.toString('utf8'));
  }
  if (lower.endsWith('.tsv')) {
    return buf
      .toString('utf8')
      .replace(/^\uFEFF/, '')
      .split(/\r?\n/)
      .filter(Boolean)
      .slice(0, SPREADSHEET_MAX_ROWS)
      .map((l) =>
        l
          .split('\t')
          .slice(0, SPREADSHEET_MAX_COLS)
          .map((c) => c.trim())
      );
  }
  return parseXlsxRows(buf);
}

export type SpreadsheetTable = {
  headers: string[];
  records: Record<string, string>[];
};

export function rowsToTable(raw: string[][]): SpreadsheetTable {
  if (!raw.length) throw new Error('表格为空或无法解析');

  let headerIdx = 0;
  for (let i = 0; i < Math.min(10, raw.length); i++) {
    const row = raw[i] || [];
    const nonNum = row.filter((c) => c && toNum(c) == null).length;
    if (nonNum >= Math.max(2, row.filter(Boolean).length - 1)) {
      headerIdx = i;
      break;
    }
  }
  const headers = (raw[headerIdx] || []).map((h, j) => h || `列${j + 1}`);
  const seen: Record<string, number> = {};
  const uniqueHeaders = headers.map((h) => {
    seen[h] = (seen[h] || 0) + 1;
    return seen[h] > 1 ? `${h}_${seen[h]}` : h;
  });

  const records: Record<string, string>[] = [];
  for (const row of raw.slice(headerIdx + 1)) {
    if (row.filter(Boolean).length < Math.max(1, uniqueHeaders.length / 2)) {
      continue;
    }
    const rec: Record<string, string> = {};
    for (let j = 0; j < uniqueHeaders.length; j++) {
      rec[uniqueHeaders[j]] = row[j] ?? '';
    }
    const joined = Object.values(rec).join('');
    if (
      /合计|总计|小计/.test(joined) &&
      !uniqueHeaders.some((c) => toNum(rec[c]) != null)
    ) {
      continue;
    }
    records.push(rec);
  }
  return { headers: uniqueHeaders, records };
}

export async function loadSpreadsheetTable(
  absPath: string
): Promise<SpreadsheetTable> {
  return rowsToTable(await loadSpreadsheetRows(absPath));
}

export function findCol(
  headers: string[],
  keys: string[],
  exclude: string[] = []
): number | null {
  for (let i = 0; i < headers.length; i++) {
    const hl = String(headers[i] || '').toLowerCase();
    if (!hl) continue;
    if (exclude.some((e) => hl.includes(e.toLowerCase()))) continue;
    if (keys.some((k) => hl.includes(k.toLowerCase()))) return i;
  }
  return null;
}

export function findColRanked(
  headers: string[],
  groups: string[][],
  exclude: string[] = []
): number | null {
  for (const keys of groups) {
    const i = findCol(headers, keys, exclude);
    if (i != null) return i;
  }
  return null;
}

export const AMOUNT_KEY_GROUPS = [
  ['收款金额', '交易金额', '消费金额', '订单金额', '支付金额', '交易总额'],
  ['金额', 'amount'],
];
export const FEE_KEYS = ['手续费', '费用', 'fee', 'FEE'];
export const NET_KEYS = ['结算金额', '应到账金额', '净额', '实收', 'settle', 'SETTLE'];
export const TIME_KEYS = ['交易时间', '时间', '日期', 'date', 'time', 'DATE', 'TIME'];
export const TYPE_KEYS = ['交易类型', '支付方式', '交易渠道', '渠道', '类型', '支付'];
