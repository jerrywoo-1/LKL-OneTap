/**
 * Skill 交互浮层：把用户选中的文件落到 public/uploads/skill-input。
 */
import { randomUUID } from 'crypto';
import { mkdir, writeFile } from 'fs/promises';
import path from 'path';
import { NextRequest, NextResponse } from 'next/server';

export const runtime = 'nodejs';

const UPLOAD_DIR = path.join(process.cwd(), 'public', 'uploads', 'skill-input');
const MAX_BYTES = 10 * 1024 * 1024;

function safeFileName(name: string): string {
  const base = path.basename(String(name || 'file')).replace(/[^\w.\u4e00-\u9fff-]+/g, '_');
  return base.slice(0, 120) || 'file';
}

export async function POST(req: NextRequest) {
  try {
    const form = await req.formData();
    const file = form.get('file');
    if (!(file instanceof File)) {
      return NextResponse.json(
        { ok: false, error: '缺少文件' },
        { status: 400 }
      );
    }
    if (file.size <= 0) {
      return NextResponse.json(
        { ok: false, error: '文件为空' },
        { status: 400 }
      );
    }
    if (file.size > MAX_BYTES) {
      return NextResponse.json(
        { ok: false, error: '文件过大（上限 10MB）' },
        { status: 400 }
      );
    }

    const originalName = safeFileName(file.name || 'upload.bin');
    const storedName = `${Date.now()}_${randomUUID().slice(0, 8)}_${originalName}`;
    const buf = Buffer.from(await file.arrayBuffer());
    await mkdir(UPLOAD_DIR, { recursive: true });
    await writeFile(path.join(UPLOAD_DIR, storedName), buf);

    const url = `/uploads/skill-input/${storedName}`;
    return NextResponse.json({
      ok: true,
      url,
      fileName: originalName,
      fileSize: buf.length,
    });
  } catch (error) {
    return NextResponse.json(
      {
        ok: false,
        error: error instanceof Error ? error.message : '上传失败',
      },
      { status: 500 }
    );
  }
}
