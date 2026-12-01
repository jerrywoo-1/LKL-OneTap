/**
 * 解析聊天内链接是否可在右侧预览（同源 + md/pdf + 拉卡拉开放平台文档）
 */
import { extractOpenContentId } from '@/lib/lakala-open-doc-fetch';
import { stripAppBasePath, withAppBasePath } from '@/lib/app-base-path';
import type { ChatPreviewItem } from '@/lib/chat-preview-types';
import { isValidReportPublicUrl } from '@/lib/skills/report-public-url';

function stripTrailingPunct(url: string): string {
  let u = url;
  let trailing = '';
  while (u.length > 0 && /[.,;:!?)]+$/.test(u)) {
    trailing = u.slice(-1) + trailing;
    u = u.slice(0, -1);
  }
  return u;
}

function extOf(pathname: string): string {
  const base = pathname.split(/[?#]/)[0] || '';
  const dot = base.lastIndexOf('.');
  if (dot < 0) return '';
  return base.slice(dot + 1).toLowerCase();
}

/** 是否允许在 iframe / fetch 中预览（仅同源，防 SSRF） */
export function isSameOriginPreviewUrl(url: URL, origin: string): boolean {
  if (url.origin !== origin) return false;
  const path = url.pathname || '/';
  if (path.startsWith('/api/chat-preview')) return false;
  return true;
}

/** 拉卡拉开放平台文档（白名单域名） */
function resolveLakalaOpenDocPreview(url: URL): ChatPreviewItem | null {
  const host = url.hostname.toLowerCase();
  if (host !== 'o.lakala.com' && host !== 'open.lakala.com') return null;

  const canonical = url.toString();
  const openId = extractOpenContentId(canonical);
  if (openId) {
    return {
      id: `lakala-doc-${openId}`,
      type: 'lakala-doc',
      title: `拉卡拉文档 ${openId}`,
      url: `https://o.lakala.com/open/document/${openId}`,
      contentId: openId,
    };
  }

  return null;
}

export function resolveChatPreview(
  rawHref: string,
  origin: string
): ChatPreviewItem | null {
  const trimmed = stripTrailingPunct(rawHref.trim());
  if (!trimmed) return null;

  let url: URL;
  try {
    url = trimmed.startsWith('/')
      ? new URL(trimmed, origin)
      : new URL(trimmed);
  } catch {
    return null;
  }

  if (!/^https?:$/i.test(url.protocol)) return null;

  const lakalaDoc = resolveLakalaOpenDocPreview(url);
  if (lakalaDoc) return lakalaDoc;

  if (!isSameOriginPreviewUrl(url, origin)) return null;

  const ext = extOf(url.pathname);
  const id = `${url.pathname}${url.search}`;

  if (ext === 'pdf') {
    return {
      id,
      type: 'pdf',
      title: decodeURIComponent(url.pathname.split('/').pop() || 'PDF'),
      url: url.toString(),
    };
  }

  if (ext === 'md' || ext === 'markdown') {
    return {
      id,
      type: 'markdown',
      title: decodeURIComponent(url.pathname.split('/').pop() || 'Markdown'),
      url: url.toString(),
    };
  }

  // pathname 可能带 basePath（/ai-open-platform/uploads/...）
  let rawPathname = url.pathname;
  try {
    rawPathname = decodeURIComponent(url.pathname);
  } catch {
    rawPathname = url.pathname;
  }
  const pathname = stripAppBasePath(rawPathname) || rawPathname;
  const pathExt = extOf(pathname) || ext;

  // 站内页面：/ai、/api-docs 等（排除 uploads）
  if (
    !pathname.startsWith('/uploads/') &&
    (pathname.startsWith('/ai') ||
      pathname.startsWith('/api-docs') ||
      pathname.startsWith('/docs'))
  ) {
    return {
      id,
      type: 'link',
      title: pathname.split('/').filter(Boolean).pop() || '页面预览',
      url: url.toString(),
    };
  }

  // public 静态资源（无扩展名则不走预览）
  if (pathname.startsWith('/uploads/') && pathExt) {
    const fileTitle = decodeURIComponent(
      pathname.split('/').pop() ||
        (pathExt === 'xlsx' || pathExt === 'csv' || pathExt === 'tsv'
          ? '表格'
          : '文件')
    );
    if (pathExt === 'html' || pathExt === 'htm') {
      // 仅真实报告目录可预览；伪造的 recon/*_report.html 直接拒绝
      if (!isValidReportPublicUrl(pathname)) return null;
      return {
        id: pathname + url.search,
        type: 'link',
        title: fileTitle || 'HTML 报告',
        // public 文件挂在 basePath 下；iframe 用 /uploads/... 会落到站外 404
        url: withAppBasePath(pathname) + url.search,
      };
    }
    if (pathExt === 'xlsx' || pathExt === 'csv' || pathExt === 'tsv') {
      return {
        id: pathname + url.search,
        type: 'spreadsheet',
        title: fileTitle || '表格',
        url: pathname + url.search,
      };
    }
    if (pathExt === 'docx' || pathExt === 'doc' || pathExt === 'xls') {
      return {
        id: pathname + url.search,
        type: 'unsupported',
        title: fileTitle || '文件',
        url: pathname + url.search,
      };
    }
  }

  return null;
}

/** 将助手整条回复在右侧以 Markdown 预览 */
export function previewMarkdownDocument(params: {
  title: string;
  markdown: string;
}): ChatPreviewItem {
  return {
    id: `md-inline-${Date.now()}`,
    type: 'markdown-inline',
    title: params.title,
    url: '',
    markdown: params.markdown,
  };
}
