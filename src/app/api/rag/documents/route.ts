import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { requireAdmin, handleAuthError } from '@/lib/auth-middleware';
import { hashContent } from '@/lib/rag/chunk-builder';
import {
  createRagDocument,
  deleteRagDocument,
  getRagDocumentById,
  hasApiConfigDocuments,
  listRagDocuments,
  updateRagDocument,
  countRagDocuments,
} from '@/lib/rag/store';
import {
  embedSingleDocument,
  importApiConfigsAsDocuments,
  importUrlAsDocuments,
  importUrlBatch,
  reembedAllEnabledDocuments,
} from '@/lib/rag/documents-service';
import { resolveRagProviderConfig } from '@/lib/rag/resolve-config';
import { checkRateLimit, rateLimitExceededResponse } from '@/lib/rate-limit';
import { listActiveOrdered } from '@/storage/repositories/lkl-api-config';
import { findApiArchiveOverlap } from '@/lib/rag/api-overlap';
import { parseUrlImportTable } from '@/lib/rag/parse-url-import-table';
import { isArchivesClientConfigured } from '@/lib/developer-archives/client';
import {
  listDeveloperArchiveCandidates,
  syncDeveloperArchivesToRag,
} from '@/lib/developer-archives/sync-to-rag';

const createSchema = z.object({
  title: z.string().trim().min(1, '标题不能为空').max(256),
  content: z.string().trim().min(1, '内容不能为空').max(200000),
  keywords: z.string().max(2000).optional(),
  is_enabled: z.boolean().optional(),
  embed: z.boolean().optional(),
  channel_code: z.string().optional(),
  /** 确认知晓与 API 档案重复后仍强制手工创建 */
  force: z.boolean().optional(),
});

function overlapConflictResponse(match: NonNullable<Awaited<ReturnType<typeof findApiArchiveOverlap>>>) {
  const tip = match.alreadyInRag
    ? `知识库已有该档案投影（条目 #${match.ragDocumentId}），请直接编辑或重新同步，勿再手工新建。`
    : `建议在「同步 API 档案」中勾选「${match.name}」（${match.api_id}），由档案投影生成知识，避免两套内容漂移。`;
  return NextResponse.json(
    {
      success: false,
      code: 'API_ARCHIVE_OVERLAP',
      message: `检测到与 API 档案「${match.name}」高度重合。${tip}`,
      data: { overlap: match },
    },
    { status: 409 }
  );
}

function keywordsFromText(title: string, content: string, extra?: string): string {
  const base = [title, extra || ''].filter(Boolean).join(' ');
  return base.slice(0, 500);
}

/** GET 列表 / 统计 */
export async function GET(request: NextRequest) {
  try {
    await requireAdmin();
  } catch (error) {
    return handleAuthError(error);
  }

  try {
    const { searchParams } = new URL(request.url);
    if (searchParams.get('meta') === '1') {
      const total = await countRagDocuments();
      const enabled = await countRagDocuments({ enabledOnly: true });
      return NextResponse.json({
        success: true,
        data: { total, enabled },
      });
    }

    if (searchParams.get('api_candidates') === '1') {
      if (isArchivesClientConfigured()) {
        const items = await listDeveloperArchiveCandidates();
        return NextResponse.json({
          success: true,
          data: items,
          source: 'developer_archives',
        });
      }
      // 未配置 ark_ 时回退本仓 lkl_api_config（过渡期）
      const apis = await listActiveOrdered({ includeDrafts: true });
      const items = [];
      for (const api of apis) {
        if (!api.api_id) continue;
        const imported = await hasApiConfigDocuments(api.api_id);
        items.push({
          api_id: api.api_id,
          name: api.name,
          path: api.path,
          imported,
          documentId: null,
        });
      }
      return NextResponse.json({
        success: true,
        data: items,
        source: 'local_lkl_api_config',
      });
    }

    const q = searchParams.get('q') || undefined;
    const sourceType = (searchParams.get('source_type') || 'all') as
      | 'all'
      | 'manual'
      | 'api_config'
      | 'url';
    const limit = Number(searchParams.get('limit') || 50);
    const offset = Number(searchParams.get('offset') || 0);
    const result = await listRagDocuments({
      q,
      sourceType,
      limit,
      offset,
    });

    return NextResponse.json({
      success: true,
      data: {
        items: result.items.map((d) => ({
          id: d.id,
          title: d.title,
          content: d.content,
          source_type: d.source_type,
          source_ref: d.source_ref,
          is_enabled: d.is_enabled,
          keywords: d.keywords,
          has_embedding: Boolean(d.embedding?.length),
          updated_at: d.updated_at,
          created_at: d.created_at,
        })),
        total: result.total,
      },
    });
  } catch (error) {
    console.error('[rag/documents GET]', error);
    return NextResponse.json(
      { success: false, message: error instanceof Error ? error.message : '查询失败' },
      { status: 500 }
    );
  }
}

