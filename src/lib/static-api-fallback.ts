import { staticApiConfigs, apiCategories as staticCategories } from '@/data/static-api-config';
import { parseParamGroupsFromConfig } from '@/lib/param-groups';
import type { ApiCategory, ApiDocument } from '@/types/api-docs';

/** 数据库不可用时，前端用静态配置兜底 API 列表 */
export function getStaticApiDocumentsFallback(): {
  documents: ApiDocument[];
  categories: ApiCategory[];
} {
  const documents = staticApiConfigs.map((config) => ({
    id: config.api_id,
    apiId: config.api_id,
    name: config.name,
    description: config.description || '',
    method: config.method as ApiDocument['method'],
    path: config.path,
    category: config.category,
    tags: config.tags || [],
    docUrl: config.doc_url || '',
    testUrl: '',
    prodUrl: '',
    sortOrder: config.sort_order ?? 0,
    requestParams: config.request_params || [],
    paramGroups: parseParamGroupsFromConfig(undefined),
    responseFields: config.response_fields || [],
    responseExample: config.response_example || {},
    errorCodes: config.error_codes || [],
    notes: config.notes || [],
  })) as ApiDocument[];

  return { documents, categories: staticCategories as ApiCategory[] };
}
