import type { NextRequest } from 'next/server';
import type { User, UserRole, RegisterableUserRole } from '@/types/auth';
import { getMysqlConnection } from '@/storage/database/mysql-client';
import type { RowDataPacket, ResultSetHeader } from 'mysql2';
import { hashPassword, generateSecurePassword, validatePasswordStrength } from '@/lib/password-utils';
import { generateUniqueUserId } from '@/lib/user-id';
import { assertVisitorCreateAllowed } from '@/lib/visitor-create-guard';

// 数据库用户类型
interface DbUserBase extends RowDataPacket {
  id: string;
  username: string;
  email: string | null;
  role: string;
  avatar: string | null;
  last_seen_at: string | null;
  user_agent: string | null;
  ip_address: string | null;
  created_at: string;
  updated_at: string | null;
}

interface DbUser extends DbUserBase {
  password: string | null;
}

interface CountResult extends RowDataPacket {
  count: number;
}

let visitorSchemaReady: Promise<void> | null = null;

/** 自动补齐访客相关列，避免未执行迁移脚本导致写入失败 */
async function ensureVisitorUserSchema(): Promise<void> {
  if (visitorSchemaReady) {
    await visitorSchemaReady;
    return;
  }

  visitorSchemaReady = (async () => {
    const conn = await getMysqlConnection();
    try {
      const [cols] = await conn.execute<RowDataPacket[]>(
        `SELECT COLUMN_NAME FROM information_schema.COLUMNS
         WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'users'
           AND COLUMN_NAME IN ('last_seen_at', 'user_agent', 'ip_address')`
      );
      const existing = new Set(cols.map((r) => String(r.COLUMN_NAME)));

      if (!existing.has('last_seen_at')) {
        await conn.execute('ALTER TABLE users ADD COLUMN last_seen_at TIMESTAMP NULL AFTER avatar');
      }
      if (!existing.has('user_agent')) {
        await conn.execute('ALTER TABLE users ADD COLUMN user_agent VARCHAR(512) NULL AFTER last_seen_at');
      }
      if (!existing.has('ip_address')) {
        await conn.execute('ALTER TABLE users ADD COLUMN ip_address VARCHAR(45) NULL AFTER user_agent');
      }

      const [emailCol] = await conn.execute<RowDataPacket[]>(
        `SELECT IS_NULLABLE FROM information_schema.COLUMNS
         WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'users' AND COLUMN_NAME = 'email'`
      );
      if (emailCol[0]?.IS_NULLABLE === 'NO') {
        await conn.execute('ALTER TABLE users MODIFY email VARCHAR(100) NULL');
      }

      const [pwdCol] = await conn.execute<RowDataPacket[]>(
        `SELECT IS_NULLABLE FROM information_schema.COLUMNS
         WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'users' AND COLUMN_NAME = 'password'`
      );
      if (pwdCol[0]?.IS_NULLABLE === 'NO') {
        await conn.execute('ALTER TABLE users MODIFY password VARCHAR(255) NULL');
      }
    } finally {
      conn.release();
    }
  })().catch((err) => {
    visitorSchemaReady = null;
    throw err;
  });

  await visitorSchemaReady;
}

const VISITOR_USERNAME_LETTERS = 'abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ';
const VISITOR_USERNAME_DIGITS = '0123456789';
const VISITOR_USERNAME_CHARS = VISITOR_USERNAME_LETTERS + VISITOR_USERNAME_DIGITS;
const VISITOR_USERNAME_LENGTH = 10;

/** 生成 10 位字母+数字随机用户名（至少各含 1 个字母与数字） */
export function generateVisitorRandomId(): string {
  const chars: string[] = [
    VISITOR_USERNAME_LETTERS[Math.floor(Math.random() * VISITOR_USERNAME_LETTERS.length)]!,
    VISITOR_USERNAME_DIGITS[Math.floor(Math.random() * VISITOR_USERNAME_DIGITS.length)]!,
  ];
  for (let i = chars.length; i < VISITOR_USERNAME_LENGTH; i++) {
    chars.push(VISITOR_USERNAME_CHARS[Math.floor(Math.random() * VISITOR_USERNAME_CHARS.length)]!);
  }
  for (let i = chars.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [chars[i], chars[j]] = [chars[j]!, chars[i]!];
  }
  return chars.join('');
}

