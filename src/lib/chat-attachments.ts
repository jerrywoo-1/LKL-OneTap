/** 智能助手对话图片附件，客户端与 API 共用 */

export interface ChatAttachment {
  kind: 'image';
  name: string;
  mime: string;
  /** Base64 Data URL，用于预览与上传扣子 */
  dataUrl: string;
}

export const MAX_CHAT_IMAGE_BYTES = 5 * 1024 * 1024;
export const MAX_CHAT_IMAGES = 3;

export function isAllowedImageFile(file: File): boolean {
  return file.type.startsWith('image/');
}

export function attachmentAcceptAttribute(): string {
  return 'image/*';
}

export function readFileAsDataUrl(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result || ''));
    reader.onerror = () => reject(new Error('读取图片失败'));
    reader.readAsDataURL(file);
  });
}

export async function fileToChatAttachment(file: File): Promise<ChatAttachment> {
  if (!isAllowedImageFile(file)) {
    throw new Error('仅支持图片文件');
  }
  if (file.size > MAX_CHAT_IMAGE_BYTES) {
    throw new Error(`「${file.name}」超过 5MB 限制`);
  }
  const dataUrl = await readFileAsDataUrl(file);
  if (!dataUrl.startsWith('data:image/')) {
    throw new Error('图片格式无效');
  }
  return {
    kind: 'image',
    name: file.name || 'image.jpg',
    mime: file.type || 'image/jpeg',
    dataUrl,
  };
}

/** 从请求体解析图片（兼容旧版 images 字符串数组） */
export function attachmentsFromRequestBody(body: {
  attachments?: unknown;
  images?: unknown;
}): ChatAttachment[] {
  const out: ChatAttachment[] = [];

  if (Array.isArray(body.attachments)) {
    for (const raw of body.attachments.slice(0, MAX_CHAT_IMAGES)) {
      const att = normalizeImageAttachmentInput(raw);
      if (att) out.push(att);
    }
  }

  if (Array.isArray(body.images)) {
    for (const raw of body.images) {
      if (typeof raw !== 'string' || !raw.startsWith('data:image/')) continue;
      if (out.length >= MAX_CHAT_IMAGES) break;
      out.push({
        kind: 'image',
        name: 'image',
        mime: raw.slice(5, raw.indexOf(';')) || 'image/jpeg',
        dataUrl: raw,
      });
    }
  }

  return out.slice(0, MAX_CHAT_IMAGES);
}

function normalizeImageAttachmentInput(raw: unknown): ChatAttachment | null {
  if (!raw || typeof raw !== 'object') return null;
  const o = raw as Record<string, unknown>;
  const dataUrl = typeof o.dataUrl === 'string' ? o.dataUrl : '';
  if (!dataUrl.startsWith('data:image/')) return null;
  const name = typeof o.name === 'string' ? o.name : 'image';
  const mime = typeof o.mime === 'string' ? o.mime : 'image/jpeg';
  const base64Part = dataUrl.split(',')[1];
  if (base64Part) {
    const bytes = Math.ceil((base64Part.length * 3) / 4);
    if (bytes > MAX_CHAT_IMAGE_BYTES) {
      throw new Error(`「${name}」超过 5MB 限制`);
    }
  }
  return { kind: 'image', name, mime, dataUrl };
}

/** 写入 chat_messages.images JSON 列 */
export function serializeAttachmentsForDb(attachments: ChatAttachment[]): string[] | null {
  if (!attachments.length) return null;
  return attachments.map((a) => JSON.stringify(a));
}

/** 从 DB / 本地缓存读取（忽略历史文档类附件） */
export function parsePersistedAttachments(stored: string[] | null | undefined): ChatAttachment[] {
  if (!stored?.length) return [];
  const out: ChatAttachment[] = [];
  for (const item of stored) {
    if (typeof item !== 'string') continue;
    if (item.startsWith('{')) {
      try {
        const parsed = JSON.parse(item) as ChatAttachment;
        if (parsed?.dataUrl?.startsWith('data:image/') && parsed.kind === 'image') {
          out.push(parsed);
          continue;
        }
      } catch {
        // fall through
      }
    }
    if (item.startsWith('data:image/')) {
      out.push({
        kind: 'image',
        name: 'image',
        mime: item.slice(5, item.indexOf(';')) || 'image/jpeg',
        dataUrl: item,
      });
    }
  }
  return out;
}

export function imageDataUrlsFromAttachments(attachments: ChatAttachment[]): string[] {
  return attachments.map((a) => a.dataUrl);
}
