import type { MainMenuKey } from '@/lib/platform-menu';
import {
  DEFAULT_AI_CAPABILITY_KIND,
  DEFAULT_AI_SECTION,
  isAiCapabilityKind,
  kindFromLegacyGroup,
  kindFromMarketSegment,
  marketPathSegment,
  normalizeAiCapabilityKind,
  normalizeAiSection,
  type AiCapabilityKind,
  type AiSectionKey,
} from '@/lib/platform-ai-nav';
import { stripAppBasePath } from '@/lib/app-base-path';
import {
  normalizeSettingsSection,
  type SettingsSectionKey,
} from '@/lib/platform-settings-nav';
import { normalizeApiPath } from '@/lib/api-id';

export type ApiWorkspaceTab = 'doc' | 'debug';

/** 从 URL 解析出的平台导航状态 */
export interface PlatformDeepLinkState {
  menu: MainMenuKey;
  apiId?: string;
  /** 深链用接口路径（与 product 搭配，优先于 apiId） */
  apiPath?: string;
  tab?: ApiWorkspaceTab;
  scenarioId?: string;
  categoryId?: string;
  /** Skill | OxAgent */
  aiKind?: AiCapabilityKind;
  /** AI服务子页 */
  aiSection?: AiSectionKey;
  /** 系统设置子页 */
  settingsSection?: SettingsSectionKey;
  /** @deprecated 保留兼容 */
  aiGroup?: 'market' | 'open';
}

const MENU_KEYS: MainMenuKey[] = [
  'home',
  'api',
  'scenario',
  'sign',
  'ai',
  'settings',
];

function isMainMenuKey(v: string): v is MainMenuKey {
  return (MENU_KEYS as string[]).includes(v);
}

function decodePathSegment(segment: string): string {
  try {
    return decodeURIComponent(segment);
  } catch {
    return segment;
  }
}

function normalizeApiId(raw: string | null | undefined): string | undefined {
  const id = raw?.trim();
  return id ? id : undefined;
}

function normalizeTab(raw: string | null | undefined): ApiWorkspaceTab | undefined {
  if (raw === 'doc' || raw === 'debug') return raw;
  return undefined;
}

function aiState(
  kind: AiCapabilityKind,
  section: AiSectionKey
): PlatformDeepLinkState {
  return {
    menu: 'ai',
    aiGroup: section === 'catalog' ? 'market' : 'open',
    aiKind: kind,
    aiSection: section,
  };
}

function parseAiPath(segments: string[]): PlatformDeepLinkState {
  // /ai
  // /ai/market/:skills|agents
  // /ai/open/:kind/:section
  // 兼容：/ai/open/:section、/ai/skills/:section、/ai/agents/:section
  const a = segments[1];
  const b = segments[2];
  const c = segments[3];

  if (!a) {
    return aiState(DEFAULT_AI_CAPABILITY_KIND, DEFAULT_AI_SECTION);
  }

  if (a === 'market') {
    const kind = kindFromMarketSegment(b) ?? DEFAULT_AI_CAPABILITY_KIND;
    return aiState(kind, 'catalog');
  }

  if (a === 'open') {
    if (b === 'skill' || b === 'agent') {
      return aiState(b, normalizeAiSection(c));
    }
    // /ai/open/catalog → 默认 Skill 市场
    return aiState(DEFAULT_AI_CAPABILITY_KIND, normalizeAiSection(b));
  }

  const legacyKind = kindFromLegacyGroup(a);
  if (legacyKind) {
    return aiState(legacyKind, normalizeAiSection(b));
  }

  return aiState(DEFAULT_AI_CAPABILITY_KIND, DEFAULT_AI_SECTION);
}

/**
 * 解析路径 + 查询参数为平台状态。
 * 路径示例：/ai/market/skills、/ai/open/agent/apps
 */
