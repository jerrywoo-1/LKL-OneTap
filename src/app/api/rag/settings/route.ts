import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { requireAdmin, handleAuthError } from '@/lib/auth-middleware';
import {
  getRagEmbeddingSettings,
  saveRagEmbeddingSettings,
  type RagEmbeddingSettings,
} from '@/lib/rag/embedding-settings';
import { maskSecret } from '@/lib/secret-mask';
import { createEmbeddings, normalizeOpenAiBaseUrl } from '@/lib/rag/openai-compatible';

const saveSchema = z.object({
  embedding_api_key: z.string().optional(),
  embedding_base_url: z.string().optional(),
  embedding_model: z.string().optional(),
  embedding_dimensions: z.union([z.number().int().min(1).max(4096), z.null()]).optional(),
  top_k: z.number().int().min(1).max(20).optional(),
  query_rewrite_enabled: z.boolean().optional(),
  rerank_enabled: z.boolean().optional(),
  exact_floor: z.number().int().min(1).max(20).optional(),
  candidate_multiplier: z.number().int().min(1).max(5).optional(),
  history_turns: z.number().int().min(0).max(20).optional(),
  history_isolation: z.enum(['strict', 'balanced', 'off']).optional(),
  enable_guide_summarize: z.boolean().optional(),
  enable_scenario_locked: z.boolean().optional(),
  test: z.boolean().optional(),
});

function publicSettings(settings: RagEmbeddingSettings) {
  return {
    embedding_api_key: settings.embedding_api_key
      ? maskSecret(settings.embedding_api_key)
      : '',
    embedding_base_url: settings.embedding_base_url,
    embedding_model: settings.embedding_model,
    embedding_dimensions: settings.embedding_dimensions,
    top_k: settings.top_k,
    query_rewrite_enabled: settings.query_rewrite_enabled,
    rerank_enabled: settings.rerank_enabled,
    exact_floor: settings.exact_floor,
    candidate_multiplier: settings.candidate_multiplier,
    history_turns: settings.history_turns,
    history_isolation: settings.history_isolation,
    enable_guide_summarize: settings.enable_guide_summarize,
    enable_scenario_locked: settings.enable_scenario_locked,
    has_api_key: Boolean(settings.embedding_api_key),
  };
}

export async function GET() {
  try {
    await requireAdmin();
  } catch (error) {
    return handleAuthError(error);
  }

  try {
    const settings = await getRagEmbeddingSettings();
    return NextResponse.json({
      success: true,
      data: publicSettings(settings),
    });
  } catch (error) {
    return NextResponse.json(
      { success: false, message: error instanceof Error ? error.message : '读取失败' },
      { status: 500 }
    );
  }
}

export async function PUT(request: NextRequest) {
  try {
    await requireAdmin();
  } catch (error) {
    return handleAuthError(error);
  }

  try {
    const body = await request.json();
    const validation = saveSchema.safeParse(body);
    if (!validation.success) {
      return NextResponse.json(
        { success: false, message: validation.error.issues[0]?.message || '参数无效' },
        { status: 400 }
      );
    }
    const data = validation.data;
    const existing = await getRagEmbeddingSettings();
    const saved = await saveRagEmbeddingSettings(
      {
        embedding_api_key: data.embedding_api_key,
        embedding_base_url: data.embedding_base_url,
        embedding_model: data.embedding_model,
        embedding_dimensions: data.embedding_dimensions,
        top_k: data.top_k,
        query_rewrite_enabled: data.query_rewrite_enabled,
        rerank_enabled: data.rerank_enabled,
        exact_floor: data.exact_floor,
        candidate_multiplier: data.candidate_multiplier,
        history_turns: data.history_turns,
        history_isolation: data.history_isolation,
        enable_guide_summarize: data.enable_guide_summarize,
        enable_scenario_locked: data.enable_scenario_locked,
      },
      { existing }
    );

    if (data.test) {
      if (!saved.embedding_model) {
        return NextResponse.json({
          success: true,
          message: '已保存（未配置向量模型，将仅用关键词检索）',
          data: publicSettings(saved),
        });
      }
      if (!saved.embedding_api_key || !saved.embedding_base_url) {
        return NextResponse.json(
          {
            success: false,
            message: '测试失败：请填写向量 API Key 与 API 地址',
          },
          { status: 400 }
        );
      }
      let baseUrl: string;
      try {
        baseUrl = normalizeOpenAiBaseUrl(saved.embedding_base_url);
      } catch (err) {
        return NextResponse.json(
          {
            success: false,
            message: err instanceof Error ? err.message : 'API 地址无效',
          },
          { status: 400 }
        );
      }
      await createEmbeddings({
        baseUrl,
        apiKey: saved.embedding_api_key,
        model: saved.embedding_model,
        dimensions: saved.embedding_dimensions,
        inputs: ['ping'],
        signal: AbortSignal.timeout(20000),
      });
      return NextResponse.json({
        success: true,
        message: '已保存，向量接口测试通过',
        data: publicSettings(saved),
      });
    }

    return NextResponse.json({
      success: true,
      message: '向量配置已保存',
      data: publicSettings(saved),
    });
  } catch (error) {
    return NextResponse.json(
      { success: false, message: error instanceof Error ? error.message : '保存失败' },
      { status: 500 }
    );
  }
}
