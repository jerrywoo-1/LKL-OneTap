/**
 * 单表画像分析 → 供 LLM 回答的结构化摘要（不编造未在表中的数字）。
 */
import path from 'path';
import {
  AMOUNT_KEY_GROUPS,
  FEE_KEYS,
  NET_KEYS,
  TIME_KEYS,
  TYPE_KEYS,
  findCol,
  findColRanked,
  loadSpreadsheetTable,
  toNum,
  type SpreadsheetTable,
} from '@/lib/skills/artifact/parse-spreadsheet-table';

function dayKey(v: string): string | null {
  const s = String(v || '').trim();
  const m =
    s.match(/^(\d{4})[-/]?(\d{2})[-/]?(\d{2})/) ||
    s.match(/^(\d{4})(\d{2})(\d{2})/);
  if (!m) return null;
  return `${m[1]}-${m[2]}-${m[3]}`;
}

export type SpreadsheetAnalysis = {
  fileName: string;
  rowCount: number;
  headers: string[];
  amountCol: string | null;
  timeCol: string | null;
  typeCol: string | null;
  totalAmount: number | null;
  totalFee: number | null;
  netAmount: number | null;
  dayRange: { from: string; to: string } | null;
  typeTop: Array<{ name: string; count: number; amount: number }>;
  sampleRows: Record<string, string>[];
  markdown: string;
};

export function analyzeSpreadsheetTable(
  table: SpreadsheetTable,
  fileName: string
): SpreadsheetAnalysis {
  const { headers, records } = table;
  const amtIdx = findColRanked(headers, AMOUNT_KEY_GROUPS, [
    '退款',
    '应到账',
    '净',
    '率',
  ]);
  const feeIdx = findCol(headers, FEE_KEYS, ['率', 'rate']);
  const netIdx = findCol(headers, NET_KEYS);
  const timeIdx = findCol(headers, TIME_KEYS);
  const typeIdx = findCol(headers, TYPE_KEYS, ['号', '码']);

  const amountCol = amtIdx != null ? headers[amtIdx]! : null;
  const feeCol = feeIdx != null ? headers[feeIdx]! : null;
  const netCol = netIdx != null ? headers[netIdx]! : null;
  const timeCol = timeIdx != null ? headers[timeIdx]! : null;
  const typeCol = typeIdx != null ? headers[typeIdx]! : null;

  let totalAmount = 0;
  let amtHits = 0;
  let totalFee = 0;
  let feeHits = 0;
  let netAmount = 0;
  let netHits = 0;
  const days = new Set<string>();
  const typeAgg = new Map<string, { count: number; amount: number }>();

  for (const r of records) {
    if (amountCol) {
      const v = toNum(r[amountCol]);
      if (v != null) {
        totalAmount += v;
        amtHits += 1;
      }
    }
    if (feeCol) {
      const v = toNum(r[feeCol]);
      if (v != null) {
        totalFee += v;
        feeHits += 1;
      }
    }
    if (netCol) {
      const v = toNum(r[netCol]);
      if (v != null) {
        netAmount += v;
        netHits += 1;
      }
    }
    if (timeCol) {
      const dk = dayKey(r[timeCol] || '');
      if (dk) days.add(dk);
    }
    if (typeCol) {
      const tv = String(r[typeCol] || '未知').trim() || '未知';
      const cur = typeAgg.get(tv) || { count: 0, amount: 0 };
      cur.count += 1;
      cur.amount += amountCol ? toNum(r[amountCol]) ?? 0 : 0;
      typeAgg.set(tv, cur);
    }
  }

  const typeTop = [...typeAgg.entries()]
    .map(([name, v]) => ({
      name,
      count: v.count,
      amount: Math.round(v.amount * 100) / 100,
    }))
    .sort((a, b) => b.amount - a.amount || b.count - a.count)
    .slice(0, 10);

  const sortedDays = [...days].sort();
  const dayRange =
    sortedDays.length > 0
      ? { from: sortedDays[0]!, to: sortedDays[sortedDays.length - 1]! }
      : null;

  const sampleRows = records.slice(0, 8);
  const fmt = (n: number) =>
    n.toLocaleString('zh-CN', { maximumFractionDigits: 2 });

  const lines: string[] = [
    `# 表格画像：${fileName}`,
    `- 有效行数：${records.length}`,
    `- 列：${headers.join(' | ') || '（无）'}`,
    `- 识别列：金额=${amountCol || '—'}；时间=${timeCol || '—'}；类型=${typeCol || '—'}`,
  ];
  if (dayRange) {
    lines.push(`- 日期范围（识别）：${dayRange.from} ~ ${dayRange.to}`);
  }
  if (amtHits) {
    lines.push(`- 金额合计（${amountCol}，${amtHits} 行）：${fmt(totalAmount)}`);
  }
  if (feeHits) {
    lines.push(`- 手续费合计（${feeCol}）：${fmt(totalFee)}`);
  }
  if (netHits) {
    lines.push(`- 净额合计（${netCol}）：${fmt(netAmount)}`);
  } else if (amtHits && feeHits) {
    lines.push(`- 净额估算（金额-手续费）：${fmt(totalAmount - totalFee)}`);
  }
  if (typeTop.length) {
    lines.push('- 类型 Top：');
    for (const t of typeTop) {
      lines.push(
        `  - ${t.name}：${t.count} 笔` +
          (amountCol ? `，金额 ${fmt(t.amount)}` : '')
      );
    }
  }
  if (sampleRows.length) {
    lines.push('- 样例行（最多 8）：');
    for (const r of sampleRows) {
      const preview = headers
        .slice(0, 6)
        .map((h) => `${h}=${String(r[h] ?? '').slice(0, 40)}`)
        .join('; ');
      lines.push(`  - ${preview}`);
    }
  }
  lines.push(
    '',
    '【回答约束】只能依据以上画像与样例作答；表中没有的字段/数字必须说明「未在文件中识别到」，禁止编造下载链接或对比报告 URL。'
  );

  return {
    fileName,
    rowCount: records.length,
    headers,
    amountCol,
    timeCol,
    typeCol,
    totalAmount: amtHits ? totalAmount : null,
    totalFee: feeHits ? totalFee : null,
    netAmount: netHits
      ? netAmount
      : amtHits && feeHits
        ? totalAmount - totalFee
        : null,
    dayRange,
    typeTop,
    sampleRows,
    markdown: lines.join('\n'),
  };
}

export async function analyzeSpreadsheetFile(
  absPath: string
): Promise<SpreadsheetAnalysis> {
  const table = await loadSpreadsheetTable(absPath);
  return analyzeSpreadsheetTable(table, path.basename(absPath));
}
