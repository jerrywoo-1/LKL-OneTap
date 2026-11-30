import type { ResultSetHeader, RowDataPacket } from 'mysql2';
import { getMysqlConnection } from '@/storage/database/mysql-client';
import { normalizeIsvLogoForSave, readIsvLogoUrl } from '@/lib/isv/logo';
import {
  ISV_ID_RE,
  type IsvInput,
  type IsvPatch,
  type IsvRecord,
} from '@/lib/isv/types';

const TABLE = 'ox_isv';

/** 启动种子：与连接器种子提供商对齐 */
const ISV_SEEDS: Array<{
  id: string;
  name: string;
  shortName: string;
  siteUrl?: string;
  sortOrder: number;
}> = [
  {
    id: 'lakala',
    name: '拉卡拉支付股份有限公司',
    shortName: '拉卡拉',
    siteUrl: 'https://www.lakala.com',
    sortOrder: 10,
  },
  {
    id: 'alipay',
    name: '支付宝（中国）网络技术有限公司',
    shortName: '支付宝',
    siteUrl: 'https://www.alipay.com',
    sortOrder: 20,
  },
  {
    id: 'unionpay',
    name: '中国银联股份有限公司',
    shortName: '银联',
    siteUrl: 'https://www.unionpay.com',
    sortOrder: 30,
  },
  {
    id: 'shuidi',
    name: '水滴信用',
    shortName: '水滴信用',
    siteUrl: 'https://www.shuidi.cn',
    sortOrder: 40,
  },
  {
    id: 'tianyancha',
    name: '天眼查',
    shortName: '天眼查',
    siteUrl: 'https://www.tianyancha.com',
    sortOrder: 50,
  },
  {
    id: 'qichacha',
    name: '企查查',
    shortName: '企查查',
    siteUrl: 'https://www.qcc.com',
    sortOrder: 60,
  },
  {
    id: 'textin',
    name: '合合信息',
    shortName: '合合信息',
    siteUrl: 'https://www.textin.com',
    sortOrder: 70,
  },
  {
    id: 'yeepay',
    name: '易宝支付有限公司',
    shortName: '易宝',
    siteUrl: 'https://www.yeepay.com',
    sortOrder: 80,
  },
];

interface IsvRow extends RowDataPacket {
  id: string;
  name: string;
  short_name: string;
  logo_url: string | null;
  site_url: string | null;
  remark: string | null;
  sort_order: number;
  is_enabled: number | boolean;
  created_at: string;
  updated_at: string;
}

let ensurePromise: Promise<void> | null = null;

function normalizeUrl(raw: string | null | undefined, max = 512): string | null {
  const trimmed = String(raw || '').trim().slice(0, max);
  if (!trimmed) return null;
  try {
    const url = new URL(trimmed);
    if (url.protocol !== 'http:' && url.protocol !== 'https:') return null;
    return url.toString().slice(0, max);
  } catch {
    return null;
  }
}

function normalizeText(raw: string | null | undefined, max: number): string {
  return String(raw || '')
    .trim()
    .replace(/\s+/g, ' ')
    .slice(0, max);
}

