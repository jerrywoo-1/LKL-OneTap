import { NextRequest } from 'next/server';
import { handleOpenInvokeHttp } from '@/lib/skills/open-api-http';

type Ctx = { params: Promise<{ skillId: string }> };

/** @deprecated 请改用 POST /api/v1/skills/invoke（skill_id 放 body） */
export async function POST(request: NextRequest, context: Ctx) {
  const { skillId } = await context.params;
  return handleOpenInvokeHttp(request, skillId);
}
