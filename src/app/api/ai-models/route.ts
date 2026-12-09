import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { requireAdmin, handleAuthError } from '@/lib/auth-middleware';
import {
  deleteModelProvider,
  getModelProvider,
  listAgentsReferencingModelProvider,
  listModelProviders,
  looksLikeEmbeddingModel,
  MODEL_VENDOR_IDS,
  MODEL_VENDOR_PRESETS,
  saveModelProvider,
  toPublicModelProvider,
  type ModelVendorId,
} from '@/lib/ai-model-provider-store';
import { isMaskedSecretPlaceholder } from '@/lib/secret-mask';
import { pingOpenAiCompatible } from '@/lib/rag/openai-compatible';

const vendorEnum = z.enum(MODEL_VENDOR_IDS);

function rejectIfEmbeddingModel(chatModel: string | undefined | null) {
  if (chatModel && looksLikeEmbeddingModel(chatModel)) {
    return NextResponse.json(
      {
        success: false,
        message:
          '会话模型不能使用向量/Embedding 模型名。请到「知识与检索」配置向量模型，本页仅配置对话模型（如 qwen-plus、deepseek-chat）。',
      },
      { status: 400 }
    );
  }
  return null;
}

const upsertSchema = z.object({
  id: z
    .string()
    .min(1)
    .max(64)
    .regex(/^[a-zA-Z0-9_-]+$/, 'id 仅允许字母数字、下划线与短横线'),
  name: z.string().min(1).max(64),
  vendor: vendorEnum,
  api_key: z.string().optional(),
  base_url: z.string().optional(),
  chat_model: z.string().optional(),
  logo_url: z.string().max(512).optional(),
  enabled: z.boolean().optional(),
  remark: z.string().max(200).optional(),
  test: z.boolean().optional(),
});

const patchSchema = z.object({
  id: z.string().min(1).max(64),
  name: z.string().min(1).max(64).optional(),
  vendor: vendorEnum.optional(),
  api_key: z.string().optional(),
  base_url: z.string().optional(),
  chat_model: z.string().optional(),
  logo_url: z.string().max(512).optional(),
  enabled: z.boolean().optional(),
  remark: z.string().max(200).optional(),
});

export async function GET(request: NextRequest) {
  try {
    await requireAdmin();
  } catch (error) {
    return handleAuthError(error);
  }

  try {
    const enabledOnly = request.nextUrl.searchParams.get('enabled') === '1';
    const includeEmbedding =
      request.nextUrl.searchParams.get('include_embedding') === '1';
    let list = await listModelProviders();
    if (enabledOnly) list = list.filter((p) => p.enabled);
    const embeddingMisconfigured = list.filter((p) =>
      looksLikeEmbeddingModel(p.chat_model)
    );
    if (!includeEmbedding) {
      list = list.filter((p) => !looksLikeEmbeddingModel(p.chat_model));
    }
    const data = await Promise.all(
      list.map(async (p) => {
        const refs = await listAgentsReferencingModelProvider(p.id);
        return {
          ...toPublicModelProvider(p),
          referenced_by: refs,
        };
      })
    );
    return NextResponse.json({
      success: true,
      data,
      vendors: MODEL_VENDOR_PRESETS,
      embedding_misconfigured: await Promise.all(
        embeddingMisconfigured.map(async (p) => ({
          id: p.id,
          name: p.name,
          chat_model: p.chat_model,
          referenced_by: await listAgentsReferencingModelProvider(p.id),
        }))
      ),
    });
  } catch (error) {
    return NextResponse.json(
      { success: false, message: error instanceof Error ? error.message : '读取失败' },
      { status: 500 }
    );
  }
}

