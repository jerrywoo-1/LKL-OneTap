import mysql, { Pool, PoolConnection, type RowDataPacket } from 'mysql2/promise';
import { execSync } from 'child_process';

let envLoaded = false;

/** 避免 Next.js 开发热更新重复创建连接池导致 Too many connections */
const globalMysql = globalThis as typeof globalThis & {
  __lklMysqlPool?: Pool;
};

interface DatabaseConfig {
  host: string;
  port: number;
  user: string;
  password: string;
  database: string;
}

function loadEnv(): void {
  if (envLoaded) {
    return;
  }

  const hasMysql = Boolean(
    (process.env.DB_HOST || process.env.MYSQL_HOST) &&
      (process.env.DB_USER || process.env.MYSQL_USER)
  );
  const hasSupabase = process.env.COZE_SUPABASE_URL && process.env.COZE_SUPABASE_ANON_KEY;

  if (hasMysql || hasSupabase) {
    envLoaded = true;
    return;
  }

  try {
    try {
      require('dotenv').config();
      if (process.env.DB_HOST || process.env.COZE_SUPABASE_URL) {
        envLoaded = true;
        return;
      }
    } catch {
      // dotenv not available
    }

    const pythonCode = `
import os
import sys
try:
    from coze_workload_identity import Client
    client = Client()
    env_vars = client.get_project_env_vars()
    client.close()
    for env_var in env_vars:
        print(f"{env_var.key}={env_var.value}")
except Exception as e:
    print(f"# Error: {e}", file=sys.stderr)
`;

    const output = execSync(`python3 -c '${pythonCode.replace(/'/g, "'\"'\"'")}'`, {
      encoding: 'utf-8',
      timeout: 10000,
      stdio: ['pipe', 'pipe', 'pipe'],
    });

    const lines = output.trim().split('\n');
    for (const line of lines) {
      if (line.startsWith('#')) continue;
      const eqIndex = line.indexOf('=');
      if (eqIndex > 0) {
        const key = line.substring(0, eqIndex);
        let value = line.substring(eqIndex + 1);
        if ((value.startsWith("'") && value.endsWith("'")) ||
            (value.startsWith('"') && value.endsWith('"'))) {
          value = value.slice(1, -1);
        }
        if (!process.env[key]) {
          process.env[key] = value;
        }
      }
    }

    envLoaded = true;
  } catch {
    // Silently fail
  }
}

function getMysqlConfig(): DatabaseConfig {
  loadEnv();

  // 兼容历史文档中的 MYSQL_* 命名
  const host = process.env.DB_HOST || process.env.MYSQL_HOST || 'localhost';
  const port = parseInt(process.env.DB_PORT || process.env.MYSQL_PORT || '3306', 10);
  const user = process.env.DB_USER || process.env.MYSQL_USER || 'root';
  const password = process.env.DB_PASSWORD ?? process.env.MYSQL_PASSWORD ?? '';
  const database =
    process.env.DB_NAME || process.env.MYSQL_DATABASE || 'lkl-developer';

  return { host, port, user, password, database };
}

function getPoolConnectionLimit(): number {
  const envLimit = process.env.MYSQL_CONNECTION_LIMIT;
  if (envLimit) {
    const parsed = parseInt(envLimit, 10);
    if (Number.isFinite(parsed) && parsed > 0) return parsed;
  }
  // 开发模式并行请求多（API 列表、会话、迁移），适当提高上限，避免 getConnection 长时间排队
  return process.env.NODE_ENV === 'development' ? 20 : 10;
}

function getMysqlPool(): Pool {
  if (globalMysql.__lklMysqlPool) {
    return globalMysql.__lklMysqlPool;
  }

  const config = getMysqlConfig();
  const connectionLimit = getPoolConnectionLimit();
  const pool = mysql.createPool({
    host: config.host,
    port: config.port,
    user: config.user,
    password: config.password,
    database: config.database,
    charset: 'utf8mb4',
    waitForConnections: true,
    connectionLimit,
    maxIdle: Math.min(10, connectionLimit),
    idleTimeout: 60_000,
    queueLimit: 50,
    connectTimeout: 10_000,
    enableKeepAlive: true,
    keepAliveInitialDelay: 10_000,
  });

  globalMysql.__lklMysqlPool = pool;
  return pool;
}

async function getMysqlConnection(): Promise<PoolConnection> {
  return getMysqlPool().getConnection();
}

/** 自动释放连接，避免异常路径泄漏 */
async function withMysqlConnection<T>(
  fn: (conn: PoolConnection) => Promise<T>
): Promise<T> {
  const conn = await getMysqlConnection();
  try {
    return await fn(conn);
  } finally {
    conn.release();
  }
}

async function closeMysqlPool(): Promise<void> {
  if (globalMysql.__lklMysqlPool) {
    await globalMysql.__lklMysqlPool.end();
    globalMysql.__lklMysqlPool = undefined;
  }
}

async function checkDatabaseConnection(): Promise<{
  connected: boolean;
  type: string;
  error?: string;
  host?: string;
  database?: string;
  tables?: Record<string, number | string>;
}> {
  loadEnv();
  const config = getMysqlConfig();

  try {
    const tables: Record<string, number | string> = {};
    await withMysqlConnection(async (conn) => {
      await conn.ping();
      for (const table of ['lkl_api_config', 'chat_sessions', 'lkl_appid', 'ai_channel_config']) {
        try {
          const [rows] = await conn.execute<RowDataPacket[]>(
            `SELECT COUNT(*) AS c FROM \`${table}\``
          );
          tables[table] = Number(rows[0]?.c) || 0;
        } catch (e) {
          tables[table] = (e as Error).message;
        }
      }
    });
    return {
      connected: true,
      type: 'mysql',
      host: config.host,
      database: config.database,
      tables,
    };
  } catch (error) {
    return {
      connected: false,
      type: 'mysql',
      host: config.host,
      database: config.database,
      error: (error as Error).message,
    };
  }
}

export {
  loadEnv,
  getMysqlConfig,
  getMysqlPool,
  getMysqlConnection,
  withMysqlConnection,
  closeMysqlPool,
  checkDatabaseConnection,
};