/** 访客默认用户名：10 位字母数字组合，如 k7Xm2pQ9aB */
export function buildDefaultVisitorUsername(): string {
  return generateVisitorRandomId();
}

async function generateUniqueVisitorUsername(conn: Awaited<ReturnType<typeof getMysqlConnection>>): Promise<string> {
  for (let i = 0; i < 10; i++) {
    const username = buildDefaultVisitorUsername();
    const [rows] = await conn.execute<RowDataPacket[]>(
      'SELECT id FROM users WHERE username = ? LIMIT 1',
      [username]
    );
    if (!rows[0]) return username;
  }
  return `v${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`.slice(0, VISITOR_USERNAME_LENGTH);
}

function dbUserToUser(dbUser: DbUserBase): User {
  return {
    id: dbUser.id,
    username: dbUser.username,
    email: dbUser.email,
    role: dbUser.role as UserRole,
    avatar: dbUser.avatar || undefined,
    createdAt: dbUser.created_at,
    lastSeenAt: dbUser.last_seen_at,
    userAgent: dbUser.user_agent,
    ipAddress: dbUser.ip_address,
  };
}

const USER_SELECT_FIELDS =
  'id, username, email, role, avatar, last_seen_at, user_agent, ip_address, created_at, updated_at';

// ==================== MySQL 实现 ====================

async function getUsersSafeMysql(): Promise<User[]> {
  try {
    const conn = await getMysqlConnection();
    try {
      const [rows] = await conn.execute<DbUserBase[]>(
        `SELECT ${USER_SELECT_FIELDS} FROM users ORDER BY role = 'visitor', created_at ASC`
      );
      return rows.map(dbUserToUser);
    } finally {
      conn.release();
    }
  } catch (error) {
    console.error('MySQL: Failed to fetch users:', error);
    return [];
  }
}

export type UserListScope = 'members' | 'visitors' | 'all';

export type ListUsersPaginatedParams = {
  scope: UserListScope;
  page?: number;
  pageSize?: number;
  search?: string;
};

export type ListUsersPaginatedResult = {
  list: User[];
  total: number;
  page: number;
  pageSize: number;
  totalPages: number;
};

function escapeLikePattern(raw: string): string {
  return raw.replace(/\\/g, '\\\\').replace(/%/g, '\\%').replace(/_/g, '\\_');
}

function buildUserSearchSql(search: string): { clause: string; params: string[] } {
  const q = search.trim();
  if (!q) {
    return { clause: '', params: [] };
  }
  const like = `%${escapeLikePattern(q)}%`;
  return {
    clause: " AND (username LIKE ? OR COALESCE(email, '') LIKE ? OR id LIKE ?)",
    params: [like, like, like],
  };
}

async function listUsersPaginatedMysql(
  params: ListUsersPaginatedParams
): Promise<ListUsersPaginatedResult> {
  const defaultPageSize = params.scope === 'members' ? 10 : 20;
  const parsedPage = params.page ?? 1;
  const parsedPageSize = params.pageSize ?? defaultPageSize;
  const page = Number.isFinite(parsedPage) && parsedPage > 0 ? Math.floor(parsedPage) : 1;
  const pageSizeRaw =
    Number.isFinite(parsedPageSize) && parsedPageSize > 0 ? Math.floor(parsedPageSize) : defaultPageSize;
  const pageSize = Math.min(pageSizeRaw, 100);
  const offset = (page - 1) * pageSize;

  let roleClause: string;
  let orderClause: string;
  if (params.scope === 'visitors') {
    roleClause = "role = 'visitor'";
    orderClause = 'ORDER BY last_seen_at DESC, created_at DESC';
  } else if (params.scope === 'members') {
    roleClause = "role IN ('admin', 'developer', 'operator')";
    orderClause = "ORDER BY FIELD(role, 'admin', 'developer', 'operator'), created_at ASC";
  } else {
    roleClause = '1=1';
    orderClause =
      "ORDER BY (role = 'visitor'), FIELD(role, 'admin', 'developer', 'operator'), created_at ASC, last_seen_at DESC";
  }

  const { clause: searchClause, params: searchParams } = buildUserSearchSql(params.search ?? '');
  const whereSql = `WHERE ${roleClause}${searchClause}`;

  try {
    const conn = await getMysqlConnection();
    try {
      const [countRows] = await conn.execute<CountResult[]>(
        `SELECT COUNT(*) as count FROM users ${whereSql}`,
        searchParams
      );
      const total = Number(countRows[0]?.count ?? 0);
      const totalPages = Math.max(1, Math.ceil(total / pageSize) || 1);
      const safePage = Math.min(page, totalPages);
      const safeOffset = (safePage - 1) * pageSize;

      const [rows] = await conn.execute<DbUserBase[]>(
        `SELECT ${USER_SELECT_FIELDS} FROM users ${whereSql} ${orderClause} LIMIT ${pageSize} OFFSET ${safeOffset}`,
        searchParams
      );

      return {
        list: rows.map(dbUserToUser),
        total,
        page: safePage,
        pageSize,
        totalPages,
      };
    } finally {
      conn.release();
    }
  } catch (error) {
    console.error('MySQL: Failed to list users:', error);
    return {
      list: [],
      total: 0,
      page: 1,
      pageSize,
      totalPages: 1,
    };
  }
}

