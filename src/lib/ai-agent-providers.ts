/** AI Agent 提供方：扣子 / 拉卡拉 / OxAgent 本体 / OneTap Ox Open API 调用方 */

import {
  getDefaultModelProviderId,
  parseAllowedModelProviderIds,
} from '@/lib/ai-model-provider-ids';
import { isMaskedSecretPlaceholder } from '@/lib/secret-mask';

export type AiAgentProvider = 'coze' | 'lakala' | 'openai_rag' | 'ox_open';

export type AiAgentChannelType = 'home_ai' | 'doc_ai';

export type AiAgentConfigField = {
  key: string;
  label: string;
  type: 'text' | 'password' | 'number' | 'textarea' | 'select';
  required: boolean;
  placeholder?: string;
  description?: string;
  /** select 选项 */
  options?: Array<{ value: string; label: string }>;
  /** textarea 行数 */
  rows?: number;
};

export const AI_AGENT_PROVIDER_META: Record<
  AiAgentProvider,
  { label: string; description: string }
> = {
  coze: {
    label: '扣子智能体',
    description: '通过扣子平台 Bot ID 与 Access Token 调用智能体',
  },
  lakala: {
    label: '拉卡拉AI',
    description: '拉卡拉开放平台 AI 服务（App ID / App Secret，可选 Bot ID）',
  },
  openai_rag: {
    label: 'OxAgent',
    description:
      'OneTap 侧 OxAgent 本体：人设 / 模型 / 知识 / Skill 在 OneTap 运营',
  },
  ox_open: {
    label: 'OneTap Ox（Open API）',
    description:
      '调用方：填写 OneTap APP & Keys 的 oxak_，经 Open API 对话（不在此运营 Ox）',
  },
};

/** 按提供方整合的必填/选填字段（新增 Agent 实例共用同一套表单） */
export const AI_AGENT_PROVIDER_SCHEMAS: Record<
  AiAgentProvider,
  { fields: AiAgentConfigField[] }
> = {
  coze: {
    fields: [
      {
        key: 'bot_id',
        label: 'Bot ID',
        type: 'text',
        required: true,
        placeholder: '扣子平台 Bot ID',
        description: '在扣子平台创建 Bot 后获取',
      },
      {
        key: 'access_token',
        label: 'Access Token',
        type: 'password',
        required: true,
        placeholder: '扣子个人访问令牌',
        description: '扣子开放平台 → 个人设置 → 访问令牌',
      },
      {
        key: 'base_url',
        label: 'API 地址',
        type: 'text',
        required: false,
        placeholder: 'https://api.coze.cn',
        description: '可选，默认 https://api.coze.cn',
      },
    ],
  },
  lakala: {
    fields: [
      {
        key: 'app_id',
        label: 'App ID',
        type: 'text',
        required: true,
        placeholder: '拉卡拉分配的应用 ID',
      },
      {
        key: 'app_secret',
        label: 'App Secret',
        type: 'password',
        required: true,
        placeholder: '拉卡拉分配的应用密钥',
      },
      {
        key: 'bot_id',
        label: 'Bot ID',
        type: 'text',
        required: false,
        placeholder: '选填，指定机器人/assistId',
        description: '未填时使用平台默认机器人',
      },
      {
        key: 'base_url',
        label: 'API 地址',
        type: 'text',
        required: false,
        placeholder: 'https://aiagent.lakala.com',
        description: '可选，默认 https://aiagent.lakala.com',
      },
    ],
  },
  openai_rag: {
    fields: [
      {
        key: 'persona',
        label: '人设',
        type: 'textarea',
        required: false,
        rows: 3,
        placeholder:
          '例：你是拉卡拉开放平台对接顾问，面向景区/SaaS 商户，语气专业简洁。',
        description:
          '可选。只管语气与角色叙事；字段/路径防幻觉、以及「示例代码 vs 参数表」等作答形态由系统按用户意图分支，人设改不了这些硬规则',
      },
      {
        key: 'system_prompt_extra',
        label: '补充提示词',
        type: 'textarea',
        required: false,
        rows: 4,
        placeholder:
          '例：回答先给结论再展开；涉及支付结果以异步通知为准，并提醒主动查询。',
        description:
          '可选。叠在系统硬性规则之后：不能覆盖「禁止臆造字段/URL」；也不能靠这里强迫模型改走参数表或示例代码（由意图规则决定）',
      },
      {
        key: 'answer_style',
        label: '回答策略',
        type: 'select',
        required: false,
        options: [
          { value: 'balanced', label: '均衡（默认）' },
          { value: 'strict', label: '严谨（少润色，多原文）' },
          { value: 'tutorial', label: '讲解（方案叙事更细）' },
        ],
        description:
          '事实参数仍以知识库锁定正文为准；策略主要影响模型话术与方案题详略',
      },
    ],
  },
  ox_open: {
    fields: [
      {
        key: 'api_key',
        label: 'API Key',
        type: 'password',
        required: true,
        placeholder: 'oxak_…',
        description:
          '在 OneTap「开放 → APP & Keys」切到 OxAgent 后创建应用并复制；须以 oxak_ 开头',
      },
      {
        key: 'base_url',
        label: 'OneTap API 根地址',
        type: 'text',
        required: false,
        placeholder: 'https://ai.example.com/onetap 或 http://localhost:5002/onetap',
        description:
          '必填其一：本字段或 OX_AGENT_BASE_URL。须含 OneTap 挂载前缀（默认 /onetap），仅走 HTTP Open API',
      },
      {
        key: 'agent_id',
        label: '默认 Agent ID',
        type: 'text',
        required: false,
        placeholder: 'openai_rag_xxxx（可选）',
        description:
          '已开通多个 OxAgent 时建议指定 channel_code；不填则由 OneTap 按开通列表自动选择',
      },
    ],
  },
};

