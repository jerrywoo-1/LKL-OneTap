/**
 * 在线链接抓取与正文抽取（无第三方 HTML 库）
 */
import { createHash } from 'crypto';
import { lookup } from 'dns/promises';
import { isIP } from 'net';
import { normalizeKnowledgeUrl } from '@/lib/rag/normalize-url';

const MAX_BYTES = 1_500_000;
const FETCH_TIMEOUT_MS = 20_000;
const MAX_REDIRECTS = 3;

export type UrlFetchResult = {
  url: string;
  title: string;
  content: string;
  /** @deprecated 入库已改为整篇一条；保留兼容预览接口 */
  chunks: Array<{ title: string; content: string }>;
};

function isPrivateIp(ip: string): boolean {
  const v = ip.toLowerCase();
  if (v === '::1' || v === '0.0.0.0') return true;
  if (v.startsWith('fc') || v.startsWith('fd') || v.startsWith('fe80:')) return true;
  if (v.includes('%')) return true; // link-local zone
  const m = /^(\d+)\.(\d+)\.(\d+)\.(\d+)$/.exec(v);
  if (!m) return false;
  const a = Number(m[1]);
  const b = Number(m[2]);
  if (a === 10 || a === 127 || a === 0) return true;
  if (a === 169 && b === 254) return true;
  if (a === 172 && b >= 16 && b <= 31) return true;
  if (a === 192 && b === 168) return true;
  if (a === 100 && b >= 64 && b <= 127) return true; // CGNAT
  return false;
}

export function canonicalizeUrl(raw: string): string {
  return normalizeKnowledgeUrl(raw);
}

export { normalizeKnowledgeUrl };

export function urlContentHashKey(url: string): string {
  return createHash('sha256').update(canonicalizeUrl(url)).digest('hex').slice(0, 40);
}

/** source_ref：u:{hash} 或 u:{hash}:p{n}，适配 VARCHAR(64) */
export function makeUrlSourceRef(url: string, partIndex = 1): string {
  const h = urlContentHashKey(url);
  return partIndex <= 1 ? `u:${h}` : `u:${h}:p${partIndex}`;
}

export async function assertSafePublicUrl(raw: string): Promise<URL> {
  let parsed: URL;
  try {
    parsed = new URL(raw.trim());
  } catch {
    throw new Error('链接格式无效');
  }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    throw new Error('仅支持 http/https 链接');
  }
  if (parsed.username || parsed.password) {
    throw new Error('不支持带认证信息的链接');
  }
  const host = parsed.hostname.toLowerCase();
  if (
    host === 'localhost' ||
    host.endsWith('.localhost') ||
    host.endsWith('.local') ||
    host === 'metadata.google.internal'
  ) {
    throw new Error('禁止访问内网或本机地址');
  }

  const ipLiteral = isIP(host);
  if (ipLiteral) {
    if (isPrivateIp(host)) throw new Error('禁止访问内网 IP');
  } else {
    let records: string[] = [];
    try {
      const v4 = await lookup(host, { all: true, family: 4 }).catch(() => [] as { address: string }[]);
      const v6 = await lookup(host, { all: true, family: 6 }).catch(() => [] as { address: string }[]);
      records = [...v4, ...v6].map((r) => r.address);
    } catch {
      throw new Error('无法解析域名');
    }
    if (records.length === 0) throw new Error('无法解析域名');
    if (records.some(isPrivateIp)) {
      throw new Error('禁止访问解析到内网的域名');
    }
  }
  return parsed;
}

function decodeEntities(text: string): string {
  return text
    .replace(/&nbsp;/gi, ' ')
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/&amp;/gi, '&')
    .replace(/&quot;/gi, '"')
    .replace(/&#39;/g, "'")
    .replace(/&#(\d+);/g, (_, n) => {
      const code = Number(n);
      return Number.isFinite(code) ? String.fromCodePoint(code) : '';
    })
    .replace(/&#x([0-9a-f]+);/gi, (_, h) => {
      const code = parseInt(h, 16);
      return Number.isFinite(code) ? String.fromCodePoint(code) : '';
    });
}

