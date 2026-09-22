/**
 * 拉卡拉部分环境返回的 counter_url 会把 `?` 后整段 query 再 encode 一次
 *（`=`→`%3D`，`&`→`%26`）。浏览器按正常 query 解析会失败，需还原一次。
 */
export function normalizeCheckoutUrl(raw: string): string {
  const url = String(raw || '').trim();
  if (!/^https?:\/\//i.test(url)) return raw;

  const q = url.indexOf('?');
  if (q < 0) return url;

  const base = url.slice(0, q);
  const query = url.slice(q + 1);
  if (!query) return url;

  // 已是正常 query（含裸 = 或 &）
  if (query.includes('=') || query.includes('&')) return url;

  // 整段被 encode：无裸分隔符，但有 %3D / %26
  if (!/%3[Dd]|%26/.test(query)) return url;

  try {
    return `${base}?${decodeURIComponent(query)}`;
  } catch {
    return url;
  }
}

/** 对摘要字段中的收银台链接做归一化 */
export function normalizeSummaryUrls(
  summary: Record<string, unknown> | undefined
): Record<string, unknown> | undefined {
  if (!summary) return summary;
  const out: Record<string, unknown> = { ...summary };
  for (const key of ['counter_url', 'counterUrl'] as const) {
    if (typeof out[key] === 'string') {
      out[key] = normalizeCheckoutUrl(out[key] as string);
    }
  }
  return out;
}
