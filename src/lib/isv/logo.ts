/** ISV Logo：空则无图；本地上传路径经 logo-file API 读取 */

import { withAppBasePath } from '@/lib/app-base-path';

export const ISV_LOGO_UPLOADS_PREFIX = '/uploads/isv/';
export const ISV_LOGO_API_FILE_PREFIX = '/api/isvs/logo-file/';

const UPLOADS_PREFIX = ISV_LOGO_UPLOADS_PREFIX;
const API_FILE_PREFIX = ISV_LOGO_API_FILE_PREFIX;

/** 技能/连接器可直接引用的 ISV Logo 路径（含历史外链） */
export function isReusableIsvLogoRef(logo: string | undefined | null): boolean {
  if (!logo?.trim()) return false;
  return isIsvLogoImage(logo);
}

export function isIsvLogoImage(logo: string | undefined | null): boolean {
  if (!logo?.trim()) return false;
  const value = logo.trim().split('?')[0];
  return (
    value.startsWith(UPLOADS_PREFIX) ||
    value.startsWith(API_FILE_PREFIX) ||
    value.startsWith('http://') ||
    value.startsWith('https://')
  );
}

export function isvLogoImageSrc(logo: string): string {
  const trimmed = logo.trim();
  if (trimmed.startsWith('http://') || trimmed.startsWith('https://')) {
    return trimmed;
  }
  const qIndex = trimmed.indexOf('?');
  const base = qIndex >= 0 ? trimmed.slice(0, qIndex) : trimmed;
  const query = qIndex >= 0 ? trimmed.slice(qIndex) : '';
  if (base.startsWith(UPLOADS_PREFIX)) {
    const filename = base.slice(UPLOADS_PREFIX.length);
    if (filename && !filename.includes('/')) {
      return withAppBasePath(`${API_FILE_PREFIX}${filename}${query}`);
    }
  }
  if (base.startsWith(API_FILE_PREFIX)) {
    return withAppBasePath(`${base}${query}`);
  }
  if (base.startsWith('/')) return withAppBasePath(`${base}${query}`);
  return withAppBasePath(`/${base.replace(/^\//, '')}${query}`);
}

export function readIsvLogoUrl(raw: unknown): string {
  if (raw == null) return '';
  const trimmed = String(raw).trim();
  if (!trimmed || !isIsvLogoImage(trimmed)) return '';
  return trimmed.slice(0, 512);
}

/** 入库：本地上传带 ?v=；历史 https 外链保留；非法清空 */
export function normalizeIsvLogoForSave(
  logo: string | undefined | null
): string {
  if (!logo?.trim()) return '';
  const trimmed = logo.trim().slice(0, 512);
  if (!isIsvLogoImage(trimmed)) return '';
  if (trimmed.startsWith('http://') || trimmed.startsWith('https://')) {
    try {
      const parsed = new URL(trimmed);
      if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return '';
      return trimmed;
    } catch {
      return '';
    }
  }
  const qIndex = trimmed.indexOf('?');
  const base = (qIndex >= 0 ? trimmed.slice(0, qIndex) : trimmed).trim();
  if (!base.startsWith(UPLOADS_PREFIX) && !base.startsWith(API_FILE_PREFIX)) {
    return '';
  }
  const pathOnly = base.startsWith(API_FILE_PREFIX)
    ? `${UPLOADS_PREFIX}${base.slice(API_FILE_PREFIX.length)}`
    : base;
  const versionMatch = trimmed.match(/[?&]v=(\d+)/);
  const version = versionMatch?.[1] ?? String(Date.now());
  return `${pathOnly}?v=${version}`;
}
