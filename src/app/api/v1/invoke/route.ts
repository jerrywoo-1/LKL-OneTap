import { NextRequest } from 'next/server';
import { handleOpenInvokeHttp } from '@/lib/skills/open-api-http';

/** @deprecated 请改用 POST /api/v1/skills/invoke */
export async function POST(request: NextRequest) {
  return handleOpenInvokeHttp(request);
}
