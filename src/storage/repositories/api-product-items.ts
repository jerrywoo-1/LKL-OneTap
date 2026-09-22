/**
 * 调试产品 ↔ API 档案挂载（多对多）
 * 侧栏「产品目录」只读本表；档案表不再作为目录归属真相源。
 */
import { getMysqlConnection } from '@/storage/database/mysql-client';
import type { ResultSetHeader, RowDataPacket } from 'mysql2';

export type ApiProductItemRow = {
  product_id: string;
  api_id: string;
  sort_order: number;
};

let tableReady: Promise<void> | null = null;

export async function ensureApiProductItemsTable(): Promise<void> {
  if (tableReady) {
    await tableReady;
    return;
  }
  tableReady = (async () => {
    const conn = await getMysqlConnection();
    try {
      await conn.execute(`
        CREATE TABLE IF NOT EXISTS lkl_api_product_items (
          id BIGINT AUTO_INCREMENT PRIMARY KEY,
          product_id VARCHAR(64) NOT NULL,
          api_id VARCHAR(128) NOT NULL,
          sort_order INT NOT NULL DEFAULT 100,
          created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
          updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
          UNIQUE KEY uk_product_api (product_id, api_id),
          KEY idx_product_sort (product_id, sort_order),
          KEY idx_api_id (api_id)
        ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
      `);

      // 首次：从档案 category 回填挂载（仅当挂载表为空）
      const [cntRows] = await conn.execute<RowDataPacket[]>(
        'SELECT COUNT(*) AS c FROM lkl_api_product_items'
      );
      if (Number(cntRows[0]?.c) === 0) {
        await conn.execute(`
          INSERT IGNORE INTO lkl_api_product_items (product_id, api_id, sort_order)
          SELECT category, api_id, COALESCE(sort_order, 100)
          FROM lkl_api_config
          WHERE is_active = 1
            AND category IS NOT NULL
            AND TRIM(category) <> ''
            AND api_id IS NOT NULL
            AND TRIM(api_id) <> ''
        `);
      }
    } finally {
      conn.release();
    }
  })().catch((err) => {
    tableReady = null;
    throw err;
  });
  await tableReady;
}

export async function listAllProductItems(): Promise<ApiProductItemRow[]> {
  await ensureApiProductItemsTable();
  const conn = await getMysqlConnection();
  try {
    const [rows] = await conn.execute<RowDataPacket[]>(
      `SELECT product_id, api_id, sort_order
       FROM lkl_api_product_items
       ORDER BY product_id ASC, sort_order ASC, api_id ASC`
    );
    return rows.map((r) => ({
      product_id: String(r.product_id),
      api_id: String(r.api_id),
      sort_order: Number(r.sort_order) || 0,
    }));
  } finally {
    conn.release();
  }
}

export async function listItemsByProduct(
  productId: string
): Promise<ApiProductItemRow[]> {
  await ensureApiProductItemsTable();
  const conn = await getMysqlConnection();
  try {
    const [rows] = await conn.execute<RowDataPacket[]>(
      `SELECT product_id, api_id, sort_order
       FROM lkl_api_product_items
       WHERE product_id = ?
       ORDER BY sort_order ASC, api_id ASC`,
      [productId]
    );
    return rows.map((r) => ({
      product_id: String(r.product_id),
      api_id: String(r.api_id),
      sort_order: Number(r.sort_order) || 0,
    }));
  } finally {
    conn.release();
  }
}

export async function countItemsByProduct(productId: string): Promise<number> {
  await ensureApiProductItemsTable();
  const conn = await getMysqlConnection();
  try {
    const [rows] = await conn.execute<RowDataPacket[]>(
      'SELECT COUNT(*) AS c FROM lkl_api_product_items WHERE product_id = ?',
      [productId]
    );
    return Number(rows[0]?.c) || 0;
  } finally {
    conn.release();
  }
}

/** 将某产品的挂载列表整体替换为给定顺序 */
export async function replaceProductItems(
  productId: string,
  apiIds: string[]
): Promise<void> {
  await ensureApiProductItemsTable();
  const conn = await getMysqlConnection();
  try {
    await conn.beginTransaction();
    await conn.execute('DELETE FROM lkl_api_product_items WHERE product_id = ?', [
      productId,
    ]);
    const seen = new Set<string>();
    let order = 10;
    for (const raw of apiIds) {
      const apiId = String(raw || '').trim();
      if (!apiId || seen.has(apiId)) continue;
      seen.add(apiId);
      await conn.execute(
        `INSERT INTO lkl_api_product_items (product_id, api_id, sort_order)
         VALUES (?, ?, ?)`,
        [productId, apiId, order]
      );
      order += 10;
    }
    await conn.commit();
  } catch (err) {
    await conn.rollback();
    throw err;
  } finally {
    conn.release();
  }
}