export function parsePlatformUrl(
  pathname: string,
  searchParams?: URLSearchParams | null
): PlatformDeepLinkState {
  const segments = pathname.split('/').filter(Boolean);
  const [head, second] = segments;

  if (!head) {
    return parseLegacyQuery(searchParams) ?? { menu: 'home' };
  }

  if (head === 'debug' || head === 'doc') {
    const tab = head === 'doc' ? 'doc' : 'debug';
    const pathQ = searchParams?.get('path')?.trim();
    if (pathQ) {
      // 新格式：/debug/{productId}?path=/api/v3/...
      const productId = second ? decodePathSegment(second) : undefined;
      return {
        menu: 'api',
        tab,
        categoryId: productId || undefined,
        apiPath: normalizeApiPath(decodePathSegment(pathQ)),
      };
    }
    const product =
      searchParams?.get('product')?.trim() ||
      searchParams?.get('category')?.trim() ||
      undefined;
    return {
      menu: 'api',
      apiId: normalizeApiId(second ? decodePathSegment(second) : undefined),
      tab,
      categoryId: product || undefined,
    };
  }

  if (head === 'scenario') {
    return {
      menu: 'scenario',
      scenarioId: second ? decodePathSegment(second) : undefined,
    };
  }

  if (head === 'tools' || head === 'sign') {
    return { menu: 'sign' };
  }

  if (head === 'ai-guide' || head === 'ai-entry') {
    return { menu: 'ai' };
  }

  if (head === 'settings') {
    return {
      menu: 'settings',
      settingsSection: normalizeSettingsSection(second),
    };
  }

  if (head === 'ai') {
    const fromPath = parseAiPath(segments);
    const kindFromQuery = searchParams?.get('kind');
    // 市场路径已带 kind；对接路径 /ai/open/:kind/... 也已带 kind
    const pathHasKind =
      segments[1] === 'market' ||
      (segments[1] === 'open' &&
        (segments[2] === 'skill' || segments[2] === 'agent')) ||
      segments[1] === 'skills' ||
      segments[1] === 'agents';
    if (kindFromQuery && !pathHasKind) {
      fromPath.aiKind = normalizeAiCapabilityKind(kindFromQuery);
    }
    return fromPath;
  }

  // 兼容旧路径 /skills、/skills/:section
  if (head === 'skills') {
    return aiState('skill', normalizeAiSection(second));
  }

  const legacy = parseLegacyQuery(searchParams);
  if (legacy) return legacy;

  return { menu: 'home' };
}

/** 兼容旧式查询参数：?m=api&api=xxx&tab=debug */
export function parseLegacyQuery(
  searchParams?: URLSearchParams | null
): PlatformDeepLinkState | null {
  if (!searchParams) return null;

  const apiId = normalizeApiId(searchParams.get('api') ?? searchParams.get('apiId'));
  const tab = normalizeTab(searchParams.get('tab'));
  const scenarioId = searchParams.get('scenario')?.trim() || undefined;
  const categoryId = searchParams.get('category')?.trim() || undefined;
  const menuRaw = searchParams.get('m') ?? searchParams.get('menu');
  const aiSectionRaw = searchParams.get('aiSection') ?? searchParams.get('section');
  const aiKindRaw = searchParams.get('kind') ?? searchParams.get('aiKind');
  const aiGroupRaw = searchParams.get('aiGroup');

  if (apiId) {
    return {
      menu: 'api',
      apiId,
      tab: tab ?? 'debug',
      categoryId,
    };
  }

  if (scenarioId) {
    return { menu: 'scenario', scenarioId };
  }

  if (menuRaw === 'skills' || menuRaw === 'ai') {
    const kind = isAiCapabilityKind(aiKindRaw)
      ? aiKindRaw
      : kindFromLegacyGroup(aiGroupRaw) ?? DEFAULT_AI_CAPABILITY_KIND;
    const section = normalizeAiSection(aiSectionRaw);
    return aiState(kind, section);
  }

  if (menuRaw && isMainMenuKey(menuRaw)) {
    const state: PlatformDeepLinkState = { menu: menuRaw };
    if (categoryId) state.categoryId = categoryId;
    if (tab) state.tab = tab;
    return state;
  }

  if (categoryId) {
    return { menu: 'api', categoryId, tab: tab ?? 'debug' };
  }

  return null;
}

