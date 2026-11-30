/**
 * RAG 文档知识域（逻辑分区标签）。
 * api-doc 只是知识类型之一，不是执行引擎；调接口走连接器 / Skill。
 * 边界靠 Open 应用 entitlement 控制可调用哪些 Agent，不靠代码写死「能力包」。
 */

export const RAG_KNOWLEDGE_DOMAINS = [
  'api-doc',
  'onboarding',
  'ops-sop',
  'recon',
  'general',
] as const;

export type RagKnowledgeDomain = (typeof RAG_KNOWLEDGE_DOMAINS)[number];

export function isRagKnowledgeDomain(
  value: string | null | undefined
): value is RagKnowledgeDomain {
  return RAG_KNOWLEDGE_DOMAINS.includes(value as RagKnowledgeDomain);
}

export function normalizeRagKnowledgeDomain(
  value: string | null | undefined,
  fallback: RagKnowledgeDomain = 'general'
): RagKnowledgeDomain {
  if (isRagKnowledgeDomain(value)) return value;
  return fallback;
}

/** API 档案投影固定落入 api-doc */
export const API_ARCHIVE_KNOWLEDGE_DOMAIN: RagKnowledgeDomain = 'api-doc';

/**
 * 按来源推断默认知识域（写入时打标）
 */
export function defaultDomainForSourceType(
  sourceType: string | null | undefined
): RagKnowledgeDomain {
  if (sourceType === 'api_config') return 'api-doc';
  if (sourceType === 'url') return 'onboarding';
  return 'general';
}
