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
  LOGO_UPLOAD_MAX_BYTES,
  normalizeLogoUpload,
} from '@/lib/logo-image-process';
import {
  getSkillDefinition,
  patchSkillDefinition,
} from '@/lib/skills/skill-definition-store';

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
    if (file.size > LOGO_UPLOAD_MAX_BYTES) {
      return NextResponse.json(
        { success: false, message: 'Logo 文件不能超过 5MB' },
        { status: 400 }
      );
    }

    const raw = Buffer.from(await file.arrayBuffer());
    const normalized = await normalizeLogoUpload(raw);
    const ext = normalized.ext as SkillLogoExt;
    const safeId = skillId.replace(/[^a-zA-Z0-9_-]/g, '_');
    const filename = `${safeId}.${ext}`;
    await mkdir(SKILL_LOGO_UPLOAD_DIR, { recursive: true });
    await writeFile(path.join(SKILL_LOGO_UPLOAD_DIR, filename), normalized.buffer);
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
