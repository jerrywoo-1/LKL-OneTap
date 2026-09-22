import type { ApiParameter, ParamGroup } from '@/types/api-docs';

/** 系统默认分组（与文档展示一致） */
export const DEFAULT_PARAM_GROUPS: ParamGroup[] = [
  { id: 'basic', name: '基础参数', description: '订单基本信息' },
  { id: 'order', name: '订单控制', description: '订单状态与回调控制' },
  { id: 'payment', name: '支付配置', description: '支付方式与业务类型配置' },
  { id: 'split', name: '合单/拆单', description: '多商户分账配置' },
  { id: 'goods', name: '商品信息', description: '商品详情信息' },
  { id: 'advanced', name: '高级设置', description: '特殊场景高级配置' },
  { id: 'other', name: '其他参数', description: '未分类参数' },
];

const GROUP_ORDER = ['basic', 'order', 'payment', 'split', 'goods', 'advanced', 'other'];

export function normalizeParamGroup(raw: ParamGroup): ParamGroup | null {
  const id = (raw.id || '').trim();
  if (!id || !/^[a-z][a-z0-9_]*$/i.test(id)) return null;
  return {
    id,
    name: (raw.name || '').trim() || id,
    description: (raw.description || '').trim() || undefined,
    icon: raw.icon,
  };
}

export function parseParamGroupsFromConfig(value: unknown): ParamGroup[] | undefined {
  if (!Array.isArray(value)) return undefined;
  const out: ParamGroup[] = [];
  for (const item of value) {
    if (!item || typeof item !== 'object') continue;
    const g = normalizeParamGroup(item as ParamGroup);
    if (g) out.push(g);
  }
  return out.length > 0 ? out : undefined;
}

/** 合并默认、库内自定义与参数行引用的分组 */
export function mergeParamGroups(
  saved: ParamGroup[] | undefined | null,
  params: ApiParameter[]
): ParamGroup[] {
  const map = new Map<string, ParamGroup>();
  for (const g of DEFAULT_PARAM_GROUPS) {
    map.set(g.id, { ...g });
  }
  if (saved) {
    for (const g of saved) {
      const n = normalizeParamGroup(g);
      if (n) map.set(n.id, n);
    }
  }
  const visit = (items: ApiParameter[]) => {
    for (const p of items) {
      const gid = (p.group || 'other').trim() || 'other';
      if (!map.has(gid)) {
        map.set(gid, { id: gid, name: gid });
      }
      if (p.children?.length) visit(p.children);
    }
  };
  visit(params);
  return sortParamGroups(Array.from(map.values()));
}

export function sortParamGroups(groups: ParamGroup[]): ParamGroup[] {
  return [...groups].sort((a, b) => {
    const ia = GROUP_ORDER.indexOf(a.id);
    const ib = GROUP_ORDER.indexOf(b.id);
    if (ia === -1 && ib === -1) return a.id.localeCompare(b.id);
    if (ia === -1) return 1;
    if (ib === -1) return -1;
    return ia - ib;
  });
}

export function validateParamGroups(groups: ParamGroup[]): string | null {
  const ids = new Set<string>();
  for (const g of groups) {
    const n = normalizeParamGroup(g);
    if (!n) return '分组 ID 仅支持字母、数字、下划线，且须以字母开头';
    if (ids.has(n.id)) return `分组 ID 重复: ${n.id}`;
    ids.add(n.id);
    if (!n.name) return `分组「${n.id}」名称不能为空`;
  }
  return null;
}

export function countParamsInGroup(params: ApiParameter[], groupId: string): number {
  let n = 0;
  const walk = (items: ApiParameter[]) => {
    for (const p of items) {
      if ((p.group || 'other') === groupId) n += 1;
      if (p.children?.length) walk(p.children);
    }
  };
  walk(params);
  return n;
}
