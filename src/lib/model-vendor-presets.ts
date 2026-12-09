/**
 * 会话模型「厂商预设」：主流 OpenAI 兼容渠道的默认 Base URL / 模型名。
 * 模型 ID 会随厂商迭代变化，保存前仍建议对照官方模型列表。
 */

export const MODEL_VENDOR_IDS = [
  'openai',
  'anthropic',
  'gemini',
  'deepseek',
  'qwen',
  'moonshot',
  'zhipu',
  'doubao',
  'minimax',
  'mistral',
  'xai',
  'siliconflow',
  'openrouter',
  'custom',
] as const;

export type ModelVendorId = (typeof MODEL_VENDOR_IDS)[number];

export type ModelVendorPreset = {
  label: string;
  base_url: string;
  chat_model: string;
};

/** 展示顺序：国际主流 → 国内主流 → 聚合 → 自定义 */
export const MODEL_VENDOR_ORDER: ModelVendorId[] = [...MODEL_VENDOR_IDS];

export const MODEL_VENDOR_PRESETS: Record<ModelVendorId, ModelVendorPreset> = {
  openai: {
    label: 'OpenAI',
    base_url: 'https://api.openai.com/v1',
    chat_model: 'gpt-4.1',
  },
  anthropic: {
    label: 'Anthropic',
    // 官方 Messages API 非 OpenAI 形态；常用兼容网关 / 自建代理
    base_url: 'https://api.anthropic.com/v1',
    chat_model: 'claude-sonnet-4-5',
  },
  gemini: {
    label: 'Google Gemini',
    base_url: 'https://generativelanguage.googleapis.com/v1beta/openai/',
    chat_model: 'gemini-2.5-flash',
  },
  deepseek: {
    label: 'DeepSeek',
    base_url: 'https://api.deepseek.com/v1',
    chat_model: 'deepseek-chat',
  },
  qwen: {
    label: '通义千问',
    base_url: 'https://dashscope.aliyuncs.com/compatible-mode/v1',
    chat_model: 'qwen-plus',
  },
  moonshot: {
    label: 'Kimi / 月之暗面',
    base_url: 'https://api.moonshot.cn/v1',
    chat_model: 'kimi-k2.5',
  },
  zhipu: {
    label: '智谱 GLM',
    base_url: 'https://open.bigmodel.cn/api/paas/v4',
    chat_model: 'glm-4.6',
  },
  doubao: {
    label: '豆包 / 火山方舟',
    base_url: 'https://ark.cn-beijing.volces.com/api/v3',
    // 方舟控制台常见为 ep-xxx；此处给官方模型名示例，可按接入点改
    chat_model: 'doubao-seed-1-6-251015',
  },
  minimax: {
    label: 'MiniMax',
    base_url: 'https://api.minimax.chat/v1',
    chat_model: 'MiniMax-Text-01',
  },
  mistral: {
    label: 'Mistral',
    base_url: 'https://api.mistral.ai/v1',
    chat_model: 'mistral-large-latest',
  },
  xai: {
    label: 'xAI Grok',
    base_url: 'https://api.x.ai/v1',
    chat_model: 'grok-3',
  },
  siliconflow: {
    label: '硅基流动',
    base_url: 'https://api.siliconflow.cn/v1',
    chat_model: 'deepseek-ai/DeepSeek-V3',
  },
  openrouter: {
    label: 'OpenRouter',
    base_url: 'https://openrouter.ai/api/v1',
    chat_model: 'openai/gpt-4.1',
  },
  custom: {
    label: '自定义（OpenAI 兼容）',
    base_url: '',
    chat_model: '',
  },
};

export function isModelVendorId(raw: unknown): raw is ModelVendorId {
  return (
    typeof raw === 'string' &&
    (MODEL_VENDOR_IDS as readonly string[]).includes(raw)
  );
}

export function normalizeModelVendorId(raw: unknown): ModelVendorId {
  const v = String(raw || '').trim();
  if (isModelVendorId(v)) return v;
  return 'custom';
}

/** 根据 Base URL 猜测厂商（迁移 / 自动填充） */
export function guessModelVendorFromBaseUrl(baseUrl: string): ModelVendorId {
  const u = String(baseUrl || '').toLowerCase();
  if (!u) return 'custom';
  if (/openai\.com/.test(u)) return 'openai';
  if (/anthropic\.com/.test(u)) return 'anthropic';
  if (/generativelanguage\.googleapis|gemini/.test(u)) return 'gemini';
  if (/deepseek\.com/.test(u)) return 'deepseek';
  if (/dashscope|aliyuncs\.com/.test(u)) return 'qwen';
  if (/moonshot\.(cn|ai)|kimi\.ai/.test(u)) return 'moonshot';
  if (/bigmodel\.cn|z\.ai/.test(u)) return 'zhipu';
  if (/volces\.com|volcengine|doubao/.test(u)) return 'doubao';
  if (/minimax/.test(u)) return 'minimax';
  if (/mistral\.ai/.test(u)) return 'mistral';
  if (/api\.x\.ai|x\.ai/.test(u)) return 'xai';
  if (/siliconflow/.test(u)) return 'siliconflow';
  if (/openrouter\.ai/.test(u)) return 'openrouter';
  return 'custom';
}
