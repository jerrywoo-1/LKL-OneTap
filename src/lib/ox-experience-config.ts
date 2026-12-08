/**
 * OneTap「体验参数配置」：Skill 试跑 / Playground 用沙箱凭证。
 * 与开发者平台 lkl_appid 调试参数完全隔离。
 */
import { getMysqlConnection } from '@/storage/database/mysql-client';
import type { ResultSetHeader, RowDataPacket } from 'mysql2';
import { normalizePemPrivateKey } from '@/lib/pem-private-key';

export type OxExperienceConfigPublic = {
  id: number;
  name: string;
  appid: string;
  serial_no: string;
  merchant_no: string;
  term_no: string;
  is_default: boolean;
  is_enabled: boolean;
  remark: string | null;
  has_private_key?: boolean;
  has_sm4_key?: boolean;
  /** 脱敏预览，仅管理端 */
  private_key?: string | null;
  sm4_key?: string | null;
};

export type OxExperienceCredentials = {
  appid: string;
  serial_no: string;
  merchant_no: string;
  term_no: string;
  private_key: string;
  sm4_key?: string | null;
};

type ExperienceRow = RowDataPacket & {
  id: number;
  name: string;
  appid: string;
  serial_no: string;
  merchant_no: string;
  term_no: string;
  private_key: string | null;
  sm4_key: string | null;
  is_default: number | boolean;
  is_enabled: number | boolean;
  remark: string | null;
};

let ensurePromise: Promise<void> | null = null;

function maskSecret(raw: string | null | undefined): string | null {
  const s = (raw || '').trim();
  if (!s) return null;
  if (s.length <= 8) return '****';
  return `${s.slice(0, 4)}…${s.slice(-4)}`;
}

export async function ensureOxExperienceConfigTable(): Promise<void> {
  if (ensurePromise) return ensurePromise;
  ensurePromise = (async () => {
    const conn = await getMysqlConnection();
    try {
      await conn.execute(`
        CREATE TABLE IF NOT EXISTS ox_experience_configs (
          id INT AUTO_INCREMENT PRIMARY KEY,
          name VARCHAR(128) NOT NULL,
          appid VARCHAR(64) NOT NULL DEFAULT '',
          serial_no VARCHAR(128) NOT NULL DEFAULT '',
          merchant_no VARCHAR(64) NOT NULL DEFAULT '',
          term_no VARCHAR(64) NOT NULL DEFAULT '',
          private_key TEXT NULL,
          sm4_key VARCHAR(256) NULL,
          is_default TINYINT(1) NOT NULL DEFAULT 0,
          is_enabled TINYINT(1) NOT NULL DEFAULT 1,
          remark VARCHAR(512) NULL,
          created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
          updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
          INDEX idx_ox_exp_enabled (is_enabled, is_default)
        ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
          COMMENT='OneTap Skill 体验参数（与开发者平台调试参数隔离）'
      `);
    } finally {
      conn.release();
    }
  })().catch((err) => {
    ensurePromise = null;
    throw err;
  });
  return ensurePromise;
}

function toPublic(
  row: ExperienceRow,
  opts?: { includeKeyMeta?: boolean }
): OxExperienceConfigPublic {
  const base: OxExperienceConfigPublic = {
    id: Number(row.id),
    name: String(row.name || ''),
    appid: String(row.appid || ''),
    serial_no: String(row.serial_no || ''),
    merchant_no: String(row.merchant_no || ''),
    term_no: String(row.term_no || ''),
    is_default: Boolean(row.is_default),
    is_enabled: Boolean(row.is_enabled),
    remark: row.remark != null ? String(row.remark) : null,
  };
  if (opts?.includeKeyMeta) {
    const pk = row.private_key?.trim() || '';
    const sm4 = row.sm4_key?.trim() || '';
    base.has_private_key = Boolean(pk);
    base.has_sm4_key = Boolean(sm4);
    base.private_key = maskSecret(pk);
    base.sm4_key = maskSecret(sm4);
  }
  return base;
}