/** 挂载单个 API（已存在则更新排序） */
export async function upsertProductItem(
  productId: string,
  apiId: string,
  sortOrder = 100
): Promise<void> {
  await ensureApiProductItemsTable();
  const conn = await getMysqlConnection();
  try {
    await conn.execute(
      `INSERT INTO lkl_api_product_items (product_id, api_id, sort_order)
       VALUES (?, ?, ?)
       ON DUPLICATE KEY UPDATE sort_order = VALUES(sort_order), updated_at = NOW()`,
      [productId, apiId, sortOrder]
    );
  } finally {
    conn.release();
  }
}

export async function listItemsByApi(apiId: string): Promise<ApiProductItemRow[]> {
  await ensureApiProductItemsTable();
  const id = String(apiId || '').trim();
  if (!id) return [];
  const conn = await getMysqlConnection();
  try {
    const [rows] = await conn.execute<RowDataPacket[]>(
      `SELECT product_id, api_id, sort_order
       FROM lkl_api_product_items
       WHERE api_id = ?
       ORDER BY sort_order ASC, product_id ASC`,
      [id]
    );
    return rows.map((r) => ({
      product_id: String(r.product_id),
      api_id: String(r.api_id),
      sort_order: Number(r.sort_order) || 0,
    }));
  } finally {
    conn.release();
  }
}

/**
 * 基础档案「归属目录」变更时同步侧栏挂载：
 * - 从档案旧 category 卸下（若不同）
 * - 若挂载与档案已漂移（仅 1 条挂载且不在目标目录），则一并移走
 * - 再挂到目标产品并更新排序
 * 其它产品上的额外挂载保留（多对多）。
 */
export async function reassignApiProductMount(options: {
  apiId: string;
  fromProductId?: string | null;
  toProductId: string;
  sortOrder?: number;
}): Promise<void> {
  const apiId = String(options.apiId || '').trim();
  const toProductId = String(options.toProductId || '').trim();
  const fromProductId = String(options.fromProductId || '').trim();
  const sortOrder =
    Number.isFinite(Number(options.sortOrder)) && Number.isInteger(Number(options.sortOrder))
      ? Number(options.sortOrder)
      : 100;
  if (!apiId || !toProductId) return;

  await ensureApiProductItemsTable();
  const mounts = await listItemsByApi(apiId);
  const removeIds = new Set<string>();
  if (fromProductId && fromProductId !== toProductId) {
    removeIds.add(fromProductId);
  }
  // 纠偏：档案 category 已改过但挂载表未动时，常见只剩一条旧挂载
  if (
    mounts.length === 1 &&
    mounts[0].product_id !== toProductId &&
    (!fromProductId || fromProductId === toProductId || mounts[0].product_id !== fromProductId)
  ) {
    removeIds.add(mounts[0].product_id);
  }

  const conn = await getMysqlConnection();
  try {
    await conn.beginTransaction();
    for (const productId of removeIds) {
      await conn.execute(
        'DELETE FROM lkl_api_product_items WHERE product_id = ? AND api_id = ?',
        [productId, apiId]
      );
    }
    await conn.execute(
      `INSERT INTO lkl_api_product_items (product_id, api_id, sort_order)
       VALUES (?, ?, ?)
       ON DUPLICATE KEY UPDATE sort_order = VALUES(sort_order), updated_at = NOW()`,
      [toProductId, apiId, sortOrder]
    );
    await conn.commit();
  } catch (err) {
    await conn.rollback();
    throw err;
  } finally {
    conn.release();
  }
}

export async function removeProductItem(
  productId: string,
  apiId: string
): Promise<boolean> {
  await ensureApiProductItemsTable();
  const conn = await getMysqlConnection();
  try {
    const [result] = await conn.execute<ResultSetHeader>(
      'DELETE FROM lkl_api_product_items WHERE product_id = ? AND api_id = ?',
      [productId, apiId]
    );
    return result.affectedRows > 0;
  } finally {
    conn.release();
  }
}

export async function deleteAllItemsForProduct(productId: string): Promise<void> {
  await ensureApiProductItemsTable();
  const conn = await getMysqlConnection();
  try {
    await conn.execute('DELETE FROM lkl_api_product_items WHERE product_id = ?', [
      productId,
    ]);
  } finally {
    conn.release();
  }
}
