import { NextRequest, NextResponse } from 'next/server';
import { mkdir, readdir, unlink, writeFile } from 'fs/promises';
import path from 'path';
import { handleAuthError, requireAdmin } from '@/lib/auth-middleware';
import { publicErrorMessage } from '@/lib/api-error-response';
import {
  getConnectorCatalog,
  updateConnectorCatalog,
} from '@/lib/connectors/catalog-store';
import { normalizeConnectorLogoForSave } from '@/lib/connectors/logo';
import {
  CONNECTOR_LOGO_UPLOAD_DIR,
  type ConnectorLogoExt,
} from '@/lib/connectors/logo-storage';
import { isConnectorId } from '@/lib/connectors/types';

export const runtime = 'nodejs';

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

async function removeOldLogos(connectorId: string, keepFilename?: string) {
  try {
    const names = await readdir(CONNECTOR_LOGO_UPLOAD_DIR);
    await Promise.all(
      names
        .filter(
          (name) =>
            name.startsWith(`${connectorId}.`) &&
            (!keepFilename || name !== keepFilename)
        )
        .map((name) =>
          unlink(path.join(CONNECTOR_LOGO_UPLOAD_DIR, name)).catch(() => undefined)
        )
    );
  } catch {
    /* dir may not exist yet */
  }
}

export async function POST(
  request: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  try {
    await requireAdmin();
  } catch (error) {
    return handleAuthError(error);
  }

  try {
    const { id } = await context.params;
    if (!isConnectorId(id)) {
      return NextResponse.json({ success: false, message: '未知连接器' }, { status: 404 });
    }
    const exists = await getConnectorCatalog(id);
    if (!exists) {
      return NextResponse.json({ success: false, message: '未知连接器' }, { status: 404 });
    }

    const form = await request.formData();
    const file = form.get('file');
    if (!(file instanceof File)) {
      return NextResponse.json({ success: false, message: '请选择图片文件' }, { status: 400 });
    }

    const buffer = Buffer.from(await file.arrayBuffer());
    if (buffer.length > MAX_BYTES) {
      return NextResponse.json(
        { success: false, message: 'Logo 不能超过 512KB' },
        { status: 400 }
      );
    }

    let ext: ConnectorLogoExt | null = null;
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
          message: '请上传真实的 PNG、JPG、WebP 或 SVG',
        },
        { status: 400 }
      );
    }

    const filename = `${id}.${ext}`;
    await mkdir(CONNECTOR_LOGO_UPLOAD_DIR, { recursive: true });
    await removeOldLogos(id, filename);
    await writeFile(path.join(CONNECTOR_LOGO_UPLOAD_DIR, filename), buffer);

    const logoUrl = normalizeConnectorLogoForSave(`/uploads/connectors/${filename}`);
    const data = await updateConnectorCatalog(id, { logoUrl });
    return NextResponse.json({
      success: true,
      data,
      message: '已上传 Logo',
    });
  } catch (error) {
    console.error('[admin/connectors/logo POST]', error);
    return NextResponse.json(
      { success: false, message: publicErrorMessage(error, 'Logo 上传失败') },
      { status: 500 }
    );
  }
}

export async function DELETE(
  _request: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  try {
    await requireAdmin();
  } catch (error) {
    return handleAuthError(error);
  }
  try {
    const { id } = await context.params;
    if (!isConnectorId(id)) {
      return NextResponse.json({ success: false, message: '未知连接器' }, { status: 404 });
    }
    await removeOldLogos(id);
    const data = await updateConnectorCatalog(id, { logoUrl: null });
    return NextResponse.json({ success: true, data, message: '已清除 Logo' });
  } catch (error) {
    console.error('[admin/connectors/logo DELETE]', error);
    return NextResponse.json(
      { success: false, message: publicErrorMessage(error, '清除失败') },
      { status: 400 }
    );
  }
}
