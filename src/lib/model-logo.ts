/** 会话模型 Logo：厂商默认标 + 上传图（/uploads/models/…） */

import { withAppBasePath } from '@/lib/app-base-path';
import {
  MODEL_VENDOR_IDS,
  type ModelVendorId,
} from '@/lib/model-vendor-presets';

export const MODEL_VENDOR_LOGO_PATH: Record<ModelVendorId, string> =
  Object.fromEntries(
    MODEL_VENDOR_IDS.map((id) => [id, `/brand/models/${id}.svg`])
  ) as Record<ModelVendorId, string>;

export const MODEL_LOGO_UPLOADS_PREFIX = '/uploads/models/';
export const MODEL_LOGO_API_FILE_PREFIX = '/api/ai-models/logo-file/';

export function isModelLogoImage(logo: string | undefined | null): boolean {
  if (!logo?.trim()) return false;
  const v = logo.trim().split('?')[0];
  return (
    v.startsWith('/brand/models/') ||
    v.startsWith(MODEL_LOGO_UPLOADS_PREFIX) ||
    v.startsWith(MODEL_LOGO_API_FILE_PREFIX) ||
    v.startsWith('http://') ||
    v.startsWith('https://') ||
    v.startsWith('data:image/')
  );
}

/** 规范化入库的自定义 logo；空则清掉，回退厂商默认 */
export function normalizeModelLogoForSave(logo: string | undefined | null): string {
  if (!logo?.trim()) return '';
  const trimmed = logo.trim();
  if (!isModelLogoImage(trimmed)) return '';
  const qIndex = trimmed.indexOf('?');
  const base = (qIndex >= 0 ? trimmed.slice(0, qIndex) : trimmed).trim();

  if (base.startsWith('/brand/models/')) {
    return base;
  }

  if (
    !base.startsWith(MODEL_LOGO_UPLOADS_PREFIX) &&
    !base.startsWith(MODEL_LOGO_API_FILE_PREFIX)
  ) {
    // 外链暂不入库，统一走上传
    return '';
  }

  const pathOnly = base.startsWith(MODEL_LOGO_API_FILE_PREFIX)
    ? `${MODEL_LOGO_UPLOADS_PREFIX}${base.slice(MODEL_LOGO_API_FILE_PREFIX.length)}`
    : base;
  const vMatch = trimmed.match(/[?&]v=(\d+)/);
  const version = vMatch?.[1] ?? String(Date.now());
  return `${pathOnly}?v=${version}`;
}

/**
 * 展示用 Logo：自定义优先，否则厂商默认。
 * 返回带 basePath 的可请求地址。
 */
export function resolveModelLogoSrc(input: {
  vendor?: string | null;
  logo_url?: string | null;
}): string {
  const custom = String(input.logo_url || '').trim();
  if (isModelLogoImage(custom)) {
    if (
      custom.startsWith('data:image/') ||
      custom.startsWith('http://') ||
      custom.startsWith('https://')
    ) {
      return custom;
    }
    const qIndex = custom.indexOf('?');
    const base = qIndex >= 0 ? custom.slice(0, qIndex) : custom;
    const query = qIndex >= 0 ? custom.slice(qIndex) : '';
    if (base.startsWith(MODEL_LOGO_UPLOADS_PREFIX)) {
      const filename = base.slice(MODEL_LOGO_UPLOADS_PREFIX.length);
      if (filename && !filename.includes('/')) {
        return withAppBasePath(
          `${MODEL_LOGO_API_FILE_PREFIX}${filename}${query}`
        );
      }
    }
    if (base.startsWith(MODEL_LOGO_API_FILE_PREFIX)) {
      return withAppBasePath(`${base}${query}`);
    }
    if (base.startsWith('/')) return withAppBasePath(`${base}${query}`);
  }

  const vendor = String(input.vendor || '').trim() as ModelVendorId;
  const preset =
    MODEL_VENDOR_LOGO_PATH[vendor] || MODEL_VENDOR_LOGO_PATH.custom;
  return withAppBasePath(preset);
}
