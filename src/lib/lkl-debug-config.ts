import { getMysqlConnection } from '@/storage/database/mysql-client';
import type { RowDataPacket } from 'mysql2';
import { normalizePemPrivateKey } from '@/lib/pem-private-key';

export interface LklDebugConfigRow extends RowDataPacket {
  id: number;
  name: string;
  appid: string;
  serial_no: string;
  merchant_no: string;
  term_no: string;
  private_key: string | null;
  sm4_key: string | null;
  is_default: boolean | number;
  is_enabled?: boolean | number;
  remark: string | null;
}

export type LklDebugConfigPublic = {
  id: number;
  name: string;
  appid: string;
  serial_no: string;
  merchant_no: string;
  term_no: string;
  is_default: boolean;
  is_enabled: boolean;
  remark: string | null;
};

export type LklDebugCredentials = {
  appid: string;
  serial_no: string;
  merchant_no: string;
  term_no: string;
  private_key: string;
  sm4_key?: string | null;
};

function normalizeRow(row: LklDebugConfigRow): LklDebugConfigPublic {
  return {
    id: row.id,
    name: row.name,
    appid: row.appid,
    serial_no: row.serial_no,
    merchant_no: row.merchant_no,
    term_no: row.term_no || '',
    is_default: Boolean(row.is_default),
    is_enabled: row.is_enabled === undefined ? true : Boolean(row.is_enabled),
    remark: row.remark,
  };
}

function resolvePrivateKey(row: LklDebugConfigRow): string | null {
  const envKey = process.env.LKL_PRIVATE_KEY?.trim();
  if (envKey) return normalizePemPrivateKey(envKey);
  const dbKey = row.private_key?.trim();
  return dbKey ? normalizePemPrivateKey(dbKey) : null;
}

function resolveSm4Key(row: LklDebugConfigRow): string | null {
  const envKey = process.env.LKL_SM4_KEY?.trim();
  if (envKey) return envKey;
  const dbKey = row.sm4_key?.trim();
  return dbKey || null;
}

function isUnknownColumnError(error: unknown, column: string): boolean {
  const err = error as { errno?: number; message?: string; sqlMessage?: string };
  const msg = String(err?.sqlMessage || err?.message || '');
  return (
    err?.errno === 1054 ||
    msg.includes(`Unknown column '${column}'`) ||
    msg.includes(`unknown column '${column}'`)
  );
}

export function credentialsFromRow(row: LklDebugConfigRow): LklDebugCredentials | null {
  const private_key = resolvePrivateKey(row);
  if (!private_key) return null;
  return {
    appid: row.appid,
    serial_no: row.serial_no,
    merchant_no: row.merchant_no,
    term_no: row.term_no || '',
    private_key,
    sm4_key: resolveSm4Key(row),
  };
}

/** 公开可选列表（含访客）：仅返回已启用配置，不含密钥 */
export async function listEnabledDebugConfigsPublic(): Promise<LklDebugConfigPublic[]> {
  const conn = await getMysqlConnection();
  try {
    try {
      const [rows] = await conn.execute<LklDebugConfigRow[]>(
        `SELECT id, name, appid, serial_no, merchant_no, term_no, is_default, is_enabled, remark
         FROM lkl_appid
         WHERE COALESCE(is_enabled, 1) = 1
         ORDER BY is_default DESC, id ASC`
      );
      return (rows || []).map(normalizeRow);
    } catch (error) {
      if (!isUnknownColumnError(error, 'is_enabled')) throw error;
      const [rows] = await conn.execute<LklDebugConfigRow[]>(
        `SELECT id, name, appid, serial_no, merchant_no, term_no, is_default, remark
         FROM lkl_appid
         ORDER BY is_default DESC, id ASC`
      );
      return (rows || []).map((row) =>
        normalizeRow({ ...row, is_enabled: 1 as LklDebugConfigRow['is_enabled'] })
      );
    }
  } finally {
    conn.release();
  }
}

export async function getDebugConfigPublicById(
  id: number
): Promise<LklDebugConfigPublic | null> {
  const conn = await getMysqlConnection();
  try {
    let row: LklDebugConfigRow | undefined;
    try {
      const [rows] = await conn.execute<LklDebugConfigRow[]>(
        `SELECT id, name, appid, serial_no, merchant_no, term_no, is_default, is_enabled, remark
         FROM lkl_appid WHERE id = ? AND COALESCE(is_enabled, 1) = 1 LIMIT 1`,
        [id]
      );
      row = rows[0];
    } catch (error) {
      if (!isUnknownColumnError(error, 'is_enabled')) throw error;
      const [rows] = await conn.execute<LklDebugConfigRow[]>(
        `SELECT id, name, appid, serial_no, merchant_no, term_no, is_default, remark
         FROM lkl_appid WHERE id = ? LIMIT 1`,
        [id]
      );
      row = rows[0] ? { ...rows[0], is_enabled: 1 } : undefined;
    }
    return row ? normalizeRow(row) : null;
  } finally {
    conn.release();
  }
}

