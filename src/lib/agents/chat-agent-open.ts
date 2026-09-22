/**
 * 对客会话式 OxAgent Chat：服务端维护多轮 history，SSE 流式回答。
 */
import { runRagChat } from '@/lib/rag/agent-facade';
import type { HistoryItem } from '@/lib/rag/resolve-followup';
import {
  addLlmTokenUsage,
  parseLlmTokenUsage,
  type LlmTokenUsage,
  type OpenInvocationVia,
} from '@/lib/open-api/invocation-meta';
import {
  generateAgentRequestId,
  getOrCreateAgentOpenSession,
  isAgentEntitledForApp,
  listEntitlementsForAgentApp,
  recordAgentOpenInvocation,
  updateAgentOpenSession,
  type AgentApp,
} from '@/lib/agents/agent-apps-store';
import {
  getPublishedOxAgent,
  listPublishedOxAgents,
} from '@/lib/agents/list-open-agents';

export type OpenAgentChatRequest = {
  message: string;
  session_id?: string;
  /** OxAgent channel_code；不传则在已开通范围内自动选择 */
  agent_id?: string;
  /** 可选：覆盖服务端会话历史（一般不必传） */
  history?: HistoryItem[];
  skill_id?: string;
  model_provider_id?: string;
};

export type OpenAgentChatResolved = {
  requestId: string;
  sessionId: string;
  channelCode: string;
  history: HistoryItem[];
  stream: ReadableStream;
};

function extractTextFromSsePayload(obj: unknown): string {
  if (!obj || typeof obj !== 'object') return '';
  const o = obj as Record<string, unknown>;
  if (typeof o.content !== 'string' || !o.content) return '';
  if (o.replace === true) return o.content;
  return o.content;
}

async function resolveChannelCode(options: {
  app: AgentApp;
  agentId?: string;
  lastChannelCode?: string | null;
}): Promise<{ channelCode?: string; error?: string }> {
  if (options.agentId?.trim()) {
    const id = options.agentId.trim();
    const published = await getPublishedOxAgent(id);
    if (!published) {
      return { error: 'Agent 不存在、未启用或非 OxAgent' };
    }
    const entitled = await isAgentEntitledForApp(options.app.id, id);
    if (!entitled) {
      return { error: '当前应用尚未开通该 Agent，请先在 Agent 市场开通' };
    }
    return { channelCode: id };
  }

  const ents = await listEntitlementsForAgentApp(options.app.id);
  const codes = [...new Set(ents.map((e) => e.channel_code))];
  if (!codes.length) {
    return { error: '当前应用尚未开通任何 OxAgent，请先开通' };
  }

  const published = await listPublishedOxAgents();
  const pubSet = new Set(published.map((p) => p.id));
  const usable = codes.filter((c) => pubSet.has(c));
  if (!usable.length) {
    return { error: '已开通 Agent 均不可用（未启用或非 OxAgent）' };
  }
  if (usable.length === 1) return { channelCode: usable[0] };
  if (options.lastChannelCode && usable.includes(options.lastChannelCode)) {
    return { channelCode: options.lastChannelCode };
  }
  const preferred = published.find((p) => p.is_default && usable.includes(p.id));
  return { channelCode: preferred?.id || usable[0] };
}

/**
 * 解析参数并启动 OxAgent SSE；包装流以写入 session_id / 会话记忆 / 调用日志。
 */
export async function startOpenAgentChat(options: {
  app: AgentApp;
  body: OpenAgentChatRequest;
  /** 调用通道：HTTP / MCP / 站内控制台 */
  via?: OpenInvocationVia;
}): Promise<
  | { ok: true; data: OpenAgentChatResolved }
  | { ok: false; status: number; body: Record<string, unknown> }
