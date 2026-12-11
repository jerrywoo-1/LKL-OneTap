import { NextRequest, NextResponse } from 'next/server';
import { mkdir, readdir, unlink, writeFile } from 'fs/promises';
import path from 'path';
import { requireAdmin, handleAuthError } from '@/lib/auth-middleware';
import { publicErrorMessage } from '@/lib/api-error-response';
import {
  AGENT_AVATAR_UPLOAD_DIR,
  type AgentAvatarExt,
} from '@/lib/agent-avatar-storage';
import { normalizeAgentAvatarForSave } from '@/lib/agent-avatar';
import {
  LOGO_UPLOAD_MAX_BYTES,
  normalizeLogoUpload,
} from '@/lib/logo-image-process';
import {
  ensureAiChannelAvatarColumn,
  getAiChannelByCode,
} from '@/lib/ai-channel-db';
import { getMysqlConnection } from '@/storage/database/mysql-client';

async function removeOldAvatars(channelCode: string, keepFilename?: string) {
  try {
    const names = await readdir(AGENT_AVATAR_UPLOAD_DIR);
    await Promise.all(
      names
        .filter(
          (n) =>
            n.startsWith(`${channelCode}.`) && (!keepFilename || n !== keepFilename)
        )
        .map((n) => unlink(path.join(AGENT_AVATAR_UPLOAD_DIR, n)).catch(() => undefined))
    );
  } catch {
    /* dir may not exist yet */
  }
}

export async function POST(request: NextRequest) {
  try {
    await requireAdmin();
  } catch (error) {
    return handleAuthError(error);
  }

  try {
    await ensureAiChannelAvatarColumn();
    const form = await request.formData();
    const file = form.get('file');
    const channelCode = String(form.get('channel_code') ?? '')
      .trim()
      .toLowerCase();

    if (!/^[a-z][a-z0-9_]*$/.test(channelCode)) {
      return NextResponse.json(
        { success: false, error: '无效的 Agent 编码' },
        { status: 400 }
      );
    }

    const exists = await getAiChannelByCode(channelCode);
    if (!exists) {
      return NextResponse.json(
        { success: false, error: 'Agent 不存在' },
        { status: 404 }
      );
    }

    if (!(file instanceof File)) {
      return NextResponse.json({ success: false, error: '请选择图片文件' }, { status: 400 });
    }

    if (file.size > LOGO_UPLOAD_MAX_BYTES) {
      return NextResponse.json(
        { success: false, error: '头像文件不能超过 5MB' },
        { status: 400 }
      );
    }

    const raw = Buffer.from(await file.arrayBuffer());
    const normalized = await normalizeLogoUpload(raw);
    const ext = normalized.ext as AgentAvatarExt;
    const filename = `${channelCode}.${ext}`;
    await mkdir(AGENT_AVATAR_UPLOAD_DIR, { recursive: true });
    await removeOldAvatars(channelCode, filename);
    await writeFile(path.join(AGENT_AVATAR_UPLOAD_DIR, filename), normalized.buffer);

    const avatarUrl = normalizeAgentAvatarForSave(`/uploads/agents/${filename}`);
    const conn = await getMysqlConnection();
    try {
      await conn.execute(
        'UPDATE ai_channel_config SET avatar_url = ? WHERE channel_code = ?',
        [avatarUrl, channelCode]
      );
    } finally {
      conn.release();
    }

    return NextResponse.json({
      success: true,
      data: { avatar_url: avatarUrl },
    });
  } catch (error) {
    return NextResponse.json(
      { success: false, error: publicErrorMessage(error, '头像上传失败') },
      { status: 500 }
    );
  }
}
