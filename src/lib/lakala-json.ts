/**
 * 拉卡拉响应里的业务号（taskId 等）常是 16 位以上整数。
 * JSON.parse 按双精度浮点读取会改写末尾，之后按该号查询会一直空。
 * 所有开放平台响应都要经这里解析，不要直接 JSON.parse。
 */
export function parseLakalaResponseJson(text: string): unknown {
  const safe = text.replace(
    /([:\[,]\s*)(-?\d{16,})(\s*[,}\]])/g,
    '$1"$2"$3'
  );
  return JSON.parse(safe);
}

/**
 * 会话里的 taskId 可能已是被 Number 截断后的值。
 * 平台列表里的真实 Id 再经一次 Number，应与截断值相同。
 */
export function nbillTaskIdsMatch(captured: string, actual: unknown): boolean {
  const a = String(actual ?? '').trim();
  const c = captured.trim();
  if (!a || !c) return false;
  if (a === c) return true;
  if (!/^\d{16,}$/.test(a) || !/^\d{16,}$/.test(c)) return false;
  return String(Number(a)) === c;
}
