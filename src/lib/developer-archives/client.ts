/**
 * 开发者平台 Archives Open API 只读客户端（ark_ Key）。
 * 文档：API 档案库对接 → 冷启动 / 增量拉取 → OneTap RAG。
 */

export type ArchiveListItem = {
  api_id: string;
  name: string;
  method: string;
  path: string;
  category: string;
  category_name?: string;
  description?: string;
  doc_url?: string;
  content_hash: string;
  updated_at: string;
  is_active?: boolean;
};

export type ArchiveRagDocument = {
  api_id: string;
  title: string;
  content: string;
  keywords?: string;
  content_hash: string;
  category?: string;
  category_name?: string;
  method?: string;
  path?: string;
  doc_url?: string;
  updated_at?: string;
};

export type ArchiveProduct = {
  id: string;
  name: string;
  description?: string;
  icon?: string;
  sort_order?: number;
  api_count?: number;
};

export type ArchiveExportResult = {
  view: string;
  count: number;
  documents: ArchiveRagDocument[];
  missing?: string[];
  inactive?: string[];
};

type Envelope<T> = {
  success?: boolean;
  code?: string;
  message?: string;
  request_id?: string;
  data?: T;
};

function trimSlash(url: string): string {
  return url.replace(/\/+$/, '');
}

export function getArchivesClientConfig(): {
  baseUrl: string;
  appKey: string;
} {
  const baseUrl = trimSlash(
    String(process.env.ARCHIVE_BASE_URL || '').trim() ||
      'https://developer.lakala.com/developer'
  );
  const appKey = String(process.env.ARCHIVE_APP_KEY || '').trim();
  return { baseUrl, appKey };
}

export function isArchivesClientConfigured(): boolean {
  const { appKey } = getArchivesClientConfig();
  return appKey.startsWith('ark_');
}

async function archivesFetch<T>(
  path: string,
  init?: RequestInit & { query?: Record<string, string | number | undefined> }
): Promise<{ data: T; requestId: string | null }> {
  const { baseUrl, appKey } = getArchivesClientConfig();
  if (!appKey.startsWith('ark_')) {
    throw new Error(
      '未配置 ARCHIVE_APP_KEY（须以 ark_ 开头）。请到开发者平台「API档案库对接」开通后写入环境变量。'
    );
  }

  const url = new URL(
    path.startsWith('http') ? path : `${baseUrl}${path.startsWith('/') ? '' : '/'}${path}`
  );
  if (init?.query) {
    for (const [k, v] of Object.entries(init.query)) {
      if (v === undefined || v === '') continue;
      url.searchParams.set(k, String(v));
    }
  }

  const headers = new Headers(init?.headers);
  headers.set('Authorization', `Bearer ${appKey}`);
  if (init?.body && !headers.has('Content-Type')) {
    headers.set('Content-Type', 'application/json');
  }

  const response = await fetch(url.toString(), {
    ...init,
    headers,
    cache: 'no-store',
  });
  const requestId = response.headers.get('x-request-id');
  let json: Envelope<T> | null = null;
  try {
    json = (await response.json()) as Envelope<T>;
  } catch {
    throw new Error(
      `Archives API 响应非 JSON（HTTP ${response.status}${requestId ? `，request_id=${requestId}` : ''}）`
    );
  }
  const rid = json.request_id || requestId;
  if (!response.ok || json.success === false) {
    const code = json.code || `HTTP_${response.status}`;
    const msg = json.message || response.statusText || 'Archives API 调用失败';
    throw new Error(`${msg}（${code}${rid ? `，request_id=${rid}` : ''}）`);
  }
  if (json.data === undefined) {
    throw new Error(`Archives API 无 data（${rid ? `request_id=${rid}` : '无 request_id'}）`);
  }
  return { data: json.data, requestId: rid || null };
}

export async function listArchiveProducts(): Promise<ArchiveProduct[]> {
  const { data } = await archivesFetch<{ products: ArchiveProduct[] }>(
    '/api/v1/archives/products'
  );
  return Array.isArray(data.products) ? data.products : [];
}

export async function listArchives(params?: {
  page?: number;
  pageSize?: number;
  q?: string;
  product?: string;
  category?: string;
  updatedSince?: string;
}): Promise<{
  items: ArchiveListItem[];
  total: number;
  page: number;
  pageSize: number;
}> {
  const { data } = await archivesFetch<{
    items: ArchiveListItem[];
    total: number;
    page: number;
    pageSize: number;
  }>('/api/v1/archives', {
    query: {
      page: params?.page ?? 1,
      page_size: params?.pageSize ?? 50,
      q: params?.q,
      product: params?.product,
      category: params?.category,
      updated_since: params?.updatedSince,
    },
  });
  return {
    items: Array.isArray(data.items) ? data.items : [],
    total: Number(data.total) || 0,
    page: Number(data.page) || 1,
    pageSize: Number(data.pageSize) || 50,
  };
}

/** 拉全部分页列表（候选勾选 / 增量索引） */
export async function listAllArchives(params?: {
  q?: string;
  product?: string;
  updatedSince?: string;
}): Promise<ArchiveListItem[]> {
  const pageSize = 200;
  let page = 1;
  const out: ArchiveListItem[] = [];
  for (;;) {
    const batch = await listArchives({
      page,
      pageSize,
      q: params?.q,
      product: params?.product,
      updatedSince: params?.updatedSince,
    });
    out.push(...batch.items);
    if (out.length >= batch.total || batch.items.length === 0) break;
    page += 1;
    if (page > 200) break;
  }
  return out;
}

export async function getArchiveRag(apiId: string): Promise<ArchiveRagDocument> {
  const id = encodeURIComponent(String(apiId || '').trim());
  const { data } = await archivesFetch<ArchiveRagDocument>(
    `/api/v1/archives/${id}`,
    { query: { view: 'rag' } }
  );
  return data;
}

export async function exportArchivesRag(apiIds?: string[]): Promise<ArchiveExportResult> {
  const { data } = await archivesFetch<ArchiveExportResult>(
    '/api/v1/archives/export',
    {
      method: 'POST',
      body: JSON.stringify({
        api_ids: Array.isArray(apiIds) ? apiIds : [],
        view: 'rag',
      }),
    }
  );
  return {
    view: data.view || 'rag',
    count: Number(data.count) || (data.documents?.length ?? 0),
    documents: Array.isArray(data.documents) ? data.documents : [],
    missing: Array.isArray(data.missing) ? data.missing : [],
    inactive: Array.isArray(data.inactive) ? data.inactive : [],
  };
}
