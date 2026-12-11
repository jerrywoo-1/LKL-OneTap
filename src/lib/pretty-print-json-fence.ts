/**
 * 聊天 ```json 围栏展示兜底：压缩单行 JSON → 2 空格缩进（每键一行）。
 * 仅改展示文本；解析失败或已多行则原样返回。
 */

export function isJsonFenceLanguage(lang: string): boolean {
  return /^json$/i.test(String(lang || '').trim());
}

/** 正文几乎无换行（单行或极少换行的压缩串） */
export function isCompactJsonBody(code: string): boolean {
  const trimmed = code.trim();
  if (!trimmed) return false;
  const newlines = (trimmed.match(/\n/g) || []).length;
  if (newlines >= 2) return false;
  return trimmed.startsWith('{') || trimmed.startsWith('[');
}

/**
 * 若 lang 为 json 且正文可解析且呈压缩态，返回 pretty-print；否则返回原文。
 */
export function prettyPrintJsonFenceBody(code: string, lang: string): string {
  if (!isJsonFenceLanguage(lang)) return code;
  if (!isCompactJsonBody(code)) return code;
  try {
    const parsed = JSON.parse(code.trim()) as unknown;
    return JSON.stringify(parsed, null, 2);
  } catch {
    return code;
  }
}
