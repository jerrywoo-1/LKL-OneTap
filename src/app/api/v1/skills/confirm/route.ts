import { NextRequest } from 'next/server';
import { handleOpenConfirmHttp } from '@/lib/skills/open-api-http';

/** POST /api/v1/skills/confirm — Skills 能力统一确认（confirm_token 即可） */
export async function POST(request: NextRequest) {
  return handleOpenConfirmHttp(request);
}
