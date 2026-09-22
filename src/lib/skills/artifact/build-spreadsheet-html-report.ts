/**
 * 产物型 Skill：表格文件 → 单页可视化 HTML 报告。
 * 由系统预置 Skill「spreadsheet-html-report」调用，非平台通用执行器、非对账编排工具。
 */
import { readFile } from 'fs/promises';
import path from 'path';
import JSZip from 'jszip';

const MAX_ROWS = 4000;
const MAX_COLS = 48;
const TABLE_SHOW = 3000;

const AMOUNT_KEYS = [
  ['收款金额', '交易金额', '消费金额', '订单金额', '支付金额', '交易总额'],
  ['金额', 'amount', 'AMOUNT'],
];
const FEE_KEYS = ['手续费', '费用', 'fee', 'FEE'];
const NET_KEYS = ['结算金额', '应到账金额', '净额', '实收', 'settle', 'SETTLE'];
const TIME_KEYS = ['交易时间', '时间', '日期', 'date', 'time', 'DATE', 'TIME'];
const TYPE_KEYS = ['交易类型', '支付方式', '交易渠道', '渠道', '类型', '支付'];

function escapeHtml(s: string): string {
  return s
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function toNum(v: unknown): number | null {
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

async function parseXlsxRows(buf: Buffer): Promise<string[][]> {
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

function parseCsvRows(text: string): string[][] {
  const lines = text.replace(/^\uFEFF/, '').split(/\r?\n/).filter(Boolean);
  return lines.slice(0, MAX_ROWS).map((line) => {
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
    return out.slice(0, MAX_COLS);
  });
}

function findCol(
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

function findColRanked(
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

function dayKey(v: string): string | null {
  const s = String(v || '').trim();
  const m =
    s.match(/^(\d{4})[-/]?(\d{2})[-/]?(\d{2})/) ||
    s.match(/^(\d{4})(\d{2})(\d{2})/);
  if (!m) return null;
  return `${m[2]}-${m[3]}`;
}

export type SpreadsheetHtmlReportResult = {
  html: string;
  rowCount: number;
  title: string;
};

export async function buildSpreadsheetHtmlReport(options: {
  absPath: string;
  title?: string;
  subtitle?: string;
}): Promise<SpreadsheetHtmlReportResult> {
  const buf = await readFile(options.absPath);
  const lower = options.absPath.toLowerCase();
  let raw: string[][];
  if (lower.endsWith('.csv') || lower.endsWith('.tsv') || lower.endsWith('.txt')) {
    const text = buf.toString('utf8');
    raw = lower.endsWith('.tsv')
      ? text
          .replace(/^\uFEFF/, '')
          .split(/\r?\n/)
          .filter(Boolean)
          .slice(0, MAX_ROWS)
          .map((l) => l.split('\t').slice(0, MAX_COLS).map((c) => c.trim()))
      : parseCsvRows(text);
  } else {
    raw = await parseXlsxRows(buf);
  }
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
    if (/合计|总计|小计/.test(joined) && !uniqueHeaders.some((c) => toNum(rec[c]) != null)) {
      continue;
    }
    records.push(rec);
  }

  const amtIdx = findColRanked(uniqueHeaders, AMOUNT_KEYS, [
    '退款',
    '应到账',
    '净',
    '率',
  ]);
  const feeIdx = findCol(uniqueHeaders, FEE_KEYS, ['率', 'rate']);
  const netIdx = findCol(uniqueHeaders, NET_KEYS);
  const timeIdx = findCol(uniqueHeaders, TIME_KEYS);
  const typeIdx = findCol(uniqueHeaders, TYPE_KEYS, ['号', '码']);

  const amtCol = amtIdx != null ? uniqueHeaders[amtIdx] : null;
  const feeCol = feeIdx != null ? uniqueHeaders[feeIdx] : null;
  const netCol = netIdx != null ? uniqueHeaders[netIdx] : null;
  const timeCol = timeIdx != null ? uniqueHeaders[timeIdx] : null;
  const typeCol = typeIdx != null ? uniqueHeaders[typeIdx] : null;

  let totalAmt = 0;
  let totalFee = 0;
  let amtCount = 0;
  const dayAgg = new Map<string, { count: number; amount: number }>();
  const typeAgg = new Map<string, { count: number; amount: number }>();

  for (const r of records) {
    const amt = amtCol ? toNum(r[amtCol]) : null;
    const fee = feeCol ? toNum(r[feeCol]) : null;
    const a = amt ?? 0;
    if (amt != null) amtCount += 1;
    totalAmt += a;
    if (fee != null) totalFee += fee;
    if (timeCol) {
      const dk = dayKey(r[timeCol] || '');
      if (dk) {
        const cur = dayAgg.get(dk) || { count: 0, amount: 0 };
        cur.count += 1;
        cur.amount += a;
        dayAgg.set(dk, cur);
      }
    }
    if (typeCol) {
      const tv = String(r[typeCol] || '未知').trim() || '未知';
      const cur = typeAgg.get(tv) || { count: 0, amount: 0 };
      cur.count += 1;
      cur.amount += a;
      typeAgg.set(tv, cur);
    }
  }

  let net = 0;
  if (netCol) {
    for (const r of records) {
      const v = toNum(r[netCol]);
      if (v != null) net += v;
    }
  } else {
    net = totalAmt - totalFee;
  }

  const title =
    options.title?.trim() ||
    path.basename(options.absPath).replace(/^\d+_/, '') ||
    '表格报告';
  const subtitle =
    options.subtitle?.trim() ||
    `${records.length} 行 · 自动识别列：金额=${amtCol || '—'} 时间=${timeCol || '—'} 类型=${typeCol || '—'}`;

  const days = [...dayAgg.keys()].sort();
  const dayData = days.map((d) => ({
    date: d,
    count: dayAgg.get(d)!.count,
    amount: Math.round(dayAgg.get(d)!.amount * 100) / 100,
  }));
  const typeData = [...typeAgg.entries()]
    .map(([name, v]) => ({
      name,
      count: v.count,
      amount: Math.round(v.amount * 100) / 100,
    }))
    .sort((a, b) => b.amount - a.amount)
    .slice(0, 12);

  const th = uniqueHeaders.map((c) => `<th>${escapeHtml(c)}</th>`).join('');
  const trs = records
    .slice(0, TABLE_SHOW)
    .map(
      (r) =>
        `<tr>${uniqueHeaders
          .map((c) => `<td>${escapeHtml(String(r[c] ?? ''))}</td>`)
          .join('')}</tr>`
    )
    .join('\n');

  const html = `<!DOCTYPE html>
<html lang="zh-CN">
<head>
<meta charset="utf-8"/>
<meta name="viewport" content="width=device-width, initial-scale=1"/>
<title>${escapeHtml(title)}</title>
<script src="https://cdn.jsdelivr.net/npm/echarts@5.5.0/dist/echarts.min.js"></script>
<style>
:root{--brand:#1e5eff;--bg:#f5f7fa;--card:#fff;--text:#1f2329;--muted:#646a73;--line:#e5e6eb}
*{box-sizing:border-box;margin:0;padding:0}
body{font-family:-apple-system,"PingFang SC","Microsoft YaHei",sans-serif;background:var(--bg);color:var(--text);padding:24px}
h1{font-size:20px;margin-bottom:4px}
.sub{color:var(--muted);font-size:13px;margin-bottom:18px}
.grid{display:grid;grid-template-columns:repeat(auto-fit,minmax(160px,1fr));gap:14px;margin-bottom:18px}
.card{background:var(--card);border-radius:10px;padding:16px 18px;border:1px solid var(--line)}
.card .label{font-size:12px;color:var(--muted);margin-bottom:6px}
.card .value{font-size:22px;font-weight:600}
.charts{display:grid;grid-template-columns:1.2fr 1fr;gap:14px;margin-bottom:18px}
@media(max-width:900px){.charts{grid-template-columns:1fr}}
.panel{background:var(--card);border:1px solid var(--line);border-radius:10px;padding:12px}
.panel h2{font-size:14px;margin-bottom:8px}
.chart{height:280px}
.table-wrap{background:var(--card);border:1px solid var(--line);border-radius:10px;overflow:auto;max-height:520px}
table{border-collapse:collapse;width:100%;font-size:12px}
th,td{border-bottom:1px solid var(--line);padding:8px 10px;text-align:left;white-space:nowrap}
th{position:sticky;top:0;background:#fafbfc;z-index:1}
input#q{margin:0 0 10px;padding:8px 10px;border:1px solid var(--line);border-radius:8px;width:min(420px,100%)}
</style>
</head>
<body>
  <h1>${escapeHtml(title)}</h1>
  <p class="sub">${escapeHtml(subtitle)}</p>
  <div class="grid">
    <div class="card"><div class="label">有效行数</div><div class="value">${records.length}</div></div>
    <div class="card"><div class="label">金额合计${amtCol ? `（${escapeHtml(amtCol)}）` : ''}</div><div class="value">${totalAmt.toLocaleString('zh-CN', { maximumFractionDigits: 2 })}</div></div>
    <div class="card"><div class="label">手续费合计</div><div class="value">${totalFee.toLocaleString('zh-CN', { maximumFractionDigits: 2 })}</div></div>
    <div class="card"><div class="label">净额估算</div><div class="value">${net.toLocaleString('zh-CN', { maximumFractionDigits: 2 })}</div></div>
    <div class="card"><div class="label">有金额行数</div><div class="value">${amtCount}</div></div>
  </div>
  <div class="charts">
    <div class="panel"><h2>按日趋势</h2><div id="trend" class="chart"></div></div>
    <div class="panel"><h2>类型分布</h2><div id="pie" class="chart"></div></div>
  </div>
  <input id="q" placeholder="搜索明细…" />
  <div class="table-wrap"><table><thead><tr>${th}</tr></thead><tbody id="tbody">${trs}</tbody></table></div>
  <p class="sub" style="margin-top:10px">最多展示 ${TABLE_SHOW} 行明细；图表依赖 CDN，需可访问 jsDelivr。</p>
<script>
const dayData=${JSON.stringify(dayData)};
const typeData=${JSON.stringify(typeData)};
if(window.echarts){
  const trend=echarts.init(document.getElementById('trend'));
  trend.setOption({
    tooltip:{trigger:'axis'},
    legend:{data:['笔数','金额']},
    xAxis:{type:'category',data:dayData.map(d=>d.date)},
    yAxis:[{type:'value',name:'笔数'},{type:'value',name:'金额'}],
    series:[
      {name:'笔数',type:'bar',data:dayData.map(d=>d.count)},
      {name:'金额',type:'line',yAxisIndex:1,data:dayData.map(d=>d.amount)}
    ]
  });
  const pie=echarts.init(document.getElementById('pie'));
  pie.setOption({
    tooltip:{trigger:'item'},
    series:[{type:'pie',radius:['35%','65%'],data:typeData.map(t=>({name:t.name,value:t.amount}))}]
  });
  window.addEventListener('resize',()=>{trend.resize();pie.resize();});
}
const q=document.getElementById('q');
const tbody=document.getElementById('tbody');
const all=[...tbody.querySelectorAll('tr')];
q.addEventListener('input',()=>{
  const s=q.value.trim().toLowerCase();
  all.forEach(tr=>{tr.style.display=!s||tr.innerText.toLowerCase().includes(s)?'':'none';});
});
</script>
</body>
</html>`;

  return { html, rowCount: records.length, title };
}
