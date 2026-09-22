import { NextRequest, NextResponse } from 'next/server';
import {
  checkRateLimit,
  rateLimitExceededResponse,
} from '@/lib/rate-limit';
import {
  requireSkillApiKey,
  skillApiKeyErrorResponse,
} from '@/lib/skills/skill-api-key-auth';
import { getSkillDefinition } from '@/lib/skills/skill-definition-store';

type Ctx = { params: Promise<{ skillId: string }> };

/** GET /api/v1/skills/:skillId — 已上架 Skill 详情 */
export async function GET(request: NextRequest, context: Ctx) {
  try {
    await requireSkillApiKey(request);
  } catch (error) {
    return skillApiKeyErrorResponse(error);
  }

  const limited = checkRateLimit({
    request,
    key: 'v1-skills-get',
    limit: 120,
    windowMs: 60_000,
  });
  if (!limited.allowed) {
    return rateLimitExceededResponse(limited.retryAfterSeconds);
  }

  const { skillId } = await context.params;
  if (skillId === 'invoke' || skillId === 'confirm' || skillId === 'chat') {
    return NextResponse.json(
      { success: false, code: 'NOT_FOUND', message: '请使用 POST 方法' },
      { status: 404 }
    );
  }
  const def = await getSkillDefinition(skillId);
  if (!def || !def.published) {
    return NextResponse.json(
      { success: false, code: 'SKILL_NOT_FOUND', message: 'Skill 不存在或未上架' },
      { status: 404 }
    );
  }

  return NextResponse.json({
    success: true,
    data: {
      id: def.id,
      displayName: def.displayName,
      description: def.description,
      category: def.category,
      kind: def.kind,
      max_amount_fen: def.max_amount_fen,
      env: def.env,
      published_at: def.published_at,
      tools: def.tools.map((t) => ({
        id: t.id,
        label: t.label,
        api_id: t.api_id,
        side_effect: t.side_effect,
        require_confirm: t.require_confirm,
        triggers: t.triggers || [],
      })),
    },
  });
}
