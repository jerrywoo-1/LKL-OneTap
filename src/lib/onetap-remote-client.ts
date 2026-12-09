/**
 * 开发者平台 → OneTap Ox：经 oxak_ Key 走 Open API（HTTP）。
 * 须配置渠道 base_url 或环境变量 OX_AGENT_BASE_URL。
 * 根地址须含 OneTap 挂载前缀（默认 https://host/onetap 或 http://localhost:5002/onetap），
 * 客户端会再拼 /api/v1/agents/chat。
 */
import type { HistoryItem } from '@/lib/rag/resolve-followup';
import {
  getAiPlatformRuntime,
  type AiPlatformRuntimePublic,
} from '@/lib/ai-platform-runtime';

export type OxOpenChannelConfig = {
  api_key: string;
  /** OneTap 根地址；空则回退 OX_AGENT_BASE_URL（必填其一） */
  base_url: string;
  /** 可选：限定已开通的 OxAgent channel_code */
  agent_id: string;
};

export function parseOxOpenChannelConfig(
  raw: Record<string, string | number | boolean> | null | undefined
): OxOpenChannelConfig {
  const cfg = raw || {};
  return {
    api_key: String(cfg.api_key || '').trim(),
    base_url: String(cfg.base_url || '').trim().replace(/\/$/, ''),
    agent_id: String(cfg.agent_id || '').trim(),
  };
}

export function resolveOxOpenBaseUrl(
  config: OxOpenChannelConfig,
  runtime?: AiPlatformRuntimePublic | null
): string {
  if (config.base_url) return config.base_url;
  const rt = runtime ?? getAiPlatformRuntime();
  return rt.agentBaseUrl || '';
}

/** @deprecated 保留兼容；开发者侧应使用 ox_open 渠道而非全局 remote 开关 */
export function shouldProxyOxToOneTap(
  runtime?: AiPlatformRuntimePublic | null
): boolean {
  const rt = runtime ?? getAiPlatformRuntime();
  return Boolean(rt.agentBaseUrl);
}

export function onetapAgentsChatUrl(
  runtime?: AiPlatformRuntimePublic | null
): string | null {
  const rt = runtime ?? getAiPlatformRuntime();
  const base = rt.agentBaseUrl;
  if (!base) return null;
  return `${base}/api/v1/agents/chat`;
}

/** 顶栏 / CTA：OneTap 作业台落地页 */
export function onetapWorkbenchHref(
  runtime?: AiPlatformRuntimePublic | null
): string {
  const rt = runtime ?? getAiPlatformRuntime();
  if (rt.publicOrigin) {
    return `${rt.publicOrigin}/ai/onetap`;
  }
  return '/ai/onetap';
}

/** 是否应按外链打开 OneTap（配置了独立 Origin，或菜单模式为 external） */
export function isOneTapWorkbenchExternal(
  runtime?: AiPlatformRuntimePublic | null
): boolean {
  const rt = runtime ?? getAiPlatformRuntime();
  return Boolean(rt.publicOrigin) || rt.menuEntry === 'external';
}

export function onetapRemoteMisconfigMessage(
  runtime?: AiPlatformRuntimePublic | null
): string | null {
  const rt = runtime ?? getAiPlatformRuntime();
  if (rt.agentBaseUrl) return null;
  return null;
}

export function oxOpenMissingBaseUrlMessage(): string {
  return (
    '未配置 OneTap API 根地址：请在渠道「OneTap API 根地址」填写，或设置环境变量 OX_AGENT_BASE_URL' +
    '（须含挂载前缀，例如 http://localhost:5002/onetap 或 https://host/onetap）。进程内捷径已关闭。'
  );
}

async function proxyOxOpenChatHttp(params: {
  baseUrl: string;
  apiKey: string;
  message: string;
  sessionId?: string | null;
  agentId?: string;
  skillId?: string | null;
  history?: HistoryItem[];
}): Promise<ReadableStream> {
  const res = await fetch(`${params.baseUrl}/api/v1/agents/chat`, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${params.apiKey}`,
      'Content-Type': 'application/json',
      Accept: 'text/event-stream',
    },
    body: JSON.stringify({
      message: params.message,
      session_id: params.sessionId || undefined,
      agent_id: params.agentId || undefined,
      skill_id: params.skillId || undefined,
      history: params.history,
    }),
  });

  if (!res.ok) {
    let detail = '';
    try {
      const j = (await res.json()) as { message?: string };
      detail = j.message || '';
    } catch {
      detail = (await res.text().catch(() => '')).slice(0, 200);
    }
    throw new Error(
      detail || `OneTap Ox Open API 调用失败（HTTP ${res.status}）`
    );
  }
  if (!res.body) {
    throw new Error('OneTap Ox Open API 未返回流式响应');
  }
  return res.body;
}

/**
 * 用渠道上的 oxak_ 调用 OneTap Agents Chat（SSE，仅 HTTP）。
 */
export async function runOxOpenAgentChat(params: {
  config: OxOpenChannelConfig;
  message: string;
  sessionId?: string | null;
  history?: HistoryItem[];
  skillId?: string | null;
}): Promise<ReadableStream> {
  const apiKey = params.config.api_key;
  if (!apiKey) {
    throw new Error('请配置 OneTap Ox API Key（oxak_…）');
  }
  if (!apiKey.startsWith('oxak_')) {
    throw new Error('Ox Open API Key 须以 oxak_ 开头（在 OneTap APP & Keys 创建）');
  }

  const baseUrl = resolveOxOpenBaseUrl(params.config);
  if (!baseUrl) {
    throw new Error(oxOpenMissingBaseUrlMessage());
  }

  return proxyOxOpenChatHttp({
    baseUrl,
    apiKey,
    message: params.message,
    sessionId: params.sessionId,
    agentId: params.config.agent_id || undefined,
    skillId: params.skillId,
    history: params.history,
  });
}
