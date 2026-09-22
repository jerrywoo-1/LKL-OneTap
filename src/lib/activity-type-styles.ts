import {
  AGENT_TAG_COLOR_OPTIONS,
  type AgentTagColorId,
} from '@/lib/agent-tag-colors';

/** 操作类型胶囊标签统一尺寸与字重（与 Agent 标签配色体系一致） */
export const ACTIVITY_TYPE_BADGE_BASE_CLASS =
  'min-h-5 px-2.5 py-0.5 text-[11px] font-medium leading-tight';

const COLOR_CLASS_BY_ID = Object.fromEntries(
  AGENT_TAG_COLOR_OPTIONS.map((o) => [o.id, o.className])
) as Record<AgentTagColorId, string>;

export type ActivityTypeKind = 'api_debug' | 'ai_consultation' | 'sign_tool';

const TYPE_COLOR: Record<ActivityTypeKind, AgentTagColorId> = {
  api_debug: 'sky',
  ai_consultation: 'violet',
  sign_tool: 'amber',
};

export function normalizeActivityType(type: string): ActivityTypeKind | 'unknown' {
  if (type === 'api_debug') return 'api_debug';
  if (type === 'sign_tool') return 'sign_tool';
  if (
    type === 'ai_consultation' ||
    type === 'ai_chat_home' ||
    type === 'ai_chat_docs'
  ) {
    return 'ai_consultation';
  }
  return 'unknown';
}

export function getActivityTypeLabel(type: string): string {
  switch (normalizeActivityType(type)) {
    case 'api_debug':
      return 'API调试';
    case 'ai_consultation':
      return 'AI咨询';
    case 'sign_tool':
      return '开发工具';
    default:
      return type;
  }
}

export function getActivityTypeBadgeClass(type: string): string {
  const kind = normalizeActivityType(type);
  if (kind === 'unknown') {
    return COLOR_CLASS_BY_ID.slate;
  }
  return COLOR_CLASS_BY_ID[TYPE_COLOR[kind]];
}
