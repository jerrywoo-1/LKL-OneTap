import { NextRequest, NextResponse } from 'next/server';
import { readFile } from 'fs/promises';
import path from 'path';
import {
  CONNECTOR_LOGO_MIME,
  CONNECTOR_LOGO_UPLOAD_DIR,
  parseConnectorLogoFilename,
} from '@/lib/connectors/logo-storage';

export const runtime = 'nodejs';

export async function GET(
  _request: NextRequest,
  context: { params: Promise<{ filename: string }> }
) {
  const { filename: raw } = await context.params;
  const filename = decodeURIComponent(raw || '');
  const parsed = parseConnectorLogoFilename(filename);
  if (!parsed) {
    return NextResponse.json({ success: false, message: '无效文件' }, { status: 400 });
  }
  try {
    const buffer = await readFile(
      path.join(CONNECTOR_LOGO_UPLOAD_DIR, `${parsed.connectorId}.${parsed.ext}`)
    );
    return new NextResponse(buffer, {
      headers: {
        'Content-Type': CONNECTOR_LOGO_MIME[parsed.ext],
        'Cache-Control': 'public, max-age=86400',
      },
    });
  } catch {
    return NextResponse.json({ success: false, message: '文件不存在' }, { status: 404 });
  }
}
