import { NextRequest, NextResponse } from 'next/server';
import { requireAdmin, handleAuthError } from '@/lib/auth-middleware';
import { publicErrorMessage } from '@/lib/api-error-response';
import { getSkillDefinition } from '@/lib/skills/skill-definition-store';
import {
  listStoredPackageTree,
  readStoredPackageBuffer,
  skillPackageExists,
} from '@/lib/skills/skill-package-storage';

export const runtime = 'nodejs';

function safeDownloadName(skillId: string, version?: string | null): string {
  const id = skillId.replace(/[^a-zA-Z0-9_-]/g, '_') || 'skill';
  const ver = String(version || '')
    .trim()
    .replace(/[^a-zA-Z0-9._-]/g, '');
  return ver ? `${id}-${ver}.zip` : `${id}.zip`;
}

/** 运营：列出已入库 Skills 包的文件树；`?download=1` 下载源包 zip */
export async function GET(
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
    const skillId = decodeURIComponent(id || '').trim();
    if (!skillId) {
      return NextResponse.json(
        { success: false, message: '缺少 skill id' },
        { status: 400 }
      );
    }

    const def = await getSkillDefinition(skillId);
    if (!def) {
      return NextResponse.json(
        { success: false, message: 'Skills 不存在' },
        { status: 404 }
      );
    }

    const wantDownload =
      request.nextUrl.searchParams.get('download') === '1' ||
      request.nextUrl.searchParams.get('download') === 'true';

    if (wantDownload) {
      const buf = await readStoredPackageBuffer(skillId);
      if (!buf) {
        return NextResponse.json(
          { success: false, message: '尚未落盘标准包，无法下载' },
          { status: 404 }
        );
      }
      const filename = safeDownloadName(skillId, def.version);
      return new NextResponse(new Uint8Array(buf), {
        status: 200,
        headers: {
          'Content-Type': 'application/zip',
          'Content-Length': String(buf.byteLength),
          'Content-Disposition': `attachment; filename="${filename}"`,
          'Cache-Control': 'no-store',
        },
      });
    }

    const hasPackage = await skillPackageExists(skillId);
    if (!hasPackage) {
      return NextResponse.json({
        success: true,
        data: {
          skill_id: skillId,
          package_hash: def.package_hash || null,
          has_package: false,
          files: [],
        },
      });
    }

    const files = (await listStoredPackageTree(skillId)) || [];
    return NextResponse.json({
      success: true,
      data: {
        skill_id: skillId,
        package_hash: def.package_hash || null,
        has_package: true,
        files,
      },
    });
  } catch (error) {
    console.error('[skills/package]', error);
    return NextResponse.json(
      {
        success: false,
        message: publicErrorMessage(error, '读取 Skills 包失败'),
      },
      { status: 500 }
    );
  }
}
