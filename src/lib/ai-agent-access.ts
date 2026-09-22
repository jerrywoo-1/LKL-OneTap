import type { UserRole } from '@/types/auth';
import type { AiChannelRow } from '@/lib/ai-channel-db';

/** 可配置到 Agent 的角色（admin 在设置页勾选） */
export const AI_AGENT_ASSIGNABLE_ROLES: UserRole[] = [
  'admin',
  'developer',
  'operator',
  'visitor',
];

/** 历史活动日志中的服务通道编码 → 展示名 */
export const LEGACY_SERVICE_CHANNEL_LABELS: Record<string, string> = {
  smart: '智能助手',
  moss: 'MOSS',
  lakala: '拉卡拉AI',
  local_ai: '本地AI助手',
  coze_bot: '扣子Bot',
};

export function parseAllowedRoles(raw: unknown): UserRole[] | null {
  if (raw == null) return null;
  let arr: unknown[] = [];
  if (typeof raw === 'string') {
    try {
      const parsed = JSON.parse(raw) as unknown;
      arr = Array.isArray(parsed) ? parsed : [];
    } catch {
      return null;
    }
  } else if (Array.isArray(raw)) {
    arr = raw;
  } else {
    return null;
  }
  const roles = arr.filter((r): r is UserRole =>
    typeof r === 'string' && AI_AGENT_ASSIGNABLE_ROLES.includes(r as UserRole)
  );
  return roles.length > 0 ? roles : null;
}

export function serializeAllowedRoles(roles: UserRole[] | null | undefined): string | null {
  if (!roles || roles.length === 0) return null;
  const valid = roles.filter((r) => AI_AGENT_ASSIGNABLE_ROLES.includes(r));
  if (valid.length === 0) return null;
  return JSON.stringify(valid);
}

/** null 或空数组表示不限制（全员可用，兼容存量数据） */
export function isAgentAllowedForRole(
  allowedRoles: UserRole[] | null | undefined,
  role: UserRole | undefined | null
): boolean {
  if (!allowedRoles || allowedRoles.length === 0) return true;
  if (!role) return false;
  return allowedRoles.includes(role);
}

export function filterAgentsByRole(
  agents: AiChannelRow[],
  role: UserRole | undefined | null
): AiChannelRow[] {
  return agents.filter(
    (a) => a.is_enabled && isAgentAllowedForRole(a.allowed_roles, role)
  );
}

export function assertAgentAllowedForRole(
  agent: AiChannelRow,
  role: UserRole | undefined | null
): void {
  if (!agent.is_enabled) {
    throw new Error(`Agent「${agent.channel_name}」已禁用`);
  }
  if (!isAgentAllowedForRole(agent.allowed_roles, role)) {
    throw new Error(`您无权使用 Agent「${agent.channel_name}」`);
  }
}
