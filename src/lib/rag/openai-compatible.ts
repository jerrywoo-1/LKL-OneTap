/**
 * OpenAI 兼容 Embeddings / Chat Completions
 * 适用于 DeepSeek、豆包、阿里云百炼 compatible-mode、OpenAI 等 /v1 风格接口
 */

/**
 * 规范化 OpenAI 兼容 API 根地址。
 * 常见粘贴错误 `https:/host`（少一条斜杠）会被 Node 当成相对路径，
 * 解析成 `/Users/.../https:/host`，导致 Failed to parse URL。
 */
export function normalizeOpenAiBaseUrl(raw: string): string {
  let s = String(raw || '')
    .trim()
    .replace(/^\uFEFF/, '')
    // 全角冒号
    .replace(/^https?：/i, (m) => m.replace('：', ':'))
    .replace(/\\/g, '/');

  if (!s) return '';

  // https:/host 或 http:/host → https://host
  s = s.replace(/^(https?):\/(?!\/)/i, '$1://');
  // 缺协议时默认 https
  if (!/^https?:\/\//i.test(s)) {
    s = `https://${s.replace(/^\/+/, '')}`;
  }

  // 去掉末尾多余斜杠（保留协议后的结构）
  s = s.replace(/\/+$/, '');

  try {
    const u = new URL(s);
    if (u.protocol !== 'http:' && u.protocol !== 'https:') {
      throw new Error('API 地址仅支持 http/https');
    }
    if (!u.hostname) {
      throw new Error('API 地址缺少主机名');
    }
    // href 可能带尾斜杠
    return `${u.protocol}//${u.host}${u.pathname}`.replace(/\/+$/, '') ||
      `${u.protocol}//${u.host}`;
  } catch (err) {
    if (err instanceof Error && /仅支持|缺少主机名/.test(err.message)) throw err;
    throw new Error(
      `API 地址无效：${raw.trim().slice(0, 120)}。请使用类似 https://dashscope.aliyuncs.com/compatible-mode/v1`
    );
  }
}

export function joinOpenAiUrl(baseUrl: string, path: string): string {
  const base = normalizeOpenAiBaseUrl(baseUrl);
  if (!base) {
    throw new Error('未配置 API 地址');
  }
  const suffix = path.startsWith('/') ? path : `/${path}`;
  // base 已含 /v1，path 为 /v1/embeddings → 拼成 .../v1/embeddings
  if (base.endsWith('/v1') && suffix.startsWith('/v1/')) {
    return `${base}${suffix.slice(3)}`;
  }
  return `${base}${suffix}`;
}

/** @deprecated 使用 joinOpenAiUrl */
function joinUrl(baseUrl: string, path: string): string {
  return joinOpenAiUrl(baseUrl, path);
}

export async function createEmbeddings(params: {
  baseUrl: string;
  apiKey: string;
  model: string;
  inputs: string[];
  /** OpenAI / 百炼兼容：如 text-embedding-v4 的 1024、768 等；不传则用模型默认 */
  dimensions?: number | null;
  signal?: AbortSignal;
}): Promise<number[][]> {
  const { baseUrl, apiKey, model, inputs, dimensions, signal } = params;
  if (!apiKey) throw new Error('未配置 API Key，无法生成向量');
  if (inputs.length === 0) return [];

  const body: Record<string, unknown> = {
    model,
    input: inputs.length === 1 ? inputs[0] : inputs,
  };
  if (dimensions != null && Number.isFinite(dimensions) && dimensions > 0) {
    body.dimensions = Math.floor(dimensions);
  }

  const res = await fetch(joinUrl(baseUrl, '/v1/embeddings'), {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${apiKey}`,
    },
    body: JSON.stringify(body),
    signal,
  });

  if (!res.ok) {
    const text = await res.text().catch(() => '');
    throw new Error(`Embedding 失败: ${res.status} ${text.slice(0, 240)}`);
  }

  const data = (await res.json()) as {
    data?: Array<{ embedding?: number[]; index?: number }>;
  };
  const rows = Array.isArray(data.data) ? data.data : [];
  const sorted = [...rows].sort((a, b) => (a.index ?? 0) - (b.index ?? 0));
  return sorted.map((row) => {
    if (!Array.isArray(row.embedding) || row.embedding.length === 0) {
      throw new Error('Embedding 响应缺少向量');
    }
    return row.embedding;
  });
}

export async function streamChatCompletion(params: {
  baseUrl: string;
  apiKey: string;
  model: string;
  messages: Array<{ role: 'system' | 'user' | 'assistant'; content: string }>;
  temperature?: number;
  maxTokens?: number;
  signal?: AbortSignal;
}): Promise<ReadableStream<Uint8Array>> {
  const {
    baseUrl,
    apiKey,
    model,
    messages,
    temperature = 0.2,
    maxTokens,
    signal,
  } = params;
  if (!apiKey) throw new Error('未配置 API Key，无法调用对话模型');

  const res = await fetch(joinUrl(baseUrl, '/v1/chat/completions'), {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${apiKey}`,
    },
    body: JSON.stringify({
      model,
      messages,
      stream: true,
      // 末包返回 usage（OpenAI / 多数兼容网关）
      stream_options: { include_usage: true },
      temperature,
      ...(maxTokens != null ? { max_tokens: maxTokens } : {}),
    }),
    signal,
  });

  if (!res.ok) {
    const text = await res.text().catch(() => '');
    throw new Error(`Chat 调用失败: ${res.status} ${text.slice(0, 240)}`);
  }
  if (!res.body) {
    throw new Error('Chat 未返回流式响应');
  }
  return res.body;
}

