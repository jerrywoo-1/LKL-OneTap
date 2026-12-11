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
import {
  LOGO_UPLOAD_MAX_BYTES,
  normalizeLogoUpload,
} from '@/lib/logo-image-process';
import { isConnectorId } from '@/lib/connectors/types';

export const runtime = 'nodejs';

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

    if (file.size > LOGO_UPLOAD_MAX_BYTES) {
      return NextResponse.json(
        { success: false, message: 'Logo 不能超过 5MB' },
        { status: 400 }
      );
    }

    const raw = Buffer.from(await file.arrayBuffer());
    const normalized = await normalizeLogoUpload(raw);
    const ext = normalized.ext as ConnectorLogoExt;
    const filename = `${id}.${ext}`;
    await mkdir(CONNECTOR_LOGO_UPLOAD_DIR, { recursive: true });
    await removeOldLogos(id, filename);
    await writeFile(
      path.join(CONNECTOR_LOGO_UPLOAD_DIR, filename),
      normalized.buffer
    );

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