/** POST 新建 / 导入 API / 重算向量 */
export async function POST(request: NextRequest) {
  try {
    await requireAdmin();
  } catch (error) {
    return handleAuthError(error);
  }

  const rate = checkRateLimit({
    request,
    key: 'api:rag:documents',
    limit: 120,
    windowMs: 60 * 1000,
  });
  if (!rate.allowed) {
    return rateLimitExceededResponse(rate.retryAfterSeconds);
  }

  try {
    const body = await request.json();
    const op = typeof body.op === 'string' ? body.op : 'create';

    if (op === 'import_apis') {
      const apiIds = Array.isArray(body.api_ids)
        ? body.api_ids.map((x: unknown) => String(x)).filter(Boolean)
        : undefined;
      const embed = body.embed !== false;
      let config;
      try {
        config = embed ? await resolveRagProviderConfig(body.channel_code) : undefined;
      } catch (e) {
        if (embed) throw e;
      }
      if (isArchivesClientConfigured()) {
        const result = await syncDeveloperArchivesToRag({
          apiIds,
          embed,
          config,
          pruneMissing: !apiIds?.length,
        });
        return NextResponse.json({
          success: true,
          message: `已从开发者平台同步：新增 ${result.imported}，更新 ${result.updated}，清理 ${result.removed}，向量 ${result.embedded}`,
          data: { ...result, source: 'developer_archives' },
        });
      }
      const result = await importApiConfigsAsDocuments({
        apiIds,
        embed,
        config,
      });
      return NextResponse.json({
        success: true,
        message: `导入完成：新增 ${result.imported}，更新 ${result.updated}，向量 ${result.embedded}`,
        data: { ...result, source: 'local_lkl_api_config' },
      });
    }

    if (op === 'import_url') {
      const url = String(body.url || '').trim();
      if (!url) {
        return NextResponse.json({ success: false, message: '请填写链接' }, { status: 400 });
      }
      const titleHint = typeof body.title === 'string' ? body.title : '';
      const contentHint = typeof body.content === 'string' ? body.content : '';
      if (!body.force) {
        const overlap = await findApiArchiveOverlap({
          title: titleHint,
          content: contentHint,
          url,
        });
        if (overlap) {
          return overlapConflictResponse(overlap);
        }
      }
      const embed = body.embed !== false;
      let config;
      try {
        config = embed ? await resolveRagProviderConfig(body.channel_code) : undefined;
      } catch (e) {
        if (embed) throw e;
      }
      const result = await importUrlAsDocuments({
        url,
        title: titleHint || undefined,
        content: contentHint || undefined,
        embed,
        config,
      });
      return NextResponse.json({
        success: true,
        message: `链接导入完成：写入 ${result.created} 条，向量 ${result.embedded}`,
        data: result,
      });
    }

    if (op === 'import_urls') {
      let items: Array<{ title?: string; url: string }> = [];
      if (typeof body.text === 'string' && body.text.trim()) {
        const parsed = parseUrlImportTable(body.text);
        items = parsed.rows.map((r) => ({ title: r.title || undefined, url: r.url }));
        if (items.length === 0) {
          return NextResponse.json(
            {
              success: false,
              message: '未解析到有效「名称+链接」行',
              data: { skipped: parsed.skipped },
            },
            { status: 400 }
          );
        }
      } else if (Array.isArray(body.items)) {
        items = body.items
          .map((x: unknown) => {
            if (!x || typeof x !== 'object') return null;
            const o = x as Record<string, unknown>;
            const url = String(o.url || '').trim();
            if (!url) return null;
            return {
              title: typeof o.title === 'string' ? o.title : undefined,
              url,
            };
          })
          .filter(Boolean) as Array<{ title?: string; url: string }>;
      }

      if (items.length === 0) {
        return NextResponse.json(
          { success: false, message: '请提供 items 或粘贴 text（名称+链接）' },
          { status: 400 }
        );
      }
      if (items.length > 100) {
        return NextResponse.json(
          { success: false, message: '单次最多 100 条，请分批导入' },
          { status: 400 }
        );
      }

      const embed = body.embed !== false;
      let config;
      try {
        config = embed ? await resolveRagProviderConfig(body.channel_code) : undefined;
      } catch (e) {
        if (embed) {
          // 无向量配置时仍允许入库，仅跳过 embedding
          config = undefined;
        }
      }

      const result = await importUrlBatch({
        items,
        embed: embed && Boolean(config),
        config,
        onOverlap: body.force || body.on_overlap === 'force' ? 'force' : 'skip',
      });

      return NextResponse.json({
        success: true,
        message: `批量导入完成：成功 ${result.ok}，跳过 ${result.skipped}，失败 ${result.failed}，向量 ${result.embedded}`,
        data: result,
      });
    }

    if (op === 'reembed') {
      const config = await resolveRagProviderConfig(body.channel_code);
      const result = await reembedAllEnabledDocuments(config, {
        force: Boolean(body.force),
      });
      if (result.embedded === 0 && result.failed > 0) {
        return NextResponse.json(
          {
            success: false,
            message:
              result.lastError ||
              '向量生成全部失败。若使用 DeepSeek：其官方 API 通常不提供 Embedding，请将「向量模型」改配到支持 /v1/embeddings 的服务（如 OpenAI、通义、硅基流动等），对话仍可用 DeepSeek。',
            data: result,
          },
          { status: 400 }
        );
      }
      return NextResponse.json({
        success: true,
        message: `向量刷新完成：嵌入 ${result.embedded}，失败 ${result.failed}（启用条目 ${result.total}）`,
        data: result,
      });
    }

    const validation = createSchema.safeParse(body);
    if (!validation.success) {
      return NextResponse.json(
        { success: false, message: validation.error.issues[0]?.message || '参数无效' },
        { status: 400 }
      );
    }
    const data = validation.data;
    if (!data.force) {
      const overlap = await findApiArchiveOverlap({
        title: data.title,
        content: data.content,
      });
      if (overlap) {
        return overlapConflictResponse(overlap);
      }
    }
    const contentHash = hashContent(data.content);
    const keywords = keywordsFromText(data.title, data.content, data.keywords);
    const id = await createRagDocument({
      title: data.title,
      content: data.content,
      source_type: 'manual',
      source_ref: null,
      is_enabled: data.is_enabled !== false,
      content_hash: contentHash,
      keywords,
    });

    if (data.embed !== false) {
      try {
        const config = await resolveRagProviderConfig(data.channel_code);
        await embedSingleDocument(id, config);
      } catch (err) {
        console.warn('[rag] create embed skipped:', err);
      }
    }

    const doc = await getRagDocumentById(id);
    return NextResponse.json({
      success: true,
      message: '已创建知识条目',
      data: doc,
    });
  } catch (error) {
    console.error('[rag/documents POST]', error);
    return NextResponse.json(
      { success: false, message: error instanceof Error ? error.message : '操作失败' },
      { status: 500 }
    );
  }
}
