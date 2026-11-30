import type { RagHistoryIsolation } from '@/lib/rag/embedding-settings';
import type { RagKnowledgeDomain } from '@/lib/rag-knowledge-domains';

/** OxAgent：类型与配置解析 */

export type RagAnswerStyle = 'balanced' | 'strict' | 'tutorial';

export type RagProviderConfig = {
  /** 回答生成用对话模型（可被会话切换覆盖） */
  api_key: string;
  base_url: string;
  chat_model: string;
  /** 检索改写 / 重排用默认模型（不跟会话切换） */
  pipeline_api_key: string;
  pipeline_base_url: string;
  pipeline_chat_model: string;
  /** 人设 / 补充提示 / 回答策略（来自 AI Agent，可选） */
  persona: string;
  system_prompt_extra: string;
  answer_style: RagAnswerStyle;
  /**
   * 检索知识域白名单；null = 不过滤。
   * 对客边界靠 APP entitlement，不靠写死能力包。
   */
  knowledge_domains: RagKnowledgeDomain[] | null;
  /** 向量/检索（来自 RAG 知识库设置） */
  embedding_api_key: string;
  embedding_base_url: string;
  embedding_model: string;
  embedding_dimensions: number | null;
  top_k: number;
  /** 检索前查询改写（默认开） */
  query_rewrite_enabled: boolean;
  /** 检索后重排（默认开） */
  rerank_enabled: boolean;
  exact_floor: number;
  candidate_multiplier: number;
  history_turns: number;
  history_isolation: RagHistoryIsolation;
  enable_guide_summarize: boolean;
  enable_scenario_locked: boolean;
  /**
   * 是否连接系统 RAG 知识库（场景专家 config_values.use_rag）。
   * 缺省 true；false 时仅用人设 / Skill 指引对话，不跑检索。
   */
  use_rag: boolean;
};

/** 场景专家：是否连接系统知识库（缺省开启） */
export function parseAgentUseRag(
  raw: Record<string, string | number | boolean> | null | undefined
): boolean {
  const v = raw?.use_rag;
  if (v === false || v === 0 || v === '0' || v === 'false') return false;
  return true;
}

/** 知识条目来源：manual 手工；api_config API 档案；url 在线链接 */
export type RagDocumentSourceType = 'manual' | 'api_config' | 'url';

export type RagDocument = {
  id: number;
  title: string;
  content: string;
  source_type: RagDocumentSourceType;
  source_ref: string | null;
  /** 逻辑分区：api-doc / onboarding / ops-sop / recon / general */
  knowledge_domain: RagKnowledgeDomain;
  is_enabled: boolean;
  content_hash: string;
  keywords: string;
  embedding: number[] | null;
  embedding_model: string | null;
  created_at?: string;
  updated_at?: string;
};

/** 检索用记录（兼容原切块结构） */
export type RagChunkRecord = {
  id?: number;
  source_type: string;
  source_id: string;
  title: string;
  content: string;
  content_hash: string;
  keywords: string;
  embedding: number[] | null;
  embedding_model: string | null;
};

export type RagHit = {
  source_id: string;
  title: string;
  content: string;
  score: number;
  documentId?: number;
  sourceType?: string;
};

function trimUrl(raw: string, fallback: string): string {
  const v = (raw || '').trim() || fallback;
  return v.replace(/\/+$/, '');
}

/**
 * 仅解析会话 Agent 上的话术字段；
 * api_key / base_url / chat_model 优先由 resolveChatModelFromAgentConfig 注入，
 * 此处保留对旧版内联字段的解析作为回退。
 */
export function parseRagChatConfig(
  raw: Record<string, string | number | boolean> | null | undefined
): Pick<
  RagProviderConfig,
  | 'api_key'
  | 'base_url'
  | 'chat_model'
  | 'persona'
  | 'system_prompt_extra'
  | 'answer_style'
  | 'knowledge_domains'
  | 'use_rag'
> {
  const cfg = raw || {};
  const styleRaw = String(cfg.answer_style || 'balanced').trim();
  const answer_style: RagAnswerStyle =
    styleRaw === 'strict' || styleRaw === 'tutorial' ? styleRaw : 'balanced';
  return {
    api_key: String(cfg.api_key || '').trim(),
    base_url: trimUrl(String(cfg.base_url || ''), 'https://api.deepseek.com/v1'),
    chat_model: String(cfg.chat_model || 'deepseek-chat').trim(),
    persona: String(cfg.persona || '').trim().slice(0, 800),
    system_prompt_extra: String(cfg.system_prompt_extra || '').trim().slice(0, 4000),
    answer_style,
    knowledge_domains: null,
    use_rag: parseAgentUseRag(cfg),
  };
}

/** @deprecated 使用 resolveRagProviderConfig；保留兼容旧调用 */
export function parseRagProviderConfig(
  raw: Record<string, string | number | boolean> | null | undefined
): RagProviderConfig {
  const chat = parseRagChatConfig(raw);
  const cfg = raw || {};
  const topKRaw = Number(cfg.top_k);
  const embKey = String(cfg.embedding_api_key || '').trim();
  const embBase = String(cfg.embedding_base_url || '').trim();
  const dimRaw = Number(cfg.embedding_dimensions);
  return {
    ...chat,
    pipeline_api_key: chat.api_key,
    pipeline_base_url: chat.base_url,
    pipeline_chat_model: chat.chat_model,
    embedding_api_key: embKey || chat.api_key,
    embedding_base_url: embBase ? trimUrl(embBase, chat.base_url) : chat.base_url,
    embedding_model: String(cfg.embedding_model || '').trim(),
    embedding_dimensions:
      Number.isFinite(dimRaw) && dimRaw > 0 ? Math.min(4096, Math.floor(dimRaw)) : null,
    top_k: Number.isFinite(topKRaw) && topKRaw > 0 ? Math.min(20, Math.floor(topKRaw)) : 6,
    query_rewrite_enabled: cfg.query_rewrite_enabled !== false && cfg.query_rewrite_enabled !== 0,
    rerank_enabled: cfg.rerank_enabled !== false && cfg.rerank_enabled !== 0,
    exact_floor: 8,
    candidate_multiplier: 3,
    history_turns: 10,
    history_isolation: 'balanced',
    enable_guide_summarize: true,
    enable_scenario_locked: true,
    use_rag: chat.use_rag,
  };
}

/** 解析后的向量调用凭证 */
export function getEmbeddingEndpoint(config: RagProviderConfig): {
  apiKey: string;
  baseUrl: string;
  model: string;
  dimensions: number | null;
} {
  return {
    apiKey: config.embedding_api_key,
    baseUrl: config.embedding_base_url,
    model: config.embedding_model,
    dimensions: config.embedding_dimensions,
  };
}

export function documentToChunkRecord(doc: RagDocument): RagChunkRecord {
  let sourceId = doc.source_ref || `doc_${doc.id}`;
  if (doc.source_type === 'api_config' && doc.source_ref) {
    const hash = doc.source_ref.indexOf('#');
    sourceId = hash >= 0 ? doc.source_ref.slice(0, hash) : doc.source_ref;
  }
  return {
    id: doc.id,
    source_type: doc.source_type,
    source_id: sourceId,
    title: doc.title,
    content: doc.content,
    content_hash: doc.content_hash,
    keywords: doc.keywords,
    embedding: doc.embedding,
    embedding_model: doc.embedding_model,
  };
}
