/** 平台左侧一级菜单（与首页主导航一致） */

import {
  AI_AGENT_ASSIGNABLE_ROLES,
  isAgentAllowedForRole,
  parseAllowedRoles,
  serializeAllowedRoles,
} from '@/lib/ai-agent-access';
import type { UserRole } from '@/types/auth';

export const MAIN_MENU_KEYS = [
  'home',
  'api',
  'scenario',
  'sign',
  'ai',
  'settings',
] as const;

export type MainMenuKey = (typeof MAIN_MENU_KEYS)[number];

/** 工作台内切换内容的菜单 */
export const CONTENT_MENU_KEYS = [
  'home',
  'api',
  'scenario',
  'sign',
  'ai',
  'settings',
] as const satisfies readonly MainMenuKey[];

export const MAIN_MENU_LABELS: Record<MainMenuKey, string> = {
  home: '开始',
  api: '调试',
  scenario: '场景',
  sign: '工具',
  /** 引流入口：验证期进入同站 /ai；可配置为外链独立 AI 开放平台 */
  ai: 'AI服务',
  settings: '设置',
};

/** 设置页 / 菜单配置用的一句话说明 */
export const MAIN_MENU_HINTS: Record<MainMenuKey, string> = {
  home: '智能引导与合作入口',
  api: '接口文档与在线调试',
  scenario: '业务场景接入指引',
  sign: '密钥、报文与验签等工具',
  ai: '说明与引流：侧栏「AI服务」与顶栏「OneTap」共用本项角色可见性',
  settings: '系统设置（用户、菜单、Agent 渠道、调试参数、使用记录）',
};

/** 可配置到菜单可见性的角色（与 Agent 一致） */
export const MENU_ASSIGNABLE_ROLES: UserRole[] = [...AI_AGENT_ASSIGNABLE_ROLES];

/**
 * 单个菜单配置。
 * - visible=false：对所有人隐藏
 * - visible=true 且 allowed_roles=null/[]：全员可见
 * - visible=true 且 allowed_roles 非空：仅所列角色可见（内测）
 */
export type MenuVisibilityItem = {
  visible: boolean;
  allowed_roles: UserRole[] | null;
};

export type PlatformMenuConfig = Record<MainMenuKey, MenuVisibilityItem>;

export function defaultMenuItem(): MenuVisibilityItem {
  return { visible: true, allowed_roles: null };
}

export function defaultMenuConfig(): PlatformMenuConfig {
  return {
    home: defaultMenuItem(),
    api: defaultMenuItem(),
    scenario: defaultMenuItem(),
    sign: defaultMenuItem(),
    ai: defaultMenuItem(),
    /** 默认仅 admin，避免访客看到系统设置 */
    settings: { visible: true, allowed_roles: ['admin'] },
  };
}

/** @deprecated 兼容旧布尔映射；新逻辑请用 defaultMenuConfig */
export function defaultMenuVisibility(): Record<MainMenuKey, boolean> {
  return {
    home: true,
    api: true,
    scenario: true,
    sign: true,
    ai: true,
    settings: true,
  };
}

export function mergeMenuVisibility(
  raw: Partial<Record<MainMenuKey, boolean>> | null | undefined
): Record<MainMenuKey, boolean> {
  const d = defaultMenuVisibility();
  if (!raw) return d;
  for (const k of MAIN_MENU_KEYS) {
    if (typeof raw[k] === 'boolean') {
      d[k] = raw[k];
    }
  }
  return d;
}

export function mergeMenuConfig(
  raw:
    | Partial<
        Record<MainMenuKey | 'skills', Partial<MenuVisibilityItem> | boolean>
      >
    | null
    | undefined
): PlatformMenuConfig {
  const base = defaultMenuConfig();
  if (!raw) return base;
  // 兼容旧配置键 skills → ai
  const normalized: Partial<
    Record<MainMenuKey, Partial<MenuVisibilityItem> | boolean>
  > = { ...raw };
  if (normalized.ai == null && raw.skills != null) {
    normalized.ai = raw.skills;
  }
  for (const k of MAIN_MENU_KEYS) {
    const v = normalized[k];
    if (typeof v === 'boolean') {
      base[k] = { visible: v, allowed_roles: null };
      continue;
    }
    if (!v || typeof v !== 'object') continue;
    base[k] = {
      visible: typeof v.visible === 'boolean' ? v.visible : true,
      allowed_roles: parseAllowedRoles(v.allowed_roles),
    };
  }
  return base;
}

/** 全局「开启」数量（不论角色）；保存时至少保留一个开启 */
export function countEnabledMenus(config: PlatformMenuConfig): number {
  return MAIN_MENU_KEYS.filter((k) => config[k].visible).length;
}

export function countVisible(v: Record<MainMenuKey, boolean>): number {
  return MAIN_MENU_KEYS.filter((k) => v[k]).length;
}

/** 当前角色是否能看到该菜单 */
export function isMenuVisibleToRole(
  item: MenuVisibilityItem | boolean | null | undefined,
  role: UserRole | undefined | null
): boolean {
  if (item == null) return true;
  if (typeof item === 'boolean') return item;
  if (!item.visible) return false;
  return isAgentAllowedForRole(item.allowed_roles, role);
}

/** 把完整配置投影为当前角色的布尔可见表 */
export function toEffectiveVisibility(
  config: PlatformMenuConfig,
  role: UserRole | undefined | null
): Record<MainMenuKey, boolean> {
  const out = defaultMenuVisibility();
  for (const k of MAIN_MENU_KEYS) {
    out[k] = isMenuVisibleToRole(config[k], role);
  }
  return out;
}

/** 按固定顺序取第一个可见「内容」菜单；若全部不可见则回退到「开始」 */
export function firstVisibleMenu(v: Record<MainMenuKey, boolean>): MainMenuKey {
  for (const k of CONTENT_MENU_KEYS) {
    if (v[k]) return k;
  }
  return 'home';
}

export function firstVisibleMenuForRole(
  config: PlatformMenuConfig,
  role: UserRole | undefined | null
): MainMenuKey {
  return firstVisibleMenu(toEffectiveVisibility(config, role));
}

export function visibilityFlagsFromConfig(
  config: PlatformMenuConfig
): Record<MainMenuKey, boolean> {
  const out = defaultMenuVisibility();
  for (const k of MAIN_MENU_KEYS) {
    out[k] = config[k].visible;
  }
  return out;
}

export function serializeMenuAllowedRoles(
  roles: UserRole[] | null | undefined
): string | null {
  return serializeAllowedRoles(roles);
}

export { parseAllowedRoles };