function mapRow(row: IsvRow): IsvRecord {
  return {
    id: row.id,
    name: row.name,
    shortName: row.short_name,
    logoUrl: readIsvLogoUrl(row.logo_url) || null,
    siteUrl: row.site_url || null,
    remark: row.remark || null,
    sortOrder: Number(row.sort_order) || 100,
    isEnabled: row.is_enabled === true || row.is_enabled === 1,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

export async function ensureIsvTable(): Promise<void> {
  if (ensurePromise) return ensurePromise;
  ensurePromise = (async () => {
    const conn = await getMysqlConnection();
    try {
      await conn.execute(`
        CREATE TABLE IF NOT EXISTS ${TABLE} (
          id VARCHAR(64) PRIMARY KEY,
          name VARCHAR(128) NOT NULL,
          short_name VARCHAR(64) NOT NULL,
          logo_url VARCHAR(512) NULL,
          site_url VARCHAR(512) NULL,
          remark VARCHAR(512) NULL,
          sort_order INT NOT NULL DEFAULT 100,
          is_enabled TINYINT(1) NOT NULL DEFAULT 1,
          created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
          updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
          INDEX idx_isv_enabled_sort (is_enabled, sort_order),
          INDEX idx_isv_short_name (short_name)
        ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
      `);
      for (const seed of ISV_SEEDS) {
        await conn.execute(
          `INSERT IGNORE INTO ${TABLE}
           (id, name, short_name, logo_url, site_url, remark, sort_order, is_enabled)
           VALUES (?, ?, ?, NULL, ?, NULL, ?, 1)`,
          [
            seed.id,
            seed.name,
            seed.shortName,
            seed.siteUrl || null,
            seed.sortOrder,
          ]
        );
      }
    } finally {
      conn.release();
    }
  })().finally(() => {
    ensurePromise = null;
  });
  return ensurePromise;
}

export async function listIsvs(options?: {
  enabledOnly?: boolean;
}): Promise<IsvRecord[]> {
  await ensureIsvTable();
  const conn = await getMysqlConnection();
  try {
    const [rows] = options?.enabledOnly
      ? await conn.execute<IsvRow[]>(
          `SELECT id, name, short_name, logo_url, site_url, remark, sort_order, is_enabled,
                  DATE_FORMAT(created_at, '%Y-%m-%d %H:%i:%s') AS created_at,
                  DATE_FORMAT(updated_at, '%Y-%m-%d %H:%i:%s') AS updated_at
           FROM ${TABLE}
           WHERE is_enabled = 1
           ORDER BY sort_order ASC, short_name ASC`
        )
      : await conn.execute<IsvRow[]>(
          `SELECT id, name, short_name, logo_url, site_url, remark, sort_order, is_enabled,
                  DATE_FORMAT(created_at, '%Y-%m-%d %H:%i:%s') AS created_at,
                  DATE_FORMAT(updated_at, '%Y-%m-%d %H:%i:%s') AS updated_at
           FROM ${TABLE}
           ORDER BY sort_order ASC, short_name ASC`
        );
    return rows.map(mapRow);
  } finally {
    conn.release();
  }
}

export async function getIsv(id: string): Promise<IsvRecord | null> {
  await ensureIsvTable();
  const conn = await getMysqlConnection();
  try {
    const [rows] = await conn.execute<IsvRow[]>(
      `SELECT id, name, short_name, logo_url, site_url, remark, sort_order, is_enabled,
              DATE_FORMAT(created_at, '%Y-%m-%d %H:%i:%s') AS created_at,
              DATE_FORMAT(updated_at, '%Y-%m-%d %H:%i:%s') AS updated_at
       FROM ${TABLE} WHERE id = ? LIMIT 1`,
      [id]
    );
    return rows[0] ? mapRow(rows[0]) : null;
  } finally {
    conn.release();
  }
}

export async function createIsv(input: IsvInput): Promise<IsvRecord> {
  await ensureIsvTable();
  const id = String(input.id || '')
    .trim()
    .toLowerCase();
  if (!ISV_ID_RE.test(id)) {
    throw new Error('ISV ID 须为小写字母开头的 slug（如 lakala）');
  }
  const name = normalizeText(input.name, 128);
  const shortName = normalizeText(input.shortName, 64);
  if (!name || !shortName) {
    throw new Error('名称与简称不能为空');
  }
  const logoUrl = normalizeIsvLogoForSave(input.logoUrl) || null;
  const siteUrl = normalizeUrl(input.siteUrl);
  const remark = normalizeText(input.remark, 512) || null;
  const sortOrder =
    typeof input.sortOrder === 'number' && Number.isFinite(input.sortOrder)
      ? Math.trunc(input.sortOrder)
      : 100;
  const isEnabled = input.isEnabled !== false;

  const conn = await getMysqlConnection();
  try {
    await conn.execute(
      `INSERT INTO ${TABLE}
       (id, name, short_name, logo_url, site_url, remark, sort_order, is_enabled)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
      [id, name, shortName, logoUrl, siteUrl, remark, sortOrder, isEnabled ? 1 : 0]
    );
  } catch (error) {
    const code = (error as { code?: string }).code;
    if (code === 'ER_DUP_ENTRY') {
      throw new Error(`ISV「${id}」已存在`);
    }
    throw error;
  } finally {
    conn.release();
  }
  const created = await getIsv(id);
  if (!created) throw new Error('创建失败');
  return created;
}

export async function updateIsv(
  id: string,
  patch: IsvPatch
): Promise<IsvRecord | null> {
  await ensureIsvTable();
  const current = await getIsv(id);
  if (!current) return null;

  const name =
    patch.name !== undefined ? normalizeText(patch.name, 128) : current.name;
  const shortName =
    patch.shortName !== undefined
      ? normalizeText(patch.shortName, 64)
      : current.shortName;
  if (!name || !shortName) {
    throw new Error('名称与简称不能为空');
  }
  const logoUrl =
    patch.logoUrl !== undefined
      ? normalizeIsvLogoForSave(patch.logoUrl) || null
      : current.logoUrl;
  const siteUrl =
    patch.siteUrl !== undefined ? normalizeUrl(patch.siteUrl) : current.siteUrl;
  const remark =
    patch.remark !== undefined
      ? normalizeText(patch.remark, 512) || null
      : current.remark;
  const sortOrder =
    patch.sortOrder !== undefined && Number.isFinite(patch.sortOrder)
      ? Math.trunc(patch.sortOrder)
      : current.sortOrder;
  const isEnabled =
    patch.isEnabled !== undefined ? Boolean(patch.isEnabled) : current.isEnabled;

  const conn = await getMysqlConnection();
  try {
    await conn.execute(
      `UPDATE ${TABLE}
       SET name = ?, short_name = ?, logo_url = ?, site_url = ?, remark = ?,
           sort_order = ?, is_enabled = ?
       WHERE id = ?`,
      [name, shortName, logoUrl, siteUrl, remark, sortOrder, isEnabled ? 1 : 0, id]
    );
  } finally {
    conn.release();
  }
  return getIsv(id);
}

export async function deleteIsv(id: string): Promise<boolean> {
  await ensureIsvTable();
  const conn = await getMysqlConnection();
  try {
    const [result] = await conn.execute<ResultSetHeader>(
      `DELETE FROM ${TABLE} WHERE id = ?`,
      [id]
    );
    return result.affectedRows > 0;
  } finally {
    conn.release();
  }
}
