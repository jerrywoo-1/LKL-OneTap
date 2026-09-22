import { NextResponse } from 'next/server';
import { requireAdmin, handleAuthError } from '@/lib/auth-middleware';
import { getRagKnowledgeHealth } from '@/lib/rag/store';
import { getRagEmbeddingSettings } from '@/lib/rag/embedding-settings';
import { listAiChannels } from '@/lib/ai-channel-db';
import { countOxQualityPending } from '@/lib/rag/ox-quality-store';

/** GET /api/rag/health — AI Agent 知识健康度（admin） */
export async function GET() {
  try {
    await requireAdmin();
  } catch (error) {
    return handleAuthError(error);
  }

  try {
    const knowledge = await getRagKnowledgeHealth({ sampleLimit: 10 });
    const emb = await getRagEmbeddingSettings();
    const channels = await listAiChannels('home_ai');
    const pendingQc = await countOxQualityPending();
    const ragAgents = channels.filter((c) => c.provider === 'openai_rag');
    const defaultRag =
      ragAgents.find((c) => c.is_enabled && c.is_default) ||
      ragAgents.find((c) => c.is_enabled) ||
      null;

    const chatOk = Boolean(
      defaultRag &&
        String(defaultRag.config_values.api_key || '').trim() &&
        String(defaultRag.config_values.base_url || '').trim() &&
        String(defaultRag.config_values.chat_model || '').trim()
    );
    const embeddingOk = Boolean(
      (emb.embedding_api_key || (defaultRag && defaultRag.config_values.api_key)) &&
        emb.embedding_model
    );

    const alerts: Array<{ level: 'error' | 'warn' | 'info'; code: string; message: string }> =
      [];
    if (knowledge.enabled === 0) {
      alerts.push({
        level: 'error',
        code: 'EMPTY_KNOWLEDGE',
        message: '没有已启用的知识条目，OxAgent 无法回答业务问题。',
      });
    }
    if (knowledge.enabledWithoutEmbedding > 0) {
      alerts.push({
        level: 'warn',
        code: 'MISSING_EMBEDDING',
        message: `有 ${knowledge.enabledWithoutEmbedding} 条已启用知识尚未向量化，语义召回可能偏弱。`,
      });
    }
    if (!defaultRag) {
      alerts.push({
        level: 'error',
        code: 'NO_RAG_AGENT',
        message: '未配置已启用的 OxAgent，请到「Agent」Tab 新建并启用。',
      });
    } else if (!chatOk) {
      alerts.push({
        level: 'error',
        code: 'INCOMPLETE_CHAT_CONFIG',
        message: `Agent「${defaultRag.channel_name}」对话配置不完整（API Key / 地址 / 模型）。`,
      });
    }
    if (!embeddingOk) {
      alerts.push({
        level: 'warn',
        code: 'INCOMPLETE_EMBEDDING',
        message: '向量模型未配置完整，将主要依赖关键词/精确召回。请到「知识与检索」配置 Embedding。',
      });
    }

    if (pendingQc > 0) {
      alerts.push({
        level: 'info',
        code: 'PENDING_QC',
        message: `有 ${pendingQc} 条 OxAgent 回合待质检。`,
      });
    }

    return NextResponse.json({
      success: true,
      data: {
        knowledge,
        agent: defaultRag
          ? {
              channel_code: defaultRag.channel_code,
              channel_name: defaultRag.channel_name,
              is_enabled: defaultRag.is_enabled,
              is_default: defaultRag.is_default,
              chatConfigured: chatOk,
            }
          : null,
        embedding: {
          model: emb.embedding_model || null,
          base_url: emb.embedding_base_url || null,
          top_k: emb.top_k,
          query_rewrite_enabled: emb.query_rewrite_enabled,
          rerank_enabled: emb.rerank_enabled,
          configured: embeddingOk,
        },
        quality: { pending: pendingQc },
        alerts,
      },
    });
  } catch (error) {
    console.error('[rag/health]', error);
    return NextResponse.json(
      {
        success: false,
        message: error instanceof Error ? error.message : '获取健康度失败',
      },
      { status: 500 }
    );
  }
}
