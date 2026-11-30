/**
 * 连接器 / 技能分类目录 — system_config JSON
 */
import { getMysqlConnection } from '@/storage/database/mysql-client';
import type { RowDataPacket } from 'mysql2';
import {
  mergeTaxonomyWithUsed,
  normalizeTaxonomyName,
  type TaxonomyCategory,
  type TaxonomyKind,
} from '@/lib/taxonomy-categories';

const CONFIG_KEYS: Record<TaxonomyKind, string> = {
  connector: 'connector_categories',
  skill: 'skill_categories',
};

let tableReady = false;
let tableMigration: Promise<void> | null = null;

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
          config_key VARCHAR(100) NOT NULL UNIQUE,
          config_value TEXT,
          config_type VARCHAR(50) DEFAULT 'text',
          description VARCHAR(255),
          is_encrypted BOOLEAN DEFAULT FALSE,
          created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
          updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
          INDEX idx_config_key (config_key)
        ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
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

function normalizeRow(raw: unknown): TaxonomyCategory | null {
  if (!raw || typeof raw !== 'object') return null;
  const o = raw as Record<string, unknown>;
  const name = normalizeTaxonomyName(
    typeof o.name === 'string' ? o.name : typeof o.label === 'string' ? o.label : ''
  );
  if (!name) return null;
  const sortRaw = o.sortOrder ?? o.sort_order;
  const sortOrder = Number(sortRaw);
  return {
    name,
    sortOrder: Number.isFinite(sortOrder) ? Math.trunc(sortOrder) : 0,
  };
}

export async function loadTaxonomyCategories(
  kind: TaxonomyKind
): Promise<TaxonomyCategory[] | null> {
  try {
    await ensureSystemConfigTable();
    const conn = await getMysqlConnection();
    try {
      const [rows] = await conn.execute<RowDataPacket[]>(
        'SELECT config_value FROM system_config WHERE config_key = ? LIMIT 1',
        [CONFIG_KEYS[kind]]
      );
      if (!rows.length || rows[0].config_value == null || rows[0].config_value === '') {
        return null;
      }
      const parsed: unknown = JSON.parse(String(rows[0].config_value));
      // 空数组表示「已配置且无分类」，与 null（从未配置、应用种子）区分
      if (!Array.isArray(parsed)) return null;
      return parsed
        .map(normalizeRow)
        .filter((row): row is TaxonomyCategory => Boolean(row));
    } finally {
      conn.release();
    }
  } catch (error) {
    console.warn(`[taxonomy-category-config] 读取 ${kind} 失败:`, error);
    return null;
  }
}

export async function saveTaxonomyCategories(
  kind: TaxonomyKind,
  categories: TaxonomyCategory[]
): Promise<void> {
  await ensureSystemConfigTable();
  const normalized = categories
    .map((row, index) => {
      const name = normalizeTaxonomyName(row.name);
      if (!name) return null;
      return {
        name,
        sortOrder: Number.isFinite(row.sortOrder)
          ? Math.trunc(row.sortOrder)
          : index,
      };
    })
    .filter((row): row is TaxonomyCategory => Boolean(row));

  const conn = await getMysqlConnection();
  try {
    const value = JSON.stringify(normalized);
    await conn.execute(
      `INSERT INTO system_config (config_key, config_value, config_type, description)
       VALUES (?, ?, 'json', ?)
       ON DUPLICATE KEY UPDATE config_value = VALUES(config_value), updated_at = CURRENT_TIMESTAMP`,
      [
        CONFIG_KEYS[kind],
        value,
        kind === 'connector' ? '连接器工具页分类目录' : '技能工具页分类目录',
      ]
    );
  } finally {
    conn.release();
  }
}

export async function resolveTaxonomyCategories(params: {
  kind: TaxonomyKind;
  usedNames: string[];
}): Promise<TaxonomyCategory[]> {
  const saved = await loadTaxonomyCategories(params.kind);
  return mergeTaxonomyWithUsed({
    saved,
    usedNames: params.usedNames,
    kind: params.kind,
  });
}

/** 新增分类（挂到目录末尾；不改写实体 category） */
export async function addTaxonomyCategory(
  kind: TaxonomyKind,
  nameRaw: string
): Promise<TaxonomyCategory[]> {
  const name = normalizeTaxonomyName(nameRaw);
  if (!name) throw new Error('分类名称无效');

  const current = await resolveTaxonomyCategories({
    kind,
    usedNames: [],
  });
  if (current.some((row) => row.name === name)) {
    throw new Error(`分类「${name}」已存在`);
  }
  const next = [
    ...current,
    { name, sortOrder: current.length },
  ].map((row, index) => ({ ...row, sortOrder: index }));
  await saveTaxonomyCategories(kind, next);
  return next;
}

export async function renameTaxonomyCategory(
  kind: TaxonomyKind,
  fromRaw: string,
  toRaw: string
): Promise<void> {
  const from = normalizeTaxonomyName(fromRaw);
  const to = normalizeTaxonomyName(toRaw);
  if (!from || !to) throw new Error('分类名称无效');
  if (from === to) return;

  const current = await resolveTaxonomyCategories({
    kind,
    usedNames: [from],
  });
  if (current.some((row) => row.name === to)) {
    throw new Error(`分类「${to}」已存在`);
  }
  const next = current.map((row) =>
    row.name === from ? { ...row, name: to } : row
  );
  if (!next.some((row) => row.name === to)) {
    next.push({ name: to, sortOrder: next.length });
  }
  await saveTaxonomyCategories(
    kind,
    next.map((row, index) => ({ ...row, sortOrder: index }))
  );
}

export async function removeTaxonomyCategory(
  kind: TaxonomyKind,
  nameRaw: string
): Promise<void> {
  const name = normalizeTaxonomyName(nameRaw);
  if (!name) return;
  const current = await resolveTaxonomyCategories({
    kind,
    usedNames: [name],
  });
  await saveTaxonomyCategories(
    kind,
    current
      .filter((row) => row.name !== name)
      .map((row, index) => ({ ...row, sortOrder: index }))
  );
}
