const ID_ALPHABET = '0123456789abcdefghijklmnopqrstuvwxyz';

/** 正式用户 ID：8 位小写字母 + 数字 */
export const USER_ID_LENGTH = 8;

export const USER_ID_REGEX = /^[0-9a-z]{8}$/;

/** 访客 ID：16 位小写字母 + 数字（Cookie 凭证，需更高熵） */
export const VISITOR_ID_LENGTH = 16;

export const VISITOR_ID_REGEX = /^[0-9a-z]{16}$/;

/** Edge / Node 通用（middleware 中不可用 Node crypto） */
export function generateRandomAlphanumericId(length: number): string {
  const bytes = new Uint8Array(length);
  globalThis.crypto.getRandomValues(bytes);
  let id = '';
  for (let i = 0; i < length; i++) {
    id += ID_ALPHABET[bytes[i]! % ID_ALPHABET.length];
  }
  return id;
}

export function isRegisteredUserId(id: string): boolean {
  return USER_ID_REGEX.test(id);
}

export function isShortVisitorId(id: string): boolean {
  return VISITOR_ID_REGEX.test(id);
}

/** 列表展示：历史 UUID 访客截断，其余完整显示 */
export function formatUserIdForDisplay(id: string, role?: string): string {
  if (role === 'visitor' && id.length > VISITOR_ID_LENGTH) {
    return `${id.slice(0, VISITOR_ID_LENGTH)}…`;
  }
  return id;
}

export function generateUserId(): string {
  return generateRandomAlphanumericId(USER_ID_LENGTH);
}

export async function generateUniqueUserId(
  exists: (id: string) => Promise<boolean>,
  maxAttempts = 10
): Promise<string> {
  for (let attempt = 0; attempt < maxAttempts; attempt++) {
    const id = generateUserId();
    if (!(await exists(id))) {
      return id;
    }
  }
  throw new Error('无法生成唯一用户 ID');
}
