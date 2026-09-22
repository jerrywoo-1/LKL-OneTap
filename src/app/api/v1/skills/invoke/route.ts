import { NextRequest } from 'next/server';
import { handleOpenInvokeHttp } from '@/lib/skills/open-api-http';

/** POST /api/v1/skills/invoke — Skills 能力统一调用（skill_id 放 body） */
export async function POST(request: NextRequest) {
  return handleOpenInvokeHttp(request);
}
