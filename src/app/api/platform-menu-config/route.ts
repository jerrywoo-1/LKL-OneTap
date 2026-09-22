import { NextRequest, NextResponse } from 'next/server';
import { getMysqlConnection } from '@/storage/database/mysql-client';
import type { RowDataPacket } from 'mysql2';
import { requireAdmin, handleAuthError } from '@/lib/auth-middleware';
import {
  MAIN_MENU_KEYS,
  type MainMenuKey,
  type PlatformMenuConfig,
  mergeMenuConfig,
  countEnabledMenus,
  defaultMenuConfig,
  visibilityFlagsFromConfig,
  parseAllowedRoles,
  serializeMenuAllowedRoles,
} from '@/lib/platform-menu';

async function ensureMenuTableInner(
  conn: Awaited<ReturnType<typeof getMysqlConnection>>
): Promise<void> {
  await conn.execute(`
    CREATE TABLE IF NOT EXISTS platform_menu_visibility (
      menu_key VARCHAR(32) NOT NULL PRIMARY KEY,
      visible TINYINT(1) NOT NULL DEFAULT 1,
      allowed_roles JSON NULL COMMENT '可见角色；NULL=全员',
      updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci COMMENT='一级功能菜单可见性'
  `);
  try {
    await conn.execute(
      'ALTER TABLE platform_menu_visibility ADD COLUMN allowed_roles JSON NULL COMMENT \'可见角色；NULL=全员\' AFTER visible'
    );
  } catch {
    /* 列已存在 */
  }
  for (const key of MAIN_MENU_KEYS) {
    const rolesJson =
      key === 'settings' ? JSON.stringify(['admin']) : null;
    await conn.execute(
      'INSERT IGNORE INTO platform_menu_visibility (menu_key, visible, allowed_roles) VALUES (?, 1, ?)',
      [key, rolesJson]
    );
  }
  // 旧键 skills → ai
  await conn.execute(
    `INSERT INTO platform_menu_visibility (menu_key, visible, allowed_roles)
     SELECT 'ai', visible, allowed_roles FROM platform_menu_visibility WHERE menu_key = 'skills'
     ON DUPLICATE KEY UPDATE
       visible = VALUES(visible),
       allowed_roles = VALUES(allowed_roles)`
  );
  await conn.execute(
    `DELETE FROM platform_menu_visibility WHERE menu_key = 'skills'`
  );
}

async function readConfigFromDb(): Promise<PlatformMenuConfig> {
  const conn = await getMysqlConnection();
  try {
    await ensureMenuTableInner(conn);
    const [rows] = await conn.execute<RowDataPacket[]>(
      'SELECT menu_key, visible, allowed_roles FROM platform_menu_visibility'
    );
    const partial: Partial<
      Record<MainMenuKey, { visible: boolean; allowed_roles: ReturnType<typeof parseAllowedRoles> }>
    > = {};
    for (const row of rows) {
      const rawKey = String(row.menu_key);
      const key = (rawKey === 'skills' ? 'ai' : rawKey) as MainMenuKey;
      if (!MAIN_MENU_KEYS.includes(key)) continue;
      // 若同时有 skills 与 ai，以 ai 行为准（后写覆盖）
      if (partial[key] && rawKey === 'skills') continue;
      partial[key] = {
        visible: Boolean(row.visible),
        allowed_roles: parseAllowedRoles(row.allowed_roles),
      };
    }
    const merged = mergeMenuConfig(partial);
    if (countEnabledMenus(merged) < 1) {
      return defaultMenuConfig();
    }
    return merged;
  } finally {
    conn.release();
  }
}

/** 公开读取：首页需展示菜单，无需登录 */
export async function GET() {
  try {
    const menus = await readConfigFromDb();
    return NextResponse.json({
      success: true,
      menus,
      /** 兼容旧客户端：仅全局开关 */
      visibility: visibilityFlagsFromConfig(menus),
    });
  } catch (error) {
    console.error('[platform-menu-config] GET failed:', error);
    const fallback = defaultMenuConfig();
    return NextResponse.json({
      success: true,
      menus: fallback,
      visibility: visibilityFlagsFromConfig(fallback),
      fallback: true,
    });
  }
}

/** 管理员更新可见性与角色 */
export async function PUT(request: NextRequest) {
  try {
    await requireAdmin();
  } catch (error) {
    return handleAuthError(error);
  }

  try {
    const body = await request.json();
    const raw = (body.menus ?? body.visibility ?? body.menu) as
      | Partial<Record<MainMenuKey, unknown>>
      | undefined;
    const merged = mergeMenuConfig(
      raw as Parameters<typeof mergeMenuConfig>[0]
    );

    if (countEnabledMenus(merged) < 1) {
      return NextResponse.json(
        { success: false, message: '至少需要保留一个开启的一级菜单' },
        { status: 400 }
      );
    }

    const conn = await getMysqlConnection();
    try {
      await ensureMenuTableInner(conn);
      for (const key of MAIN_MENU_KEYS) {
        const item = merged[key];
        await conn.execute(
          'UPDATE platform_menu_visibility SET visible = ?, allowed_roles = ? WHERE menu_key = ?',
          [
            item.visible ? 1 : 0,
            serializeMenuAllowedRoles(item.allowed_roles),
            key,
          ]
        );
      }
    } finally {
      conn.release();
    }

    return NextResponse.json({
      success: true,
      menus: merged,
      visibility: visibilityFlagsFromConfig(merged),
    });
  } catch (error) {
    console.error('[platform-menu-config] PUT failed:', error);
    return NextResponse.json(
      { success: false, message: error instanceof Error ? error.message : '保存失败' },
      { status: 500 }
    );
  }
}