export type ChatCompletionResult = {
  content: string;
  /** 推理模型单独字段；可能含思考过程 */
  reasoningContent?: string;
  usage: {
    prompt_tokens: number;
    completion_tokens: number;
    total_tokens: number;
  } | null;
};

function readUsageFromResponse(data: unknown): ChatCompletionResult['usage'] {
  if (!data || typeof data !== 'object') return null;
  const usage = (data as { usage?: unknown }).usage;
  if (!usage || typeof usage !== 'object') return null;
  const u = usage as Record<string, unknown>;
  const prompt = Number(u.prompt_tokens);
  const completion = Number(u.completion_tokens);
  const total = Number(u.total_tokens);
  if (![prompt, completion, total].every((n) => Number.isFinite(n) && n >= 0)) {
    return null;
  }
  return {
    prompt_tokens: Math.round(prompt),
    completion_tokens: Math.round(completion),
    total_tokens: Math.round(total || prompt + completion),
  };
}

/** 非流式短补全（含 usage，供调用日志汇总） */
export async function chatCompletionResult(params: {
  baseUrl: string;
  apiKey: string;
  model: string;
  messages: Array<{ role: 'system' | 'user' | 'assistant'; content: string }>;
  temperature?: number;
  maxTokens?: number;
  signal?: AbortSignal;
}): Promise<ChatCompletionResult> {
  const {
    baseUrl,
    apiKey,
    model,
    messages,
    temperature = 0.3,
    maxTokens = 200,
    signal,
  } = params;
  if (!apiKey) throw new Error('未配置 API Key，无法调用对话模型');

  const res = await fetch(joinUrl(baseUrl, '/v1/chat/completions'), {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${apiKey}`,
    },
    body: JSON.stringify({
      model,
      messages,
      stream: false,
      temperature,
      max_tokens: maxTokens,
    }),
    signal,
  });

  if (!res.ok) {
    const text = await res.text().catch(() => '');
    throw new Error(`Chat 调用失败: ${res.status} ${text.slice(0, 240)}`);
  }

  const data = (await res.json()) as {
    choices?: Array<{
      message?: {
        content?: string | Array<{ type?: string; text?: string }>;
        reasoning_content?: string;
      };
      text?: string;
    }>;
    usage?: unknown;
  };
  const choice = data.choices?.[0];
  const msg = choice?.message;
  let content = '';
  if (typeof msg?.content === 'string') {
    content = msg.content;
  } else if (Array.isArray(msg?.content)) {
    content = msg.content
      .map((p) => (typeof p?.text === 'string' ? p.text : ''))
      .join('');
  }
  const reasoningContent =
    typeof msg?.reasoning_content === 'string' && msg.reasoning_content.trim()
      ? msg.reasoning_content.trim()
      : undefined;

  // 可见 content 为空时回退 reasoning；JSON 在 reasoning 而 content 是废话时合并供解析
  let parseText = content.trim();
  if (!parseText && reasoningContent) {
    parseText = reasoningContent;
  } else if (
    parseText &&
    reasoningContent &&
    !/\{[\s\S]*\}/.test(parseText) &&
    /\{[\s\S]*\}/.test(reasoningContent)
  ) {
    parseText = `${parseText}\n${reasoningContent}`;
  }
  if (!parseText && typeof choice?.text === 'string') {
    parseText = choice.text.trim();
  }
  return {
    content: parseText,
    reasoningContent,
    usage: readUsageFromResponse(data),
  };
}

/** 非流式短补全（润色引导语等） */
export async function chatCompletion(params: {
  baseUrl: string;
  apiKey: string;
  model: string;
  messages: Array<{ role: 'system' | 'user' | 'assistant'; content: string }>;
  temperature?: number;
  maxTokens?: number;
  signal?: AbortSignal;
}): Promise<string> {
  const result = await chatCompletionResult(params);
  return result.content;
}

/** 连通性：优先 /v1/models；失败则可选测 embedding 或极短 chat */
export async function pingOpenAiCompatible(params: {
  baseUrl: string;
  apiKey: string;
  embeddingModel?: string;
  chatModel?: string;
}): Promise<void> {
  const { baseUrl, apiKey, embeddingModel, chatModel } = params;
  if (!apiKey) throw new Error('请填写 API Key');

  const modelsRes = await fetch(joinUrl(baseUrl, '/v1/models'), {
    method: 'GET',
    headers: { Authorization: `Bearer ${apiKey}` },
    signal: AbortSignal.timeout(15000),
  });
  if (modelsRes.ok) return;

  if (embeddingModel) {
    await createEmbeddings({
      baseUrl,
      apiKey,
      model: embeddingModel,
      inputs: ['ping'],
      signal: AbortSignal.timeout(20000),
    });
    return;
  }

  // 无 /models 且未指定 embedding：发极短非流式 chat 探测（适配 DeepSeek 等）
  const model = chatModel || 'deepseek-chat';
  const res = await fetch(joinUrl(baseUrl, '/v1/chat/completions'), {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${apiKey}`,
    },
    body: JSON.stringify({
      model,
      messages: [{ role: 'user', content: 'ping' }],
      max_tokens: 1,
      stream: false,
    }),
    signal: AbortSignal.timeout(20000),
  });
  if (!res.ok) {
    const text = await res.text().catch(() => '');
    throw new Error(`对话接口探测失败: ${res.status} ${text.slice(0, 200)}`);
  }
}
