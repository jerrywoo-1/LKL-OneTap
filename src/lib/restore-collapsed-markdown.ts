/**
 * 修复「Markdown 标记还在、但换行被挤掉」的塌缩正文。
 *
 * 分两档：
 * - 结构修复（始终执行）：粘连标题、表格、段内列表/分隔线
 * - 段落修复（换行过稀时）：更激进的句号后列表等
 */

function isSeparatorOnlyLine(line: string): boolean {
  const t = line.trim();
  if (!t.includes('|') || !/-{2,}/.test(t)) return false;
  const cells = t
    .split('|')
    .map((c) => c.trim())
    .filter(Boolean);
  return cells.length > 0 && cells.every((c) => /^:?-{2,}:?$/.test(c));
}

/** 把挤在一行的 GFM 表拆开；已是正常多行表则不动 */
function restoreCollapsedTables(text: string): string {
  return text.replace(/[^\n]+/g, (line) => {
    if (!line.includes('|')) return line;
    if (isSeparatorOnlyLine(line)) return line;
    if (!/\|[ \t]*:?-{2,}:?[ \t]*\|/.test(line)) return line;
    const withoutSep = line.replace(/(?:\|[ \t]*:?-{2,}:?[ \t]*)+\|?/g, '');
    if (!withoutSep.replace(/\|/g, '').trim()) return line;

    let s = line;
    s = s.replace(/((?:\|[ \t]*:?-{2,}:?[ \t]*)+\|)/g, '\n$1\n');
    s = s.replace(/\|\|/g, '|\n|');
    return s;
  });
}

/** ATX 标题粘连 / 缺空格：##二、xxx###1.yyy → 拆行并补空格 */
function restoreGluedHeadings(text: string): string {
  let t = text;

  t = t.replace(
    /(^|[^#\n])(#{1,3})(?!#)([^\s#])/gm,
    (m, pre: string, hashes: string, next: string) => {
      // 勿把 URL hash 当成标题：https://host/#/path 、host#section
      if (/[A-Za-z0-9/._~-]/.test(pre) && /[A-Za-z0-9/_-]/.test(next)) {
        return m;
      }
      return `${pre}\n\n${hashes} ${next}`;
    }
  );

  t = t.replace(/(^|[^#\n])(#{1,3})(?!#)[ \t]+/gm, (m, pre: string, hashes: string) => {
    if (/[A-Za-z0-9/._~-]/.test(pre)) return m;
    return `${pre}\n\n${hashes} `;
  });
  t = t.replace(/(#{1,3})[ \t]{2,}/g, '$1 ');
  return t;
}

/**
 * 段内粘连的有序/无序列表：即使全文换行密度不低也要拆
 * （常见：前面表格/标题已有换行，但「三、建议」整段仍挤在一行）
 */
function restoreInlineLists(text: string): string {
  let t = text;

  // 中文/标点后直接「1.优先」
  t = t.replace(
    /([\u4e00-\u9fff])(\d{1,2})\.([\u4e00-\u9fff])/g,
    '$1\n\n$2. $3'
  );

  // 句号/冒号/括号后编号
  t = t.replace(/([。！？；：）)])[ \t]*(\d{1,2})\.\s+/g, '$1\n\n$2. ');

  // 段内续编号：「…商户 2. 如果…」「…对比。 3. 不要…」
  // 要求编号后跟中文/加粗，避免版本号 0.4.0 / 金额 1.5 元
  t = t.replace(
    /([^\n\d.])[ \t]+(\d{1,2})\.\s+(?=[\u4e00-\u9fff*「『（(])/g,
    '$1\n\n$2. '
  );

  // 冒号/句号/中文后的无序项：「条件）： - 支持… - 支持…」
  t = t.replace(
    /([。！？；：）)\u4e00-\u9fff])[ \t]+-[ \t]+(?=[\u4e00-\u9fff*「`A-Za-z])/g,
    '$1\n- '
  );

  // 句末紧贴字段项：「…通过。-sepFundSource=TR…」「…说明：-amount=…」
  t = t.replace(
    /([。！？；：）)])[ \t]*-[ \t]*(?=[A-Za-z_*`][\w.*=（(])/g,
    '$1\n- '
  );
  t = t.replace(
    /([\u4e00-\u9fff])[ \t]+-[ \t]*(?=[A-Za-z_*`][\w.*=（(])/g,
    '$1\n- '
  );

  // 行首列表缺空格：-汇付 / -sepFundSource=
  t = t.replace(/(^|\n)[ \t]*([-*])(?=[^\s\-*])/g, '$1$2 ');

  return t;
}

/** 误伤的分隔线：`- --` / `* ---` / 单独 `--` → 标准 `---` */
function restoreBrokenRules(text: string): string {
  let t = text;
  t = t.replace(/(^|\n)[ \t]*[-*][ \t]+-{2,}[ \t]*(?=\n|$)/g, '$1\n---\n');
  t = t.replace(/(^|\n)[ \t]*-{2,}[ \t]*(?=\n|$)/g, '$1\n---\n');
  // 独立 ***
  t = t.replace(/(^|\n)[ \t]*\*{3,}[ \t]*(?=\n|$)/g, '$1\n---\n');
  return t;
}

function looksSparse(text: string): boolean {
  const newlineCount = (text.match(/\n/g) || []).length;
  const density = newlineCount / Math.max(text.length, 1);
  if (newlineCount <= 2) return true;
  if (newlineCount >= 10 && density >= 0.015) return false;
  if (
    /#{1,3}[^\s#]/.test(text) ||
    /[。！？][-*][^\s]/.test(text) ||
    /\|[ \t]*:?-{2,}:?[ \t]*\|/.test(text)
  ) {
    return true;
  }
  return density < 0.008;
}

export function restoreCollapsedMarkdown(text: string): string {
  const raw = String(text || '');
  if (!raw.trim()) return raw;

  let t = raw.replace(/\r\n/g, '\n').replace(/\r/g, '\n');

  // —— 始终执行 ——
  t = restoreGluedHeadings(t);
  t = restoreCollapsedTables(t);
  t = restoreInlineLists(t);
  t = restoreBrokenRules(t);

  if (!looksSparse(t)) {
    return t.replace(/\n{3,}/g, '\n\n').replace(/^\n+/, '').trimEnd();
  }

  // —— 换行仍偏稀：补充句号后列表 ——
  t = t.replace(/([。！？；])[ \t]*(\d{1,2})\.\s*/g, '$1\n\n$2. ');
  t = t.replace(/([^0-9.\n])[ \t]+(\d{1,2})\.\s+([^\d])/g, '$1\n\n$2. $3');
  t = t.replace(/([。！？；：])[ \t]*[-*][ \t]+/g, '$1\n- ');
  t = t.replace(/([。！？；])[ \t]*([一二三四五六七八九十]+、)/g, '$1\n\n$2');

  t = restoreBrokenRules(t);
  t = t.replace(/\n{3,}/g, '\n\n').replace(/^\n+/, '').trim();
  return t;
}
