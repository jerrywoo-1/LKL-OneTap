/**
 * 会话 Skill 上下文持久化：保留交付摘要，去掉 STS 等密钥。
 */
import type { ChatPreviewItem } from '@/lib/chat-preview-types';
import type { SkillContext } from '@/lib/skills/types';

const SECRET_KEY_RE =
  /^(securityToken|accessKeyId|accessKeySecret|accessKey|secret|password|token|private)/i;

const DROP_ROOT_KEYS = new Set([
  'securityToken',
  'accessKeyId',
  'accessKeySecret',
  'expiration',
  'fileLocalPath',
  'filePreview',
]);

/** 用户点「打开上次交付」时的静默指令 */
export const OPEN_LAST_DELIVERY_ACTION = '打开上次交付';

export function sanitizeSkillContextForPersist(
  ctx: SkillContext | Record<string, unknown> | null | undefined
): Record<string, unknown> | null {
  if (!ctx || typeof ctx !== 'object') return null;
  const src = ctx as Record<string, unknown>;
  const out: Record<string, unknown> = {};

  for (const [k, v] of Object.entries(src)) {
    if (DROP_ROOT_KEYS.has(k) || SECRET_KEY_RE.test(k)) continue;
    if (k === 'pending' || k === 'job') {
      // 待确认/进行中任务需要恢复；参数里若有密钥再剥一层
      out[k] = scrubDeep(v);
      continue;
    }
    if (k === 'agentMemory' && v && typeof v === 'object') {
      const mem = v as { slots?: Record<string, unknown>; recentTools?: unknown };
      const slots: Record<string, string> = {};
      if (mem.slots && typeof mem.slots === 'object') {
        for (const [sk, sv] of Object.entries(mem.slots)) {
          if (SECRET_KEY_RE.test(sk) || DROP_ROOT_KEYS.has(sk)) continue;
          if (sv == null || sv === '') continue;
          slots[sk] = String(sv).slice(0, 2000);
        }
      }
      out.agentMemory = {
        slots,
        recentTools: Array.isArray(mem.recentTools)
          ? mem.recentTools.slice(-12)
          : [],
      };
      continue;
    }
    if (k === 'artifacts' && Array.isArray(v)) {
      out.artifacts = scrubDeep(v);
      continue;
    }
    if (typeof v === 'string') {
      out[k] = v.slice(0, 24_000);
      continue;
    }
    if (typeof v === 'number' || typeof v === 'boolean') {
      out[k] = v;
      continue;
    }
    if (v && typeof v === 'object') {
      out[k] = scrubDeep(v);
    }
  }

  return Object.keys(out).length ? out : null;
}

function scrubDeep(value: unknown): unknown {
  if (value == null) return value;
  if (Array.isArray(value)) return value.map(scrubDeep);
  if (typeof value !== 'object') return value;
  const o = value as Record<string, unknown>;
  const next: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(o)) {
    if (SECRET_KEY_RE.test(k) || DROP_ROOT_KEYS.has(k)) continue;
    next[k] = scrubDeep(v);
  }
  return next;
}

export function getDeliveryFilePublicUrl(
  ctx: SkillContext | Record<string, unknown> | null | undefined
): string | null {
  if (!ctx || typeof ctx !== 'object') return null;
  const bag = ctx as Record<string, unknown>;
  const top = typeof bag.filePublicUrl === 'string' ? bag.filePublicUrl.trim() : '';
  if (top.startsWith('/uploads/')) return top;
  const mem = bag.agentMemory as { slots?: Record<string, string> } | undefined;
  const fromMem =
    typeof mem?.slots?.filePublicUrl === 'string'
      ? mem.slots.filePublicUrl.trim()
      : '';
  if (fromMem.startsWith('/uploads/')) return fromMem;
  return null;
}

export function buildDeliveryPreviewFromContext(
  ctx: SkillContext | Record<string, unknown> | null | undefined
): ChatPreviewItem | null {
  const url = getDeliveryFilePublicUrl(ctx);
  if (!url) return null;
  const bag = (ctx || {}) as Record<string, unknown>;
  const mem = bag.agentMemory as { slots?: Record<string, string> } | undefined;
  const title =
    (typeof bag.fileName === 'string' && bag.fileName.trim()) ||
    mem?.slots?.fileName?.trim() ||
    '对账文件预览';
  return {
    id: `skill-delivery-${url}`,
    type: 'spreadsheet',
    title,
    url,
  };
}

/** HEAD 探测本地上传文件是否仍在（失败则不自动打开） */
export async function deliveryFileStillAvailable(url: string): Promise<boolean> {
  if (!url.startsWith('/uploads/')) return false;
  try {
    const res = await fetch(url, { method: 'HEAD', credentials: 'include' });
    if (res.ok) return true;
    // 部分静态服务不支持 HEAD
    if (res.status === 405 || res.status === 501) {
      const getRes = await fetch(url, {
        method: 'GET',
        credentials: 'include',
        headers: { Range: 'bytes=0-0' },
      });
      return getRes.ok || getRes.status === 206;
    }
    return false;
  } catch {
    return false;
  }
}
