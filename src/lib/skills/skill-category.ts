/**
 * 技能工具页分类：与连接器一致，为自由文本标签（可空）。
 * 历史内置 slug（counter/recon/…）读入时归一为中文展示名。
 */

/** 运营下拉种子（与连接器 CONNECTOR_SEED_CATEGORIES 同角色） */
export const SKILL_SEED_CATEGORIES = [
  '收单收银',
  '对账结算',
  '产物交付',
  '商户入网',
  '渠道能力',
  '风控合规',
] as const;

/** 旧版内置 slug → 展示分类；custom/空 → 无分类 */
export const SKILL_CATEGORY_LEGACY_TO_LABEL: Record<string, string> = {
  counter: '收单收银',
  recon: '对账结算',
  artifact: '产物交付',
  onboarding: '商户入网',
  channel: '渠道能力',
  risk: '风控合规',
  custom: '',
};

export function normalizeSkillCategory(
  raw: string | null | undefined
): string | null {
  let trimmed = String(raw || '')
    .trim()
    .replace(/\s+/g, ' ')
    .slice(0, 32);
  if (!trimmed) return null;
  if (Object.prototype.hasOwnProperty.call(SKILL_CATEGORY_LEGACY_TO_LABEL, trimmed)) {
    trimmed = SKILL_CATEGORY_LEGACY_TO_LABEL[trimmed] || '';
  }
  if (!trimmed || trimmed === 'custom') return null;
  return trimmed;
}

/** 持久化用：无分类存空串（定义 JSON 里 category 仍为 string） */
export function skillCategoryForStorage(
  raw: string | null | undefined
): string {
  return normalizeSkillCategory(raw) || '';
}

/** 提供商展示名：自由文本，可空 */
export function normalizeSkillProvider(
  raw: string | null | undefined
): string | null {
  const trimmed = String(raw || '')
    .trim()
    .replace(/\s+/g, ' ')
    .slice(0, 64);
  return trimmed || null;
}

export function skillProviderForStorage(
  raw: string | null | undefined
): string {
  return normalizeSkillProvider(raw) || '';
}

/** agent-loop 等：是否对账类技能 */
export function isSkillReconCategory(
  category: string | null | undefined
): boolean {
  if (category === 'recon') return true;
  return normalizeSkillCategory(category) === '对账结算';
}