/** 是否仍带可规范化到路径的 legacy 查询参数 */
export function hasLegacyPlatformQuery(searchParams: URLSearchParams): boolean {
  return parseLegacyQuery(searchParams) !== null;
}

export function readClientPlatformLink(): PlatformDeepLinkState {
  if (typeof window === 'undefined') return { menu: 'home' };
  return parsePlatformUrl(
    stripAppBasePath(window.location.pathname),
    new URLSearchParams(window.location.search)
  );
}

/** 根据当前导航状态生成 canonical 路径（不含 origin、不含 query） */
export function buildPlatformPath(state: PlatformDeepLinkState): string {
  switch (state.menu) {
    case 'home':
      return '/';
    case 'sign':
      return '/tools';
    case 'ai':
      /** 开发者平台仅引流说明页；真实工作台见 buildAiWorkbenchPath */
      return '/ai-guide';
    case 'settings': {
      const section = state.settingsSection ?? 'usage-records';
      return section === 'usage-records'
        ? '/settings'
        : `/settings/${section}`;
    }
    case 'scenario':
      return state.scenarioId
        ? `/scenario/${encodeURIComponent(state.scenarioId)}`
        : '/scenario';
    case 'api': {
      const tab = state.tab ?? 'debug';
      const prefix = tab === 'doc' ? 'doc' : 'debug';
      // 产品 + 路径（推荐分享格式）
      if (state.categoryId?.trim() && state.apiPath?.trim()) {
        const product = encodeURIComponent(state.categoryId.trim());
        const path = encodeURIComponent(normalizeApiPath(state.apiPath));
        return `/${prefix}/${product}?path=${path}`;
      }
      // 兼容：仅 apiId
      if (state.apiId) {
        return `/${prefix}/${encodeURIComponent(state.apiId)}`;
      }
      return tab === 'doc' ? '/doc' : '/debug';
    }
    default:
      return '/';
  }
}

/** AI 开放平台工作台路径（独立壳 /ai，非开发者引流页） */
export function buildAiWorkbenchPath(
  kind: AiCapabilityKind = DEFAULT_AI_CAPABILITY_KIND,
  section: AiSectionKey = DEFAULT_AI_SECTION
): string {
  if (section === 'catalog') {
    return `/ai/market/${marketPathSegment(kind)}`;
  }
  return `/ai/open/${kind}/${section}`;
}

export function buildPlatformUrl(
  state: PlatformDeepLinkState,
  origin?: string
): string {
  const href = buildPlatformHref(state);
  if (!origin) return href;
  return `${origin.replace(/\/$/, '')}${href}`;
}

/**
 * 路径 + 可选 query。
 * 推荐：/debug/{productId}?path=/api/...
 * 兼容：/debug/{apiId}；旧版 ?product=
 */
export function buildPlatformHref(state: PlatformDeepLinkState): string {
  return buildPlatformPath(state);
}

export function resolveApiDocumentByLinkId<T extends { id: string; apiId?: string }>(
  apiDocuments: T[],
  apiId: string | undefined
): T | undefined {
  if (!apiId) return undefined;
  return apiDocuments.find((d) => d.id === apiId || d.apiId === apiId);
}

export function resolveApiDocumentByPath<
  T extends { id: string; apiId?: string; path: string },
>(apiDocuments: T[], apiPath: string | undefined): T | undefined {
  const target = normalizeApiPath(apiPath || '');
  if (!target) return undefined;
  return apiDocuments.find((d) => normalizeApiPath(d.path) === target);
}
