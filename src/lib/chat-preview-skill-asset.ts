/**
 * Skill 包内 HTML 等资源 → 会话右侧预览
 */
import type { ChatPreviewItem } from '@/lib/chat-preview-types';
import { withAppBasePath } from '@/lib/app-base-path';
import { normalizePackageInnerPath } from '@/lib/skills/skill-package-path';

const HTML_EXT = /\.(html?)$/i;

export function isSkillPackagePreviewPath(innerPath: string): boolean {
  const normalized = normalizePackageInnerPath(innerPath.split('?')[0] || '');
  if (!normalized) return false;
  const base = normalized.split('/').pop() || normalized;
  return HTML_EXT.test(base);
}

/** 对客 iframe 地址（须登录；path 不含 query，extraQuery 追加到 URL search） */
export function buildSkillPackageAssetUrl(
  skillId: string,
  innerPath: string,
  extraQuery?: Record<string, string>
): string {
  const raw = innerPath.trim();
  const qIdx = raw.indexOf('?');
  const pathOnly = qIdx >= 0 ? raw.slice(0, qIdx) : raw;
  const normalized = normalizePackageInnerPath(pathOnly);
  if (!normalized) return '';

  const params = new URLSearchParams();
  params.set('path', normalized);
  if (qIdx >= 0) {
    const embedded = new URLSearchParams(raw.slice(qIdx + 1));
    embedded.forEach((v, k) => params.set(k, v));
  }
  if (extraQuery) {
    for (const [k, v] of Object.entries(extraQuery)) {
      if (v) params.set(k, v);
    }
  }
  return withAppBasePath(
    `/api/skills/${encodeURIComponent(skillId)}/package/asset?${params.toString()}`
  );
}

export function parseSkillPackageHref(href: string): {
  innerPath: string;
} | null {
  const trimmed = href.trim();
  if (trimmed.startsWith('skill://')) {
    const rest = trimmed.slice('skill://'.length).trim();
    if (!rest || rest.includes('..')) return null;
    return { innerPath: rest };
  }
  return null;
}

export function resolveSkillPackagePreview(
  skillId: string,
  href: string
): ChatPreviewItem | null {
  if (!skillId?.trim()) return null;

  let innerPath = '';
  const skillProto = parseSkillPackageHref(href);
  if (skillProto) {
    innerPath = skillProto.innerPath;
  } else {
    try {
      const url = href.startsWith('/')
        ? new URL(href, 'http://local')
        : new URL(href);
      const match = url.pathname.match(
        /^\/api\/skills\/([^/]+)\/package\/asset\/?$/
      );
      if (!match) return null;
      if (decodeURIComponent(match[1]) !== skillId) return null;
      innerPath = url.searchParams.get('path') || '';
      const extra = new URLSearchParams(url.search);
      extra.delete('path');
      const extraStr = extra.toString();
      if (extraStr) {
        innerPath = `${innerPath}?${extraStr}`;
      }
    } catch {
      return null;
    }
  }

  if (!isSkillPackagePreviewPath(innerPath)) return null;
  const assetUrl = buildSkillPackageAssetUrl(skillId, innerPath);
  if (!assetUrl) return null;

  const fileLabel =
    normalizePackageInnerPath(innerPath.split('?')[0] || '')?.split('/').pop() ||
    'Skill 体验页';

  return {
    id: `skill-pkg-${skillId}-${innerPath.split('?')[0]}`,
    type: 'skill-package',
    title: fileLabel,
    url: assetUrl,
    skillId,
    packagePath: innerPath.split('?')[0],
  };
}

/** 将消息内 `*.html` 反引号内容 link 化（href=skill://） */
export function linkifySkillPackageFilenames(
  html: string,
  enabled: boolean
): string {
  if (!enabled) return html;
  return html.replace(
    /<code class="[^"]*">([^<]+\.(?:html|htm)(?:\?[^<]*)?)<\/code>/gi,
    (_m, filename: string) => {
      const safe = String(filename).trim();
      if (!isSkillPackagePreviewPath(safe)) return _m;
      return anchorSkillHtml(safe, safe);
    }
  );
}

function anchorSkillHtml(filename: string, label: string): string {
  const href = `skill://${filename.replace(/"/g, '')}`;
  const visible = label
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');
  const cls =
    'text-primary underline underline-offset-2 break-all hover:decoration-2 cursor-pointer';
  return `<a href="${href}" class="${cls}">${visible}</a>`;
}
