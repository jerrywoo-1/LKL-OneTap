/** 客户端：按提供商简称解析 ISV Logo，供技能/连接器一键复用 */

import { apiPath } from '@/lib/app-base-path';
import { isReusableIsvLogoRef } from '@/lib/isv/logo';
import {
  resolveIsvByProvider,
  type IsvRecord,
} from '@/lib/isv/types';

export async function fetchProviderLogoUrl(
  provider: string | null | undefined
): Promise<{ logoUrl: string } | { error: string }> {
  const raw = String(provider || '').trim();
  if (!raw) {
    return { error: '请先选择提供商' };
  }
  try {
    const res = await fetch(apiPath('/api/isvs'), { credentials: 'include' });
    const json = (await res.json()) as {
      success?: boolean;
      data?: IsvRecord[];
      message?: string;
    };
    if (!res.ok || !json.success || !Array.isArray(json.data)) {
      return { error: json.message || '加载提供商失败' };
    }
    const isv = resolveIsvByProvider(raw, json.data);
    if (!isv) {
      return { error: '未找到对应提供商' };
    }
    const logoUrl = isv.logoUrl?.trim() || '';
    if (!logoUrl || !isReusableIsvLogoRef(logoUrl)) {
      return { error: '该提供商尚未配置 Logo' };
    }
    return { logoUrl };
  } catch {
    return { error: '加载提供商失败' };
  }
}
