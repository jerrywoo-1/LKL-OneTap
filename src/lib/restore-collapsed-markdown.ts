/**
 * 修复「Markdown 标记还在、但换行被挤掉」的塌缩正文。
 * 仅在换行密度明显偏低时介入，避免误伤正常多段回复。
 */
export function restoreCollapsedMarkdown(text: string): string {
  const raw = String(text || '');
  if (!raw.trim()) return raw;

  const newlineCount = (raw.match(/\n/g) || []).length;
  const density = newlineCount / Math.max(raw.length, 1);
  // 正常 Markdown 答复通常有多处换行；过稀才判定为塌缩
  if (newlineCount >= 4 && density >= 0.008) {
    return raw;
  }
  // 几乎无换行、且出现标题/分隔符/编号痕迹
  const looksCollapsed =
    newlineCount <= 2 ||
    (density < 0.005 &&
      /(^|\s)#{1,3}\s+\S|\s-{3,}\s|\s\d+\.\s+\S/.test(raw));
  if (!looksCollapsed) return raw;

  let t = raw.replace(/\r\n/g, '\n').replace(/\r/g, '\n');

  // 分隔线
  t = t.replace(/[ \t]*-{3,}[ \t]*/g, '\n\n---\n\n');
  t = t.replace(/[ \t]*\*{3,}[ \t]*/g, '\n\n---\n\n');

  // 标题：整段 #{1,3} 前不能再是 #，避免把 ### 拆成 # + ##
  t = t.replace(/(^|[^#\n])[ \t]*(#{1,3})(?!#)[ \t]+/gm, '$1\n\n$2 ');

  // 中文句号后接编号列表
  t = t.replace(/([。！？；])[ \t]*(\d{1,2})\.\s+/g, '$1\n\n$2. ');
  // 空格分隔的编号列表（避免破坏版本号 0.4.0：前后不能是数字/点）
  t = t.replace(/([^0-9.\n])[ \t]+(\d{1,2})\.\s+([^\d])/g, '$1\n\n$2. $3');

  // 无序列表
  t = t.replace(/([。！？；：])[ \t]*[-*][ \t]+/g, '$1\n- ');
  t = t.replace(/[ \t]+[-*][ \t]+(?=\S)/g, '\n- ');

  // 清理过多空行与行首多余空白
  t = t.replace(/\n{3,}/g, '\n\n').replace(/^\n+/, '').trim();
  return t;
}
