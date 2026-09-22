import { NextRequest, NextResponse } from 'next/server';
import { requireAdmin, handleAuthError } from '@/lib/auth-middleware';
import { resolveRagProviderConfig } from '@/lib/rag/resolve-config';
import { probePlannerModel } from '@/lib/skills/orchestration-plan';

/**
 * GET /api/ox-agent/planner-health?probe=1
 * 规划模型（pipeline_*）配置与可选试调 JSON
 */
export async function GET(request: NextRequest) {
  try {
    await requireAdmin();
  } catch (error) {
    return handleAuthError(error);
  }

  try {
    const live = request.nextUrl.searchParams.get('probe') === '1';
    const config = await resolveRagProviderConfig();
    const data = await probePlannerModel({ config, live });
    return NextResponse.json({ success: true, data });
  } catch (error) {
    console.error('[ox-agent/planner-health]', error);
    return NextResponse.json(
      {
        success: false,
        message: error instanceof Error ? error.message : '规划模型健康检查失败',
      },
      { status: 500 }
    );
  }
}
