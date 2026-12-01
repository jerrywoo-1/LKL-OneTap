/**
 * 对账表格路径纠偏（前后端共用，勿引入 Node fs）。
 * 模型常把 xlsx 改写成 /uploads/recon/xxx_report.html。
 */
import { stripAppBasePath } from '@/lib/app-base-path';

export function normalizeReconUploadPath(raw: string): string {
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

/** 是否像对账表格（xlsx/xls/csv/tsv），而非 html */
export function isReconSpreadsheetUrl(raw: string | null | undefined): boolean {
  const p = normalizeReconUploadPath(String(raw || ''));
  if (!p.startsWith('/uploads/recon/')) return false;
  const name = p.slice('/uploads/recon/'.length);
  if (!name || name.includes('..') || name.includes('/')) return false;
  return /\.(xlsx|xls|csv|tsv)$/i.test(name);
}

/**
 * 纠偏伪造的 recon/*_report.html → 对应 .xlsx。
 * 已是合法表格路径则原样返回；无法纠偏的 html 返回空串。
 */
export function recoverReconSpreadsheetUrl(
  raw: string | null | undefined
): string {
  const p = normalizeReconUploadPath(String(raw || ''));
  if (!p) return '';
  if (isReconSpreadsheetUrl(p)) return p;
  if (!p.startsWith('/uploads/recon/')) return p.startsWith('/uploads/') ? p : '';
  if (/_report\.html?$/i.test(p)) {
    return p.replace(/_report\.html?$/i, '.xlsx');
  }
  if (/\.html?$/i.test(p)) {
    return p.replace(/\.html?$/i, '.xlsx');
  }
  return p;
}

/** 纠偏文件名：xxx_report.html → xxx.xlsx */
export function recoverReconFileName(raw: string | null | undefined): string {
  const name = String(raw || '').trim();
  if (!name) return '';
  if (/_report\.html?$/i.test(name)) {
    return name.replace(/_report\.html?$/i, '.xlsx');
  }
  if (/\.html?$/i.test(name) && !/\.(xlsx|xls|csv|tsv)$/i.test(name)) {
    return name.replace(/\.html?$/i, '.xlsx');
  }
  return name;
}