> {
  const via = options.via ?? 'http';
  const message = options.body.message?.trim() || '';
  if (!message) {
    return {
      ok: false,
      status: 400,
      body: {
        success: false,
        code: 'INVALID_PARAMS',
        message: '请提供 message',
      },
    };
  }

  const session = await getOrCreateAgentOpenSession({
    appId: options.app.id,
    sessionId: options.body.session_id,
  });

  const resolved = await resolveChannelCode({
    app: options.app,
    agentId: options.body.agent_id,
    lastChannelCode: session.last_channel_code,
  });
  if (resolved.error || !resolved.channelCode) {
    return {
      ok: false,
      status: 400,
      body: {
        success: false,
        code: 'AGENT_REQUIRED',
        message: resolved.error || '请指定 agent_id',
        session_id: session.session_id,
      },
    };
  }

  const history =
    options.body.history && options.body.history.length > 0
      ? options.body.history
      : session.history;

  const requestId = generateAgentRequestId();
  const started = Date.now();

  let upstream: ReadableStream;
  try {
    upstream = await runRagChat({
      message,
      history,
      channelCode: resolved.channelCode,
      skillId: options.body.skill_id,
      modelProviderId: options.body.model_provider_id,
    });
  } catch (error) {
    const msg = error instanceof Error ? error.message : '启动对话失败';
    void recordAgentOpenInvocation({
      requestId,
      appId: options.app.id,
      appName: options.app.name,
      ownerUserId: options.app.owner_user_id,
      channelCode: resolved.channelCode,
      via,
      status: 'error',
      ok: false,
      code: 'INTERNAL',
      message: msg,
      durationMs: Date.now() - started,
    });
    return {
      ok: false,
      status: 500,
      body: {
        success: false,
        code: 'INTERNAL',
        message: msg,
        request_id: requestId,
        session_id: session.session_id,
      },
    };
  }

  const encoder = new TextEncoder();
  const decoder = new TextDecoder();
  let assistantText = '';
  let buffer = '';
  let sawError = false;
  let tokenUsage: LlmTokenUsage | null = null;

  const stream = new ReadableStream({
    async start(controller) {
      const enqueue = (obj: unknown) => {
        controller.enqueue(encoder.encode(`data: ${JSON.stringify(obj)}\n\n`));
      };

      enqueue({
        meta: {
          request_id: requestId,
          session_id: session.session_id,
          agent_id: resolved.channelCode,
        },
      });

      const reader = upstream.getReader();
      try {
        while (true) {
          const { done, value } = await reader.read();
          if (done) break;
          if (value) {
            controller.enqueue(value);
            buffer += decoder.decode(value, { stream: true });
            const parts = buffer.split('\n');
            buffer = parts.pop() || '';
            for (const line of parts) {
              const trimmed = line.trim();
              if (!trimmed.startsWith('data:')) continue;
              const payload = trimmed.slice(5).trim();
              if (!payload || payload === '[DONE]') continue;
              try {
                const obj = JSON.parse(payload) as Record<string, unknown>;
                const usage = parseLlmTokenUsage(obj.usage);
                if (usage) {
                  tokenUsage = addLlmTokenUsage(tokenUsage, usage);
                }
                const delta = extractTextFromSsePayload(obj);
                if (!delta) continue;
                if (obj.replace === true) assistantText = delta;
                else assistantText += delta;
              } catch {
                /* ignore partial json */
              }
            }
          }
        }

        const nextHistory: HistoryItem[] = [
          ...history,
          { role: 'user', content: message },
          ...(assistantText.trim()
            ? [{ role: 'assistant' as const, content: assistantText.trim() }]
            : []),
        ];
        await updateAgentOpenSession({
          appId: options.app.id,
          sessionId: session.session_id,
          history: nextHistory,
          lastChannelCode: resolved.channelCode,
        });
        void recordAgentOpenInvocation({
          requestId,
          appId: options.app.id,
          appName: options.app.name,
          ownerUserId: options.app.owner_user_id,
          channelCode: resolved.channelCode!,
          via,
          status: sawError || !assistantText.trim() ? 'error' : 'ok',
          ok: Boolean(assistantText.trim()) && !sawError,
          message: assistantText.trim()
            ? assistantText.trim().slice(0, 120)
            : '无正文',
          durationMs: Date.now() - started,
          promptTokens: tokenUsage?.prompt_tokens ?? null,
          completionTokens: tokenUsage?.completion_tokens ?? null,
          totalTokens: tokenUsage?.total_tokens ?? null,
        });
        controller.close();
      } catch (error) {
        sawError = true;
        const msg = error instanceof Error ? error.message : '流式中断';
        void recordAgentOpenInvocation({
          requestId,
          appId: options.app.id,
          appName: options.app.name,
          ownerUserId: options.app.owner_user_id,
          channelCode: resolved.channelCode!,
          via,
          status: 'error',
          ok: false,
          code: 'STREAM_ERROR',
          message: msg,
          durationMs: Date.now() - started,
          promptTokens: tokenUsage?.prompt_tokens ?? null,
          completionTokens: tokenUsage?.completion_tokens ?? null,
          totalTokens: tokenUsage?.total_tokens ?? null,
        });
        try {
          enqueue({ content: msg });
          controller.enqueue(encoder.encode('data: [DONE]\n\n'));
        } catch {
          /* ignore */
        }
        controller.close();
      }
    },
  });

  return {
    ok: true,
    data: {
      requestId,
      sessionId: session.session_id,
      channelCode: resolved.channelCode,
      history,
      stream,
    },
  };
}

/** 将 SSE 流收集为纯文本（MCP 等非流式宿主） */
export async function collectOpenAgentChatText(
  stream: ReadableStream
): Promise<string> {
  const reader = stream.getReader();
  const decoder = new TextDecoder();
  let buffer = '';
  let text = '';
  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    buffer += decoder.decode(value, { stream: true });
    const parts = buffer.split('\n');
    buffer = parts.pop() || '';
    for (const line of parts) {
      const trimmed = line.trim();
      if (!trimmed.startsWith('data:')) continue;
      const payload = trimmed.slice(5).trim();
      if (!payload || payload === '[DONE]') continue;
      try {
        const obj = JSON.parse(payload) as Record<string, unknown>;
        const delta = extractTextFromSsePayload(obj);
        if (!delta) continue;
        if (obj.replace === true) text = delta;
        else text += delta;
      } catch {
        /* ignore */
      }
    }
  }
  return text.trim();
}
