/**
 * 修复「Markdown 标记还在、但换行被挤掉」的塌缩正文。
 *
 * 分两档：
 * - 结构修复（始终执行）：粘连标题、无空格 #、挤成一行的表格
 * - 段落修复（换行过稀时）：句号后列表、独立分隔线等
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
    // 同一行里粘着对齐符才处理
    if (!/\|[ \t]*:?-{2,}:?[ \t]*\|/.test(line)) return line;
    // 行内除对齐符外几乎没有内容 → 已是独立对齐行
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

  // ##二 / ###1.xxx：缺空格
  t = t.replace(
    /(^|[^#\n])(#{1,3})(?!#)([^\s#])/gm,
    (_m, pre: string, hashes: string, next: string) =>
      `${pre}\n\n${hashes} ${next}`
  );

  // xxx## 标题：有空格但未换行
  t = t.replace(/(^|[^#\n])(#{1,3})(?!#)[ \t]+/gm, '$1\n\n$2 ');

  t = t.replace(/(#{1,3})[ \t]{2,}/g, '$1 ');
  return t;
}

/** 列表标记缺空格：-汇付 → - 汇付（行首或标点后） */
function restoreGluedListMarkers(text: string): string {
  let t = text;
  t = t.replace(/(^|[\n。！？；：])[ \t]*([-*])(?=[^\s\-*])/gm, '$1$2 ');
  t = t.replace(/([。！？；：])[ \t]*([-*])(?=\S)/g, '$1\n$2 ');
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
  t = restoreGluedListMarkers(t);
  // 中文后直接接「1.优先」
  t = t.replace(
    /([\u4e00-\u9fff])(\d{1,2})\.([\u4e00-\u9fff])/g,
    '$1\n\n$2. $3'
  );

  if (!looksSparse(t)) {
    return t.replace(/\n{3,}/g, '\n\n').replace(/^\n+/, '').trimEnd();
  }

  // —— 换行仍偏稀：段落级补丁 ——
  // 独立分隔线（不能碰表格 |---|）
  t = t.replace(/(^|\n)[ \t]*-{3,}[ \t]*(?=\n|$)/g, '$1\n---\n');
  t = t.replace(/(^|\n)[ \t]*\*{3,}[ \t]*(?=\n|$)/g, '$1\n---\n');

  // 句号后编号列表
  t = t.replace(/([。！？；])[ \t]*(\d{1,2})\.\s*/g, '$1\n\n$2. ');
  // 空格分隔编号列表（避开版本号 0.4.0）
  t = t.replace(/([^0-9.\n])[ \t]+(\d{1,2})\.\s+([^\d])/g, '$1\n\n$2. $3');

  // 无序列表
  t = t.replace(/([。！？；：])[ \t]*[-*][ \t]+/g, '$1\n- ');
  t = t.replace(/[ \t]+[-*][ \t]+(?=\S)/g, '\n- ');

  // 中文小标题「一、」在句号后
  t = t.replace(/([。！？；])[ \t]*([一二三四五六七八九十]+、)/g, '$1\n\n$2');

  t = t.replace(/\n{3,}/g, '\n\n').replace(/^\n+/, '').trim();
  return t;
}
