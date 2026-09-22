import { FetchClient, Config as FetchConfig } from 'coze-coding-dev-sdk';
import {
  extractOpenContentId,
  fetchOpenDocumentByContentId,
} from '@/lib/lakala-open-doc-fetch';
import { assertAllowedDocFetchUrl } from '@/lib/safe-fetch-url';

/** 抓取结果：拉卡拉 typedetails + filecon；页标题优先 filecon.uppercontent.pro_name，否则 typedetails.apiinfo */
export type DocContentPayload = {
  title: string;
  textContent: string;
  /** 官网文档展示名（filecon 优先，typedetails 兜底） */
  officialName?: string;
  officialNameCandidates?: string[];
  /** 拉卡拉 typedetails 原始 HTML，供规则解析 */
  rawHtml?: string;
  lakalaDocId?: string;
};

function htmlToText(html: string): string {
  return html
    .replace(/<script[\s\S]*?<\/script>/gi, ' ')
    .replace(/<style[\s\S]*?<\/style>/gi, ' ')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&nbsp;/g, ' ')
    .replace(/&amp;/g, '&')
    .replace(/\s+/g, ' ')
    .trim();
}

function extractIdFromHashRoute(hash: string): string | null {
  if (!hash.includes('/home/document/detail')) return null;
  const qIndex = hash.indexOf('?');
  if (qIndex < 0) return null;
  const query = new URLSearchParams(hash.slice(qIndex + 1));
  return query.get('id')?.trim() || null;
}

/** 从开放平台文档 URL 解析文档 id（支持哈希 SPA、路径 + 查询参数、/open/document/{id}） */
export function extractLakalaDocId(docUrl: string): string | null {
  try {
    const url = new URL(docUrl);
    const host = url.hostname.toLowerCase();
    if (host !== 'o.lakala.com' && host !== 'open.lakala.com') return null;

    const openDocMatch = url.pathname.match(/\/open\/document\/(\d+)\/?$/i);
    if (openDocMatch?.[1]) {
      return openDocMatch[1].trim();
    }
    if (url.pathname.includes('/document/detail')) {
      return url.searchParams.get('id')?.trim() || null;
    }
    return extractIdFromHashRoute(url.hash || '');
  } catch {
    return null;
  }
}

function collectLakalaMenuType1Optnames(leftMenu: unknown): string[] {
  const seen = new Set<string>();
  const walk = (node: unknown) => {
    if (!node) return;
    if (Array.isArray(node)) {
      node.forEach(walk);
      return;
    }
    if (typeof node === 'object') {
      const o = node as Record<string, unknown>;
      const type = o.type;
      const optname = o.optname;
      if (type === 1 && typeof optname === 'string') {
        const t = optname.trim();
        if (t && !seen.has(t)) {
          seen.add(t);
        }
      }
      walk(o.children);
    }
  };
  walk(leftMenu);
  return Array.from(seen);
}

/** 用正文与官网目录名做字面相关性打分（二字重叠 + 全名命中），用于排序候选简称 */
export function scoreLakalaMenuNameAgainstPlain(optname: string, plain: string): number {
  if (!optname.trim()) return 0;
  if (plain.includes(optname)) return 1000 + optname.length;
  let s = 0;
  for (let i = 0; i < optname.length - 1; i++) {
    if (plain.includes(optname.slice(i, i + 2))) s += 2;
  }
  return s;
}

/** 按与正文相关性排序官网接口简称，短的优先（更接近导航短名） */
export function rankLakalaOfficialNames(optnames: string[], plainText: string, limit = 18): string[] {
  const uniq = Array.from(new Set(optnames.map((s) => s.trim()).filter(Boolean)));
  const scored = uniq
    .map((name) => ({
      name,
      score: scoreLakalaMenuNameAgainstPlain(name, plainText),
    }))
    .sort((a, b) => {
      if (b.score !== a.score) return b.score - a.score;
      return a.name.length - b.name.length;
    });
  return scored.filter((x) => x.score > 0).slice(0, limit).map((x) => x.name);
}

/**
 * 若模型生成的 name 不在官网候选中，且候选第一名与正文匹配足够强，则改用官网简称。
 */
export function preferLakalaOfficialShortName(
  parsed: Record<string, unknown>,
  rankedCandidates: string[] | undefined,
  plainText: string
): void {
  if (!rankedCandidates?.length) return;
  const current = typeof parsed.name === 'string' ? parsed.name.trim() : '';
  if (rankedCandidates.includes(current)) return;
  const best = rankedCandidates[0];
  const strength = scoreLakalaMenuNameAgainstPlain(best, plainText);
  if (strength < 4) return;
  parsed.name = best;
}

