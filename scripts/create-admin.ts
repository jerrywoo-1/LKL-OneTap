/**
 * 在当前库创建管理员账号（独立库首次部署时使用）。
 *
 *   pnpm create-admin --username admin --email admin@lakala.com
 *   pnpm create-admin --username admin --reset   # 已存在时重置密码并设为管理员
 *
 * 登录使用邮箱，新建时 --email 必填。
 *
 * 数据库连接读取 DB_* / MYSQL_* 环境变量，未设置时依次读取
 * .env.production.local、.env.local、.env。
 * 密码优先取 ADMIN_PASSWORD，否则交互输入（不回显）。
 */
import { config as loadEnv } from 'dotenv';
import mysql from 'mysql2/promise';
import readline from 'readline';
import { hashPassword, validatePasswordStrength } from '../src/lib/password-utils';

for (const file of ['.env.production.local', '.env.local', '.env']) {
  loadEnv({ path: file, quiet: true });
}

function parseArgs(argv: string[]) {
  const out: { username?: string; email?: string; reset: boolean } = { reset: false };
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === '--username') out.username = argv[++i];
    else if (arg === '--email') out.email = argv[++i];
    else if (arg === '--reset') out.reset = true;
  }
  return out;
}

function promptHidden(question: string): Promise<string> {
  return new Promise((resolve) => {
    const rl = readline.createInterface({ input: process.stdin, output: process.stdout });
    const rlWithOutput = rl as unknown as { _writeToOutput: (s: string) => void };
    let prompted = false;
    rlWithOutput._writeToOutput = (s: string) => {
      if (!prompted) {
        process.stdout.write(s);
        prompted = true;
      }
    };
    rl.question(question, (answer) => {
      rl.close();
      process.stdout.write('\n');
      resolve(answer);
    });
  });
}

async function readPassword(): Promise<string> {
  const fromEnv = process.env.ADMIN_PASSWORD;
  if (fromEnv) return fromEnv;
  const first = await promptHidden('管理员密码: ');
  const second = await promptHidden('再次输入: ');
  if (first !== second) throw new Error('两次输入的密码不一致');
  return first;
}

async function main() {
  const args = parseArgs(process.argv.slice(2));
  const username = args.username?.trim();
  if (!username) {
    throw new Error('请指定 --username');
  }
  const email = args.email?.trim().toLowerCase();
  if (!email && !args.reset) {
    throw new Error('请指定 --email（登录使用邮箱）');
  }

  const password = await readPassword();
  const strength = validatePasswordStrength(password);
  if (!strength.valid) throw new Error(strength.message);

  const conn = await mysql.createConnection({
    host: process.env.DB_HOST || process.env.MYSQL_HOST || 'localhost',
    port: parseInt(process.env.DB_PORT || process.env.MYSQL_PORT || '3306', 10),
    user: process.env.DB_USER || process.env.MYSQL_USER || 'root',
    password: process.env.DB_PASSWORD ?? process.env.MYSQL_PASSWORD ?? '',
    database: process.env.DB_NAME || process.env.MYSQL_DATABASE || 'lkl-developer',
    charset: 'utf8mb4',
  });

  try {
    const hashed = await hashPassword(password);
    const [rows] = await conn.execute<mysql.RowDataPacket[]>(
      'SELECT id FROM users WHERE username = ? LIMIT 1',
      [username]
    );

    if (rows.length > 0) {
      if (!args.reset) {
        throw new Error(`用户 ${username} 已存在；如需重置密码并设为管理员，请加 --reset`);
      }
      await conn.execute(
        `UPDATE users
         SET password = ?, role = 'admin', failed_login_attempts = 0, locked_until = NULL,
             password_changed_at = NOW(), email = COALESCE(?, email)
         WHERE username = ?`,
        [hashed, email || null, username]
      );
      console.log(`已重置 ${username} 的密码并设为管理员`);
      return;
    }

    if (!email) {
      throw new Error(`用户 ${username} 不存在，新建时须指定 --email`);
    }
    await conn.execute(
      `INSERT INTO users (username, email, password, role, password_changed_at)
       VALUES (?, ?, ?, 'admin', NOW())`,
      [username, email, hashed]
    );
    console.log(`已创建管理员 ${username}`);
  } finally {
    await conn.end();
  }
}

main().catch((error) => {
  console.error(`创建管理员失败：${error instanceof Error ? error.message : String(error)}`);
  process.exit(1);
});