function credentialsFromRow(row: ExperienceRow): OxExperienceCredentials | null {
  const private_key = normalizePemPrivateKey((row.private_key || '').trim());
  if (!private_key) return null;
  return {
    appid: String(row.appid || ''),
    serial_no: String(row.serial_no || ''),
    merchant_no: String(row.merchant_no || ''),
    term_no: String(row.term_no || ''),
    private_key,
    sm4_key: (row.sm4_key || '').trim() || null,
  };
}

export async function listOxExperienceConfigsAdmin(): Promise<
  OxExperienceConfigPublic[]
> {
  await ensureOxExperienceConfigTable();
  const conn = await getMysqlConnection();
  try {
    const [rows] = await conn.execute<ExperienceRow[]>(
      `SELECT * FROM ox_experience_configs ORDER BY is_default DESC, id ASC`
    );
    return (rows || []).map((r) => toPublic(r, { includeKeyMeta: true }));
  } finally {
    conn.release();
  }
}

/** 对客 / Skill App 下拉：仅已启用，无密钥 */
export async function listEnabledOxExperienceConfigsPublic(): Promise<
  OxExperienceConfigPublic[]
> {
  await ensureOxExperienceConfigTable();
  const conn = await getMysqlConnection();
  try {
    const [rows] = await conn.execute<ExperienceRow[]>(
      `SELECT id, name, appid, serial_no, merchant_no, term_no, is_default, is_enabled, remark
       FROM ox_experience_configs
       WHERE is_enabled = 1
       ORDER BY is_default DESC, id ASC`
    );
    return (rows || []).map((r) => toPublic(r));
  } finally {
    conn.release();
  }
}

export async function resolveExperienceCredentials(options: {
  configId?: number | null;
}): Promise<{
  credentials: OxExperienceCredentials | null;
  error?: string;
  config?: OxExperienceConfigPublic;
}> {
  await ensureOxExperienceConfigTable();
  const conn = await getMysqlConnection();
  let row: ExperienceRow | undefined;
  try {
    if (options.configId != null && Number.isFinite(options.configId)) {
      const [rows] = await conn.execute<ExperienceRow[]>(
        `SELECT * FROM ox_experience_configs
         WHERE id = ? AND is_enabled = 1 LIMIT 1`,
        [options.configId]
      );
      row = rows[0];
      if (!row) {
        return {
          credentials: null,
          error: '所选体验参数不存在或已禁用',
        };
      }
    } else {
      const [rows] = await conn.execute<ExperienceRow[]>(
        `SELECT * FROM ox_experience_configs
         WHERE is_default = 1 AND is_enabled = 1 LIMIT 1`
      );
      row = rows[0];
    }
  } finally {
    conn.release();
  }

  if (!row) {
    return {
      credentials: null,
      error:
        '未配置可用的体验参数，请管理员在 OneTap 运营 → 体验参数配置中添加并设为默认',
    };
  }

  const credentials = credentialsFromRow(row);
  if (!credentials) {
    return {
      credentials: null,
      config: toPublic(row),
      error: '该体验参数未配置私钥，请在运营台补充后再试',
    };
  }

  return { credentials, config: toPublic(row) };
}