/** 注入解析用户提示，约束 name 与官网左侧简称一致 */
export function formatOfficialNameCandidatesForPrompt(candidates: string[] | undefined): string {
  if (!candidates?.length) return '';
  const lines = candidates.map((n, i) => `${i + 1}. ${n}`).join('\n');
  return `\n\n【官网接口简称候选（文档中心左侧目录 type=1，已按与正文相关性排序）】\n${lines}\n\nname 必须从以上列表中择一，与官网导航完全一致；禁止使用「××接口」等自造冗长描述性标题。`;
}

/** 与浏览器 filecon 请求一致：uppercontent.pro_name 为文档页主标题（红框） */
async function fetchLakalaFilecon(
  docId: string
): Promise<{ proName: string; lowerHtml?: string } | null> {
  const types = ['1', '4'] as const;
  for (const type of types) {
    const endpoint = `https://o.lakala.com/api/index/filecon?type=${type}&id=${encodeURIComponent(docId)}`;
    try {
      const response = await fetch(endpoint, {
        method: 'GET',
        headers: {
          Accept: 'application/json,text/plain,*/*',
          'User-Agent':
            'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36',
          Referer: 'https://o.lakala.com/index.html',
        },
        cache: 'no-store',
      });
      if (!response.ok) continue;

      let payload: unknown;
      try {
        payload = await response.json();
      } catch {
        continue;
      }
      if (!payload || typeof payload !== 'object') continue;
      const root = payload as Record<string, unknown>;
      const st = root.status;
      if (st !== undefined && st !== null && String(st) !== '0000') continue;

      const upper = root.uppercontent;
      let proName = '';
      if (upper && typeof upper === 'object') {
        const u = upper as Record<string, unknown>;
        if (typeof u.pro_name === 'string' && u.pro_name.trim()) {
          proName = u.pro_name.trim();
        }
      }
      if (!proName && typeof root.pro_name === 'string' && root.pro_name.trim()) {
        proName = root.pro_name.trim();
      }

      let lowerHtml: string | undefined;
      const lower = root.lowercontent;
      if (lower && typeof lower === 'object') {
        const l = lower as Record<string, unknown>;
        if (typeof l.content === 'string' && l.content.trim()) {
          lowerHtml = l.content;
        }
      }

      if (proName || lowerHtml) {
        return { proName, lowerHtml };
      }
    } catch {
      // try next type
    }
  }
  return null;
}

type TypedetailsPayload = {
  textContent: string;
  rawHtml: string;
  officialNameFromApiinfo: string;
  officialNameCandidates?: string[];
};

async function fetchLakalaTypedetails(
  docId: string
): Promise<TypedetailsPayload | null> {
  const endpoint = `https://o.lakala.com/api/index/typedetails?type=3&pro_id=${encodeURIComponent(docId)}`;
  const response = await fetch(endpoint, {
    method: 'GET',
    headers: {
      Accept: 'application/json,text/plain,*/*',
      'User-Agent':
        'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36',
      Referer: 'https://o.lakala.com/index.html',
    },
    cache: 'no-store',
  });
  if (!response.ok) return null;

  let payload: unknown;
  try {
    payload = await response.json();
  } catch {
    return null;
  }

  if (!payload || typeof payload !== 'object') return null;
  const root = payload as Record<string, unknown>;
  const apiInfo = (root.apiinfo || {}) as Record<string, unknown>;
  const officialNameFromApiinfo = (() => {
    const n1 = typeof apiInfo.pro_name === 'string' ? apiInfo.pro_name.trim() : '';
    if (n1) return n1;
    const n2 = typeof apiInfo.optname === 'string' ? apiInfo.optname.trim() : '';
    if (n2) return n2;
    const n3 = typeof root.pro_name === 'string' ? root.pro_name.trim() : '';
    if (n3) return n3;
    return '';
  })();
  const rawHtml = typeof apiInfo.content === 'string' ? apiInfo.content : '';
  if (!rawHtml.trim()) return null;

  const textContent = htmlToText(rawHtml);
  if (!textContent) return null;

  const menuOptnames = collectLakalaMenuType1Optnames(root.left_menu);
  const officialNameCandidates = rankLakalaOfficialNames(menuOptnames, textContent, 18);

  return {
    textContent,
    rawHtml,
    officialNameFromApiinfo,
    officialNameCandidates: officialNameCandidates.length ? officialNameCandidates : undefined,
  };
}

