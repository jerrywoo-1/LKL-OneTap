/**
 * 对客 Skill Open API：API Key 鉴权
 */
import { NextRequest, NextResponse } from 'next/server';
import {
  authenticateSkillApiKey,
  type SkillApiKeyAuth,
} from '@/lib/skills/skill-apps-store';

export class SkillApiKeyError extends Error {
  constructor(
    message: string,
    public statusCode: number = 401,
    public code: string = 'UNAUTHORIZED'
  ) {
    super(message);
    this.name = 'SkillApiKeyError';
  }
}

export function extractSkillApiKey(request: NextRequest): string | null {
  const auth = request.headers.get('authorization') || '';
  if (auth.toLowerCase().startsWith('bearer ')) {
    const token = auth.slice(7).trim();
    if (token) return token;
  }
  const headerKey = request.headers.get('x-api-key')?.trim();
  return headerKey || null;
}

export async function requireSkillApiKey(
  request: NextRequest
): Promise<SkillApiKeyAuth> {
  const raw = extractSkillApiKey(request);
  if (!raw) {
    throw new SkillApiKeyError('缺少 API Key（Authorization: Bearer 或 X-Api-Key）');
  }
  const auth = await authenticateSkillApiKey(raw);
  if (!auth) {
    throw new SkillApiKeyError('API Key 无效或已撤销');
  }
  return auth;
}

export function skillApiKeyErrorResponse(error: unknown): NextResponse {
  if (error instanceof SkillApiKeyError) {
    return NextResponse.json(
      {
        success: false,
        code: error.code,
        message: error.message,
      },
      { status: error.statusCode }
    );
  }
  const msg = error instanceof Error ? error.message : '鉴权失败';
  return NextResponse.json(
    { success: false, code: 'UNAUTHORIZED', message: msg },
    { status: 401 }
  );
}
