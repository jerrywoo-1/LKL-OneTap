/**
 * 会话内可预览链接 → 小卡片元数据
 */
import { resolveChatPreview } from '@/lib/chat-preview-resolve';
import {
  isSkillPackagePreviewPath,
  resolveSkillPackagePreview,
} from '@/lib/chat-preview-skill-asset';
import type { ChatPreviewItem, ChatPreviewType } from '@/lib/chat-preview-types';

export type ChatPreviewCardVariant =
  | ChatPreviewType
  | 'external';

export type ChatPreviewCardModel = {
  id: string;
  title: string;
  subtitle: string;
  href: string;
  variant: ChatPreviewCardVariant;
  /** 可在右侧预览时带上；否则点击新开标签 */
  previewItem?: ChatPreviewItem;
};

export function subtitleForPreviewVariant(variant: ChatPreviewCardVariant): string {
  switch (variant) {
    case 'skill-package':
      return 'Skill 体验页 · 点击预览';
    case 'lakala-doc':
      return '拉卡拉文档 · 点击预览';
    case 'pdf':
      return 'PDF · 点击预览';
    case 'markdown':
    case 'markdown-inline':
      return 'Markdown · 点击预览';
    case 'link':
      return '页面 · 点击预览';
    case 'spreadsheet':
      return '对账表格 · 点击预览';
    case 'unsupported':
      return '文件 · 点击打开';
    case 'external':
      return '外部链接 · 新窗口打开';
    default:
      return '点击打开';
  }
}

function hostLabel(url: string): string {
  try {
    return new URL(url).hostname.replace(/^www\./, '');
  } catch {
    return url;
  }
}

/**
 * 外链卡片标题：有意义的文件名用路径末段，否则用域名。
 * （收银台 counter_url 路径常以 0000 等短码结尾，不宜当标题）
 */
function externalLinkTitle(href: string): string {
  try {
    const u = new URL(href);
    const last = decodeURIComponent(
      u.pathname.split('/').filter(Boolean).pop() || ''
    );
    if (last && /\.(html?|pdf|md|markdown|docx?|xlsx?|zip)$/i.test(last)) {
      return last;
    }
    // 过短 / 纯数字码段：用域名
    if (!last || last.length <= 6 || /^\d+$/.test(last)) {
      return u.hostname.replace(/^www\./, '');
    }
    return last;
  } catch {
    return href;
  }
}

/** 统一解析：Skill 包 / 站内预览 / 外部网址 */
export function resolvePreviewCard(
  rawHref: string,
  options: {
    origin: string;
    skillId?: string | null;
    label?: string;
  }
): ChatPreviewCardModel | null {
  const href = rawHref.trim();
  if (!href) return null;

  const skillId = options.skillId?.trim() || '';
  if (skillId && (href.startsWith('skill://') || href.includes('/package/asset'))) {
    const item = resolveSkillPackagePreview(skillId, href);
    if (item) {
      return {
        id: item.id,
        title: options.label?.trim() || item.title,
        subtitle: subtitleForPreviewVariant('skill-package'),
        href: item.url || href,
        variant: 'skill-package',
        previewItem: item,
      };
    }
  }

  if (href.startsWith('skill://') && skillId) {
    const path = href.slice('skill://'.length);
    if (isSkillPackagePreviewPath(path)) {
      const item = resolveSkillPackagePreview(skillId, href);
      if (item) {
        return {
          id: item.id,
          title: options.label?.trim() || item.title,
          subtitle: subtitleForPreviewVariant('skill-package'),
          href: item.url,
          variant: 'skill-package',
          previewItem: item,
        };
      }
    }
  }

  if (/^https?:\/\//i.test(href) || href.startsWith('/')) {
    const item = resolveChatPreview(href, options.origin);
    if (item) {
      const rawLabel = options.label?.trim() || '';
      const genericLabel =
        !rawLabel ||
        /^(下载文件|预览文件|打开预览|文件|下载)$/i.test(rawLabel);
      return {
        id: item.id,
        title: genericLabel ? item.title : rawLabel,
        subtitle: subtitleForPreviewVariant(item.type),
        href: item.url || href,
        variant: item.type,
        previewItem: item,
      };
    }

    if (/^https?:\/\//i.test(href)) {
      const title = options.label?.trim() || externalLinkTitle(href);
      return {
        id: `ext-${href}`,
        title,
        subtitle: `${hostLabel(href)} · 新窗口打开`,
        href,
        variant: 'external',
      };
    }
  }

  return null;
}

/** 包内 `flow_lab.html` 反引号 → 卡片 */
export function resolveSkillFilenameCard(
  filename: string,
  skillId: string | null | undefined
): ChatPreviewCardModel | null {
  const id = skillId?.trim();
  if (!id || !isSkillPackagePreviewPath(filename)) return null;
  return resolvePreviewCard(`skill://${filename.trim()}`, {
    origin: typeof window !== 'undefined' ? window.location.origin : 'http://local',
    skillId: id,
    label: filename.trim().split('?')[0]?.split('/').pop() || filename.trim(),
  });
}
