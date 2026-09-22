const DEFAULT_OPEN_DOC_API_BASE =
  process.env.LAKALA_OPEN_DOC_API_BASE || 'https://m2.lakala.com/m/parnter';

export type OpenDocContentPayload = {
  title: string;
  textContent: string;
  officialName?: string;
  rawHtml?: string;
  lakalaDocId?: string;
};

type OpenContentDetailRow = {
  contentName?: string;
  contentType?: string;
  contentId?: number;
  textDetail?: string;
};

type OpenContentDetailResponse = {
  code?: string;
  message?: string;
  success?: boolean;
  data?: OpenContentDetailRow[];
};

/** 是否为新版开放平台文档 URL：/open/document/{contentId} */
export function extractOpenContentId(docUrl: string): string | null {
  try {
    const url = new URL(docUrl);
    const host = url.hostname.toLowerCase();
    if (host !== 'o.lakala.com' && host !== 'open.lakala.com') return null;
    const match = url.pathname.match(/\/open\/document\/(\d+)\/?$/i);
    return match?.[1]?.trim() || null;
  } catch {
    return null;
  }
}

function parseTextDetailHtml(textDetail: string): { html: string; sectionName?: string } | null {
  const raw = textDetail.trim();
  if (!raw) return null;

  try {
    const parsed = JSON.parse(raw) as Record<string, unknown> | unknown[];
    // 单段：{ name, description }
    if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
      const description =
        typeof (parsed as Record<string, unknown>).description === 'string'
          ? String((parsed as Record<string, unknown>).description)
          : '';
      if (!description.trim()) return null;
      const sectionName =
        typeof (parsed as Record<string, unknown>).name === 'string'
          ? String((parsed as Record<string, unknown>).name)
          : undefined;
      return { html: description, sectionName };
    }
    // 多段：[{ name, description }, ...]
    if (Array.isArray(parsed)) {
      const parts: string[] = [];
      let sectionName: string | undefined;
      for (const item of parsed) {
        if (!item || typeof item !== 'object') continue;
        const row = item as Record<string, unknown>;
        const description = typeof row.description === 'string' ? row.description : '';
        if (!description.trim()) continue;
        const name = typeof row.name === 'string' ? row.name.trim() : '';
        if (!sectionName && name) sectionName = name;
        parts.push(name ? `<h2>${name}</h2>${description}` : description);
      }
      if (parts.length === 0) return null;
      return { html: parts.join('\n'), sectionName };
    }
  } catch {
    // textDetail 有时直接是 HTML（如「关于我们」）
  }

  if (/<[a-z][\s\S]*>/i.test(raw)) {
    return { html: raw };
  }
  return null;
}

type ContentDetailAttempt = {
  html: string;
  officialName: string;
  typeUsed: string;
};

async function requestContentDetail(
  contentId: string,
  type?: string
): Promise<ContentDetailAttempt | null> {
  const qs = new URLSearchParams({ contentId });
  if (type) qs.set('type', type);
  const endpoint = `${DEFAULT_OPEN_DOC_API_BASE}/o/web/content/detail?${qs.toString()}`;
  const response = await fetch(endpoint, {
    method: 'GET',
    headers: {
      Accept: 'application/json,text/plain,*/*',
      Referer: `https://o.lakala.com/open/document/${contentId}`,
      Origin: 'https://o.lakala.com',
      'User-Agent':
        'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36',
    },
    cache: 'no-store',
  });

  if (!response.ok) {
    throw new Error(`新版文档接口请求失败: ${response.status} ${response.statusText}`);
  }

  let payload: OpenContentDetailResponse;
  try {
    payload = (await response.json()) as OpenContentDetailResponse;
  } catch {
    throw new Error('新版文档接口返回非 JSON');
  }

  const ok = payload.code === '000000' || payload.success === true;
  if (!ok) {
    throw new Error(payload.message || '新版文档接口返回失败');
  }

  const rows = Array.isArray(payload.data) ? payload.data : [];
  if (rows.length === 0) return null;

  let officialName = '';
  const sectionHtmls: string[] = [];

  for (const row of rows) {
    if (!officialName && typeof row.contentName === 'string' && row.contentName.trim()) {
      officialName = row.contentName.trim();
    }
    if (!row.textDetail) continue;
    const parsed = parseTextDetailHtml(row.textDetail);
    if (parsed?.html) {
      sectionHtmls.push(parsed.html);
    }
  }

  const html = sectionHtmls.join('\n');
  if (!html.trim()) return null;

  return {
    html,
    officialName,
    typeUsed: type || 'default',
  };
}

/** 与 lakala-doc-fetch.scoreApiDocHtml 同口径，用于在 type=api / 无 type 候选间择优 */
function scoreOpenDocHtml(html: string): number {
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

function typePreference(typeUsed: string): number {
  // 同分时与官网一致：优先 type=api（/open/document/{id} 页面对分类/同名 ID 走 api）；
  // 仅当 api 无正文或分数更低时才用无 type / doc（真实 contentId，如 483）
  if (typeUsed === 'api') return 2;
  if (typeUsed === 'doc') return 1;
  return 0;
}

/**
 * 新版文档站：通过 m2.lakala.com 内容接口获取正文 HTML。
 *
 * URL 中的数字可能是分类 ID（如 /document/1200 = 收银台订单创建），
 * 官网前端会带 type=api 请求；也可能是真实 contentId（如 483），此时 type=api 为空需回退无 type。
 * 注意：同一数字在 type=api 与无 type 下可能返回完全不同的接口（如 1624：api=下载中心任务请求，
 * 无 type=文件上传）；必须以官网行为为准优先 api，并用「像不像接口文档」打分排除「关于我们」等壳页。
 */
export async function fetchOpenDocumentByContentId(
  contentId: string
): Promise<OpenDocContentPayload | null> {
  const typeOrder: Array<string | undefined> = ['api', undefined, 'doc'];
  const attempts: ContentDetailAttempt[] = [];
  let lastError: Error | null = null;

  for (const type of typeOrder) {
    try {
      const attempt = await requestContentDetail(contentId, type);
      if (attempt) attempts.push(attempt);
    } catch (err) {
      lastError = err instanceof Error ? err : new Error(String(err));
    }
  }

  if (attempts.length === 0) {
    if (lastError) throw lastError;
    return null;
  }

  attempts.sort((a, b) => {
    const scoreDiff = scoreOpenDocHtml(b.html) - scoreOpenDocHtml(a.html);
    if (scoreDiff !== 0) return scoreDiff;
    const prefDiff = typePreference(b.typeUsed) - typePreference(a.typeUsed);
    if (prefDiff !== 0) return prefDiff;
    return b.html.length - a.html.length;
  });

  const best = attempts[0];

  const textContent = best.html
    .replace(/<script[\s\S]*?<\/script>/gi, ' ')
    .replace(/<style[\s\S]*?<\/style>/gi, ' ')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&nbsp;/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();

  return {
    title: best.officialName || `拉卡拉文档-${contentId}`,
    textContent,
    officialName: best.officialName || undefined,
    rawHtml: best.html,
    lakalaDocId: contentId,
  };
}
