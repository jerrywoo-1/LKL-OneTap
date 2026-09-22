import { getMysqlConnection } from '@/storage/database/mysql-client';
import type { RowDataPacket, ResultSetHeader } from 'mysql2';
import { isUnknownColumnError } from '@/lib/mysql-schema-compat';

export const MAX_FAILED_LOGIN_ATTEMPTS = 5;
export const LOCKOUT_MINUTES = 15;

export type LoginSecurityFields = {
  failed_login_attempts: number;
  locked_until: Date | string | null;
  must_change_password: boolean;
  password_changed_at: Date | string | null;
};

/** 按 (userId, clientIp) 维度累计失败，避免攻击者锁死合法用户其他 IP */
type IpAttemptEntry = {
  attempts: number;
  lockedUntil: number | null;
};

const ipAttemptStore = new Map<string, IpAttemptEntry>();

function ipAttemptKey(userId: string, clientIp: string | undefined | null): string {
  const ip = (clientIp || '').trim() || 'unknown';
  return `${userId}:${ip}`;
}

function pruneExpiredIpAttempt(key: string, entry: IpAttemptEntry): void {
  if (entry.lockedUntil && entry.lockedUntil <= Date.now()) {
    ipAttemptStore.delete(key);
  }
}

export function isIpScopedAccountLocked(
  userId: string,
  clientIp: string | undefined | null
): boolean {
  const key = ipAttemptKey(userId, clientIp);
  const entry = ipAttemptStore.get(key);
  if (!entry?.lockedUntil) return false;
  if (entry.lockedUntil <= Date.now()) {
    ipAttemptStore.delete(key);
    return false;
  }
  return true;
}

export function ipScopedLockRemainingSeconds(
  userId: string,
  clientIp: string | undefined | null
): number {
  const key = ipAttemptKey(userId, clientIp);
  const entry = ipAttemptStore.get(key);
  if (!entry?.lockedUntil) return 0;
  return Math.max(0, Math.ceil((entry.lockedUntil - Date.now()) / 1000));
}

let schemaReady: Promise<void> | null = null;

/** 补齐登录安全相关列（幂等） */
export async function ensureLoginSecuritySchema(): Promise<void> {
  if (schemaReady) {
    await schemaReady;
    return;
  }

  schemaReady = (async () => {
    const conn = await getMysqlConnection();
    try {
      const [cols] = await conn.execute<RowDataPacket[]>(
        `SELECT COLUMN_NAME FROM information_schema.COLUMNS
         WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'users'
           AND COLUMN_NAME IN (
             'failed_login_attempts', 'locked_until',
             'must_change_password', 'password_changed_at'
           )`
      );
      const existing = new Set(cols.map((r) => String(r.COLUMN_NAME)));

      if (!existing.has('failed_login_attempts')) {
        await conn.execute(
          `ALTER TABLE users ADD COLUMN failed_login_attempts INT NOT NULL DEFAULT 0
           COMMENT '连续登录失败次数' AFTER password`
        );
      }
      if (!existing.has('locked_until')) {
        await conn.execute(
          `ALTER TABLE users ADD COLUMN locked_until TIMESTAMP NULL
           COMMENT '账户锁定截止时间' AFTER failed_login_attempts`
        );
      }
      if (!existing.has('must_change_password')) {
        await conn.execute(
          `ALTER TABLE users ADD COLUMN must_change_password TINYINT(1) NOT NULL DEFAULT 0
           COMMENT '是否强制改密' AFTER locked_until`
        );
      }
      if (!existing.has('password_changed_at')) {
        await conn.execute(
          `ALTER TABLE users ADD COLUMN password_changed_at TIMESTAMP NULL
           COMMENT '最近改密时间' AFTER must_change_password`
        );
      }
    } finally {
      conn.release();
    }
  })().catch((err) => {
    schemaReady = null;
    throw err;
  });

  await schemaReady;
}

export function isAccountLocked(lockedUntil: Date | string | null | undefined): boolean {
  if (!lockedUntil) return false;
  const t = lockedUntil instanceof Date ? lockedUntil : new Date(lockedUntil);
  if (Number.isNaN(t.getTime())) return false;
  return t.getTime() > Date.now();
}

export function lockRemainingSeconds(lockedUntil: Date | string | null | undefined): number {
  if (!lockedUntil) return 0;
  const t = lockedUntil instanceof Date ? lockedUntil : new Date(lockedUntil);
  return Math.max(0, Math.ceil((t.getTime() - Date.now()) / 1000));
}

