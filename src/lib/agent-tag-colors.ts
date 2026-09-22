/** 会话列表 Agent 标签配色模板（在「AI 与模型配置」中为每个 Agent 选择） */

export type AgentTagColorId =
  | 'sky'
  | 'violet'
  | 'emerald'
  | 'amber'
  | 'rose'
  | 'cyan'
  | 'orange'
  | 'fuchsia'
  | 'slate'
  | 'lime';

export type AgentTagColorOption = {
  id: AgentTagColorId;
  label: string;
  className: string;
};

/** 管理端可选色彩模版 */
export const AGENT_TAG_COLOR_OPTIONS: AgentTagColorOption[] = [
  {
    id: 'sky',
    label: '天蓝',
    className:
      'bg-sky-100 text-sky-800 border-sky-200/90 dark:bg-sky-950/55 dark:text-sky-300 dark:border-sky-800/70',
  },
  {
    id: 'violet',
    label: '紫罗兰',
    className:
      'bg-violet-100 text-violet-800 border-violet-200/90 dark:bg-violet-950/55 dark:text-violet-300 dark:border-violet-800/70',
  },
  {
    id: 'emerald',
    label: '翠绿',
    className:
      'bg-emerald-100 text-emerald-800 border-emerald-200/90 dark:bg-emerald-950/55 dark:text-emerald-300 dark:border-emerald-800/70',
  },
  {
    id: 'amber',
    label: '琥珀',
    className:
      'bg-amber-100 text-amber-800 border-amber-200/90 dark:bg-amber-950/55 dark:text-amber-300 dark:border-amber-800/70',
  },
  {
    id: 'rose',
    label: '玫红',
    className:
      'bg-rose-100 text-rose-800 border-rose-200/90 dark:bg-rose-950/55 dark:text-rose-300 dark:border-rose-800/70',
  },
  {
    id: 'cyan',
    label: '青色',
    className:
      'bg-cyan-100 text-cyan-800 border-cyan-200/90 dark:bg-cyan-950/55 dark:text-cyan-300 dark:border-cyan-800/70',
  },
  {
    id: 'orange',
    label: '橙色',
    className:
      'bg-orange-100 text-orange-800 border-orange-200/90 dark:bg-orange-950/55 dark:text-orange-300 dark:border-orange-800/70',
  },
  {
    id: 'fuchsia',
    label: '洋红',
    className:
      'bg-fuchsia-100 text-fuchsia-800 border-fuchsia-200/90 dark:bg-fuchsia-950/55 dark:text-fuchsia-300 dark:border-fuchsia-800/70',
  },
  {
    id: 'slate',
    label: '石板灰',
    className:
      'bg-slate-100 text-slate-800 border-slate-200/90 dark:bg-slate-900/60 dark:text-slate-300 dark:border-slate-700/70',
  },
  {
    id: 'lime',
    label: '青柠',
    className:
      'bg-lime-100 text-lime-800 border-lime-200/90 dark:bg-lime-950/55 dark:text-lime-300 dark:border-lime-800/70',
  },
];

export const DEFAULT_AGENT_TAG_COLOR_ID: AgentTagColorId = 'sky';

const COLOR_BY_ID = Object.fromEntries(
  AGENT_TAG_COLOR_OPTIONS.map((o) => [o.id, o.className])
) as Record<AgentTagColorId, string>;

const VALID_IDS = new Set<string>(AGENT_TAG_COLOR_OPTIONS.map((o) => o.id));

export function isValidAgentTagColorId(id: string | null | undefined): id is AgentTagColorId {
  return !!id && VALID_IDS.has(id);
}

function paletteIndexForChannelCode(channelCode: string): number {
  let hash = 0;
  for (let i = 0; i < channelCode.length; i++) {
    hash = (hash * 31 + channelCode.charCodeAt(i)) >>> 0;
  }
  return hash % AGENT_TAG_COLOR_OPTIONS.length;
}

/** 未配置 tag_color 时按 channel_code 自动配色（兜底） */
function fallbackColorClass(channelCode: string): string {
  return AGENT_TAG_COLOR_OPTIONS[paletteIndexForChannelCode(channelCode)]!.className;
}

export function getAgentTagColorClass(
  channelCode: string,
  tagColor?: string | null
): string {
  if (isValidAgentTagColorId(tagColor)) {
    return COLOR_BY_ID[tagColor];
  }
  return fallbackColorClass(channelCode);
}

/** @deprecated 兼容旧调用 */
export function buildAgentColorIndex(agentCodes: string[]): Record<string, number> {
  return Object.fromEntries(agentCodes.map((code, i) => [code, i]));
}
