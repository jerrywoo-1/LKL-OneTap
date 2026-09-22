import { NextRequest, NextResponse } from 'next/server';
import { mkdir, readdir, unlink, writeFile } from 'fs/promises';
import path from 'path';
import { requireAdmin, handleAuthError } from '@/lib/auth-middleware';
import { publicErrorMessage } from '@/lib/api-error-response';
import {
  SKILL_LOGO_UPLOAD_DIR,
  skillLogoPublicPath,
  type SkillLogoExt,
} from '@/lib/skill-logo-storage';
import { normalizeSkillLogoForSave } from '@/lib/skill-logo';
import {
  getSkillDefinition,
  patchSkillDefinition,
} from '@/lib/skills/skill-definition-store';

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

async function removeOldLogos(skillId: string, keepFilename?: string) {
  try {
    const names = await readdir(SKILL_LOGO_UPLOAD_DIR);
    const safeId = skillId.replace(/[^a-zA-Z0-9_-]/g, '_');
    await Promise.all(
      names
        .filter(
          (n) =>
            n.startsWith(`${safeId}.`) && (!keepFilename || n !== keepFilename)
        )
        .map((n) =>
          unlink(path.join(SKILL_LOGO_UPLOAD_DIR, n)).catch(() => undefined)
        )
    );
  } catch {
    /* dir may not exist yet */
  }
}

/** POST multipart: skillId + file — 上传并写入 Skill.logo */
export async function POST(request: NextRequest) {
  try {
    await requireAdmin();
  } catch (error) {
    return handleAuthError(error);
  }

  try {
    const form = await request.formData();
    const skillId = String(form.get('skillId') || '').trim();
    const file = form.get('file');
    if (!skillId) {
      return NextResponse.json(
        { success: false, message: '缺少 skillId' },
        { status: 400 }
      );
    }
    const existing = await getSkillDefinition(skillId);
    if (!existing) {
      return NextResponse.json(
        { success: false, message: 'Skill 不存在' },
        { status: 404 }
      );
    }
    if (!(file instanceof File)) {
      return NextResponse.json(
        { success: false, message: '请选择图片文件' },
        { status: 400 }
      );
    }
    if (file.size > MAX_BYTES) {
      return NextResponse.json(
        { success: false, message: '图片不能超过 512KB' },
        { status: 400 }
      );
    }

    const buf = Buffer.from(await file.arrayBuffer());
    let ext: SkillLogoExt | null = null;
    if (isPngBuffer(buf)) ext = 'png';
    else if (isJpegBuffer(buf)) ext = 'jpg';
    else if (isWebpBuffer(buf)) ext = 'webp';
    else {
      const text = buf.toString('utf8');
      assertSafeSvgContent(text);
      ext = 'svg';
    }

    const safeId = skillId.replace(/[^a-zA-Z0-9_-]/g, '_');
    const filename = `${safeId}.${ext}`;
    await mkdir(SKILL_LOGO_UPLOAD_DIR, { recursive: true });
    await writeFile(path.join(SKILL_LOGO_UPLOAD_DIR, filename), buf);
    await removeOldLogos(skillId, filename);

    const logo = normalizeSkillLogoForSave(skillLogoPublicPath(filename));
    const updated = await patchSkillDefinition(skillId, { logo });
    return NextResponse.json({
      success: true,
      data: { logo, definition: updated },
      message: 'Logo 已更新',
    });
  } catch (error) {
    return NextResponse.json(
      {
        success: false,
        message: publicErrorMessage(error, '上传失败'),
      },
      { status: 400 }
    );
  }
}
