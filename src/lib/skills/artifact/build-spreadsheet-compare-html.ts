/**
 * 双表对比 → 单页 HTML 报告（行数/金额/类型差异）。
 */
import path from 'path';
import {
  AMOUNT_KEY_GROUPS,
  TYPE_KEYS,
  findCol,
  findColRanked,
  loadSpreadsheetTable,
  toNum,
  type SpreadsheetTable,
} from '@/lib/skills/artifact/parse-spreadsheet-table';

function escapeHtml(s: string): string {
  return s
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function profile(table: SpreadsheetTable, label: string) {
  const { headers, records } = table;
  const amtIdx = findColRanked(headers, AMOUNT_KEY_GROUPS, [
    '退款',
    '应到账',
    '净',
    '率',
  ]);
  const typeIdx = findCol(headers, TYPE_KEYS, ['号', '码']);
  const amountCol = amtIdx != null ? headers[amtIdx]! : null;
  const typeCol = typeIdx != null ? headers[typeIdx]! : null;
  let total = 0;
  let hits = 0;
  const types = new Map<string, { count: number; amount: number }>();
  for (const r of records) {
    const amt = amountCol ? toNum(r[amountCol]) : null;
    if (amt != null) {
      total += amt;
      hits += 1;
    }
    if (typeCol) {
      const tv = String(r[typeCol] || '未知').trim() || '未知';
      const cur = types.get(tv) || { count: 0, amount: 0 };
      cur.count += 1;
      cur.amount += amt ?? 0;
      types.set(tv, cur);
    }
  }
  return {
    label,
    rowCount: records.length,
    amountCol,
    typeCol,
    totalAmount: hits ? total : null,
    types,
  };
}

export type SpreadsheetCompareHtmlResult = {
  html: string;
  title: string;
  rowCountA: number;
  rowCountB: number;
};

export async function buildSpreadsheetCompareHtml(options: {
  absPathA: string;
  absPathB: string;
  labelA?: string;
  labelB?: string;
  title?: string;
}): Promise<SpreadsheetCompareHtmlResult> {
  const tableA = await loadSpreadsheetTable(options.absPathA);
  const tableB = await loadSpreadsheetTable(options.absPathB);
  const labelA =
    options.labelA?.trim() || path.basename(options.absPathA) || '表 A';
  const labelB =
    options.labelB?.trim() || path.basename(options.absPathB) || '表 B';
  const pa = profile(tableA, labelA);
  const pb = profile(tableB, labelB);

  const allTypes = new Set([...pa.types.keys(), ...pb.types.keys()]);
  const typeRows = [...allTypes]
    .map((name) => {
      const a = pa.types.get(name) || { count: 0, amount: 0 };
      const b = pb.types.get(name) || { count: 0, amount: 0 };
      return {
        name,
        countA: a.count,
        countB: b.count,
        countDiff: b.count - a.count,
        amountA: Math.round(a.amount * 100) / 100,
        amountB: Math.round(b.amount * 100) / 100,
        amountDiff: Math.round((b.amount - a.amount) * 100) / 100,
      };
    })
    .sort(
      (x, y) =>
        Math.abs(y.amountDiff) - Math.abs(x.amountDiff) ||
        Math.abs(y.countDiff) - Math.abs(x.countDiff)
    )
    .slice(0, 30);

  const fmt = (n: number | null) =>
    n == null
      ? '—'
      : n.toLocaleString('zh-CN', { maximumFractionDigits: 2 });

  const rowDiff = pb.rowCount - pa.rowCount;
  const amtDiff =
    pa.totalAmount != null && pb.totalAmount != null
      ? pb.totalAmount - pa.totalAmount
      : null;

  const title =
    options.title?.trim() || `${labelA} vs ${labelB} · 对比报告`;

  const typeTr = typeRows
    .map(
      (r) =>
        `<tr><td>${escapeHtml(r.name)}</td><td>${r.countA}</td><td>${r.countB}</td><td>${r.countDiff}</td><td>${fmt(r.amountA)}</td><td>${fmt(r.amountB)}</td><td>${fmt(r.amountDiff)}</td></tr>`
    )
    .join('\n');

  const html = `<!DOCTYPE html>
<html lang="zh-CN">
<head>
<meta charset="utf-8"/>
<meta name="viewport" content="width=device-width, initial-scale=1"/>
<title>${escapeHtml(title)}</title>
<style>
:root{--brand:#0f6e56;--bg:#f4f7f5;--card:#fff;--text:#1f2329;--muted:#646a73;--line:#e5e6eb;--up:#d92d20;--down:#0f6e56}
*{box-sizing:border-box;margin:0;padding:0}
body{font-family:-apple-system,"PingFang SC","Microsoft YaHei",sans-serif;background:var(--bg);color:var(--text);padding:24px}
h1{font-size:20px;margin-bottom:4px}
.sub{color:var(--muted);font-size:13px;margin-bottom:18px}
.grid{display:grid;grid-template-columns:repeat(auto-fit,minmax(180px,1fr));gap:14px;margin-bottom:18px}
.card{background:var(--card);border-radius:10px;padding:16px 18px;border:1px solid var(--line)}
.card .label{font-size:12px;color:var(--muted);margin-bottom:6px}
.card .value{font-size:20px;font-weight:600}
.pos{color:var(--up)}.neg{color:var(--down)}
.table-wrap{background:var(--card);border:1px solid var(--line);border-radius:10px;overflow:auto;max-height:560px}
table{border-collapse:collapse;width:100%;font-size:12px}
th,td{border-bottom:1px solid var(--line);padding:8px 10px;text-align:left;white-space:nowrap}
th{position:sticky;top:0;background:#fafbfc;z-index:1}
</style>
</head>
<body>
  <h1>${escapeHtml(title)}</h1>
  <p class="sub">平台标配 Skill「表格对比报告」· A=${escapeHtml(labelA)} · B=${escapeHtml(labelB)}</p>
  <div class="grid">
    <div class="card"><div class="label">${escapeHtml(labelA)} 行数</div><div class="value">${pa.rowCount}</div></div>
    <div class="card"><div class="label">${escapeHtml(labelB)} 行数</div><div class="value">${pb.rowCount}</div></div>
    <div class="card"><div class="label">行数差 (B−A)</div><div class="value ${rowDiff > 0 ? 'pos' : rowDiff < 0 ? 'neg' : ''}">${rowDiff}</div></div>
    <div class="card"><div class="label">${escapeHtml(labelA)} 金额</div><div class="value">${fmt(pa.totalAmount)}</div></div>
    <div class="card"><div class="label">${escapeHtml(labelB)} 金额</div><div class="value">${fmt(pb.totalAmount)}</div></div>
    <div class="card"><div class="label">金额差 (B−A)</div><div class="value ${amtDiff != null && amtDiff > 0 ? 'pos' : amtDiff != null && amtDiff < 0 ? 'neg' : ''}">${fmt(amtDiff)}</div></div>
  </div>
  <div class="table-wrap">
    <table>
      <thead><tr><th>类型</th><th>A笔数</th><th>B笔数</th><th>笔数差</th><th>A金额</th><th>B金额</th><th>金额差</th></tr></thead>
      <tbody>${typeTr || '<tr><td colspan="7">未识别到类型列，仅输出汇总对比</td></tr>'}</tbody>
    </table>
  </div>
  <p class="sub" style="margin-top:12px">金额列启发式识别：A=${escapeHtml(pa.amountCol || '—')} · B=${escapeHtml(pb.amountCol || '—')}。本报告基于真实文件统计，不含编造链接。</p>
</body>
</html>`;

  return {
    html,
    title,
    rowCountA: pa.rowCount,
    rowCountB: pb.rowCount,
  };
}
