import { NextRequest, NextResponse } from 'next/server';
import {
  checkRateLimit,
  rateLimitExceededResponse,
} from '@/lib/rate-limit';
import {
  requireAgentApiKey,
  agentApiKeyErrorResponse,
} from '@/lib/agents/agent-api-key-auth';
import { listEntitlementsForAgentApp } from '@/lib/agents/agent-apps-store';
import { listPublishedOxAgents } from '@/lib/agents/list-open-agents';

/** GET /api/v1/agents — 当前 Key 已开通的 OxAgent 目录 */
export async function GET(request: NextRequest) {
  let auth;
  try {
    auth = await requireAgentApiKey(request);
  } catch (error) {
    return agentApiKeyErrorResponse(error);
  }

  const limited = checkRateLimit({
    request,
    key: `v1-agents-list:${auth.app.id}`,
    limit: 60,
    windowMs: 60_000,
  });
  if (!limited.allowed) {
    return rateLimitExceededResponse(limited.retryAfterSeconds);
  }

  try {
    const [catalog, ents] = await Promise.all([
      listPublishedOxAgents(),
      listEntitlementsForAgentApp(auth.app.id),
    ]);
    const entitled = new Set(ents.map((e) => e.channel_code));
    const data = catalog.filter((a) => entitled.has(a.id));
    return NextResponse.json({ success: true, data });
  } catch (error) {
    const msg = error instanceof Error ? error.message : '加载失败';
    return NextResponse.json(
      { success: false, code: 'INTERNAL', message: msg },
      { status: 500 }
    );
  }
}
