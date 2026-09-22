import { NextRequest, NextResponse } from 'next/server';
import { createMcpHandler } from 'mcp-handler';
import {
  checkRateLimit,
  rateLimitExceededResponse,
} from '@/lib/rate-limit';
import {
  requireSkillApiKey,
  skillApiKeyErrorResponse,
} from '@/lib/skills/skill-api-key-auth';
import { registerSkillMcpTools } from '@/lib/skills/mcp-skill-server';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
export const maxDuration = 60;

/**
 * POST/GET/DELETE /api/v1/mcp — Skill Open MCP（Streamable HTTP）
 * 鉴权与 Open API 相同：Authorization: Bearer oxsk_… 或 X-Api-Key
 */
async function handleMcp(request: NextRequest): Promise<Response> {
  let auth;
  try {
    auth = await requireSkillApiKey(request);
  } catch (error) {
    return skillApiKeyErrorResponse(error);
  }

  const limited = checkRateLimit({
    request,
    key: `v1-mcp:${auth.app.id}`,
    limit: 120,
    windowMs: 60_000,
  });
  if (!limited.allowed) {
    return rateLimitExceededResponse(limited.retryAfterSeconds);
  }

  const mcp = createMcpHandler(
    (server) => {
      registerSkillMcpTools(server, auth.app);
    },
    {
      serverInfo: {
        name: 'ox-skills',
        version: '1.0.0',
      },
      instructions: [
        '拉卡拉开放平台 Skill MCP 通道。',
        '优先使用 skill_chat（自然语言）；写操作建议先 dry_run=true。',
        '若返回 status=needs_confirm：同一 session_id 再 skill_chat message=「确认」。',
        '多轮必须带回 session_id。也可用 skills_list / skill_get 发现能力。',
      ].join(' '),
    }
  );

  return mcp(request);
}

export async function GET(request: NextRequest) {
  return handleMcp(request);
}

export async function POST(request: NextRequest) {
  return handleMcp(request);
}

export async function DELETE(request: NextRequest) {
  return handleMcp(request);
}

export async function OPTIONS() {
  return new NextResponse(null, {
    status: 204,
    headers: {
      'Access-Control-Allow-Origin': '*',
      'Access-Control-Allow-Methods': 'GET, POST, DELETE, OPTIONS',
      'Access-Control-Allow-Headers':
        'Authorization, Content-Type, X-Api-Key, Accept, mcp-session-id',
      'Access-Control-Max-Age': '86400',
    },
  });
}
