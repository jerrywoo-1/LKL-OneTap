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
  ensureAiChannelAvatarColumn,
  getAiChannelByCode,
} from '@/lib/ai-channel-db';
import { getMysqlConnection } from '@/storage/database/mysql-client';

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

    const mime = file.type;
    const nameLower = file.name.toLowerCase();
    let ext: AgentAvatarExt | null = null;
    if (mime === 'image/png' || nameLower.endsWith('.png')) ext = 'png';
    else if (mime === 'image/jpeg' || nameLower.endsWith('.jpg') || nameLower.endsWith('.jpeg'))
      ext = 'jpg';
    else if (mime === 'image/webp' || nameLower.endsWith('.webp')) ext = 'webp';
    else if (mime === 'image/svg+xml' || nameLower.endsWith('.svg')) ext = 'svg';

    if (!ext) {
      return NextResponse.json(
        { success: false, error: '仅支持 PNG / JPG / WebP / SVG' },
        { status: 400 }
      );
    }

    const buffer = Buffer.from(await file.arrayBuffer());
    if (buffer.length > MAX_BYTES) {
      return NextResponse.json(
        { success: false, error: '头像文件不能超过 512KB' },
        { status: 400 }
      );
    }

    if (ext === 'png' && !isPngBuffer(buffer)) {
      return NextResponse.json({ success: false, error: 'PNG 文件校验失败' }, { status: 400 });
    }
    if (ext === 'jpg' && !isJpegBuffer(buffer)) {
      return NextResponse.json({ success: false, error: 'JPG 文件校验失败' }, { status: 400 });
    }
    if (ext === 'webp' && !isWebpBuffer(buffer)) {
      return NextResponse.json({ success: false, error: 'WebP 文件校验失败' }, { status: 400 });
    }
    if (ext === 'svg') {
      assertSafeSvgContent(buffer.toString('utf8'));
    }

    const filename = `${channelCode}.${ext}`;
    await mkdir(AGENT_AVATAR_UPLOAD_DIR, { recursive: true });
    await removeOldAvatars(channelCode, filename);
    await writeFile(path.join(AGENT_AVATAR_UPLOAD_DIR, filename), buffer);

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
