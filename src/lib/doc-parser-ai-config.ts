import { getSystemDefaultAiChannel } from '@/lib/ai-channel-db';

export interface DocParserAIConfig {
  mode: 'coze_agent';
  baseUrl: string;
  botId: string;
  accessToken: string;
  channelName: string;
}

const DEFAULT_BASE_URL = 'https://api.coze.cn';

/** 文档解析使用「AI Agent」中 home_ai 的默认 Agent（须为扣子智能体） */
export async function resolveDocParserAIConfig(): Promise<DocParserAIConfig> {
  const agent = await getSystemDefaultAiChannel('home_ai');
  if (!agent) {
    throw new Error(
      '未找到已启用的默认 AI Agent，请在系统设置 → AI Agent 中启用扣子智能体并设为默认'
    );
  }

  if (agent.provider === 'lakala') {
    throw new Error(
      '文档解析暂仅支持「扣子智能体」，请将默认 Agent 切换为扣子或新建扣子 Agent 并设为默认'
    );
  }

  if (agent.provider !== 'coze') {
    throw new Error('文档解析暂不支持当前 Agent 提供方');
  }

  const cfg = agent.config_values;
  const botId = String(cfg.bot_id ?? '').trim();
  const accessToken = String(cfg.access_token ?? '').trim();
  const baseUrl = String(cfg.base_url ?? DEFAULT_BASE_URL).trim() || DEFAULT_BASE_URL;

  if (!botId || !accessToken) {
    throw new Error(
      `默认 Agent「${agent.channel_name}」缺少 Bot ID 或 Access Token，请在系统设置中补全`
    );
  }

  return {
    mode: 'coze_agent',
    baseUrl,
    botId,
    accessToken,
    channelName: agent.channel_name,
  };
}

function mergePrompt(messages: Array<{ role: 'system' | 'user' | 'assistant'; content: string }>): string {
  return messages.map((m) => `[${m.role}] ${m.content}`).join('\n\n');
}

function pickCozeContent(payload: unknown): string {
  if (!payload || typeof payload !== 'object') return '';
  const obj = payload as Record<string, unknown>;

  const direct = obj.content;
  if (typeof direct === 'string' && direct.trim()) return direct;

  const data = obj.data as Record<string, unknown> | undefined;
  const dataContent = data?.content;
  if (typeof dataContent === 'string' && dataContent.trim()) return dataContent;

  const messages = (data?.messages || obj.messages) as Array<Record<string, unknown>> | undefined;
  if (Array.isArray(messages)) {
    const answer = messages.find((m) => m.type === 'answer' && typeof m.content === 'string');
    if (answer?.content && typeof answer.content === 'string') return answer.content;
    const anyText = messages.find((m) => typeof m.content === 'string');
    if (anyText?.content && typeof anyText.content === 'string') return anyText.content;
  }
  return '';
}

export async function invokeDocParser(
  messages: Array<{ role: 'system' | 'user' | 'assistant'; content: string }>,
  cfg: DocParserAIConfig
): Promise<string> {
  const requestBodyBase = {
    bot_id: cfg.botId,
    user_id: `doc_parser_${Date.now()}`,
    auto_save_history: false,
    additional_messages: [
      {
        role: 'user',
        content: mergePrompt(messages),
        content_type: 'text',
      },
    ],
  };

  const handleBadResponse = async (response: Response): Promise<never> => {
    const raw = await response.text();
    let msg = response.statusText;
    try {
      const json = JSON.parse(raw) as Record<string, unknown>;
      msg = (json.msg as string) || (json.message as string) || msg;
    } catch {
      if (raw) msg = raw.slice(0, 180);
    }
    throw new Error(`扣子智能体调用失败: ${msg}`);
  };

  const nonStreamResp = await fetch(`${cfg.baseUrl}/v3/chat`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${cfg.accessToken}`,
    },
    body: JSON.stringify({
      ...requestBodyBase,
      stream: false,
    }),
  });
  if (!nonStreamResp.ok) {
    await handleBadResponse(nonStreamResp);
  }

  const nonStreamJson = (await nonStreamResp.json()) as Record<string, unknown>;
  const fastText = pickCozeContent(nonStreamJson).trim();
  if (fastText) return fastText;

  const streamResp = await fetch(`${cfg.baseUrl}/v3/chat`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${cfg.accessToken}`,
    },
    body: JSON.stringify({
      ...requestBodyBase,
      stream: true,
    }),
  });
  if (!streamResp.ok) {
    await handleBadResponse(streamResp);
  }

  const reader = streamResp.body?.getReader();
  if (!reader) throw new Error('扣子智能体响应流为空');

  const decoder = new TextDecoder();
  let buffer = '';
  let finalText = '';

  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    buffer += decoder.decode(value, { stream: true });

    const events = buffer.split('\n\n');
    buffer = events.pop() || '';

    for (const rawEvent of events) {
      const lines = rawEvent.split('\n');
      let eventName = '';
      const dataParts: string[] = [];
      for (const line of lines) {
        const trimmed = line.trim();
        if (!trimmed) continue;
        if (trimmed.startsWith('event:')) eventName = trimmed.slice(6).trim();
        if (trimmed.startsWith('data:')) dataParts.push(trimmed.slice(5).trim());
      }
      if (dataParts.length === 0) continue;
      const rawData = dataParts.join('\n');
      if (rawData === '[DONE]') continue;

      let payload: unknown;
      try {
        payload = JSON.parse(rawData);
      } catch {
        continue;
      }
      if (!payload || typeof payload !== 'object') continue;
      const obj = payload as Record<string, unknown>;
      const content = typeof obj.content === 'string' ? obj.content : '';
      const msgType = typeof obj.type === 'string' ? obj.type : '';
      const isAnswer = !msgType || msgType === 'answer';
      if (eventName === 'conversation.message.delta' && content && isAnswer) {
        finalText += content;
        continue;
      }
      if (eventName === 'conversation.message.completed' && content && isAnswer) {
        finalText += content;
        continue;
      }
      if (eventName === 'conversation.chat.completed') {
        break;
      }

      if (!finalText && isAnswer) {
        const fallback = pickCozeContent(payload);
        if (fallback) finalText = fallback;
      }
    }
  }

  finalText = finalText.trim();
  if (!finalText) throw new Error('扣子智能体未返回可解析文本内容');
  return finalText;
}
