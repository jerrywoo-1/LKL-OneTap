/**
 * OxAgent config_values：Skill 能力范围（继承全局 / 白名单）
 * 纯解析，无 DB 依赖（可被 Client Component 引用）
 */

export type AgentSkillScopeMode = 'inherit_global' | 'skill_allowlist';

export type AgentSkillScope = {
  mode: AgentSkillScopeMode;
  /**
   * inherit_global → null（不过滤）
   * skill_allowlist → Set（可为空 = 仅人设/RAG，不进任何 Skill）
   */
  allowlist: Set<string> | null;
};

function parseSkillIdList(raw: unknown): string[] {
  if (raw == null) return [];
  if (Array.isArray(raw)) {
    return [
      ...new Set(
        raw
          .map((x) => String(x).trim())
          .filter(Boolean)
      ),
    ];
  }
  const text = String(raw).trim();
  if (!text) return [];
  try {
    const parsed = JSON.parse(text) as unknown;
    if (Array.isArray(parsed)) {
      return [
        ...new Set(
          parsed
            .map((x) => String(x).trim())
            .filter(Boolean)
        ),
      ];
    }
  } catch {
    /* comma-separated */
  }
  return [
    ...new Set(
      text
        .split(/[,，\s]+/)
        .map((s) => s.trim())
        .filter(Boolean)
    ),
  ];
}

export function parseAgentSkillScopeMode(
  configValues: Record<string, string | number | boolean> | null | undefined
): AgentSkillScopeMode {
  const raw = String(configValues?.skill_scope || '')
    .trim()
    .toLowerCase();
  return raw === 'skill_allowlist' ? 'skill_allowlist' : 'inherit_global';
}

export function parseAllowedSkillIds(
  configValues: Record<string, string | number | boolean> | null | undefined
): string[] {
  return parseSkillIdList(configValues?.skill_ids);
}

export function parseAgentSkillScope(
  configValues: Record<string, string | number | boolean> | null | undefined
): AgentSkillScope {
  const mode = parseAgentSkillScopeMode(configValues);
  if (mode === 'inherit_global') {
    return { mode, allowlist: null };
  }
  return { mode, allowlist: new Set(parseAllowedSkillIds(configValues)) };
}

export function serializeSkillIds(ids: string[]): string {
  return ids.map((x) => x.trim()).filter(Boolean).join(',');
}

export function skillAllowedByAgentScope(
  skillId: string,
  scope: AgentSkillScope
): boolean {
  if (!scope.allowlist) return true;
  return scope.allowlist.has(skillId);
}

export function filterByAgentSkillScope<T extends { id: string }>(
  items: T[],
  scope: AgentSkillScope
): T[] {
  if (!scope.allowlist) return items;
  return items.filter((item) => scope.allowlist!.has(item.id));
}
