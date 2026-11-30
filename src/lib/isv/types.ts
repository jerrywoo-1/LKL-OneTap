/** ISV / 提供商主数据 */

export const ISV_ID_RE = /^[a-z][a-z0-9-]{1,62}$/;

export type IsvRecord = {
  id: string;
  name: string;
  shortName: string;
  logoUrl: string | null;
  siteUrl: string | null;
  remark: string | null;
  sortOrder: number;
  isEnabled: boolean;
  createdAt: string;
  updatedAt: string;
};

export type IsvInput = {
  id: string;
  name: string;
  shortName: string;
  logoUrl?: string | null;
  siteUrl?: string | null;
  remark?: string | null;
  sortOrder?: number;
  isEnabled?: boolean;
};

export type IsvPatch = {
  name?: string;
  shortName?: string;
  logoUrl?: string | null;
  siteUrl?: string | null;
  remark?: string | null;
  sortOrder?: number;
  isEnabled?: boolean;
};

export function isIsvId(value: string | null | undefined): boolean {
  return ISV_ID_RE.test(String(value || ''));
}

/** 列表/卡片展示：优先简称 */
export function isvDisplayLabel(isv: Pick<IsvRecord, 'name' | 'shortName'>): string {
  const short = isv.shortName.trim();
  const name = isv.name.trim();
  if (short && name && short !== name) return `${name}（${short}）`;
  return short || name || '未命名';
}

/**
 * 技能/连接器 provider 字段存的是简称（兼容历史自由文本）。
 * 按 id / 简称 / 全称解析。
 */
export function resolveIsvByProvider(
  provider: string | null | undefined,
  list: IsvRecord[]
): IsvRecord | null {
  const raw = String(provider || '').trim();
  if (!raw || !list.length) return null;
  return (
    list.find((i) => i.id === raw) ||
    list.find((i) => i.shortName === raw) ||
    list.find((i) => i.name === raw) ||
    null
  );
}

export function providerLabelFromIsvList(
  provider: string | null | undefined,
  list: IsvRecord[]
): string {
  const raw = String(provider || '').trim();
  if (!raw) return '';
  const hit = resolveIsvByProvider(raw, list);
  return hit?.shortName || hit?.name || raw;
}
