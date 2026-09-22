import { randomBytes } from 'crypto';

const API_ID_ALPHABET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789';
export const GENERATED_API_ID_LENGTH = 10;

/** 系统自动生成的 API ID：10 位大写字母+数字 */
export function generateApiId(length = GENERATED_API_ID_LENGTH): string {
  const bytes = randomBytes(length);
  let out = '';
  for (let i = 0; i < length; i++) {
    out += API_ID_ALPHABET[bytes[i]! % API_ID_ALPHABET.length];
  }
  return out;
}

export function isGeneratedApiIdFormat(id: string): boolean {
  return new RegExp(`^[A-Z0-9]{${GENERATED_API_ID_LENGTH}}$`).test(id);
}

/** 深链 / 去重用的路径规范化 */
export function normalizeApiPath(path: string): string {
  let p = String(path || '').trim();
  if (!p) return '';
  if (!p.startsWith('/')) p = `/${p}`;
  // 去掉末尾多余斜杠（根路径除外）
  if (p.length > 1) p = p.replace(/\/+$/, '');
  return p;
}
