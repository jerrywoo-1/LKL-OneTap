/**
 * 模型常把大半段包进 **…**，阅读时满屏加粗。
 * 渲染前按密度剥离：保留短关键词，去掉长句/整段加粗。
 */

const BOLD_RE = /\*\*([^*]+)\*\*/g;

function boldStats(text: string): { count: number; chars: number } {
  let count = 0;
  let chars = 0;
  for (const m of text.matchAll(BOLD_RE)) {
    count += 1;
    chars += m[1].length;
  }
  return { count, chars };
}

/** 短标识（字段名、产品名）可保留加粗；长句一律剥掉 */
function keepAsBold(inner: string): boolean {
  const t = inner.trim();
  if (!t || t.length > 12) return false;
  if (/[。！？；\n]/.test(t)) return false;
  // 整句「优势：」「特别说明」类短标签可留
  return true;
}

/**
 * 过高密度或过长加粗时降权；对历史消息也立刻生效。
 */
export function demoteExcessiveBold(text: string): string {
  const raw = String(text || '');
  if (!raw.includes('**')) return raw;

  const plainLen = Math.max(raw.replace(/\*/g, '').length, 1);
  const { count, chars } = boldStats(raw);
  if (count === 0) return raw;

  const ratio = chars / plainLen;
  const dense = ratio > 0.18 || count >= 5;

  return raw.replace(BOLD_RE, (_m, inner: string) => {
    const t = String(inner);
    if (t.length > 40) return t;
    if (dense && !keepAsBold(t)) return t;
    if (!dense && t.length > 24) return t;
    return `**${t}**`;
  });
}
