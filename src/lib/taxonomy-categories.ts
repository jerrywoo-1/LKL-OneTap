/**
 * 连接器 / 技能工具页分类目录（名称 + 排序）。
 * 实体上仍存 category 文本；本模块管运营目录顺序与重命名映射。
 */
import { CONNECTOR_SEED_CATEGORIES } from '@/lib/connectors/types';
import { SKILL_SEED_CATEGORIES } from '@/lib/skills/skill-category';

export type TaxonomyKind = 'connector' | 'skill';

export type TaxonomyCategory = {
  name: string;
  sortOrder: number;
};

export function seedTaxonomyNames(kind: TaxonomyKind): string[] {
  if (kind === 'skill') {
    return [...SKILL_SEED_CATEGORIES];
  }
  const set = new Set<string>();
  for (const label of Object.values(CONNECTOR_SEED_CATEGORIES)) {
    const t = String(label || '').trim();
    if (t) set.add(t);
  }
  return [...set];
}

export function normalizeTaxonomyName(
  raw: string | null | undefined
): string | null {
  const trimmed = String(raw || '')
    .trim()
    .replace(/\s+/g, ' ')
    .slice(0, 32);
  return trimmed || null;
}

/** 按目录顺序排名称；未入目录的排在后面按中文排序 */
export function sortNamesByTaxonomy(
  names: string[],
  taxonomy: TaxonomyCategory[]
): string[] {
  const order = new Map(
    taxonomy.map((row, index) => [
      row.name,
      Number.isFinite(row.sortOrder) ? row.sortOrder : index,
    ])
  );
  return [...names].sort((a, b) => {
    const ao = order.has(a) ? (order.get(a) as number) : Number.MAX_SAFE_INTEGER;
    const bo = order.has(b) ? (order.get(b) as number) : Number.MAX_SAFE_INTEGER;
    if (ao !== bo) return ao - bo;
    return a.localeCompare(b, 'zh-CN');
  });
}

export function mergeTaxonomyWithUsed(params: {
  saved: TaxonomyCategory[] | null;
  usedNames: string[];
  kind: TaxonomyKind;
}): TaxonomyCategory[] {
  const used = [
    ...new Set(
      params.usedNames
        .map((n) => normalizeTaxonomyName(n))
        .filter((n): n is string => Boolean(n))
    ),
  ];
  const savedNames = (params.saved || [])
    .map((row) => normalizeTaxonomyName(row.name))
    .filter((n): n is string => Boolean(n));

  let baseNames: string[];
  if (params.saved != null) {
    // 已落库（含空目录）：以目录为准，仅补上仍挂载在实体上的分类
    baseNames = [...savedNames];
    for (const name of used) {
      if (!baseNames.includes(name)) baseNames.push(name);
    }
  } else {
    baseNames = [...seedTaxonomyNames(params.kind)];
    for (const name of used) {
      if (!baseNames.includes(name)) baseNames.push(name);
    }
  }

  const savedOrder = new Map(
    (params.saved || []).map((row, index) => [
      normalizeTaxonomyName(row.name) || '',
      Number.isFinite(row.sortOrder) ? row.sortOrder : index,
    ])
  );

  const ordered = sortNamesByTaxonomy(
    baseNames,
    baseNames.map((name, index) => ({
      name,
      sortOrder: savedOrder.has(name)
        ? (savedOrder.get(name) as number)
        : 1000 + index,
    }))
  );

  return ordered.map((name, index) => ({ name, sortOrder: index }));
}