export async function getDefaultDebugConfigPublic(): Promise<LklDebugConfigPublic | null> {
  const conn = await getMysqlConnection();
  try {
    let row: LklDebugConfigRow | undefined;
    try {
      const [rows] = await conn.execute<LklDebugConfigRow[]>(
        `SELECT id, name, appid, serial_no, merchant_no, term_no, is_default, is_enabled, remark
         FROM lkl_appid
         WHERE is_default = 1 AND COALESCE(is_enabled, 1) = 1
         LIMIT 1`
      );
      row = rows[0];
    } catch (error) {
      if (!isUnknownColumnError(error, 'is_enabled')) throw error;
      const [rows] = await conn.execute<LklDebugConfigRow[]>(
        `SELECT id, name, appid, serial_no, merchant_no, term_no, is_default, remark
         FROM lkl_appid WHERE is_default = 1 LIMIT 1`
      );
      row = rows[0] ? { ...rows[0], is_enabled: 1 } : undefined;
    }
    return row ? normalizeRow(row) : null;
  } finally {
    conn.release();
  }
}

export async function resolveDebugCredentials(options: {
  configId?: number | null;
}): Promise<{ credentials: LklDebugCredentials | null; error?: string; config?: LklDebugConfigPublic }> {
  const conn = await getMysqlConnection();
  let row: LklDebugConfigRow | undefined;

  try {
    if (options.configId != null && Number.isFinite(options.configId)) {
      try {
        const [rows] = await conn.execute<LklDebugConfigRow[]>(
          'SELECT * FROM lkl_appid WHERE id = ? AND COALESCE(is_enabled, 1) = 1 LIMIT 1',
          [options.configId]
        );
        row = rows[0];
      } catch (error) {
        if (!isUnknownColumnError(error, 'is_enabled')) throw error;
        const [rows] = await conn.execute<LklDebugConfigRow[]>(
          'SELECT * FROM lkl_appid WHERE id = ? LIMIT 1',
          [options.configId]
        );
        row = rows[0];
      }
      if (!row) {
        return { credentials: null, error: '所选调试参数不存在或已禁用' };
      }
    } else {
      try {
        const [rows] = await conn.execute<LklDebugConfigRow[]>(
          'SELECT * FROM lkl_appid WHERE is_default = 1 AND COALESCE(is_enabled, 1) = 1 LIMIT 1'
        );
        row = rows[0];
      } catch (error) {
        if (!isUnknownColumnError(error, 'is_enabled')) throw error;
        const [rows] = await conn.execute<LklDebugConfigRow[]>(
          'SELECT * FROM lkl_appid WHERE is_default = 1 LIMIT 1'
        );
        row = rows[0];
      }
    }
  } finally {
    conn.release();
  }

  if (!row) {
    return {
      credentials: null,
      error: '未配置可用的调试参数，请联系管理员在系统设置中添加并启用',
    };
  }

  const credentials = credentialsFromRow(row);
  if (!credentials) {
    return {
      credentials: null,
      config: normalizeRow(row),
      error: '该调试参数未配置私钥，请联系管理员补充私钥或配置 LKL_PRIVATE_KEY 环境变量',
    };
  }

  return { credentials, config: normalizeRow(row) };
}

export async function getDebugCredentialStatus(configId?: number | null): Promise<{
  ready: boolean;
  profile: Omit<LklDebugConfigPublic, 'remark'> | null;
  error?: string;
}> {
  const { credentials, error, config } = await resolveDebugCredentials({ configId });
  if (!config) {
    return { ready: false, profile: null, error };
  }
  if (!credentials) {
    return {
      ready: false,
      profile: {
        id: config.id,
        name: config.name,
        appid: config.appid,
        serial_no: config.serial_no,
        merchant_no: config.merchant_no,
        term_no: config.term_no,
        is_default: config.is_default,
        is_enabled: config.is_enabled,
      },
      error,
    };
  }
  return {
    ready: true,
    profile: {
      id: config.id,
      name: config.name,
      appid: config.appid,
      serial_no: config.serial_no,
      merchant_no: config.merchant_no,
      term_no: config.term_no,
      is_default: config.is_default,
      is_enabled: config.is_enabled,
    },
  };
}
