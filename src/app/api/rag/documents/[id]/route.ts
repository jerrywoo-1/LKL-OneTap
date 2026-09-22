import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { requireAdmin, handleAuthError } from '@/lib/auth-middleware';
import { hashContent } from '@/lib/rag/chunk-builder';
import {
  deleteRagDocument,
  getRagDocumentById,
  updateRagDocument,
} from '@/lib/rag/store';
import { embedSingleDocument } from '@/lib/rag/documents-service';
import { resolveRagProviderConfig } from '@/lib/rag/resolve-config';

const updateSchema = z.object({
  title: z.string().trim().min(1).max(256).optional(),
  content: z.string().trim().min(1).max(200000).optional(),
  keywords: z.string().max(2000).optional(),
  is_enabled: z.boolean().optional(),
  embed: z.boolean().optional(),
  channel_code: z.string().optional(),
});

type RouteCtx = { params: Promise<{ id: string }> };

export async function GET(_request: NextRequest, ctx: RouteCtx) {
  try {
    await requireAdmin();
  } catch (error) {
    return handleAuthError(error);
  }

  const { id: idRaw } = await ctx.params;
  const id = Number(idRaw);
  if (!Number.isFinite(id)) {
    return NextResponse.json({ success: false, message: '无效 ID' }, { status: 400 });
  }

  const doc = await getRagDocumentById(id);
  if (!doc) {
    return NextResponse.json({ success: false, message: '条目不存在' }, { status: 404 });
  }
  return NextResponse.json({ success: true, data: doc });
}

export async function PUT(request: NextRequest, ctx: RouteCtx) {
  try {
    await requireAdmin();
  } catch (error) {
    return handleAuthError(error);
  }

  const { id: idRaw } = await ctx.params;
  const id = Number(idRaw);
  if (!Number.isFinite(id)) {
    return NextResponse.json({ success: false, message: '无效 ID' }, { status: 400 });
  }

  const existing = await getRagDocumentById(id);
  if (!existing) {
    return NextResponse.json({ success: false, message: '条目不存在' }, { status: 404 });
  }

  try {
    const body = await request.json();
    const validation = updateSchema.safeParse(body);
    if (!validation.success) {
      return NextResponse.json(
        { success: false, message: validation.error.issues[0]?.message || '参数无效' },
        { status: 400 }
      );
    }
    const data = validation.data;
    const contentChanged =
      data.content !== undefined && data.content !== existing.content;
    const titleChanged = data.title !== undefined && data.title !== existing.title;

    await updateRagDocument(id, {
      title: data.title,
      content: data.content,
      is_enabled: data.is_enabled,
      keywords:
        data.keywords !== undefined
          ? data.keywords
          : titleChanged || contentChanged
            ? [data.title ?? existing.title, data.keywords || existing.keywords]
                .filter(Boolean)
                .join(' ')
                .slice(0, 500)
            : undefined,
      content_hash:
        data.content !== undefined ? hashContent(data.content) : undefined,
      clearEmbedding: contentChanged,
    });

    if (data.embed !== false && (contentChanged || body.force_embed)) {
      try {
        const config = await resolveRagProviderConfig(data.channel_code);
        await embedSingleDocument(id, config);
      } catch (err) {
        console.warn('[rag] update embed skipped:', err);
      }
    }

    const doc = await getRagDocumentById(id);
    return NextResponse.json({ success: true, message: '已更新', data: doc });
  } catch (error) {
    return NextResponse.json(
      { success: false, message: error instanceof Error ? error.message : '更新失败' },
      { status: 500 }
    );
  }
}

export async function DELETE(_request: NextRequest, ctx: RouteCtx) {
  try {
    await requireAdmin();
  } catch (error) {
    return handleAuthError(error);
  }

  const { id: idRaw } = await ctx.params;
  const id = Number(idRaw);
  if (!Number.isFinite(id)) {
    return NextResponse.json({ success: false, message: '无效 ID' }, { status: 400 });
  }

  const ok = await deleteRagDocument(id);
  if (!ok) {
    return NextResponse.json({ success: false, message: '条目不存在' }, { status: 404 });
  }
  return NextResponse.json({ success: true, message: '已删除' });
}
