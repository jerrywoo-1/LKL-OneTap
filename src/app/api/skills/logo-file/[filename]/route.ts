import { NextRequest, NextResponse } from 'next/server';
import { readFile } from 'fs/promises';
import path from 'path';
import { SKILL_LOGO_UPLOAD_DIR } from '@/lib/skill-logo-storage';

type Ctx = { params: Promise<{ filename: string }> };

const CONTENT_TYPE: Record<string, string> = {
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.svg': 'image/svg+xml',
};

/** GET /api/skills/logo-file/:filename — 读取上传的 Skill Logo */
export async function GET(_request: NextRequest, context: Ctx) {
  const { filename } = await context.params;
  const name = String(filename || '').trim();
  if (!name || name.includes('/') || name.includes('..') || name.includes('\\')) {
    return new NextResponse('Not Found', { status: 404 });
  }
  const ext = path.extname(name).toLowerCase();
  const type = CONTENT_TYPE[ext];
  if (!type) {
    return new NextResponse('Not Found', { status: 404 });
  }
  try {
    const buf = await readFile(path.join(SKILL_LOGO_UPLOAD_DIR, name));
    return new NextResponse(buf, {
      headers: {
        'Content-Type': type,
        'Cache-Control': 'public, max-age=86400',
      },
    });
  } catch {
    return new NextResponse('Not Found', { status: 404 });
  }
}
