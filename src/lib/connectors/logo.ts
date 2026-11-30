/** 连接器 Logo：空则用默认图标；否则为上传路径、ISV 复用路径或 https 图 */

import { withAppBasePath } from '@/lib/app-base-path';
import {
  ISV_LOGO_API_FILE_PREFIX,
  ISV_LOGO_UPLOADS_PREFIX,
  isvLogoImageSrc,
} from '@/lib/isv/logo';

const UPLOADS_PREFIX = '/uploads/connectors/';
const API_FILE_PREFIX = '/api/connectors/logo-file/';

function isIsvLogoPath(value: string): boolean {
  return (
    value.startsWith(ISV_LOGO_UPLOADS_PREFIX) ||
    value.startsWith(ISV_LOGO_API_FILE_PREFIX)
  );
}

export function isConnectorLogoImage(logo: string | undefined | null): boolean {
  if (!logo?.trim()) return false;
  const value = logo.trim().split('?')[0];
  return (
    value.startsWith(UPLOADS_PREFIX) ||
    value.startsWith(API_FILE_PREFIX) ||
    isIsvLogoPath(value) ||
    value.startsWith('http://') ||
    value.startsWith('https://')
  );
}

export function connectorLogoImageSrc(logo: string): string {
  const trimmed = logo.trim();
  if (trimmed.startsWith('http://') || trimmed.startsWith('https://')) {
    return trimmed;
  }
  const qIndex = trimmed.indexOf('?');
  const base = qIndex >= 0 ? trimmed.slice(0, qIndex) : trimmed;
  if (isIsvLogoPath(base)) {
    return isvLogoImageSrc(trimmed);
  }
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

export function readConnectorLogoUrl(raw: unknown): string {
  if (raw == null) return '';
  const trimmed = String(raw).trim();
  if (!trimmed || !isConnectorLogoImage(trimmed)) return '';
  return trimmed.slice(0, 512);
}

/** 入库：本地上传带 ?v=；外链 https 原样保留；非法清空 */
export function normalizeConnectorLogoForSave(
  logo: string | undefined | null
): string {
  if (!logo?.trim()) return '';
  const trimmed = logo.trim().slice(0, 512);
  if (!isConnectorLogoImage(trimmed)) return '';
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
  if (isIsvLogoPath(base)) {
    const pathOnly = base.startsWith(ISV_LOGO_API_FILE_PREFIX)
      ? `${ISV_LOGO_UPLOADS_PREFIX}${base.slice(ISV_LOGO_API_FILE_PREFIX.length)}`
      : base;
    const versionMatch = trimmed.match(/[?&]v=(\d+)/);
    const version = versionMatch?.[1] ?? String(Date.now());
    return `${pathOnly}?v=${version}`;
  }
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
