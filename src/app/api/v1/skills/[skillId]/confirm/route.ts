import { NextRequest } from 'next/server';
import { handleOpenConfirmHttp } from '@/lib/skills/open-api-http';

type Ctx = { params: Promise<{ skillId: string }> };

/** @deprecated 请改用 POST /api/v1/skills/confirm */
export async function POST(request: NextRequest, context: Ctx) {
  const { skillId } = await context.params;
  return handleOpenConfirmHttp(request, skillId);
}