async function getUserByIdMysql(id: string): Promise<(User & { password: string | null }) | undefined> {
  try {
    const conn = await getMysqlConnection();
    try {
      const [rows] = await conn.execute<DbUser[]>(
        'SELECT * FROM users WHERE id = ?',
        [id]
      );
      if (rows.length === 0) return undefined;
      const dbUser = rows[0];
      return { ...dbUserToUser(dbUser), password: dbUser.password };
    } finally {
      conn.release();
    }
  } catch {
    return undefined;
  }
}

async function getUserByUsernameMysql(username: string): Promise<(User & { password: string | null }) | undefined> {
  try {
    const conn = await getMysqlConnection();
    try {
      const [rows] = await conn.execute<DbUser[]>(
        'SELECT * FROM users WHERE username = ?',
        [username]
      );
      if (rows.length === 0) return undefined;
      const dbUser = rows[0];
      return { ...dbUserToUser(dbUser), password: dbUser.password };
    } finally {
      conn.release();
    }
  } catch {
    return undefined;
  }
}

async function getUserByEmailMysql(email: string): Promise<(User & { password: string | null }) | undefined> {
  const normalized = email.trim().toLowerCase();
  if (!normalized) return undefined;
  try {
    const conn = await getMysqlConnection();
    try {
      const [rows] = await conn.execute<DbUser[]>(
        'SELECT * FROM users WHERE email IS NOT NULL AND LOWER(email) = ?',
        [normalized]
      );
      if (rows.length === 0) return undefined;
      const dbUser = rows[0];
      return { ...dbUserToUser(dbUser), password: dbUser.password };
    } finally {
      conn.release();
    }
  } catch {
    return undefined;
  }
}

async function createUserMysql(data: {
  username: string;
  email: string;
  password: string;
  role?: RegisterableUserRole;
}): Promise<User> {
  const conn = await getMysqlConnection();
  const role = data.role || 'developer';

  try {
    const id = await generateUniqueUserId(async (candidate) => {
      const [rows] = await conn.execute<RowDataPacket[]>(
        'SELECT id FROM users WHERE id = ? LIMIT 1',
        [candidate]
      );
      return rows.length > 0;
    });

    await conn.execute(
      'INSERT INTO users (id, username, email, password, role) VALUES (?, ?, ?, ?, ?)',
      [id, data.username, data.email, data.password, role]
    );

    return {
      id,
      username: data.username,
      email: data.email,
      role: role as UserRole,
      createdAt: new Date().toISOString(),
    };
  } finally {
    conn.release();
  }
}

async function updateUserMysql(id: string, data: Partial<Omit<User, 'id' | 'createdAt'>> & { password?: string }): Promise<User | null> {
  const conn = await getMysqlConnection();
  try {
    const updates: string[] = ['updated_at = NOW()'];
    const values: (string | null)[] = [];

    if (data.username !== undefined) { updates.push('username = ?'); values.push(data.username); }
    if (data.email !== undefined) { updates.push('email = ?'); values.push(data.email); }
    if (data.password !== undefined) { updates.push('password = ?'); values.push(data.password); }
    if (data.role !== undefined) { updates.push('role = ?'); values.push(data.role); }
    if (data.avatar !== undefined) { updates.push('avatar = ?'); values.push(data.avatar); }

    values.push(id);

    await conn.execute(
      `UPDATE users SET ${updates.join(', ')} WHERE id = ?`,
      values
    );

    const [rows] = await conn.execute<DbUserBase[]>(
      `SELECT ${USER_SELECT_FIELDS} FROM users WHERE id = ?`,
      [id]
    );

    if (rows.length === 0) return null;
    return dbUserToUser(rows[0]);
  } finally {
    conn.release();
  }
}

