/**
 * OxAgent / 知识库助手对内门面：工作台 / 管理调试 / 未来 Public API 共用入口。
 * 不改变检索与回答语义，仅收敛调用边界。
 */
import type { ChatAttachment } from '@/lib/chat-attachments';
import {
  streamAgentOnlyAnswer,
  streamRagAnswer,
} from '@/lib/rag/stream-answer';
import { resolveRagProviderConfig } from '@/lib/rag/resolve-config';
import {
  runRagRetrieval,
  type RagRetrievalResult,
} from '@/lib/rag/run-retrieval';
import type { HistoryItem } from '@/lib/rag/resolve-followup';
import type { RagProviderConfig } from '@/lib/rag/types';

export type { RagRetrievalResult };

async function loadConfig(
  channelCode?: string | null,
  answerModelProviderId?: string | null
): Promise<RagProviderConfig> {
  const config = await resolveRagProviderConfig(channelCode, {
    answerModelProviderId,
  });
  if (!config.api_key || !config.base_url || !config.chat_model) {
    throw new Error(
      'OxAgent 未配置完整对话模型。请在「系统设置 → AI Agent → 模型」配置并启用，再于 Agent 中引用。'
    );
  }
  return config;
}

/** Chat：SSE 流式回答（与 /api/smart-chat openai_rag 一致） */
export async function runRagChat(params: {
  message: string;
  history?: HistoryItem[];
  channelCode?: string | null;
  config?: RagProviderConfig;
  /** 产品 Skill id；`auto` 按意图路由；空则纯 RAG */
  skillId?: string | null;
  skillContext?: unknown;
  /** 会话选择的回答模型（白名单内）；改写/重排仍用 Agent 默认模型 */
  modelProviderId?: string | null;
  /** 登录用户 id；OneTap Skill 解析默认凭证组合 */
  ownerUserId?: string | null;
  /** 图片 / 常见文档附件 */
  attachments?: ChatAttachment[] | null;
}): Promise<ReadableStream> {
  const config =
    params.config ||
    (await loadConfig(params.channelCode, params.modelProviderId));
  if (params.skillId) {
    const { runSkillAwareChat } = await import('@/lib/skills/run-skill-turn');
    return runSkillAwareChat({
      message: params.message,
      history: params.history,
      config,
      skillId: params.skillId,
      skillContext: params.skillContext,
      ownerUserId: params.ownerUserId,
      channelCode: params.channelCode,
      attachments: params.attachments,
    });
  }
  if (config.use_rag === false) {
    const hasAtt =
      Array.isArray(params.attachments) && params.attachments.length > 0;
    if (!hasAtt) {
      return streamAgentOnlyAnswer({
        message: params.message,
        history: params.history,
        config,
      });
    }
  }
  return streamRagAnswer({
    message: params.message,
    history: params.history,
    config,
    attachments: params.attachments,
  });
}

/** Retrieve-debug：只检索不生成，供管理侧诊断 */
export async function runRagRetrieveDebug(params: {
  question: string;
  channelCode?: string | null;
  history?: HistoryItem[];
}): Promise<RagRetrievalResult & { channelCode: string | null }> {
  const config = await loadConfig(params.channelCode);
  const result = await runRagRetrieval({
    message: params.question,
    history: params.history || [],
    config,
  });
  return {
    ...result,
    channelCode: params.channelCode ?? null,
  };
}
