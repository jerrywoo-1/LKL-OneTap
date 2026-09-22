/**
 * 知识库链接规范化（浏览器 / Node 均可）：保留拉卡拉文档身份。
 */

export function normalizeKnowledgeUrl(raw: string): string {
  const trimmed = raw.trim();
  let u: URL;
  try {
    u = new URL(trimmed);
  } catch {
    throw new Error('链接格式无效');
  }

  const host = u.hostname.toLowerCase();
  const isLakala = host === 'o.lakala.com' || host === 'open.lakala.com';
  if (isLakala) {
    const openMatch = u.pathname.match(/\/open\/document\/(\d+)\/?$/i);
    if (openMatch?.[1]) {
      return `https://o.lakala.com/open/document/${openMatch[1]}`;
    }
    let docId: string | null = null;
    if (u.pathname.includes('/document/detail')) {
      docId = u.searchParams.get('id')?.trim() || null;
    }
    if (!docId && u.hash.includes('/home/document/detail')) {
      const qIndex = u.hash.indexOf('?');
      if (qIndex >= 0) {
        docId = new URLSearchParams(u.hash.slice(qIndex + 1)).get('id')?.trim() || null;
      }
    }
    if (docId) {
      // 旧版 SPA 与开放文档 id 体系不同，保留稳定 hash 形态供抓取侧识别
      return `https://o.lakala.com/#/home/document/detail?id=${docId}`;
    }
  }

  u.hash = '';
  const drop = ['utm_source', 'utm_medium', 'utm_campaign', 'utm_term', 'utm_content', 'spm', 'scm'];
  for (const k of drop) u.searchParams.delete(k);
  return u.toString();
}
