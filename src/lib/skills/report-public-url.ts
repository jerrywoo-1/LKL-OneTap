/**
 * HTML 报告产物 URL 校验：只认 /uploads/reports/{timestamp}_*.html。
 * 模型常把 xlsx 改写成 /uploads/recon/xxx_report.html 或
 * /uploads/reports/交易流水_xxx_report.html，必须拒绝。
 *
 * 本文件前后端共用，勿引入 Node fs。
 */
import { withAppBasePath, stripAppBasePath } from '@/lib/app-base-path';

export function normalizeUploadPath(raw: string): string {
  const trimmed = String(raw || '').trim();
  if (!trimmed) return '';
  if (/^https?:\/\//i.test(trimmed)) {
    try {
      const u = new URL(trimmed);
      return stripAppBasePath(u.pathname) || u.pathname;
    } catch {
      return '';
    }
  }
  const p = trimmed.startsWith('/') ? trimmed : `/${trimmed}`;
  return stripAppBasePath(p) || p;
}

/**
 * 是否为合法报告公共路径（不含挂载前缀）。
 * 真实生成器写入 `{Date.now()}_{base}.html`，须带 ≥10 位时间戳前缀。
 */
export function isValidReportPublicUrl(raw: string | null | undefined): boolean {
  const p = normalizeUploadPath(String(raw || ''));
  if (!p) return false;
  if (!p.startsWith('/uploads/reports/')) return false;
  const name = p.slice('/uploads/reports/'.length);
  if (!name || name.includes('..') || name.includes('/')) return false;
  // 拒绝交易流水_xxx_report.html 这类无时间戳伪造名
  return /^\d{10,}_.+\.html?$/i.test(name);
}

/** iframe / 新标签用的带 basePath 地址 */
export function reportPublicAssetUrl(raw: string): string {
  const p = normalizeUploadPath(raw);
  if (!isValidReportPublicUrl(p)) return '';
  return withAppBasePath(p);
}
