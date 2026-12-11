/**
 * 解析拉卡拉开放平台 HTTP 响应体中的业务提示（与签名是否通过无关）。
 */

/** 网关/反代偶发返回 HTML 错误页（含 &lt;style&gt;），勿当业务文案刷进会话 */
export function looksLikeHtmlErrorBody(text: string): boolean {
  const t = String(text || '').trim();
  if (!t) return false;
  if (/<!doctype\s+html|<html[\s>]|<head[\s>]|<body[\s>]|<style[\s>]|<\/style>/i.test(t)) {
    return true;
  }
  // 截断后的 CSS 碎片：.container{width:...}
  if (/[\.#][a-zA-Z][\w-]*\s*\{[^}]{0,80}[:;]/.test(t) && !/"msg"\s*:/.test(t)) {
    return true;
  }
  return false;
}

/** 将非 JSON / HTML 上游错误收成短提示，避免污染聊天气泡 */
export function summarizeHttpErrorBody(
  status: number,
  body: string,
  envLabel?: string
): string {
  const prefix = envLabel ? `[${envLabel}] ` : '';
  const t = String(body || '').trim();
  if (!t) return `${prefix}HTTP ${status}`;
  if (looksLikeHtmlErrorBody(t)) {
    const title = t.match(/<title[^>]*>([^<]+)<\/title>/i)?.[1]?.replace(/\s+/g, ' ').trim();
    if (title) {
      return `${prefix}HTTP ${status}（上游 HTML 错误页：${title.slice(0, 80)}）`;
    }
    return `${prefix}HTTP ${status}（上游返回 HTML 错误页而非开放平台 JSON；请核对接口路径、方法与网关）`;
  }
  const compact = t.replace(/\s+/g, ' ').slice(0, 180);
  return `${prefix}HTTP ${status}: ${compact}`;
}

export function extractLakalaBizMessage(data: unknown): string | undefined {
  if (data == null) return undefined;
  if (typeof data === 'string') {
    const s = data.trim();
    if (!s || looksLikeHtmlErrorBody(s)) return undefined;
    return s.slice(0, 500);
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
