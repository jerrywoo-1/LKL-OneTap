/**
 * 对客 OxAgent Open API：API Key 鉴权（oxak_）
 */
import { NextRequest, NextResponse } from 'next/server';
import {
  authenticateAgentApiKey,
  type AgentApiKeyAuth,
} from '@/lib/agents/agent-apps-store';

export class AgentApiKeyError extends Error {
  constructor(
    message: string,
    public statusCode: number = 401,
    public code: string = 'UNAUTHORIZED'
  ) {
    super(message);
    this.name = 'AgentApiKeyError';
  }
}

export function extractAgentApiKey(request: NextRequest): string | null {
  const auth = request.headers.get('authorization') || '';
  if (auth.toLowerCase().startsWith('bearer ')) {
    const token = auth.slice(7).trim();
    if (token) return token;
  }
  const headerKey = request.headers.get('x-api-key')?.trim();
  return headerKey || null;
}

export async function requireAgentApiKey(
  request: NextRequest
): Promise<AgentApiKeyAuth> {
  const raw = extractAgentApiKey(request);
  if (!raw) {
    throw new AgentApiKeyError('缺少 API Key（Authorization: Bearer 或 X-Api-Key）');
  }
  if (!raw.startsWith('oxak_')) {
    throw new AgentApiKeyError(
      'OxAgent Open API 请使用 oxak_ 开头的 Key（Skill 请用 oxsk_）'
    );
  }
  const auth = await authenticateAgentApiKey(raw);
  if (!auth) {
    throw new AgentApiKeyError('API Key 无效或已撤销');
  }
  return auth;
}

export function agentApiKeyErrorResponse(error: unknown): NextResponse {
  if (error instanceof AgentApiKeyError) {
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
