/** Skill Logo：空则用首字色块；否则为 /uploads/skills/…、ISV 复用路径或 http(s) URL */

import { withAppBasePath } from '@/lib/app-base-path';
import {
  ISV_LOGO_API_FILE_PREFIX,
  ISV_LOGO_UPLOADS_PREFIX,
  isvLogoImageSrc,
} from '@/lib/isv/logo';

const UPLOADS_PREFIX = '/uploads/skills/';
const API_FILE_PREFIX = '/api/skills/logo-file/';

const FALLBACK_PALETTE = [
  'bg-sky-500/15 text-sky-700',
  'bg-emerald-500/15 text-emerald-700',
  'bg-amber-500/15 text-amber-800',
  'bg-violet-500/15 text-violet-700',
  'bg-rose-500/15 text-rose-700',
  'bg-cyan-500/15 text-cyan-700',
] as const;

function isIsvLogoPath(value: string): boolean {
  return (
    value.startsWith(ISV_LOGO_UPLOADS_PREFIX) ||
    value.startsWith(ISV_LOGO_API_FILE_PREFIX)
  );
}

export function isSkillLogoImage(logo: string | undefined | null): boolean {
  if (!logo?.trim()) return false;
  const v = logo.trim().split('?')[0];
  return (
    v.startsWith(UPLOADS_PREFIX) ||
    v.startsWith(API_FILE_PREFIX) ||
    isIsvLogoPath(v) ||
    v.startsWith('http://') ||
    v.startsWith('https://') ||
    v.startsWith('data:image/')
  );
}

export function skillLogoImageSrc(logo: string): string {
  const trimmed = logo.trim();
  if (
    trimmed.startsWith('data:image/') ||
    trimmed.startsWith('http://') ||
    trimmed.startsWith('https://')
  ) {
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

/** 入库：上传路径统一到 /uploads/skills/…，可带 ?v=；也可引用 ISV Logo */
export function normalizeSkillLogoForSave(
  logo: string | undefined | null
): string {
  if (!logo?.trim()) return '';
  const trimmed = logo.trim();
  if (
    trimmed.startsWith('http://') ||
    trimmed.startsWith('https://') ||
    trimmed.startsWith('data:image/')
  ) {
    return trimmed;
  }
  const bare = trimmed.split('?')[0];
  if (isIsvLogoPath(bare)) {
    const pathOnly = bare.startsWith(ISV_LOGO_API_FILE_PREFIX)
      ? `${ISV_LOGO_UPLOADS_PREFIX}${bare.slice(ISV_LOGO_API_FILE_PREFIX.length)}`
      : bare;
    return `${pathOnly}?v=${Date.now()}`;
  }
  if (bare.startsWith(API_FILE_PREFIX)) {
    const filename = bare.slice(API_FILE_PREFIX.length);
    if (filename && !filename.includes('/')) {
      return `${UPLOADS_PREFIX}${filename}?v=${Date.now()}`;
    }
  }
  if (bare.startsWith(UPLOADS_PREFIX)) {
    const filename = bare.slice(UPLOADS_PREFIX.length);
    if (filename && !filename.includes('/')) {
      return `${UPLOADS_PREFIX}${filename}?v=${Date.now()}`;
    }
  }
  return trimmed;
}

export function skillLogoFallbackTone(seed: string): string {
  let h = 0;
  for (let i = 0; i < seed.length; i++) {
    h = (h * 31 + seed.charCodeAt(i)) >>> 0;
  }
  return FALLBACK_PALETTE[h % FALLBACK_PALETTE.length]!;
}

export function skillLogoInitial(displayName: string, id?: string): string {
  const name = displayName.trim() || id?.trim() || '?';
  return name.slice(0, 1).toUpperCase();
}
