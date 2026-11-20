/** Agent 头像：空则用默认 Bot；否则为 /uploads/agents/… 图片路径 */

import { withAppBasePath } from '@/lib/app-base-path';

const UPLOADS_PREFIX = '/uploads/agents/';
const API_FILE_PREFIX = '/api/ai-channel/avatar-file/';

export function isAgentAvatarImage(avatar: string | undefined | null): boolean {
  if (!avatar?.trim()) return false;
  const v = avatar.trim().split('?')[0];
  return (
    v.startsWith(UPLOADS_PREFIX) ||
    v.startsWith(API_FILE_PREFIX) ||
    v.startsWith('http://') ||
    v.startsWith('https://') ||
    v.startsWith('data:image/')
  );
}

export function agentAvatarImageSrc(avatar: string): string {
  const trimmed = avatar.trim();
  if (
    trimmed.startsWith('data:image/') ||
    trimmed.startsWith('http://') ||
    trimmed.startsWith('https://')
  ) {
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

/** 读库：原样保留合法路径（含已有 ?v=） */
export function readAgentAvatarUrl(raw: unknown): string {
  if (raw == null) return '';
  const trimmed = String(raw).trim();
  if (!trimmed || !isAgentAvatarImage(trimmed)) return '';
  return trimmed;
}

/** 入库：统一到 /uploads/agents/… 并带 ?v= 以便覆盖后刷新 */
export function normalizeAgentAvatarForSave(avatar: string | undefined | null): string {
  if (!avatar?.trim()) return '';
  const trimmed = avatar.trim();
  if (!isAgentAvatarImage(trimmed)) return '';
  const qIndex = trimmed.indexOf('?');
  const base = (qIndex >= 0 ? trimmed.slice(0, qIndex) : trimmed).trim();
  if (!base.startsWith(UPLOADS_PREFIX) && !base.startsWith(API_FILE_PREFIX)) {
    return '';
  }
  const pathOnly = base.startsWith(API_FILE_PREFIX)
    ? `${UPLOADS_PREFIX}${base.slice(API_FILE_PREFIX.length)}`
    : base;
  const vMatch = trimmed.match(/[?&]v=(\d+)/);
  const version = vMatch?.[1] ?? String(Date.now());
  return `${pathOnly}?v=${version}`;
}
