import { NextRequest, NextResponse } from 'next/server';
import { createMcpHandler } from 'mcp-handler';
import {
  checkRateLimit,
  rateLimitExceededResponse,
} from '@/lib/rate-limit';
import {
  requireAgentApiKey,
  agentApiKeyErrorResponse,
} from '@/lib/agents/agent-api-key-auth';
import { registerAgentMcpTools } from '@/lib/agents/mcp-agent-server';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
export const maxDuration = 60;

/**
 * GET/POST/DELETE /api/v1/agents/mcp — OxAgent Open MCP（Streamable HTTP）
 * 鉴权：Authorization: Bearer oxak_… 或 X-Api-Key
 */
async function handleMcp(request: NextRequest): Promise<Response> {
  let auth;
  try {
    auth = await requireAgentApiKey(request);
  } catch (error) {
    return agentApiKeyErrorResponse(error);
  }

  const limited = checkRateLimit({
    request,
    key: `v1-agents-mcp:${auth.app.id}`,
    limit: 120,
    windowMs: 60_000,
  });
  if (!limited.allowed) {
    return rateLimitExceededResponse(limited.retryAfterSeconds);
  }

  const mcp = createMcpHandler(
    (server) => {
      registerAgentMcpTools(server, auth.app);
    },
    {
      serverInfo: {
        name: 'ox-agents',
        version: '1.0.0',
      },
      instructions: [
        '拉卡拉开放平台 OxAgent MCP 通道。',
        '优先使用 agent_chat；多轮必须带回 session_id。',
        '可用 agents_list / agent_get 发现已开通 Agent。',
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
