/**
 * 密码安全工具
 * 使用 bcrypt 进行密码哈希和验证
 */

import bcrypt from 'bcryptjs';

const SALT_ROUNDS = 12;
const BCRYPT_HASH_PATTERN = /^\$2[aby]?\$\d{2}\$.{53}$/;

/** 安全部门要求：至少 12 位，含大小写、数字、特殊字符 */
export const PASSWORD_MIN_LENGTH = 12;
export const PASSWORD_MAX_LENGTH = 128;

export function isPasswordHashed(password: string): boolean {
  return BCRYPT_HASH_PATTERN.test(password);
}

export async function hashPassword(password: string): Promise<string> {
  const salt = await bcrypt.genSalt(SALT_ROUNDS);
  return bcrypt.hash(password, salt);
}

export async function verifyPassword(
  password: string,
  hashedPassword: string
): Promise<boolean> {
  return bcrypt.compare(password, hashedPassword);
}

const WEAK_PASSWORDS = new Set([
  'password',
  '123456',
  '12345678',
  'qwerty',
  'abc123',
  'admin',
  'admin123',
  'root',
  'root123',
  'test',
  'test123',
  'password123',
  '111111',
  '000000',
  '1234567890',
  'admin@lakala',
  'lakala123',
]);

/**
 * 验证密码强度（强密码策略）
 */
export function validatePasswordStrength(password: string): {
  valid: boolean;
  message: string;
} {
  if (password.length < PASSWORD_MIN_LENGTH) {
    return {
      valid: false,
      message: `密码长度至少为 ${PASSWORD_MIN_LENGTH} 位`,
    };
  }

  if (password.length > PASSWORD_MAX_LENGTH) {
    return { valid: false, message: `密码长度不能超过 ${PASSWORD_MAX_LENGTH} 位` };
  }

  if (!/[a-z]/.test(password)) {
    return { valid: false, message: '密码须包含小写字母' };
  }
  if (!/[A-Z]/.test(password)) {
    return { valid: false, message: '密码须包含大写字母' };
  }
  if (!/[0-9]/.test(password)) {
    return { valid: false, message: '密码须包含数字' };
  }
  if (!/[^A-Za-z0-9]/.test(password)) {
    return { valid: false, message: '密码须包含特殊字符（如 !@#$%^&*）' };
  }

  if (WEAK_PASSWORDS.has(password.toLowerCase())) {
    return { valid: false, message: '密码过于简单，请使用更强的密码' };
  }

  return { valid: true, message: '密码强度符合要求' };
}

/**
 * 生成安全的随机密码（满足强密码策略）
 */
export function generateSecurePassword(length: number = 16): string {
  const upper = 'ABCDEFGHJKLMNPQRSTUVWXYZ';
  const lower = 'abcdefghjkmnpqrstuvwxyz';
  const digits = '23456789';
  const special = '!@#$%^&*';
  const all = upper + lower + digits + special;
  const len = Math.max(length, PASSWORD_MIN_LENGTH);

  const pick = (chars: string) => chars[Math.floor(Math.random() * chars.length)]!;
  const chars: string[] = [pick(upper), pick(lower), pick(digits), pick(special)];
  const array = new Uint32Array(len - chars.length);
  crypto.getRandomValues(array);
  for (let i = 0; i < array.length; i++) {
    chars.push(all[array[i]! % all.length]!);
  }
  for (let i = chars.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [chars[i], chars[j]] = [chars[j]!, chars[i]!];
  }
  return chars.join('');
}