export async function POST(request: NextRequest) {
  try {
    await requireAdmin();
  } catch (error) {
    return handleAuthError(error);
  }

  try {
    const body = await request.json();
    const parsed = upsertSchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json(
        { success: false, message: parsed.error.issues[0]?.message || '参数无效' },
        { status: 400 }
      );
    }

    const embedReject = rejectIfEmbeddingModel(parsed.data.chat_model);
    if (embedReject) return embedReject;

    const existing = await getModelProvider(parsed.data.id);
    if (existing && body.force !== true) {
      // 无 force 时 POST 视为更新同 id（或前端用 PATCH）；若只要新建可检查
    }

    const saved = await saveModelProvider({
      ...parsed.data,
      vendor: parsed.data.vendor as ModelVendorId,
    });

    if (parsed.data.test) {
      const key =
        parsed.data.api_key && !isMaskedSecretPlaceholder(parsed.data.api_key)
          ? parsed.data.api_key.trim()
          : saved.api_key;
      if (!key) {
        return NextResponse.json(
          { success: false, message: '请先填写 API Key 再测试' },
          { status: 400 }
        );
      }
      try {
        await pingOpenAiCompatible({
          apiKey: key,
          baseUrl: saved.base_url,
          chatModel: saved.chat_model,
        });
      } catch (err) {
        return NextResponse.json({
          success: true,
          data: toPublicModelProvider(saved),
          testOk: false,
          message: `已保存，但连通测试失败：${err instanceof Error ? err.message : '未知错误'}`,
        });
      }
      return NextResponse.json({
        success: true,
        data: toPublicModelProvider(saved),
        testOk: true,
        message: '已保存并通过连通测试',
      });
    }

    return NextResponse.json({
      success: true,
      data: toPublicModelProvider(saved),
      message: '已保存',
    });
  } catch (error) {
    return NextResponse.json(
      { success: false, message: error instanceof Error ? error.message : '保存失败' },
      { status: 500 }
    );
  }
}

export async function PATCH(request: NextRequest) {
  try {
    await requireAdmin();
  } catch (error) {
    return handleAuthError(error);
  }

  try {
    const body = await request.json();
    const parsed = patchSchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json(
        { success: false, message: parsed.error.issues[0]?.message || '参数无效' },
        { status: 400 }
      );
    }
    const existing = await getModelProvider(parsed.data.id);
    if (!existing) {
      return NextResponse.json({ success: false, message: '模型不存在' }, { status: 404 });
    }
    const nextChatModel =
      parsed.data.chat_model !== undefined
        ? parsed.data.chat_model
        : existing.chat_model;
    const embedReject = rejectIfEmbeddingModel(nextChatModel);
    if (embedReject) return embedReject;

    const saved = await saveModelProvider({
      ...existing,
      ...parsed.data,
      name: parsed.data.name || existing.name,
    });
    return NextResponse.json({
      success: true,
      data: toPublicModelProvider(saved),
      message: '已更新',
    });
  } catch (error) {
    return NextResponse.json(
      { success: false, message: error instanceof Error ? error.message : '更新失败' },
      { status: 500 }
    );
  }
}

export async function DELETE(request: NextRequest) {
  try {
    await requireAdmin();
  } catch (error) {
    return handleAuthError(error);
  }

  try {
    const id = request.nextUrl.searchParams.get('id')?.trim();
    if (!id) {
      return NextResponse.json({ success: false, message: '缺少 id' }, { status: 400 });
    }
    try {
      const ok = await deleteModelProvider(id);
      if (!ok) {
        return NextResponse.json({ success: false, message: '模型不存在' }, { status: 404 });
      }
      return NextResponse.json({ success: true, message: '已删除' });
    } catch (err) {
      const message = err instanceof Error ? err.message : '删除失败';
      if (/正被 Agent 选用/.test(message)) {
        return NextResponse.json({ success: false, message }, { status: 409 });
      }
      throw err;
    }
  } catch (error) {
    return NextResponse.json(
      { success: false, message: error instanceof Error ? error.message : '删除失败' },
      { status: 500 }
    );
  }
}
