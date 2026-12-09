import { NextRequest, NextResponse } from 'next/server';
import { mkdir, readdir, unlink, writeFile } from 'fs/promises';
import path from 'path';
import { requireAdmin, handleAuthError } from '@/lib/auth-middleware';
import { publicErrorMessage } from '@/lib/api-error-response';
import {
  getModelProvider,
  saveModelProvider,
} from '@/lib/ai-model-provider-store';
import { normalizeModelLogoForSave } from '@/lib/model-logo';
import {
  MODEL_LOGO_UPLOAD_DIR,
  type ModelLogoExt,
} from '@/lib/model-logo-storage';

const MAX_BYTES = 512 * 1024;

function isPngBuffer(buf: Buffer): boolean {
  return (
    buf.length >= 8 &&
    buf[0] === 0x89 &&
    buf[1] === 0x50 &&
    buf[2] === 0x4e &&
    buf[3] === 0x47
  );
}

function isJpegBuffer(buf: Buffer): boolean {
  return buf.length >= 3 && buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff;
}

function isWebpBuffer(buf: Buffer): boolean {
  return (
    buf.length >= 12 &&
    buf.toString('ascii', 0, 4) === 'RIFF' &&
    buf.toString('ascii', 8, 12) === 'WEBP'
  );
}

function assertSafeSvgContent(text: string): void {
  const sample = text.slice(0, 8000).toLowerCase();
  if (!sample.includes('<svg')) {
    throw new Error('不是有效的 SVG 文件');
  }
  if (
    /<script[\s>]/i.test(text) ||
    /javascript:/i.test(text) ||
    /\bon\w+\s*=/i.test(text) ||
    /<foreignobject/i.test(text)
  ) {
    throw new Error('SVG 包含不允许的内容');
  }
}

async function removeOldLogos(modelId: string, keepFilename?: string) {
  try {
    const names = await readdir(MODEL_LOGO_UPLOAD_DIR);
    await Promise.all(
      names
        .filter(
          (n) =>
            n.startsWith(`${modelId}.`) && (!keepFilename || n !== keepFilename)
        )
        .map((n) =>
          unlink(path.join(MODEL_LOGO_UPLOAD_DIR, n)).catch(() => undefined)
        )
    );
  } catch {
    /* dir may not exist yet */
  }
}

/** POST：上传会话模型 Logo（需模型已存在） */
export async function POST(request: NextRequest) {
  try {
    await requireAdmin();
  } catch (error) {
    return handleAuthError(error);
  }

  try {
    const form = await request.formData();
    const file = form.get('file');
    const modelId = String(form.get('model_id') ?? '').trim();

    if (!/^[a-zA-Z0-9_-]+$/.test(modelId)) {
      return NextResponse.json(
        { success: false, error: '无效的模型 ID' },
        { status: 400 }
      );
    }

    const existing = await getModelProvider(modelId);
    if (!existing) {
      return NextResponse.json(
        { success: false, error: '会话模型不存在，请先保存再上传 Logo' },
        { status: 404 }
      );
    }

    if (!(file instanceof File)) {
      return NextResponse.json(
        { success: false, error: '请选择图片文件' },
        { status: 400 }
      );
    }

    const buffer = Buffer.from(await file.arrayBuffer());
    if (buffer.length > MAX_BYTES) {
      return NextResponse.json(
        { success: false, error: 'Logo 文件不能超过 512KB' },
        { status: 400 }
      );
    }

    let ext: ModelLogoExt | null = null;
    if (isPngBuffer(buffer)) ext = 'png';
    else if (isJpegBuffer(buffer)) ext = 'jpg';
    else if (isWebpBuffer(buffer)) ext = 'webp';
    else {
      const text = buffer.toString('utf8');
      if (text.slice(0, 8000).toLowerCase().includes('<svg')) {
        assertSafeSvgContent(text);
        ext = 'svg';
      }
    }

    if (!ext) {
      return NextResponse.json(
        {
          success: false,
          error:
            '无法识别图片内容。请上传真实的 PNG、JPG、WebP 或 SVG，不要只改扩展名。',
        },
        { status: 400 }
      );
    }

    const filename = `${modelId}.${ext}`;
    await mkdir(MODEL_LOGO_UPLOAD_DIR, { recursive: true });
    await removeOldLogos(modelId, filename);
    await writeFile(path.join(MODEL_LOGO_UPLOAD_DIR, filename), buffer);

    const logoUrl = normalizeModelLogoForSave(`/uploads/models/${filename}`);
    const saved = await saveModelProvider({
      id: existing.id,
      name: existing.name,
      vendor: existing.vendor,
      logo_url: logoUrl,
    });

    return NextResponse.json({
      success: true,
      data: { logo_url: saved.logo_url },
    });
  } catch (error) {
    return NextResponse.json(
      { success: false, error: publicErrorMessage(error, 'Logo 上传失败') },
      { status: 500 }
    );
  }
}
