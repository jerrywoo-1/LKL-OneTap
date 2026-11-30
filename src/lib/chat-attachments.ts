/** 智能助手对话附件（图片 + 常见文档），客户端与 API 共用 */

export type ChatAttachmentKind = 'image' | 'file';

export interface ChatAttachment {
  kind: ChatAttachmentKind;
  name: string;
  mime: string;
  /** Base64 Data URL */
  dataUrl: string;
}

export const MAX_CHAT_ATTACHMENT_BYTES = 10 * 1024 * 1024;
export const MAX_CHAT_IMAGE_BYTES = 5 * 1024 * 1024;
export const MAX_CHAT_ATTACHMENTS = 5;
/** @deprecated 兼容旧引用 */
export const MAX_CHAT_IMAGES = MAX_CHAT_ATTACHMENTS;

const IMAGE_MIME_RE = /^image\/(png|jpe?g|webp|gif|bmp)$/i;

const ALLOWED_EXT = new Set([
  'png',
  'jpg',
  'jpeg',
  'webp',
  'gif',
  'bmp',
  'pdf',
  'txt',
  'md',
  'markdown',
  'csv',
  'tsv',
  'json',
  'xlsx',
  'docx',
]);

const ALLOWED_MIME = new Set([
  'image/png',
  'image/jpeg',
  'image/jpg',
  'image/webp',
  'image/gif',
  'image/bmp',
  'application/pdf',
  'text/plain',
  'text/markdown',
  'text/csv',
  'text/tab-separated-values',
  'application/json',
  'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  'application/octet-stream',
]);

function extOf(name: string): string {
  const m = String(name || '')
    .trim()
    .toLowerCase()
    .match(/\.([a-z0-9]+)$/);
  return m?.[1] || '';
}

export function isAllowedChatAttachmentFile(file: File): boolean {
  const ext = extOf(file.name);
  if (ext && ALLOWED_EXT.has(ext)) return true;
  const mime = String(file.type || '').toLowerCase();
  if (mime && ALLOWED_MIME.has(mime)) return true;
  if (mime.startsWith('image/')) return true;
  return false;
}

/** @deprecated 使用 isAllowedChatAttachmentFile */
export function isAllowedImageFile(file: File): boolean {
  return (
    file.type.startsWith('image/') ||
    ['png', 'jpg', 'jpeg', 'webp', 'gif', 'bmp'].includes(extOf(file.name))
  );
}

export function attachmentAcceptAttribute(): string {
  return [
    'image/png',
    'image/jpeg',
    'image/webp',
    'image/gif',
    'application/pdf',
    '.pdf',
    '.txt',
    '.md',
    '.csv',
    '.tsv',
    '.json',
    '.xlsx',
    '.docx',
  ].join(',');
}

export function readFileAsDataUrl(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result || ''));
    reader.onerror = () => reject(new Error('读取文件失败'));
    reader.readAsDataURL(file);
  });
}

function guessMime(file: File, dataUrl: string): string {
  if (file.type) return file.type;
  const m = dataUrl.match(/^data:([^;]+);/);
  if (m?.[1]) return m[1];
  const ext = extOf(file.name);
  const map: Record<string, string> = {
    png: 'image/png',
    jpg: 'image/jpeg',
    jpeg: 'image/jpeg',
    webp: 'image/webp',
    gif: 'image/gif',
    bmp: 'image/bmp',
    pdf: 'application/pdf',
    txt: 'text/plain',
    md: 'text/markdown',
    markdown: 'text/markdown',
    csv: 'text/csv',
    tsv: 'text/tab-separated-values',
    json: 'application/json',
    xlsx: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  };
  return map[ext] || 'application/octet-stream';
}

export async function fileToChatAttachment(file: File): Promise<ChatAttachment> {
  if (!isAllowedChatAttachmentFile(file)) {
    throw new Error(
      `不支持「${file.name}」。请上传图片、PDF、Word、Excel、CSV、TXT、Markdown 或 JSON`
    );
  }
  const isImage =
    file.type.startsWith('image/') ||
    ['png', 'jpg', 'jpeg', 'webp', 'gif', 'bmp'].includes(extOf(file.name));
  const limit = isImage ? MAX_CHAT_IMAGE_BYTES : MAX_CHAT_ATTACHMENT_BYTES;
  if (file.size > limit) {
    throw new Error(
      `「${file.name}」超过 ${Math.round(limit / (1024 * 1024))}MB 限制`
    );
  }
  const dataUrl = await readFileAsDataUrl(file);
  if (!dataUrl.startsWith('data:')) {
    throw new Error('文件读取失败');
  }
  const mime = guessMime(file, dataUrl);
  return {
    kind: isImage || IMAGE_MIME_RE.test(mime) ? 'image' : 'file',
    name: file.name || (isImage ? 'image.jpg' : 'file'),
    mime,
    dataUrl,
  };
}