export async function createOxExperienceConfig(input: {
  name: string;
  appid: string;
  serial_no: string;
  merchant_no: string;
  term_no?: string;
  private_key?: string;
  sm4_key?: string;
  is_default?: boolean;
  is_enabled?: boolean;
  remark?: string;
}): Promise<number> {
  await ensureOxExperienceConfigTable();
  const conn = await getMysqlConnection();
  try {
    const makeDefault = Boolean(input.is_default);
    if (makeDefault) {
      await conn.execute(`UPDATE ox_experience_configs SET is_default = 0`);
    }
    const [result] = await conn.execute<ResultSetHeader>(
      `INSERT INTO ox_experience_configs
       (name, appid, serial_no, merchant_no, term_no, private_key, sm4_key, is_default, is_enabled, remark)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        input.name.trim(),
        input.appid.trim(),
        input.serial_no.trim(),
        input.merchant_no.trim(),
        (input.term_no || '').trim(),
        normalizePemPrivateKey((input.private_key || '').trim()) || null,
        (input.sm4_key || '').trim() || null,
        makeDefault ? 1 : 0,
        input.is_enabled === false ? 0 : 1,
        (input.remark || '').trim() || null,
      ]
    );
    return Number(result.insertId);
  } finally {
    conn.release();
  }
}

export async function updateOxExperienceConfig(
  id: number,
  input: {
    name: string;
    appid: string;
    serial_no: string;
    merchant_no: string;
    term_no?: string;
    private_key?: string;
    sm4_key?: string;
    clear_private_key?: boolean;
    clear_sm4_key?: boolean;
    is_default?: boolean;
    is_enabled?: boolean;
    remark?: string;
  }
): Promise<void> {
  await ensureOxExperienceConfigTable();
  const conn = await getMysqlConnection();
  try {
    const [existingRows] = await conn.execute<ExperienceRow[]>(
      `SELECT * FROM ox_experience_configs WHERE id = ? LIMIT 1`,
      [id]
    );
    const existing = existingRows[0];
    if (!existing) throw new Error('配置不存在');

    const makeDefault = Boolean(input.is_default);
    if (makeDefault) {
      await conn.execute(`UPDATE ox_experience_configs SET is_default = 0`);
    }

    let privateKey = existing.private_key;
    if (input.clear_private_key) privateKey = null;
    else if (input.private_key != null && input.private_key.trim()) {
      privateKey = normalizePemPrivateKey(input.private_key.trim());
    }

    let sm4Key = existing.sm4_key;
    if (input.clear_sm4_key) sm4Key = null;
    else if (input.sm4_key != null && input.sm4_key.trim()) {
      sm4Key = input.sm4_key.trim();
    }

    await conn.execute(
      `UPDATE ox_experience_configs
       SET name = ?, appid = ?, serial_no = ?, merchant_no = ?, term_no = ?,
           private_key = ?, sm4_key = ?, is_default = ?, is_enabled = ?, remark = ?
       WHERE id = ?`,
      [
        input.name.trim(),
        input.appid.trim(),
        input.serial_no.trim(),
        input.merchant_no.trim(),
        (input.term_no || '').trim(),
        privateKey,
        sm4Key,
        makeDefault ? 1 : 0,
        input.is_enabled === false ? 0 : 1,
        (input.remark || '').trim() || null,
        id,
      ]
    );
  } finally {
    conn.release();
  }
}

export async function deleteOxExperienceConfig(id: number): Promise<void> {
  await ensureOxExperienceConfigTable();
  const conn = await getMysqlConnection();
  try {
    await conn.execute(`DELETE FROM ox_experience_configs WHERE id = ?`, [id]);
  } finally {
    conn.release();
  }
}

export async function setOxExperienceConfigDefault(id: number): Promise<void> {
  await ensureOxExperienceConfigTable();
  const conn = await getMysqlConnection();
  try {
    const [rows] = await conn.execute<RowDataPacket[]>(
      `SELECT is_enabled FROM ox_experience_configs WHERE id = ? LIMIT 1`,
      [id]
    );
    if (!rows[0]) throw new Error('配置不存在');
    if (!rows[0].is_enabled) throw new Error('已禁用的配置不能设为默认');
    await conn.execute(`UPDATE ox_experience_configs SET is_default = 0`);
    await conn.execute(
      `UPDATE ox_experience_configs SET is_default = 1 WHERE id = ?`,
      [id]
    );
  } finally {
    conn.release();
  }
}

export async function setOxExperienceConfigEnabled(
  id: number,
  enabled: boolean
): Promise<void> {
  await ensureOxExperienceConfigTable();
  const conn = await getMysqlConnection();
  try {
    await conn.execute(
      `UPDATE ox_experience_configs SET is_enabled = ? WHERE id = ?`,
      [enabled ? 1 : 0, id]
    );
    if (!enabled) {
      await conn.execute(
        `UPDATE ox_experience_configs SET is_default = 0 WHERE id = ?`,
        [id]
      );
    }
  } finally {
    conn.release();
  }
}
