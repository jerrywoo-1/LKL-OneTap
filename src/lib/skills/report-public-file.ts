/**
 * 服务端：校验 HTML 报告文件是否真实落盘。
 * 勿被 client 组件引用。
 */
import { existsSync } from 'fs';
import path from 'path';
import {
  isValidReportPublicUrl,
  normalizeUploadPath,
} from '@/lib/skills/report-public-url';

export function reportPublicFileExists(raw: string | null | undefined): boolean {
  const p = normalizeUploadPath(String(raw || ''));
  if (!isValidReportPublicUrl(p)) return false;
  const abs = path.join(process.cwd(), 'public', p.replace(/^\//, ''));
  try {
    return existsSync(abs);
  } catch {
    return false;
  }
}
