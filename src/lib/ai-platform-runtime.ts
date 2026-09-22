/**
 * AI 开放平台运行时开关（验证期同仓 /ai；独立域名后改 external + publicOrigin）。
 * 服务端读 process.env；浏览器经 GET /api/ai-platform/runtime。
 */

export type AiPlatformMenuEntry = 'embed' | 'external';
export type OxAgentRuntimeMode = 'local' | 'remote';

export type AiPlatformRuntimePublic = {
  /** 是否启用 AI 前台（菜单 /ai 与相关开放能力入口） */
  featureEnabled: boolean;
  /** embed=工作台内 /ai；external=引流到独立 Origin（或新标签打开 path） */
  menuEntry: AiPlatformMenuEntry;
  /** 独立域名，如 https://ai.example.com；空则同站 */
  publicOrigin: string;
  /** 子集路径，默认 /ai */
  embedPath: string;
  /** Ox 编排：local=本进程；remote=调 OX_AGENT_BASE_URL */
  runtimeMode: OxAgentRuntimeMode;
  /** remote 时的 Chat/Open API 根地址 */
  agentBaseUrl: string;
};

const DEFAULT_EMBED_PATH = '/ai';

function parseBool(raw: string | undefined, defaultValue: boolean): boolean {
  if (raw == null || raw.trim() === '') return defaultValue;
  const v = raw.trim().toLowerCase();
  if (['1', 'true', 'yes', 'on'].includes(v)) return true;
  if (['0', 'false', 'no', 'off'].includes(v)) return false;
  return defaultValue;
}

function parseMenuEntry(raw: string | undefined): AiPlatformMenuEntry {
  const v = (raw || '').trim().toLowerCase();
  if (v === 'external' || v === 'link' || v === 'out') return 'external';
  return 'embed';
}

function parseRuntimeMode(raw: string | undefined): OxAgentRuntimeMode {
  const v = (raw || '').trim().toLowerCase();
  if (v === 'remote') return 'remote';
  return 'local';
}

function normalizeOrigin(raw: string | undefined): string {
  const s = (raw || '').trim().replace(/\/$/, '');
  return s;
}

function normalizePath(raw: string | undefined): string {
  const s = (raw || '').trim() || DEFAULT_EMBED_PATH;
  return s.startsWith('/') ? s : `/${s}`;
}

/** 服务端读取当前进程环境 */
export function getAiPlatformRuntime(): AiPlatformRuntimePublic {
  return {
    featureEnabled: parseBool(process.env.FEATURE_AI_PLATFORM, true),
    menuEntry: parseMenuEntry(
      process.env.FEATURE_AI_MENU_ENTRY || process.env.NEXT_PUBLIC_FEATURE_AI_MENU_ENTRY
    ),
    publicOrigin: normalizeOrigin(
      process.env.AI_PUBLIC_ORIGIN || process.env.NEXT_PUBLIC_AI_PUBLIC_ORIGIN
    ),
    embedPath: normalizePath(
      process.env.AI_EMBED_PATH || process.env.NEXT_PUBLIC_AI_EMBED_PATH
    ),
    runtimeMode: parseRuntimeMode(process.env.OX_AGENT_RUNTIME_MODE),
    agentBaseUrl: normalizeOrigin(process.env.OX_AGENT_BASE_URL),
  };
}

/** 菜单点击 / CTA 最终跳转地址（工作台落地页） */
export function resolveAiEntryHref(rt: AiPlatformRuntimePublic): string {
  let path = rt.embedPath || DEFAULT_EMBED_PATH;
  if (path === '/ai' || path === '/ai/') {
    path = '/ai/market/skills';
  }
  // 配置了独立 Origin 时优先外链（拆仓准备）；否则同站路径
  if (rt.publicOrigin) {
    return `${rt.publicOrigin}${path}`;
  }
  return path;
}

/** 是否应新标签打开 AI 入口（独立 Origin 或 external 模式） */
export function isAiMenuExternal(rt: AiPlatformRuntimePublic): boolean {
  return Boolean(rt.publicOrigin) || rt.menuEntry === 'external';
}
