import type { PoolConnection } from 'mysql2/promise';

export function isUnknownColumnError(error: unknown, column: string): boolean {
  const err = error as { errno?: number; message?: string; sqlMessage?: string };
  const msg = String(err?.sqlMessage || err?.message || '');
  return (
    err?.errno === 1054 ||
    msg.includes(`Unknown column '${column}'`) ||
    msg.includes(`unknown column '${column}'`)
  );
}

const columnSupportCache = new Map<string, boolean>();

/** 探测表是否包含某列（结果进程内缓存） */
export async function tableHasColumn(
  conn: PoolConnection,
  table: string,
  column: string
): Promise<boolean> {
  const key = `${table}.${column}`;
  const cached = columnSupportCache.get(key);
  if (cached !== undefined) return cached;

  try {
    await conn.execute(`SELECT \`${column}\` FROM \`${table}\` LIMIT 1`);
    columnSupportCache.set(key, true);
    return true;
  } catch (error) {
    if (isUnknownColumnError(error, column)) {
      columnSupportCache.set(key, false);
      return false;
    }
    throw error;
  }
}