async function deleteUserMysql(id: string): Promise<boolean> {
  try {
    const conn = await getMysqlConnection();
    try {
      await conn.execute('DELETE FROM users WHERE id = ?', [id]);
      return true;
    } finally {
      conn.release();
    }
  } catch {
    return false;
  }
}

async function getUserStatsMysql(): Promise<{
  total: number;
  admins: number;
  developers: number;
  operators: number;
  visitors: number;
}> {
  const conn = await getMysqlConnection();
  try {
    const [totalRows] = await conn.execute<CountResult[]>('SELECT COUNT(*) as count FROM users');
    const [adminRows] = await conn.execute<CountResult[]>('SELECT COUNT(*) as count FROM users WHERE role = ?', ['admin']);
    const [devRows] = await conn.execute<CountResult[]>('SELECT COUNT(*) as count FROM users WHERE role = ?', ['developer']);
    const [opRows] = await conn.execute<CountResult[]>('SELECT COUNT(*) as count FROM users WHERE role = ?', ['operator']);
    const [visitorRows] = await conn.execute<CountResult[]>('SELECT COUNT(*) as count FROM users WHERE role = ?', ['visitor']);

    return {
      total: totalRows[0]?.count || 0,
      admins: adminRows[0]?.count || 0,
      developers: devRows[0]?.count || 0,
      operators: opRows[0]?.count || 0,
      visitors: visitorRows[0]?.count || 0,
    };
  } finally {
    conn.release();
  }
}

const PLATFORM_LAST_SEEN_THROTTLE_MINUTES = 10;

/** 更新平台用户（admin/developer/operator）最后活跃时间；默认 10 分钟内不重复写库 */
export async function touchPlatformUserLastSeen(
  userId: string,
  meta?: { userAgent?: string; ipAddress?: string },
  options?: { force?: boolean }
): Promise<void> {
  await ensureVisitorUserSchema();
  const conn = await getMysqlConnection();
  try {
    const throttleSql = options?.force
      ? ''
      : ' AND (last_seen_at IS NULL OR last_seen_at < DATE_SUB(NOW(), INTERVAL ? MINUTE))';
    const params: Array<string | number | null> = [
      meta?.userAgent ?? null,
      meta?.ipAddress ?? null,
      userId,
    ];
    if (!options?.force) {
      params.push(PLATFORM_LAST_SEEN_THROTTLE_MINUTES);
    }

    await conn.execute(
      `UPDATE users SET
         last_seen_at = NOW(),
         user_agent = COALESCE(?, user_agent),
         ip_address = COALESCE(?, ip_address),
         updated_at = NOW()
       WHERE id = ? AND role IN ('admin', 'developer', 'operator')${throttleSql}`,
      params
    );
  } finally {
    conn.release();
  }
}

/** 根据 visitor_id Cookie 创建或更新访客用户（id = Cookie 中的 16 位 ID 或历史 UUID） */
export async function upsertVisitorUser(
  visitorId: string,
  meta?: { userAgent?: string; ipAddress?: string },
  options?: { request?: NextRequest }
): Promise<User | null> {
  await ensureVisitorUserSchema();
  const conn = await getMysqlConnection();
  try {
    const [existing] = await conn.execute<DbUserBase[]>(
      `SELECT ${USER_SELECT_FIELDS} FROM users WHERE id = ?`,
      [visitorId]
    );

    if (existing[0]) {
      await conn.execute(
        `UPDATE users SET
         last_seen_at = NOW(),
         user_agent = COALESCE(?, user_agent),
         ip_address = COALESCE(?, ip_address),
         updated_at = NOW()
       WHERE id = ?`,
        [meta?.userAgent || null, meta?.ipAddress || null, visitorId]
      );
      const [rows] = await conn.execute<DbUserBase[]>(
        `SELECT ${USER_SELECT_FIELDS} FROM users WHERE id = ?`,
        [visitorId]
      );
      if (!rows[0]) throw new Error('访客用户更新失败');
      return dbUserToUser(rows[0]);
    }

    if (!options?.request) {
      return null;
    }
    assertVisitorCreateAllowed(options.request);

    const username = await generateUniqueVisitorUsername(conn);
    await conn.execute(
      `INSERT INTO users (id, username, email, password, role, last_seen_at, user_agent, ip_address)
     VALUES (?, ?, NULL, NULL, 'visitor', NOW(), ?, ?)`,
      [visitorId, username, meta?.userAgent || null, meta?.ipAddress || null]
    );

    const [rows] = await conn.execute<DbUserBase[]>(
      `SELECT ${USER_SELECT_FIELDS} FROM users WHERE id = ?`,
      [visitorId]
    );

    if (!rows[0]) {
      throw new Error('访客用户写入失败');
    }
    return dbUserToUser(rows[0]);
  } finally {
    conn.release();
  }
}