export async function getLoginSecurityByUserId(
  userId: string
): Promise<LoginSecurityFields | null> {
  await ensureLoginSecuritySchema();
  const conn = await getMysqlConnection();
  try {
    const [rows] = await conn.execute<RowDataPacket[]>(
      `SELECT failed_login_attempts, locked_until, must_change_password, password_changed_at
       FROM users WHERE id = ? LIMIT 1`,
      [userId]
    );
    const row = rows[0];
    if (!row) return null;
    return {
      failed_login_attempts: Number(row.failed_login_attempts) || 0,
      locked_until: row.locked_until ?? null,
      must_change_password: Boolean(row.must_change_password),
      password_changed_at: row.password_changed_at ?? null,
    };
  } catch (error) {
    if (isUnknownColumnError(error, 'failed_login_attempts')) {
      return {
        failed_login_attempts: 0,
        locked_until: null,
        must_change_password: false,
        password_changed_at: null,
      };
    }
    throw error;
  } finally {
    conn.release();
  }
}

/**
 * 记录登录失败（按 userId + clientIp）。
 * 达到阈值仅锁定该 IP 维度，不影响同一账号在其他 IP 登录。
 */
export async function recordLoginFailure(
  userId: string,
  clientIp?: string | null
): Promise<{
  locked: boolean;
  attempts: number;
  locked_until: Date | null;
}> {
  const key = ipAttemptKey(userId, clientIp);
  const existing = ipAttemptStore.get(key);
  if (existing) {
    pruneExpiredIpAttempt(key, existing);
  }

  let entry = ipAttemptStore.get(key);
  if (!entry) {
    entry = { attempts: 0, lockedUntil: null };
  }

  if (entry.lockedUntil && entry.lockedUntil > Date.now()) {
    return {
      locked: true,
      attempts: entry.attempts,
      locked_until: new Date(entry.lockedUntil),
    };
  }

  const attempts = entry.attempts + 1;
  if (attempts >= MAX_FAILED_LOGIN_ATTEMPTS) {
    const lockedUntilMs = Date.now() + LOCKOUT_MINUTES * 60 * 1000;
    ipAttemptStore.set(key, { attempts, lockedUntil: lockedUntilMs });
    return {
      locked: true,
      attempts,
      locked_until: new Date(lockedUntilMs),
    };
  }

  ipAttemptStore.set(key, { attempts, lockedUntil: null });
  return { locked: false, attempts, locked_until: null };
}

/** 清除该 IP 下的失败计数；并清理 users 表历史全局锁字段（兼容迁移） */
export async function clearLoginFailures(
  userId: string,
  clientIp?: string | null
): Promise<void> {
  ipAttemptStore.delete(ipAttemptKey(userId, clientIp));

  await ensureLoginSecuritySchema();
  const conn = await getMysqlConnection();
  try {
    await conn.execute(
      `UPDATE users SET failed_login_attempts = 0, locked_until = NULL, updated_at = NOW() WHERE id = ?`,
      [userId]
    );
  } finally {
    conn.release();
  }
}

export async function setMustChangePassword(
  userId: string,
  mustChange: boolean
): Promise<void> {
  await ensureLoginSecuritySchema();
  const conn = await getMysqlConnection();
  try {
    if (mustChange) {
      await conn.execute(
        `UPDATE users
         SET must_change_password = 1,
             password_changed_at = NOW(),
             updated_at = NOW()
         WHERE id = ?`,
        [userId]
      );
    } else {
      await conn.execute(
        `UPDATE users SET must_change_password = 0, updated_at = NOW() WHERE id = ?`,
        [userId]
      );
    }
  } finally {
    conn.release();
  }
}

export async function markPasswordChanged(userId: string): Promise<void> {
  await ensureLoginSecuritySchema();
  const conn = await getMysqlConnection();
  try {
    await conn.execute(
      `UPDATE users
       SET must_change_password = 0,
           password_changed_at = NOW(),
           failed_login_attempts = 0,
           locked_until = NULL,
           updated_at = NOW()
       WHERE id = ?`,
      [userId]
    );
  } finally {
    conn.release();
  }
}

/** 服务端写入安全审计日志（不经 HTTP） */
export async function insertSecurityAuditLog(params: {
  userId?: string | null;
  userName?: string | null;
  activityType: string;
  apiName?: string;
  success: boolean;
  ip?: string;
  userAgent?: string;
  activityData?: Record<string, unknown>;
  errorMessage?: string;
}): Promise<void> {
  try {
    const conn = await getMysqlConnection();
    try {
      await conn.execute<ResultSetHeader>(
        `INSERT INTO user_activity_logs
          (user_id, username, activity_type, api_name, request_params,
           is_success, error_message, ip_address, user_agent, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, NOW())`,
        [
          params.userId || null,
          params.userName || null,
          params.activityType,
          params.apiName || null,
          params.activityData ? JSON.stringify(params.activityData) : null,
          params.success ? 1 : 0,
          params.errorMessage || null,
          params.ip || 'unknown',
          params.userAgent || null,
        ]
      );
    } finally {
      conn.release();
    }
  } catch (e) {
    console.warn('[security-audit] 写入活动日志失败:', e);
  }
}
