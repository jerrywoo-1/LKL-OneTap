import { NextRequest } from 'next/server';
import { handleOpenConfirmHttp } from '@/lib/skills/open-api-http';

/** @deprecated 请改用 POST /api/v1/skills/confirm */
export async function POST(request: NextRequest) {
  return handleOpenConfirmHttp(request);
}
