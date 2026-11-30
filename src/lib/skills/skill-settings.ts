/**
 * 兼容层：运营开关 API 转向结构化定义存储
 * @deprecated 新代码请直接用 skill-definition-store
 */
export {
  listEnabledSkillOptions as listEnabledSkills,
  isSkillEnabled,
  getSkillDefinition,
  listSkillDefinitions,
  patchSkillDefinition,
} from '@/lib/skills/skill-definition-store';

import { getSkillDefinition } from '@/lib/skills/skill-definition-store';
import type { SkillDefinition } from '@/lib/skills/skill-definition';
import type { SkillOption } from '@/lib/skills/types';

/** @deprecated 使用 SkillDefinition */
export type SkillRuntimeConfig = {
  enabled: boolean;
  env: 'test';
  max_amount_fen: number;
  require_confirm_close: boolean;
  require_confirm_refund: boolean;
};

export type SkillAdminItem = SkillOption & {
  config: SkillRuntimeConfig;
  tools: Array<{ name: string; api_id: string; doc_url?: string }>;
  definition: SkillDefinition;
};

function toRuntimeConfig(def: SkillDefinition): SkillRuntimeConfig {
  return {
    enabled: def.enabled,
    env: 'test',
    max_amount_fen: def.max_amount_fen,
    require_confirm_close: Boolean(
      def.tools.find((t) => t.id === 'counter_order_close')?.require_confirm
    ),
    require_confirm_refund: Boolean(
      def.tools.find((t) => t.id === 'refund_create')?.require_confirm
    ),
  };
}

export async function listSkillsForAdmin(): Promise<SkillAdminItem[]> {
  const { listSkillDefinitions } = await import('@/lib/skills/skill-definition-store');
  const defs = await listSkillDefinitions();
  return defs.map((def) => ({
    id: def.id,
    displayName: def.displayName,
    description: def.description,
    category: def.category,
    provider: def.provider || '',
    config: toRuntimeConfig(def),
    tools: def.tools.map((t) => ({
      name: t.label,
      api_id: t.api_id,
    })),
    definition: def,
  }));
}

export async function getSkillRuntimeConfig(skillId: string): Promise<SkillRuntimeConfig | null> {
  const def = await getSkillDefinition(skillId);
  if (!def) return null;
  return toRuntimeConfig(def);
}

export async function saveSkillRuntimeConfig(
  skillId: string,
  patch: Partial<SkillRuntimeConfig>
): Promise<SkillAdminItem | null> {
  const { patchSkillDefinition } = await import('@/lib/skills/skill-definition-store');
  const def = await patchSkillDefinition(skillId, {
    enabled: patch.enabled,
    max_amount_fen: patch.max_amount_fen,
    require_confirm_close: patch.require_confirm_close,
    require_confirm_refund: patch.require_confirm_refund,
  });
  if (!def) return null;
  return {
    id: def.id,
    displayName: def.displayName,
    description: def.description,
    category: def.category,
    config: toRuntimeConfig(def),
    tools: def.tools.map((t) => ({ name: t.label, api_id: t.api_id })),
    definition: def,
  };
}
