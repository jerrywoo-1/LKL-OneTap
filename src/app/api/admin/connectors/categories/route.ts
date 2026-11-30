import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { handleAuthError, requireAdmin } from '@/lib/auth-middleware';
import { publicErrorMessage } from '@/lib/api-error-response';
import {
  clearConnectorCatalogCategory,
  countUsedConnectorCategories,
  renameConnectorCatalogCategory,
} from '@/lib/connectors/catalog-store';
import {
  addTaxonomyCategory,
  removeTaxonomyCategory,
  renameTaxonomyCategory,
  resolveTaxonomyCategories,
  saveTaxonomyCategories,
} from '@/storage/repositories/taxonomy-category-config';
import { normalizeTaxonomyName } from '@/lib/taxonomy-categories';

export const runtime = 'nodejs';

const deleteSchema = z.object({
  category: z.string().trim().min(1).max(32),
});

const createSchema = z.object({
  name: z.string().trim().min(1).max(32),
});

const renameSchema = z.object({
  from: z.string().trim().min(1).max(32),
  to: z.string().trim().min(1).max(32),
});

const reorderSchema = z.object({
  names: z.array(z.string().trim().min(1).max(32)).min(1),
});

export async function GET() {
  try {
    await requireAdmin();
  } catch (error) {
    return handleAuthError(error);
  }
  try {
    const counts = await countUsedConnectorCategories();
    const used = [...counts.keys()];
    const categories = await resolveTaxonomyCategories({
      kind: 'connector',
      usedNames: used,
    });
    return NextResponse.json({
      success: true,
      data: {
        categories: categories.map((row) => ({
          name: row.name,
          sortOrder: row.sortOrder,
          count: counts.get(row.name) || 0,
        })),
        used,
      },
    });
  } catch (error) {
    console.error('[admin/connectors/categories GET]', error);
    return NextResponse.json(
      { success: false, message: publicErrorMessage(error, '加载分类失败') },
      { status: 500 }
    );
  }
}

/** 新增分类 */
export async function POST(request: NextRequest) {
  try {
    await requireAdmin();
  } catch (error) {
    return handleAuthError(error);
  }
  try {
    const body = await request.json();
    const parsed = createSchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json(
        { success: false, message: '请提供分类名称' },
        { status: 400 }
      );
    }
    const name = normalizeTaxonomyName(parsed.data.name);
    if (!name) {
      return NextResponse.json(
        { success: false, message: '分类名称无效' },
        { status: 400 }
      );
    }
    const categories = await addTaxonomyCategory('connector', name);
    return NextResponse.json({
      success: true,
      data: { name, categories },
      message: `已新增分类「${name}」`,
    });
  } catch (error) {
    console.error('[admin/connectors/categories POST]', error);
    return NextResponse.json(
      { success: false, message: publicErrorMessage(error, '新增分类失败') },
      { status: 400 }
    );
  }
}

/** 重命名分类 */
export async function PATCH(request: NextRequest) {
  try {
    await requireAdmin();
  } catch (error) {
    return handleAuthError(error);
  }
  try {
    const body = await request.json();
    const parsed = renameSchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json(
        { success: false, message: '请提供 from / to' },
        { status: 400 }
      );
    }
    const from = normalizeTaxonomyName(parsed.data.from);
    const to = normalizeTaxonomyName(parsed.data.to);
    if (!from || !to) {
      return NextResponse.json(
        { success: false, message: '分类名称无效' },
        { status: 400 }
      );
    }
    const result = await renameConnectorCatalogCategory(from, to);
    await renameTaxonomyCategory('connector', from, to);
    return NextResponse.json({
      success: true,
      data: result,
      message: `已重命名为「${to}」，更新 ${result.renamed} 个连接器`,
    });
  } catch (error) {
    console.error('[admin/connectors/categories PATCH]', error);
    return NextResponse.json(
      { success: false, message: publicErrorMessage(error, '重命名失败') },
      { status: 400 }
    );
  }
}

/** 保存排序 */
export async function PUT(request: NextRequest) {
  try {
    await requireAdmin();
  } catch (error) {
    return handleAuthError(error);
  }
  try {
    const body = await request.json();
    const parsed = reorderSchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json(
        { success: false, message: '请提供 names 数组' },
        { status: 400 }
      );
    }
    const names = [
      ...new Set(
        parsed.data.names
          .map((n) => normalizeTaxonomyName(n))
          .filter((n): n is string => Boolean(n))
      ),
    ];
    await saveTaxonomyCategories(
      'connector',
      names.map((name, index) => ({ name, sortOrder: index }))
    );
    return NextResponse.json({
      success: true,
      data: { names },
      message: '已保存分类排序',
    });
  } catch (error) {
    console.error('[admin/connectors/categories PUT]', error);
    return NextResponse.json(
      { success: false, message: publicErrorMessage(error, '保存排序失败') },
      { status: 400 }
    );
  }
}

/** 删除工具页分类：已挂载连接器的 category 置空 */
export async function DELETE(request: NextRequest) {
  try {
    await requireAdmin();
  } catch (error) {
    return handleAuthError(error);
  }
  try {
    const body = await request.json();
    const parsed = deleteSchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json(
        { success: false, message: '请指定要删除的分类' },
        { status: 400 }
      );
    }
    const result = await clearConnectorCatalogCategory(parsed.data.category);
    await removeTaxonomyCategory('connector', parsed.data.category);
    return NextResponse.json({
      success: true,
      data: result,
      message: `已删除分类，清空 ${result.cleared} 个连接器`,
    });
  } catch (error) {
    console.error('[admin/connectors/categories DELETE]', error);
    return NextResponse.json(
      {
        success: false,
        message: publicErrorMessage(error, '删除分类失败'),
      },
      { status: 400 }
    );
  }
}
