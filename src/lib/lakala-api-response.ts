/**
 * 解析拉卡拉开放平台 HTTP 响应体中的业务提示（与签名是否通过无关）。
 */

export function extractLakalaBizMessage(data: unknown): string | undefined {
  if (data == null) return undefined;
  if (typeof data === 'string') {
    const s = data.trim();
    return s ? s.slice(0, 500) : undefined;
  }
  if (typeof data !== 'object') return undefined;
  const o = data as Record<string, unknown>;

  const pick = (msg: unknown, code?: unknown): string | undefined => {
    if (typeof msg !== 'string' || !msg.trim()) return undefined;
    const c = typeof code === 'string' ? code.trim() : '';
    return c ? `[${c}] ${msg.trim()}` : msg.trim();
  };

  const direct =
    pick(o.msg, o.code) ||
    pick(o.retMsg, o.retCode) ||
    pick(o.message, o.code) ||
    pick(o.error, o.code) ||
    pick(o.errMsg, o.errCode) ||
    pick(o.errorMessage, o.errorCode);
  if (direct) return direct;

  for (const key of ['rsp_data', 'resp_data', 'respData', 'data', 'result'] as const) {
    const nested = o[key];
    if (nested && typeof nested === 'object' && nested !== null) {
      const r = nested as Record<string, unknown>;
      const nestedMsg =
        pick(r.msg, r.code) ||
        pick(r.message, r.code) ||
        pick(r.error, r.code);
      if (nestedMsg) return nestedMsg;
    }
  }

  return undefined;
}
