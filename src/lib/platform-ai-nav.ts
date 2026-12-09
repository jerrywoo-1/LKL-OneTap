/** 前台「AI服务」二级导航：能力市场 + 开放接入 */

export const AI_SECTION_KEYS = [
  'catalog',
  'apps',
  'docs',
  'mcp',
  'logs',
] as const;
export type AiSectionKey = (typeof AI_SECTION_KEYS)[number];

/** @deprecated 使用 AiSectionKey */
export type AiSkillSection = AiSectionKey;

/** 能力类型：Skill 交易编排 / OxAgent 知识问答（后端契约仍分域） */
/** 开放区能力面顺序：专家优先（与工具轨、Ox Open 主推一致） */
export const AI_CAPABILITY_KINDS = ['agent', 'skill'] as const;
export type AiCapabilityKind = (typeof AI_CAPABILITY_KINDS)[number];

/** 对接区子页（不含能力市场；顺序：密钥 → 试跑 → MCP → 日志） */
export const AI_CONNECT_SECTION_KEYS = [
  'apps',
  'docs',
  'mcp',
  'logs',
] as const;
export type AiConnectSectionKey = (typeof AI_CONNECT_SECTION_KEYS)[number];

const SECTION_META: Record<
  AiSectionKey,
  { label: string; description: string }
> = {
  catalog: {
    label: '能力市场',
    description: '浏览能力；账号开通在「工具」，应用授权在此对接区',
  },
  apps: {
    label: 'APP & Keys',
    description:
      '统一应用与密钥；授权 Skill / 专家后用于 Playground、MCP、HTTP（底层仍分 oxsk_ / oxak_）',
  },
  docs: {
    label: 'Playground',
    description: '按能力面试跑（Skill / 专家）；应用层已统一',
  },
  mcp: {
    label: 'MCP Servers',
    description: 'MCP 端点与客户端配置（Skill / 专家各一）',
  },
  logs: {
    label: '请求日志',
    description: '对客调用历史（可按能力面查看）',
  },
};

/** 能力市场侧栏项（kind → catalog） */
export const AI_MARKET_ITEMS: ReadonlyArray<{
  kind: AiCapabilityKind;
  label: string;
  description: string;
  pathSegment: 'skills' | 'agents';
}> = [
  {
    kind: 'agent',
    label: '专家',
    description: '知识库问答（SSE）',
    pathSegment: 'agents',
  },
  {
    kind: 'skill',
    label: '技能',
    description: '自然语言组参并发起开放平台请求',
    pathSegment: 'skills',
  },
];

/** 开放接入（对接）侧栏项 */
export const AI_CONNECT_SECTIONS = AI_CONNECT_SECTION_KEYS.map((key) => ({
  key,
  ...SECTION_META[key],
}));

/** @deprecated 扁平列表；优先用 AI_MARKET_ITEMS + AI_CONNECT_SECTIONS */
export const AI_OPEN_SECTIONS = AI_SECTION_KEYS.map((key) => ({
  key,
  ...SECTION_META[key],
}));

export const AI_KIND_META: Record<
  AiCapabilityKind,
  {
    label: string;
    shortLabel: string;
    marketLabel: string;
    keyPrefix: string;
    description: string;
    marketPath: 'skills' | 'agents';
  }
> = {
  skill: {
    label: 'Skill',
    shortLabel: 'Skill',
    marketLabel: '技能',
    keyPrefix: 'oxsk_',
    description: '自然语言组参并发起开放平台请求',
    marketPath: 'skills',
  },
  agent: {
    label: 'OxAgent',
    shortLabel: 'OxAgent',
    marketLabel: '专家',
    keyPrefix: 'oxak_',
    description: '知识库问答（SSE）',
    marketPath: 'agents',
  },
};

/** 导航分组元数据（侧栏用） */
export const AI_NAV_GROUPS = [
  {
    key: 'market',
    label: '能力市场',
    description: '按品类浏览并开通',
  },
  {
    key: 'open',
    label: '开放接入',
    description: 'APP & Keys、试跑、MCP 与调用日志',
  },
] as const;

export type AiNavGroupKey = (typeof AI_NAV_GROUPS)[number]['key'];

/** @deprecated 兼容旧 skills/agents 分组名 */
export type AiNavGroupKeyLegacy = AiNavGroupKey | 'skills' | 'agents' | 'open';

export const DEFAULT_AI_NAV_GROUP: AiNavGroupKey = 'market';
export const DEFAULT_AI_CAPABILITY_KIND: AiCapabilityKind = 'agent';
export const DEFAULT_AI_SKILL_SECTION: AiSectionKey = 'catalog';
export const DEFAULT_AI_SECTION: AiSectionKey = 'catalog';

export function isAiSectionKey(
  value: string | null | undefined
): value is AiSectionKey {
  return AI_SECTION_KEYS.includes(value as AiSectionKey);
}

export function isAiConnectSectionKey(
  value: string | null | undefined
): value is AiConnectSectionKey {
  return AI_CONNECT_SECTION_KEYS.includes(value as AiConnectSectionKey);
}

/** @deprecated */
export function isAiSkillSection(
  value: string | null | undefined
): value is AiSectionKey {
  return isAiSectionKey(value);
}

export function isAiCapabilityKind(
  value: string | null | undefined
): value is AiCapabilityKind {
  return value === 'skill' || value === 'agent';
}

export function isAiNavGroupKey(
  value: string | null | undefined
): value is AiNavGroupKey {
  return value === 'market' || value === 'open';
}

export function normalizeAiSection(
  value: string | null | undefined
): AiSectionKey {
  if (value === 'mine') return 'catalog';
  if (isAiSectionKey(value)) return value;
  return DEFAULT_AI_SECTION;
}

/** @deprecated */
export function normalizeAiSkillSection(
  value: string | null | undefined
): AiSectionKey {
  return normalizeAiSection(value);
}

export function normalizeAiCapabilityKind(
  value: string | null | undefined
): AiCapabilityKind {
  if (isAiCapabilityKind(value)) return value;
  return DEFAULT_AI_CAPABILITY_KIND;
}

export function normalizeAiNavGroup(
  value: string | null | undefined
): AiNavGroupKey {
  if (value === 'market' || value === 'skills' || value === 'agents') {
    return 'market';
  }
  if (value === 'open') return 'open';
  return DEFAULT_AI_NAV_GROUP;
}

/** 从旧路径分组或市场路径段推断能力类型 */
export function kindFromLegacyGroup(
  value: string | null | undefined
): AiCapabilityKind | null {
  if (value === 'agents' || value === 'agent') return 'agent';
  if (value === 'skills' || value === 'skill') return 'skill';
  return null;
}

export function marketPathSegment(
  kind: AiCapabilityKind
): 'skills' | 'agents' {
  return AI_KIND_META[kind].marketPath;
}

export function kindFromMarketSegment(
  value: string | null | undefined
): AiCapabilityKind | null {
  return kindFromLegacyGroup(value);
}

export function sectionMeta(section: AiSectionKey): {
  label: string;
  description: string;
} {
  return SECTION_META[section];
}

/** 能力市场页标题（按 kind） */
export function catalogPageMeta(kind: AiCapabilityKind): {
  label: string;
  description: string;
} {
  const m = AI_KIND_META[kind];
  return {
    label: m.marketLabel,
    description: m.description,
  };
}

/** @deprecated */
export function sectionMetaForGroup(
  _group: AiNavGroupKeyLegacy,
  section: AiSectionKey
): { label: string; description: string } {
  return sectionMeta(section);
}