/** 历史 channel_code → 提供方（迁移与兼容） */
export function inferAgentProvider(
  channelCode: string,
  providerFromDb?: string | null
): AiAgentProvider {
  if (
    providerFromDb === 'coze' ||
    providerFromDb === 'lakala' ||
    providerFromDb === 'openai_rag' ||
    providerFromDb === 'ox_open'
  ) {
    return providerFromDb;
  }
  if (channelCode === 'lakala_ai' || channelCode.startsWith('lakala_')) {
    return 'lakala';
  }
  if (channelCode.startsWith('ox_open')) {
    return 'ox_open';
  }
  if (channelCode.startsWith('openai_rag') || channelCode.startsWith('rag_')) {
    return 'openai_rag';
  }
  if (
    channelCode === 'coze_bot' ||
    channelCode === 'local_ai' ||
    channelCode.startsWith('coze_')
  ) {
    return 'coze';
  }
  return 'coze';
}

export function generateAgentChannelCode(provider: AiAgentProvider): string {
  const suffix = Date.now().toString(36);
  return `${provider}_${suffix}`;
}

export function getProviderSchema(provider: AiAgentProvider) {
  return AI_AGENT_PROVIDER_SCHEMAS[provider];
}

export function validateAgentConfig(
  provider: AiAgentProvider,
  config: Record<string, string | number | boolean>
): string | null {
  if (provider === 'openai_rag') {
    const allowed = parseAllowedModelProviderIds(config);
    const defaultId = getDefaultModelProviderId(config);
    const legacyReady =
      String(config.api_key || '').trim() &&
      String(config.base_url || '').trim() &&
      String(config.chat_model || '').trim();
    if (!allowed.length && !defaultId && !legacyReady) {
      return '请至少选择一个对话模型，并指定默认模型（先在「AI Agent → 模型」中配置）';
    }
    if (allowed.length && defaultId && !allowed.includes(defaultId)) {
      return '默认模型必须在已选模型列表中';
    }
    if (allowed.length && !defaultId) {
      return '请指定默认对话模型';
    }
    return null;
  }

  if (provider === 'ox_open') {
    const key = String(config.api_key || '').trim();
    if (!key) return '请填写「API Key」';
    // 列表/编辑回传的是脱敏值（如 oxak****fd3c），真值在库内；测连服务端会 merge 回明文
    if (isMaskedSecretPlaceholder(key)) return null;
    if (!key.startsWith('oxak_')) {
      return 'API Key 须以 oxak_ 开头（OneTap APP & Keys）';
    }
    return null;
  }

  const schema = getProviderSchema(provider);
  for (const field of schema.fields) {
    if (!field.required) continue;
    const val = config[field.key];
    if (val === undefined || val === null || String(val).trim() === '') {
      return `请填写「${field.label}」`;
    }
  }
  return null;
}