function byteLengthFromDataUrl(dataUrl: string): number {
  const base64Part = dataUrl.split(',')[1] || '';
  if (!base64Part) return 0;
  return Math.ceil((base64Part.length * 3) / 4);
}

function normalizeAttachmentInput(raw: unknown): ChatAttachment | null {
  if (!raw || typeof raw !== 'object') return null;
  const o = raw as Record<string, unknown>;
  const dataUrl = typeof o.dataUrl === 'string' ? o.dataUrl : '';
  if (!dataUrl.startsWith('data:')) return null;
  const name = typeof o.name === 'string' && o.name.trim() ? o.name.trim() : 'file';
  const mimeFromUrl = dataUrl.slice(5, dataUrl.indexOf(';')) || '';
  const mime =
    typeof o.mime === 'string' && o.mime.trim()
      ? o.mime.trim()
      : mimeFromUrl || 'application/octet-stream';
  const kind: ChatAttachmentKind =
    o.kind === 'file'
      ? 'file'
      : o.kind === 'image' || dataUrl.startsWith('data:image/')
        ? 'image'
        : 'file';
  const limit =
    kind === 'image' ? MAX_CHAT_IMAGE_BYTES : MAX_CHAT_ATTACHMENT_BYTES;
  const bytes = byteLengthFromDataUrl(dataUrl);
  if (bytes > limit) {
    throw new Error(
      `「${name}」超过 ${Math.round(limit / (1024 * 1024))}MB 限制`
    );
  }
  if (kind === 'image' && !dataUrl.startsWith('data:image/')) {
    return null;
  }
  return { kind, name, mime, dataUrl };
}

/** 从请求体解析附件（兼容旧版 images 字符串数组） */
export function attachmentsFromRequestBody(body: {
  attachments?: unknown;
  images?: unknown;
}): ChatAttachment[] {
  const out: ChatAttachment[] = [];

  if (Array.isArray(body.attachments)) {
    for (const raw of body.attachments.slice(0, MAX_CHAT_ATTACHMENTS)) {
      const att = normalizeAttachmentInput(raw);
      if (att) out.push(att);
    }
  }

  if (Array.isArray(body.images)) {
    for (const raw of body.images) {
      if (typeof raw !== 'string' || !raw.startsWith('data:image/')) continue;
      if (out.length >= MAX_CHAT_ATTACHMENTS) break;
      out.push({
        kind: 'image',
        name: 'image',
        mime: raw.slice(5, raw.indexOf(';')) || 'image/jpeg',
        dataUrl: raw,
      });
    }
  }

  return out.slice(0, MAX_CHAT_ATTACHMENTS);
}

/** 写入 chat_messages.images JSON 列 */
export function serializeAttachmentsForDb(
  attachments: ChatAttachment[]
): string[] | null {
  if (!attachments.length) return null;
  return attachments.map((a) => JSON.stringify(a));
}

/** 从 DB / 本地缓存读取 */
export function parsePersistedAttachments(
  stored: string[] | null | undefined
): ChatAttachment[] {
  if (!stored?.length) return [];
  const out: ChatAttachment[] = [];
  for (const item of stored) {
    if (typeof item !== 'string') continue;
    if (item.startsWith('{')) {
      try {
        const parsed = normalizeAttachmentInput(JSON.parse(item));
        if (parsed) out.push(parsed);
        continue;
      } catch {
        /* fall through */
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
  return out.slice(0, MAX_CHAT_ATTACHMENTS);
}

export function imageDataUrlsFromAttachments(
  attachments: ChatAttachment[]
): string[] {
  return attachments
    .filter((a) => a.kind === 'image' || a.dataUrl.startsWith('data:image/'))
    .map((a) => a.dataUrl);
}
