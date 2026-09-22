import { NextRequest, NextResponse } from 'next/server';
import { requireAuth, handleAuthError } from '@/lib/auth-middleware';
import { publicErrorMessage } from '@/lib/api-error-response';
import { isSkillEnabled } from '@/lib/skills/skill-definition-store';
import {
  normalizePackageInnerPath,
  readStoredPackageHtmlAsset,
} from '@/lib/skills/skill-package-storage';

export const runtime = 'nodejs';

/**
 * 对客：Skill 包内 HTML 体验页（iframe 预览）
 * 须登录且 Skill 已启用（对话可选）。
 */
export async function GET(
  request: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  try {
    await requireAuth();
  } catch (error) {
    return handleAuthError(error);
  }

  try {
    const { id } = await context.params;
    const skillId = decodeURIComponent(id || '').trim();
    const innerPath = request.nextUrl.searchParams.get('path')?.trim() || '';
    if (!skillId || !innerPath) {
      return NextResponse.json(
        { success: false, message: '缺少 skill id 或 path' },
        { status: 400 }
      );
    }

    if (!(await isSkillEnabled(skillId))) {
      return NextResponse.json(
        { success: false, message: 'Skills 未启用或不存在' },
        { status: 403 }
      );
    }

    const normalized = normalizePackageInnerPath(innerPath);
    if (!normalized) {
      return NextResponse.json(
        { success: false, message: '路径非法' },
        { status: 400 }
      );
    }

    const asset = await readStoredPackageHtmlAsset(skillId, normalized);
    if (!asset) {
      return NextResponse.json(
        { success: false, message: 'HTML 资源不存在或超出大小限制' },
        { status: 404 }
      );
    }

    return new NextResponse(new Uint8Array(asset.body), {
      status: 200,
      headers: {
        'Content-Type': asset.mime,
        'Cache-Control': 'private, max-age=60',
        'X-Content-Type-Options': 'nosniff',
        'X-Frame-Options': 'SAMEORIGIN',
        'Content-Security-Policy':
          "default-src 'self' 'unsafe-inline' 'unsafe-eval'; script-src 'self' 'unsafe-inline' 'unsafe-eval'; style-src 'self' 'unsafe-inline'; img-src 'self' data: https:; connect-src 'self' https:; frame-ancestors 'self'",
      },
    });
  } catch (error) {
    console.error('[skills/package/asset]', error);
    return NextResponse.json(
      {
        success: false,
        message: publicErrorMessage(error, '加载 Skill 资源失败'),
      },
      { status: 500 }
    );
  }
}