function stripTags(html: string): string {
  return decodeEntities(
    html
      .replace(/<br\s*\/?>/gi, '\n')
      .replace(/<\/(p|div|h[1-6]|li|tr|section|article|header|footer)>/gi, '\n')
      .replace(/<(h[1-6])[^>]*>/gi, '\n\n')
      .replace(/<li[^>]*>/gi, '\n- ')
      .replace(/<\/(td|th)>/gi, ' | ')
      .replace(/<tr[^>]*>/gi, '\n')
      .replace(/<[^>]+>/g, '')
  );
}

function collapseText(text: string): string {
  return text
    .replace(/\r/g, '')
    .replace(/[ \t]+\n/g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .replace(/[ \t]{2,}/g, ' ')
    .trim();
}

function extractTitle(html: string): string {
  const og = html.match(
    /<meta[^>]+property=["']og:title["'][^>]+content=["']([^"']+)["']/i
  );
  if (og?.[1]) return collapseText(decodeEntities(og[1])).slice(0, 200);
  const t = html.match(/<title[^>]*>([\s\S]*?)<\/title>/i);
  if (t?.[1]) return collapseText(stripTags(t[1])).slice(0, 200);
  const h1 = html.match(/<h1[^>]*>([\s\S]*?)<\/h1>/i);
  if (h1?.[1]) return collapseText(stripTags(h1[1])).slice(0, 200);
  return '';
}

function pickMainHtml(html: string): string {
  const cleaned = html
    .replace(/<script[\s\S]*?<\/script>/gi, ' ')
    .replace(/<style[\s\S]*?<\/style>/gi, ' ')
    .replace(/<noscript[\s\S]*?<\/noscript>/gi, ' ')
    .replace(/<svg[\s\S]*?<\/svg>/gi, ' ')
    .replace(/<!--[\s\S]*?-->/g, ' ');

  const article = cleaned.match(/<article[^>]*>([\s\S]*?)<\/article>/i);
  if (article?.[1] && article[1].length > 200) return article[1];

  const main = cleaned.match(/<main[^>]*>([\s\S]*?)<\/main>/i);
  if (main?.[1] && main[1].length > 200) return main[1];

  const body = cleaned.match(/<body[^>]*>([\s\S]*?)<\/body>/i);
  return body?.[1] || cleaned;
}

export function htmlToReadableDocument(html: string, pageUrl: string): {
  title: string;
  content: string;
} {
  const title = extractTitle(html) || pageUrl;
  const main = pickMainHtml(html);
  let text = collapseText(stripTags(main));
  // 去掉过短的导航噪音行
  text = text
    .split('\n')
    .filter((line) => {
      const t = line.trim();
      if (!t) return true;
      if (t.length <= 1) return false;
      return true;
    })
    .join('\n');
  text = collapseText(text);
  if (text.length < 40) {
    throw new Error('未能从页面解析出有效正文（可能是登录页、纯前端渲染或反爬）');
  }
  const content = `来源: ${pageUrl}\n\n${text}`.slice(0, 200_000);
  return { title: title.slice(0, 256), content };
}

async function fetchOnce(url: string): Promise<{ finalUrl: string; html: string }> {
  let current = url;
  for (let i = 0; i <= MAX_REDIRECTS; i++) {
    await assertSafePublicUrl(current);
    const res = await fetch(current, {
      method: 'GET',
      redirect: 'manual',
      headers: {
        'User-Agent':
          'Mozilla/5.0 (compatible; LKL-Developer-RAG/1.0; +knowledge-import)',
        Accept: 'text/html,application/xhtml+xml;q=0.9,*/*;q=0.8',
      },
      signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
    });

    if ([301, 302, 303, 307, 308].includes(res.status)) {
      const loc = res.headers.get('location');
      if (!loc) throw new Error('重定向缺少 Location');
      current = new URL(loc, current).toString();
      continue;
    }

    if (!res.ok) {
      throw new Error(`抓取失败: HTTP ${res.status}`);
    }
    const ctype = (res.headers.get('content-type') || '').toLowerCase();
    if (ctype && !ctype.includes('text/html') && !ctype.includes('application/xhtml')) {
      throw new Error(`不支持的内容类型: ${ctype.split(';')[0] || ctype}`);
    }
    const buf = Buffer.from(await res.arrayBuffer());
    if (buf.length > MAX_BYTES) {
      throw new Error('页面过大，已拒绝下载');
    }
    const html = buf.toString('utf8');
    return { finalUrl: current, html };
  }
  throw new Error('重定向次数过多');
}

/** 拉卡拉开放平台文档：新版 /open/document/{id} 或旧版 hash SPA detail?id= */
async function tryFetchLakalaOpenDocument(
  pageUrl: string
): Promise<{ title: string; content: string } | null> {
  const { extractOpenContentId, fetchOpenDocumentByContentId } = await import(
    '@/lib/lakala-open-doc-fetch'
  );
  const { extractLakalaDocId, fetchDocContentWithFallback } = await import(
    '@/lib/lakala-doc-fetch'
  );

  await assertSafePublicUrl(
    process.env.LAKALA_OPEN_DOC_API_BASE || 'https://m2.lakala.com/m/parnter'
  );

  const openContentId = extractOpenContentId(pageUrl);
  if (openContentId) {
    const doc = await fetchOpenDocumentByContentId(openContentId);
    if (!doc?.rawHtml?.trim()) {
      throw new Error('拉卡拉文档接口无正文（可能需登录或该文档不存在）');
    }
    const title = (doc.officialName || doc.title || `文档 ${openContentId}`).trim();
    const text = collapseText(stripTags(doc.rawHtml));
    if (text.length < 40) {
      throw new Error('拉卡拉文档接口返回为空，或正文为需登录内容');
    }
    const content = `来源: ${pageUrl}\n\n${text}`.slice(0, 200_000);
    return { title: title.slice(0, 256), content };
  }

  // 旧版 SPA：#/home/document/detail?id=283
  if (!extractLakalaDocId(pageUrl)) return null;

  const doc = await fetchDocContentWithFallback(pageUrl, {
    'User-Agent':
      'Mozilla/5.0 (compatible; LKL-Developer-RAG/1.0; +https://o.lakala.com)',
  });
  if (!doc?.textContent?.trim() && !doc?.rawHtml?.trim()) return null;

  const title = (doc.officialName || doc.title || pageUrl).trim();
  const text = collapseText(
    doc.rawHtml?.trim() ? stripTags(doc.rawHtml) : doc.textContent
  );
  if (text.length < 40) {
    throw new Error('拉卡拉旧版文档接口返回为空，或正文为需登录内容');
  }
  const content = `来源: ${pageUrl}\n\n${text}`.slice(0, 200_000);
  return { title: title.slice(0, 256), content };
}

function looksLikeSpaShell(html: string): boolean {
  return (
    /id="__NUXT_DATA__"|__nuxt|id="root"|id="app"/i.test(html) &&
    !/<article[\s>]/i.test(html)
  );
}

export async function fetchUrlAsKnowledge(rawUrl: string): Promise<UrlFetchResult> {
  const safe = await assertSafePublicUrl(rawUrl);
  const canonical = canonicalizeUrl(safe.toString());

  const lakala = await tryFetchLakalaOpenDocument(canonical);
  if (lakala) {
    return {
      url: canonical,
      title: lakala.title,
      content: lakala.content,
      // 兼容旧字段：URL 入库已改为整篇一条，不再按字数预拆
      chunks: [{ title: lakala.title, content: lakala.content }],
    };
  }

  const { finalUrl, html } = await fetchOnce(canonical);
  const finalCanonical = canonicalizeUrl(finalUrl);
  try {
    const { title, content } = htmlToReadableDocument(html, finalCanonical);
    return {
      url: finalCanonical,
      title,
      content,
      chunks: [{ title, content }],
    };
  } catch (err) {
    if (looksLikeSpaShell(html)) {
      throw new Error(
        '该页面为前端渲染站点，静态抓取拿不到正文。若是拉卡拉开放平台文档（/open/document/数字ID）已支持接口解析；其他站点请改用手工粘贴，或后续再扩展专用解析。'
      );
    }
    throw err;
  }
}
