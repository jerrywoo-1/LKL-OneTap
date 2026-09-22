import { getAiChannelByCode, listAiChannels } from '@/lib/ai-channel-db';
import { resolveChatModelFromAgentConfig } from '@/lib/ai-model-provider-store';
import { getRagEmbeddingSettings } from '@/lib/rag/embedding-settings';
import { normalizeOpenAiBaseUrl } from '@/lib/rag/openai-compatible';
import {
  parseRagChatConfig,
  type RagProviderConfig,
} from '@/lib/rag/types';

/**
 * 合并：AI Agent（话术）+ 模型提供方（对话连接）+ RAG 知识库设置（向量/检索）
 * @param answerModelProviderId 会话选择的回答模型（须在 Agent 白名单内）；改写/重排仍用默认模型
 */
export async function resolveRagProviderConfig(
  channelCode?: string | null,
  options?: { answerModelProviderId?: string | null }
): Promise<RagProviderConfig> {
  let chatRaw: Record<string, string | number | boolean> | null = null;

  if (channelCode) {
    const row = await getAiChannelByCode(channelCode);
    if (!row || row.provider !== 'openai_rag') {
      throw new Error('指定渠道不是 OxAgent Provider');
    }
    chatRaw = row.config_values;
  } else {
    const channels = await listAiChannels('home_ai');
    const rag =
      channels.find((c) => c.provider === 'openai_rag' && c.is_enabled) ||
      channels.find((c) => c.provider === 'openai_rag');
    if (!rag) {
      throw new Error(
        '请先在「系统设置 → AI Agent → Agent」中新增并启用一个 OxAgent，并在「会话模型」中配置对话模型'
      );
    }
    chatRaw = rag.config_values;
  }

  const chatMeta = parseRagChatConfig(chatRaw);
  const resolved = await resolveChatModelFromAgentConfig(chatRaw, {
    answerModelProviderId: options?.answerModelProviderId,
  });

  const emb = await getRagEmbeddingSettings();
  const embKey = emb.embedding_api_key || resolved.pipeline.api_key;
  const embBaseRaw = emb.embedding_base_url || resolved.pipeline.base_url;
  let embBase = embBaseRaw.replace(/\/+$/, '');
  try {
    if (embBaseRaw.trim()) embBase = normalizeOpenAiBaseUrl(embBaseRaw);
  } catch {
    embBase = embBaseRaw.replace(/^(https?):\/(?!\/)/i, '$1://').replace(/\/+$/, '');
  }

  return {
    ...chatMeta,
    api_key: resolved.answer.api_key,
    base_url: resolved.answer.base_url,
    chat_model: resolved.answer.chat_model,
    pipeline_api_key: resolved.pipeline.api_key,
    pipeline_base_url: resolved.pipeline.base_url,
    pipeline_chat_model: resolved.pipeline.chat_model,
    embedding_api_key: embKey,
    embedding_base_url: embBase,
    embedding_model: emb.embedding_model,
    embedding_dimensions: emb.embedding_dimensions,
    top_k: emb.top_k,
    query_rewrite_enabled: emb.query_rewrite_enabled,
    rerank_enabled: emb.rerank_enabled,
    exact_floor: emb.exact_floor,
    candidate_multiplier: emb.candidate_multiplier,
    history_turns: emb.history_turns,
    history_isolation: emb.history_isolation,
    enable_guide_summarize: emb.enable_guide_summarize,
    enable_scenario_locked: emb.enable_scenario_locked,
  };
}
