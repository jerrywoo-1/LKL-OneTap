import { NextRequest, NextResponse } from 'next/server';
import {
  checkRateLimit,
  rateLimitExceededResponse,
} from '@/lib/rate-limit';
import {
  requireSkillApiKey,
  skillApiKeyErrorResponse,
} from '@/lib/skills/skill-api-key-auth';
import { listPublishedSkillCatalog } from '@/lib/skills/skill-definition-store';

/** GET /api/v1/skills — 已上架 Skill 目录（API Key） */
export async function GET(request: NextRequest) {
  try {
    await requireSkillApiKey(request);
  } catch (error) {
    return skillApiKeyErrorResponse(error);
  }

  const limited = checkRateLimit({
    request,
    key: 'v1-skills-list',
    limit: 60,
    windowMs: 60_000,
  });
  if (!limited.allowed) {
    return rateLimitExceededResponse(limited.retryAfterSeconds);
  }

  try {
    const data = await listPublishedSkillCatalog();
    return NextResponse.json({ success: true, data });
  } catch (error) {
    const msg = error instanceof Error ? error.message : '加载失败';
    return NextResponse.json(
      { success: false, code: 'INTERNAL', message: msg },
      { status: 500 }
    );
  }
}