/** 判断 HTML 是否像 API 接口文档（用于在 typedetails / filecon 间择优） */
export function scoreApiDocHtml(html: string): number {
  if (!html?.trim()) return 0;
  let score = 0;
  if (/\/api\/v\d+\//i.test(html)) score += 10;
  const tableCount = html.match(/<table/gi)?.length ?? 0;
  score += tableCount * 2;
  if (/请求参数|返回参数|请求业务参数|返回业务参数|reqData|respData|请求接口|请求URL/i.test(html)) {
    score += 5;
  }
  if (/字段名称|字段名/.test(html)) score += 3;
  if (/调用地址|请求地址|请求URL/.test(html)) score += 2;
  return score;
}

function pickApiDocHtml(typedetailsHtml?: string, fileconLowerHtml?: string): string {
  const tdScore = scoreApiDocHtml(typedetailsHtml || '');
  const fcScore = scoreApiDocHtml(fileconLowerHtml || '');
  if (fcScore > tdScore) return fileconLowerHtml || '';
  return typedetailsHtml || fileconLowerHtml || '';
}

/** 合并 filecon（页标题）与 typedetails（正文），标题优先 filecon */
async function fetchLakalaDocById(docId: string): Promise<DocContentPayload | null> {
  const [filecon, typedetails] = await Promise.all([
    fetchLakalaFilecon(docId),
    fetchLakalaTypedetails(docId),
  ]);

  const officialName =
    (filecon?.proName && filecon.proName.trim()) ||
    typedetails?.officialNameFromApiinfo ||
    '';

  const rawHtml = pickApiDocHtml(typedetails?.rawHtml, filecon?.lowerHtml);
  if (!rawHtml.trim()) return null;

  const textContent = htmlToText(rawHtml);
  if (!textContent.trim()) return null;

  return {
    title: officialName || `拉卡拉文档-${docId}`,
    textContent,
    officialName: officialName || undefined,
    officialNameCandidates: typedetails?.officialNameCandidates,
    rawHtml,
    lakalaDocId: docId,
  };
}

/**
 * 拉卡拉 SPA 文档页需走 typedetails 接口；其余 URL 仅允许白名单域名后走 SDK/原生 fetch。
 */
export async function fetchDocContentWithFallback(
  docUrl: string,
  customHeaders: Record<string, string>
): Promise<DocContentPayload> {
  const safeUrl = assertAllowedDocFetchUrl(docUrl);

  const openContentId = extractOpenContentId(safeUrl);
  if (openContentId) {
    try {
      const openDoc = await fetchOpenDocumentByContentId(openContentId);
      if (openDoc) {
        return openDoc;
      }
    } catch (error) {
      console.error('[lakala-doc-fetch] open document fetch failed:', error);
      throw error instanceof Error
        ? error
        : new Error('获取新版开放平台文档失败，请检查网络或稍后重试');
    }
  }

  const lakalaDocId = extractLakalaDocId(safeUrl);
  if (lakalaDocId) {
    try {
      const lakalaDoc = await fetchLakalaDocById(lakalaDocId);
      if (lakalaDoc) {
        return lakalaDoc;
      }
    } catch {
      // 拉卡拉专用接口失败时继续走通用链路
    }
  }

  try {
    const sdkClient = new FetchClient(new FetchConfig(), customHeaders);
    const sdkResp = await sdkClient.fetch(safeUrl);
    if (sdkResp.status_code === 0) {
      const contentItems = Array.isArray(sdkResp.content) ? sdkResp.content : [];
      const text = contentItems
        .filter((item) => item.type === 'text')
        .map((item) => item.text)
        .join('\n')
        .trim();
      if (text) {
        return { title: sdkResp.title || '未知', textContent: text };
      }
    }
  } catch {
    // SDK抓取失败时降级到原生抓取
  }

  const response = await fetch(safeUrl, {
    method: 'GET',
    headers: {
      'User-Agent':
        'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36',
      Accept: 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
    },
    redirect: 'error',
  });
  if (!response.ok) {
    throw new Error(`文档页面请求失败: ${response.status} ${response.statusText}`);
  }
  const html = await response.text();
  const titleMatch = html.match(/<title[^>]*>([\s\S]*?)<\/title>/i);
  const title = titleMatch?.[1]?.trim() || '未知';
  const textContent = htmlToText(html);
  if (!textContent) {
    throw new Error('文档内容为空');
  }
  return { title, textContent };
}
