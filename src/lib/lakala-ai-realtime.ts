import { buildRequest, generateUUID } from '@/lib/lakala-ai-sign';
import { SERVICE } from '@/lib/lakala-ai-config';
import { getAiChannelByCode, getDefaultAiChannel } from '@/lib/ai-channel-db';

export type LakalaAiRuntimeConfig = {
  appid: string;
  appSecret: string;
  baseUrl: string;
  botId?: string;
};

const LAKALA_REALTIME_PATH = '/api/chat/realtime';
const LAKALA_DEFAULT_HOST = 'https://aiagent.lakala.com';

/** 将配置中的 base_url 规范为 realtime 接口完整 URL（兼容误填完整路径的情况） */
export function resolveLakalaRealtimeChatUrl(baseUrl: string): string {
  const trimmed = (baseUrl || LAKALA_DEFAULT_HOST).trim().replace(/\/+$/, '');
  if (!trimmed) {
    return `${LAKALA_DEFAULT_HOST}${LAKALA_REALTIME_PATH}`;
  }
  if (trimmed.endsWith(LAKALA_REALTIME_PATH)) {
    return trimmed;
  }
  try {
    const parsed = new URL(trimmed.startsWith('http') ? trimmed : `https://${trimmed}`);
    return `${parsed.origin}${LAKALA_REALTIME_PATH}`;
  } catch {
    return `${LAKALA_DEFAULT_HOST}${LAKALA_REALTIME_PATH}`;
  }
}

export async function getLakalaAiRuntimeConfig(
  channelCode?: string | null,
  channelType: 'home_ai' | 'doc_ai' = 'home_ai'
): Promise<LakalaAiRuntimeConfig> {
  try {
    const row = channelCode
      ? await getAiChannelByCode(channelCode)
      : await getDefaultAiChannel('home_ai');

    if (row?.is_enabled && row.provider === 'lakala') {
      const parsed = row.config_values;
      const appid = String(parsed.app_id || '').trim();
      const appSecret = String(parsed.app_secret || '').trim();
      const baseUrl = String(parsed.base_url || 'https://aiagent.lakala.com').trim();
      const botId = String(parsed.bot_id || '').trim();

      if (appid && appSecret) {
        return {
          appid,
          appSecret,
          baseUrl: baseUrl || 'https://aiagent.lakala.com',
          ...(botId ? { botId } : {}),
        };
      }
    }
  } catch (error) {
    console.warn('[lakala-ai-realtime] 读取配置失败:', error);
  }

  const appid = (process.env.LAKALA_AI_APP_ID || '').trim();
  const appSecret = (process.env.LAKALA_AI_APP_SECRET || '').trim();
  const baseUrl = (process.env.LAKALA_AI_BASE_URL || 'https://aiagent.lakala.com').trim();
  const botId = (process.env.LAKALA_AI_BOT_ID || '').trim();

  if (!appid || !appSecret) {
    throw new Error('拉卡拉AI未配置：请在系统设置中填写 App ID / App Secret 并设为默认 Agent');
  }

  return {
    appid,
    appSecret,
    baseUrl,
    ...(botId ? { botId } : {}),
  };
}

/** 调用拉卡拉实时对话，返回上游 SSE 流（由前端按 data: 行解析） */
export async function callLakalaRealtimeChat(params: {
  message: string;
  sessionId?: string;
  channelCode?: string | null;
  channelType?: 'home_ai' | 'doc_ai';
  assistId?: string;
}): Promise<Response> {
  const { appid, appSecret, baseUrl, botId: defaultBotId } = await getLakalaAiRuntimeConfig(
    params.channelCode,
    params.channelType ?? 'home_ai'
  );

  const currentSessionId = params.sessionId || generateUUID();
  const data: Record<string, unknown> = {
    question: params.message,
    channelId: `PC_${Date.now()}`,
    sessionId: currentSessionId,
    userId: 'WEB_USER_001',
  };

  if (params.assistId) {
    data.assistId = params.assistId;
  } else if (defaultBotId) {
    data.assistId = defaultBotId;
  }

  const body = buildRequest(SERVICE.REALTIME_CHAT, data, appid, appSecret, 'PC', undefined, false);
  const requestUrl = resolveLakalaRealtimeChatUrl(baseUrl);

  const response = await fetch(requestUrl, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });

  const contentType = response.headers.get('content-type') || '';
  if (
    !response.ok ||
    contentType.includes('application/json') ||
    contentType.includes('text/html')
  ) {
    const errText = await response.text();
    let message = errText.slice(0, 300);
    try {
      const parsed = JSON.parse(errText) as { message?: string; code?: number };
      if (parsed.message) {
        message = parsed.code ? `[${parsed.code}] ${parsed.message}` : parsed.message;
      }
    } catch {
      // keep raw text
    }
    throw new Error(`拉卡拉AI请求失败: ${message || response.statusText}`);
  }

  return response;
}
