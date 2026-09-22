/** 扣子开放平台：将图片上传为 file_id，供 Chat v3 object_string 使用 */

import type { ChatAttachment } from '@/lib/chat-attachments';
import { MAX_CHAT_IMAGE_BYTES, MAX_CHAT_IMAGES } from '@/lib/chat-attachments';

const DATA_URL_RE = /^data:image\/([^;]+);base64,(.+)$/;

function mimeToFilename(mime: string, index: number, name?: string): string {
  if (name && /\.(png|jpe?g|webp|gif)$/i.test(name)) return name;
  const sub = mime.toLowerCase();
  if (sub.includes('png')) return `image-${index}.png`;
  if (sub.includes('webp')) return `image-${index}.webp`;
  if (sub.includes('gif')) return `image-${index}.gif`;
  return `image-${index}.jpg`;
}

function extractFileId(payload: unknown): string | null {
  if (!payload || typeof payload !== 'object') return null;
  const obj = payload as Record<string, unknown>;
  const data = obj.data;
  if (data && typeof data === 'object') {
    const d = data as Record<string, unknown>;
    if (typeof d.id === 'string' && d.id) return d.id;
    if (typeof d.file_id === 'string' && d.file_id) return d.file_id;
  }
  if (typeof obj.id === 'string' && obj.id) return obj.id;
  if (typeof obj.file_id === 'string' && obj.file_id) return obj.file_id;
  return null;
}

async function uploadOneImage(
  dataUrl: string,
  name: string,
  accessToken: string,
  host: string,
  index: number
): Promise<string> {
  const match = dataUrl.match(DATA_URL_RE);
  if (!match) {
    throw new Error(`第 ${index} 张图片格式无效`);
  }
  const buffer = Buffer.from(match[2], 'base64');
  if (buffer.byteLength > MAX_CHAT_IMAGE_BYTES) {
    throw new Error(`第 ${index} 张图片超过 5MB 限制`);
  }
  const mime = `image/${match[1] || 'jpeg'}`;

  const form = new FormData();
  const blob = new Blob([new Uint8Array(buffer)], { type: mime });
  form.append('file', blob, mimeToFilename(match[1] || 'jpeg', index, name));

  const res = await fetch(`${host}/v1/files/upload`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${accessToken}` },
    body: form,
  });

  let json: Record<string, unknown> = {};
  try {
    json = (await res.json()) as Record<string, unknown>;
  } catch {
    // ignore
  }

  const code = json.code;
  if (!res.ok || (typeof code === 'number' && code !== 0)) {
    const msg =
      (typeof json.msg === 'string' && json.msg) ||
      (typeof json.message === 'string' && json.message) ||
      `图片上传失败（HTTP ${res.status}）`;
    throw new Error(msg);
  }

  const fileId = extractFileId(json);
  if (!fileId) {
    throw new Error('扣子未返回 file_id，请检查 Access Token 权限');
  }
  return fileId;
}

/**
 * 上传图片到扣子
 * @see https://www.coze.cn/open/docs/developer_guides/upload_files
 */
export async function uploadCozeImageAttachments(
  attachments: ChatAttachment[],
  accessToken: string,
  baseUrl = 'https://api.coze.cn'
): Promise<string[]> {
  const host = baseUrl.replace(/\/$/, '');
  const list = attachments.slice(0, MAX_CHAT_IMAGES);
  const fileIds: string[] = [];

  for (let i = 0; i < list.length; i++) {
    const att = list[i]!;
    fileIds.push(await uploadOneImage(att.dataUrl, att.name, accessToken, host, i + 1));
  }

  return fileIds;
}

/** @deprecated 使用 uploadCozeImageAttachments */
export async function uploadCozeAttachments(
  attachments: ChatAttachment[],
  accessToken: string,
  baseUrl?: string
): Promise<{ imageFileIds: string[]; fileFileIds: string[] }> {
  const imageFileIds = await uploadCozeImageAttachments(attachments, accessToken, baseUrl);
  return { imageFileIds, fileFileIds: [] };
}

export async function uploadCozeImageFiles(
  dataUrls: string[],
  accessToken: string,
  baseUrl = 'https://api.coze.cn'
): Promise<string[]> {
  const attachments: ChatAttachment[] = dataUrls.map((dataUrl, i) => ({
    kind: 'image' as const,
    name: `image-${i + 1}.jpg`,
    mime: dataUrl.slice(5, dataUrl.indexOf(';')) || 'image/jpeg',
    dataUrl,
  }));
  return uploadCozeImageAttachments(attachments, accessToken, baseUrl);
}