/** 登录合并后删除访客用户记录 */
export async function deleteVisitorUser(visitorId: string): Promise<boolean> {
  try {
    const conn = await getMysqlConnection();
    try {
      const [result] = await conn.execute<ResultSetHeader>(
        "DELETE FROM users WHERE id = ? AND role = 'visitor'",
        [visitorId]
      );
      return result.affectedRows > 0;
    } finally {
      conn.release();
    }
  } catch {
    return false;
  }
}

export function isVisitorUser(user: Pick<User, 'role'>): boolean {
  return user.role === 'visitor';
}

// ==================== 统一导出（仅 MySQL） ====================

export async function getUsersSafe(): Promise<User[]> {
  return getUsersSafeMysql();
}

export async function listUsersPaginated(
  params: ListUsersPaginatedParams
): Promise<ListUsersPaginatedResult> {
  return listUsersPaginatedMysql(params);
}

export async function getUserById(id: string): Promise<(User & { password: string | null }) | undefined> {
  return getUserByIdMysql(id);
}

export async function getUserByUsername(username: string): Promise<(User & { password: string | null }) | undefined> {
  return getUserByUsernameMysql(username);
}

export async function getUserByEmail(email: string): Promise<(User & { password: string | null }) | undefined> {
  return getUserByEmailMysql(email);
}

export async function createUser(data: { username: string; email: string; password: string; role?: RegisterableUserRole }): Promise<User> {
  return createUserMysql(data);
}

export async function updateUser(id: string, data: Partial<Omit<User, 'id' | 'createdAt'>> & { password?: string }): Promise<User | null> {
  return updateUserMysql(id, data);
}

export async function deleteUser(id: string): Promise<boolean> {
  return deleteUserMysql(id);
}

export async function getUserStats(): Promise<{ total: number; admins: number; developers: number; operators: number; visitors: number }> {
  return getUserStatsMysql();
}

export async function initializeDefaultUsers(): Promise<void> {
  const adminPassword = process.env.DEFAULT_ADMIN_PASSWORD;
  if (!adminPassword) {
    throw new Error('初始化默认用户失败：请配置 DEFAULT_ADMIN_PASSWORD 环境变量');
  }
  const strength = validatePasswordStrength(adminPassword);
  if (!strength.valid) {
    throw new Error(`初始化默认用户失败：DEFAULT_ADMIN_PASSWORD 不符合要求（${strength.message}）`);
  }

  const defaultUsers = [
    {
      id: 'lkladmin',
      username: 'admin',
      email: 'admin@lakala.com',
      password: adminPassword,
      role: 'admin',
    },
    {
      id: 'lkldev01',
      username: 'developer',
      email: 'developer@lakala.com',
      password: process.env.DEFAULT_DEVELOPER_PASSWORD || generateSecurePassword(20),
      role: 'developer',
    },
    {
      id: 'lklopr01',
      username: 'operator',
      email: 'operator@lakala.com',
      password: process.env.DEFAULT_OPERATOR_PASSWORD || generateSecurePassword(20),
      role: 'operator',
    },
  ] as const;

  const conn = await getMysqlConnection();
  try {
    const [rows] = await conn.execute<DbUser[]>('SELECT id FROM users LIMIT 1');
    if (rows.length > 0) {
      return;
    }
    for (const user of defaultUsers) {
      const hashedPassword = await hashPassword(user.password);
      await conn.execute(
        'INSERT IGNORE INTO users (id, username, email, password, role) VALUES (?, ?, ?, ?, ?)',
        [user.id, user.username, user.email, hashedPassword, user.role]
      );
    }
  } finally {
    conn.release();
  }
}
