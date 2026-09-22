/**
 * API 目录元数据持久化 — system_config.api_categories（JSON）
 * 生产环境通过「目录管理」修改的排序/名称写入数据库，重部署不会被 Git 覆盖。
 */
import { getMysqlConnection } from '@/storage/database/mysql-client';
import type { RowDataPacket } from 'mysql2';
import type { ApiCategoryConfig } from '@/lib/api-categories-config';
import { getSeedApiCategories } from '@/lib/api-category-seed';
import { listActiveOrdered } from '@/storage/repositories/lkl-api-config';

const CONFIG_KEY = 'api_categories';

let tableReady = false;
let tableMigration: Promise<void> | null = null;

function normalizeCategory(raw: unknown): ApiCategoryConfig | null {
  if (!raw || typeof raw !== 'object') return null;
  const o = raw as Record<string, unknown>;
  const id = typeof o.id === 'string' ? o.id.trim() : '';
  const name = typeof o.name === 'string' ? o.name.trim() : '';
  if (!id || !name) return null;
  const sortRaw = o.sortOrder ?? o.sort_order;
  const sortOrder = Number(sortRaw);
  return {
    id,
    name,
    icon: typeof o.icon === 'string' && o.icon.trim() ? o.icon.trim() : '📄',
    description: typeof o.description === 'string' ? o.description : '',
    sortOrder: Number.isFinite(sortOrder) ? Math.trunc(sortOrder) : 0,
  };
}

async function ensureSystemConfigTable(): Promise<void> {
  if (tableReady) return;
  if (tableMigration) {
    await tableMigration;
    return;
  }

  tableMigration = (async () => {
    const conn = await getMysqlConnection();
    try {
      await conn.execute(`
        CREATE TABLE IF NOT EXISTS system_config (
          id INT AUTO_INCREMENT PRIMARY KEY,
          config_key VARCHAR(100) NOT NULL UNIQUE COMMENT '配置键',
          config_value TEXT COMMENT '配置值',
          config_type VARCHAR(50) DEFAULT 'text' COMMENT '配置类型: text, password, json',
          description VARCHAR(255) COMMENT '配置描述',
          is_encrypted BOOLEAN DEFAULT FALSE COMMENT '是否加密存储',
          created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
          updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
          INDEX idx_config_key (config_key)
        ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci COMMENT='系统配置表'
      `);
      tableReady = true;
    } catch (err) {
      tableMigration = null;
      throw err;
    } finally {
      conn.release();
    }
  })();

  await tableMigration;
}

export async function loadApiCategoriesFromDb(): Promise<ApiCategoryConfig[] | null> {
  try {
    await ensureSystemConfigTable();
    const conn = await getMysqlConnection();
    try {
      const [rows] = await conn.execute<RowDataPacket[]>(
        'SELECT config_value FROM system_config WHERE config_key = ? LIMIT 1',
        [CONFIG_KEY]
      );
      if (rows.length === 0 || rows[0].config_value == null || rows[0].config_value === '') {
        return null;
      }
      const parsed: unknown = JSON.parse(String(rows[0].config_value));
      if (!Array.isArray(parsed) || parsed.length === 0) return null;
      const categories = parsed
        .map(normalizeCategory)
        .filter((c): c is ApiCategoryConfig => c !== null);
      return categories.length > 0 ? categories : null;
    } finally {
      conn.release();
    }
  } catch (error) {
    console.warn('[api-category-config] 读取数据库目录配置失败:', error);
    return null;
  }
}

export async function saveApiCategoriesToDb(categories: ApiCategoryConfig[]): Promise<void> {
  await ensureSystemConfigTable();
  const conn = await getMysqlConnection();
  try {
    const value = JSON.stringify(categories);
    await conn.execute(
      `INSERT INTO system_config (config_key, config_value, config_type, description, is_encrypted)
       VALUES (?, ?, 'json', 'API 目录配置（名称、图标、排序等）', FALSE)
       ON DUPLICATE KEY UPDATE config_value = VALUES(config_value), updated_at = NOW()`,
      [CONFIG_KEY, value]
    );
  } finally {
    conn.release();
  }
}

/** 优先读 DB；无记录时用仓库种子写入 DB 并返回 */
export async function getApiCategoriesResilient(): Promise<ApiCategoryConfig[]> {
  const fromDb = await loadApiCategoriesFromDb();
  if (fromDb && fromDb.length > 0) return fromDb;

  const seed = getSeedApiCategories();
  if (seed.length > 0) {
    try {
      await saveApiCategoriesToDb(seed);
    } catch (error) {
      console.warn('[api-category-config] 种子目录写入数据库失败:', error);
    }
  }
  return seed;
}

/** 合并 API 数据里出现、但目录配置中尚未登记的 category（如 merchant_service） */
export async function mergeDiscoveredApiCategories(
  categories: ApiCategoryConfig[]
): Promise<ApiCategoryConfig[]> {
  const knownIds = new Set(categories.map((c) => c.id));
  let configs: Awaited<ReturnType<typeof listActiveOrdered>> = [];
  try {
    configs = await listActiveOrdered({ includeDrafts: true });
  } catch (error) {
    console.warn('[api-category-config] 读取 API 分类失败，跳过目录补齐:', error);
    return categories;
  }

  const counts = new Map<string, number>();
  for (const row of configs) {
    const id = String(row.category ?? '').trim();
    if (!id) continue;
    counts.set(id, (counts.get(id) ?? 0) + 1);
  }

  const discovered: ApiCategoryConfig[] = [];
  for (const [id, count] of counts) {
    if (knownIds.has(id)) continue;
    discovered.push({
      id,
      name: id,
      icon: '📁',
      description: `${count} 个接口`,
      sortOrder: 9999,
    });
  }

  if (discovered.length === 0) return categories;
  discovered.sort((a, b) => a.id.localeCompare(b.id, 'en'));
  return sortApiCategories([...categories, ...discovered]);
}

/** 目录列表稳定排序：sortOrder 升序，相同则按 id */
export function sortApiCategories(categories: ApiCategoryConfig[]): ApiCategoryConfig[] {
  return [...categories].sort(
    (a, b) =>
      (a.sortOrder ?? 9999) - (b.sortOrder ?? 9999) ||
      a.id.localeCompare(b.id, 'en')
  );
}

/** 持久化目录 + API 数据推断的目录（供列表展示与编辑） */
export async function getApiCategoriesWithDiscovered(): Promise<ApiCategoryConfig[]> {
  const base = sortApiCategories(await getApiCategoriesResilient());
  return mergeDiscoveredApiCategories(base);
}
