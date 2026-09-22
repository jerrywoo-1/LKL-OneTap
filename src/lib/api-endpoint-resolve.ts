import type { ApiDocument } from '@/types/api-docs';
import { getApiEndpoint, type ApiEndpoint } from '@/data/api-endpoints';

/** 拉卡拉开放平台固定网关（与调试面板、历史档案一致） */
export const LAKALA_API_TEST_ORIGIN = 'https://test.wsmsd.cn/sit';
export const LAKALA_API_PROD_ORIGIN = 'https://s2.lakala.com';

/** 由固定域名 + API path 拼出完整请求地址 */
export function buildFullApiUrl(origin: string, apiPath: string): string {
  const p = apiPath.trim();
  if (!p) return '';
  if (/^https?:\/\//i.test(p)) return p;
  const base = origin.replace(/\/$/, '');
  return `${base}${p.startsWith('/') ? p : `/${p}`}`;
}

export function buildDefaultEndpointUrlsFromPath(apiPath: string): {
  testUrl: string;
  prodUrl: string;
} {
  return {
    testUrl: buildFullApiUrl(LAKALA_API_TEST_ORIGIN, apiPath),
    prodUrl: buildFullApiUrl(LAKALA_API_PROD_ORIGIN, apiPath),
  };
}

/** 从 notes 条目中解析测试/生产 URL（兼容历史数据） */
export function parseEndpointFromNotes(notes?: string[]): Partial<ApiEndpoint> {
  const result: Partial<ApiEndpoint> = {};
  for (const note of notes || []) {
    const testMatch = note.match(/测试环境(?:外网)?URL[：:]\s*(https?:\/\/\S+)/i);
    const prodMatch = note.match(/生产环境URL[：:]\s*(https?:\/\/\S+)/i);
    if (testMatch?.[1]) result.test = testMatch[1].replace(/[.,;]+$/, '');
    if (prodMatch?.[1]) result.production = prodMatch[1].replace(/[.,;]+$/, '');
  }
  return result;
}

type EndpointSource = Pick<ApiDocument, 'apiId' | 'id' | 'path' | 'testUrl' | 'prodUrl' | 'notes'>;

/** 解析 API 测试/生产地址：DB 字段 → notes → 静态配置 */
export function resolveApiEndpoint(doc: EndpointSource): ApiEndpoint | null {
  const test = doc.testUrl?.trim();
  const production = doc.prodUrl?.trim();
  if (test || production) {
    return { test: test || '', production: production || '' };
  }

  const fromNotes = parseEndpointFromNotes(doc.notes);
  if (fromNotes.test || fromNotes.production) {
    return {
      test: fromNotes.test || '',
      production: fromNotes.production || '',
    };
  }

  return getApiEndpoint(doc.apiId || doc.id);
}

/** 表单初始值：合并文档字段与各层兜底 */
export function buildInitialEndpointUrls(doc: ApiDocument): {
  testUrl: string;
  prodUrl: string;
} {
  if (doc.testUrl?.trim() || doc.prodUrl?.trim()) {
    return {
      testUrl: doc.testUrl?.trim() || '',
      prodUrl: doc.prodUrl?.trim() || '',
    };
  }
  const fromNotes = parseEndpointFromNotes(doc.notes);
  if (fromNotes.test || fromNotes.production) {
    return {
      testUrl: fromNotes.test || '',
      prodUrl: fromNotes.production || '',
    };
  }
  const pathTrimmed = doc.path?.trim();
  if (pathTrimmed) {
    return buildDefaultEndpointUrlsFromPath(pathTrimmed);
  }
  const staticEp = getApiEndpoint(doc.apiId || doc.id);
  return {
    testUrl: staticEp?.test || '',
    prodUrl: staticEp?.production || '',
  };
}

/**
 * 按凭证网关环境选择真实请求 URL（档案字段 → notes → 按 path 拼默认域名）。
 * 不模拟、不写死业务 path；缺对应环境地址时返回明确错误。
 */
export function resolveRequestUrlByGatewayEnv(options: {
  env: 'test' | 'prod';
  apiId: string;
  path: string;
  testUrl?: string | null;
  prodUrl?: string | null;
  notes?: string[] | null;
}): { url: string; env: 'test' | 'prod' } | { error: string } {
  const notes = Array.isArray(options.notes) ? options.notes : undefined;
  const endpoint = resolveApiEndpoint({
    apiId: options.apiId,
    id: options.apiId,
    path: options.path,
    testUrl: options.testUrl ?? undefined,
    prodUrl: options.prodUrl ?? undefined,
    notes,
  });
  const defaults = options.path.trim()
    ? buildDefaultEndpointUrlsFromPath(options.path)
    : { testUrl: '', prodUrl: '' };

  if (options.env === 'prod') {
    const url =
      endpoint?.production?.trim() || defaults.prodUrl.trim() || '';
    if (!url) {
      return {
        error:
          '未配置生产环境请求地址，请在 API 基础档案填写 prod_url，或确认 path 可拼出生产网关',
      };
    }
    return { url, env: 'prod' };
  }

  const url = endpoint?.test?.trim() || defaults.testUrl.trim() || '';
  if (!url) {
    return {
      error:
        '未配置测试环境请求地址，请在 API 基础档案填写 test_url，或确认 path 可拼出测试网关',
    };
  }
  return { url, env: 'test' };
}
