import { NextRequest, NextResponse } from 'next/server';
import { requireAdmin, handleAuthError } from '@/lib/auth-middleware';
import { resolveRagProviderConfig } from '@/lib/rag/resolve-config';
import {
  importApiConfigsAsDocuments,
  reembedAllEnabledDocuments,
} from '@/lib/rag/documents-service';
import { countRagDocuments, ensureRagDocumentsTable } from '@/lib/rag/store';
import { checkRateLimit, rateLimitExceededResponse } from '@/lib/rate-limit';

/** GET: 知识库概况 */
export async function GET() {
  try {
    await requireAdmin();
  } catch (error) {
    return handleAuthError(error);
  }

  try {
    await ensureRagDocumentsTable();
    const total = await countRagDocuments();
    const enabled = await countRagDocuments({ enabledOnly: true });
    return NextResponse.json({
      success: true,
      data: { chunkCount: total, documentCount: total, enabledCount: enabled },
    });
  } catch (error) {
    return NextResponse.json(
      {
        success: false,
        message: error instanceof Error ? error.message : '读取失败',
      },
      { status: 500 }
    );
  }
}

/**
 * POST: 兼容旧「重建索引」
 * - mode=import_apis：从 API 档案导入（默认）
 * - mode=reembed：仅刷新向量
 */
export async function POST(request: NextRequest) {
  try {
    await requireAdmin();
  } catch (error) {
    return handleAuthError(error);
  }

  const rate = checkRateLimit({
    request,
    key: 'api:rag:reindex',
    limit: 5,
    windowMs: 60 * 1000,
  });
  if (!rate.allowed) {
    return rateLimitExceededResponse(rate.retryAfterSeconds);
  }

  try {
    const body = await request.json().catch(() => ({}));
    const channelCode =
      typeof body?.channel_code === 'string' ? body.channel_code.trim() : null;
    const mode = body?.mode === 'reembed' ? 'reembed' : 'import_apis';
    const config = await resolveRagProviderConfig(channelCode);

    if (mode === 'reembed') {
      const result = await reembedAllEnabledDocuments(config, { force: true });
      return NextResponse.json({
        success: true,
        message: `向量已刷新：成功 ${result.embedded}，失败 ${result.failed}`,
        data: result,
      });
    }

    const apiIds = Array.isArray(body?.api_ids)
      ? body.api_ids.map((x: unknown) => String(x)).filter(Boolean)
      : undefined;
    const { isArchivesClientConfigured } = await import(
      '@/lib/developer-archives/client'
    );
    if (isArchivesClientConfigured()) {
      const { syncDeveloperArchivesToRag } = await import(
        '@/lib/developer-archives/sync-to-rag'
      );
      const result = await syncDeveloperArchivesToRag({
        apiIds,
        embed: true,
        config,
        pruneMissing: !apiIds?.length,
      });
      return NextResponse.json({
        success: true,
        message: `已从开发者平台同步：新增 ${result.imported}，更新 ${result.updated}，清理 ${result.removed}，向量 ${result.embedded}，库内共 ${result.totalDocuments} 条`,
        data: { ...result, source: 'developer_archives' },
      });
    }
    const result = await importApiConfigsAsDocuments({
      apiIds,
      embed: true,
      config,
    });
    return NextResponse.json({
      success: true,
      message: `已从 API 档案同步：新增 ${result.imported}，更新 ${result.updated}，向量 ${result.embedded}，库内共 ${result.totalDocuments} 条`,
      data: { ...result, source: 'local_lkl_api_config' },
    });
  } catch (error) {
    console.error('[rag/reindex]', error);
    return NextResponse.json(
      {
        success: false,
        message: error instanceof Error ? error.message : '操作失败',
      },
      { status: 500 }
    );
  }
}
