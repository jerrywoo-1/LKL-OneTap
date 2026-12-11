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
  LOGO_UPLOAD_MAX_BYTES,
  normalizeLogoUpload,
} from '@/lib/logo-image-process';
import {
  MODEL_LOGO_UPLOAD_DIR,
  type ModelLogoExt,
} from '@/lib/model-logo-storage';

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

    if (file.size > LOGO_UPLOAD_MAX_BYTES) {
      return NextResponse.json(
        { success: false, error: 'Logo 文件不能超过 5MB' },
        { status: 400 }
      );
    }

    const raw = Buffer.from(await file.arrayBuffer());
    const normalized = await normalizeLogoUpload(raw);
    const ext = normalized.ext as ModelLogoExt;
    const filename = `${modelId}.${ext}`;
    await mkdir(MODEL_LOGO_UPLOAD_DIR, { recursive: true });
    await removeOldLogos(modelId, filename);
    await writeFile(path.join(MODEL_LOGO_UPLOAD_DIR, filename), normalized.buffer);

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
