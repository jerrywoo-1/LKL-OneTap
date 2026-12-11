/**
 * 远程 MCP（Streamable HTTP）的最小客户端：initialize → initialized → tools/list。
 * 只用于预置端点，调用方不得传入用户自填 URL。
 * 鉴权：传入 headers（Bearer / 自定义头），兼容旧 apiKey → Bearer。
 */

type JsonRpc = {
  jsonrpc?: string;
  id?: number | string;
  result?: unknown;
  error?: { message?: string };
};

export type McpToolInfo = {
  name: string;
  description: string;
  inputSchema?: Record<string, unknown>;
};

export type RemoteMcpSession = {
  listTools: () => Promise<McpToolInfo[]>;
  callTool: (name: string, args: Record<string, unknown>) => Promise<string>;
};

const PROTOCOL_CANDIDATES = ['2025-03-26', '2024-11-05'];

/** 仅这些主机对 `/mcp/` 尾斜杠不兼容（如天眼查）；水滴等需要保留尾 `/` */
const STRIP_TRAILING_SLASH_HOSTS = new Set(['mcp.tianyancha.com']);

/**
 * 归一化远程 MCP URL。
 * 默认保留 pathname 尾斜杠（水滴 `…/mcp/` 去斜杠会 307）；
 * 仅对已知不兼容尾斜杠的网关去掉。
 */
export function normalizeRemoteMcpUrl(raw: string): string {
  const trimmed = String(raw || '').trim();
  if (!trimmed) return trimmed;
  try {
    const url = new URL(trimmed);
    const host = url.hostname.toLowerCase();
    if (
      STRIP_TRAILING_SLASH_HOSTS.has(host) &&
      url.pathname.length > 1 &&
      url.pathname.endsWith('/')
    ) {
      url.pathname = url.pathname.replace(/\/+$/, '');
    }
    return url.toString();
  } catch {
    return trimmed;
  }
}

function parseRpcPayload(text: string, contentType: string): JsonRpc | null {
  const trimmed = text.trim();
  if (!trimmed) return null;
  if (
    contentType.includes('text/event-stream') ||
    trimmed.startsWith('event:') ||
    trimmed.startsWith('data:')
  ) {
    const dataLines = trimmed
      .split('\n')
      .filter((line) => line.startsWith('data:'))
      .map((line) => line.slice(5).trim())
      .filter((line) => line && line !== '[DONE]');
    const last = dataLines[dataLines.length - 1];
    if (!last) return null;
    return JSON.parse(last) as JsonRpc;
  }
  return JSON.parse(trimmed) as JsonRpc;
}

function resolveAuthHeaders(options: {
  headers?: Record<string, string>;
  apiKey?: string;
}): Record<string, string> {
  const headers: Record<string, string> = { ...(options.headers || {}) };
  const apiKey = String(options.apiKey || '').trim();
  if (apiKey && !headers.Authorization && !headers.authorization) {
    headers.Authorization = `Bearer ${apiKey}`;
  }
  return headers;
}

async function postRpc(options: {
  url: string;
  authHeaders: Record<string, string>;
  sessionId: string | null;
  body: unknown;
  timeoutMs: number;
}): Promise<{ sessionId: string | null; message: JsonRpc | null; status: number }> {
  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
    Accept: 'application/json, text/event-stream',
    ...options.authHeaders,
  };
  if (options.sessionId) headers['Mcp-Session-Id'] = options.sessionId;

  const response = await fetch(options.url, {
    method: 'POST',
    headers,
    body: JSON.stringify(options.body),
    signal: AbortSignal.timeout(options.timeoutMs),
  });
  // 部分网关大小写不一致；再兜底扫一遍 headers
  const sessionId =
    response.headers.get('mcp-session-id') ||
    response.headers.get('Mcp-Session-Id') ||
    [...response.headers.entries()].find(
      ([key]) => key.toLowerCase() === 'mcp-session-id'
    )?.[1] ||
    options.sessionId;
  const text = await response.text();
  let message: JsonRpc | null = null;
  if (text.trim()) {
    try {
      message = parseRpcPayload(text, response.headers.get('content-type') || '');
    } catch {
      if (!response.ok) {
        const hint = text.replace(/\s+/g, ' ').trim().slice(0, 120);
        throw new Error(
          hint
            ? `MCP 返回 ${response.status}：${hint}`
            : `MCP 返回 ${response.status}`
        );
      }
      throw new Error('MCP 响应不是 JSON');
    }
  }
  if (!response.ok) {
    throw new Error(message?.error?.message || `MCP 返回 ${response.status}`);
  }
  if (message?.error?.message) {
    throw new Error(message.error.message);
  }
  return { sessionId, message, status: response.status };
}

function toolsFromResult(result: unknown): McpToolInfo[] {
  const tools = (
    result as {
      tools?: Array<{
        name?: string;
        description?: string;
        inputSchema?: Record<string, unknown>;
      }>;
    } | null
  )?.tools;
  if (!Array.isArray(tools)) return [];
  return tools
    .map((tool) => ({
      name: String(tool.name || '').trim(),
      description: String(tool.description || '').trim(),
      inputSchema:
        tool.inputSchema && typeof tool.inputSchema === 'object'
          ? tool.inputSchema
          : undefined,
    }))
    .filter((tool) => tool.name);
}

function textFromToolResult(result: unknown): string {
  const content = (result as { content?: Array<{ text?: string }> } | null)?.content;
  if (Array.isArray(content)) {
    const text = content
      .map((part) => (typeof part?.text === 'string' ? part.text : ''))
      .join('\n')
      .trim();
    if (text) return text;
  }
  if (result == null) return '';
  try {
    return JSON.stringify(result);
  } catch {
    return String(result);
  }
}

export async function connectRemoteMcp(options: {
  url: string;
  /** 推荐：由 buildRemoteMcpAuthHeaders 生成 */
  headers?: Record<string, string>;
  /** @deprecated 兼容旧调用；等价于 Authorization Bearer */
  apiKey?: string;
  timeoutMs?: number;
}): Promise<RemoteMcpSession> {
  const timeoutMs = options.timeoutMs ?? 20_000;
  const endpointUrl = normalizeRemoteMcpUrl(options.url);
  const authHeaders = resolveAuthHeaders(options);
  let lastError: Error | null = null;

  for (const protocolVersion of PROTOCOL_CANDIDATES) {
    try {
      const init = await postRpc({
        url: endpointUrl,
        authHeaders,
        sessionId: null,
        timeoutMs,
        body: {
          jsonrpc: '2.0',
          id: 1,
          method: 'initialize',
          params: {
            protocolVersion,
            capabilities: {},
            clientInfo: { name: 'onetap', version: '1.0.0' },
          },
        },
      });
      // 天眼查等会回 Mcp-Session-Id；水滴等可无 Session 仍能 tools/list
      const sessionId = init.sessionId;
      await postRpc({
        url: endpointUrl,
        authHeaders,
        sessionId,
        timeoutMs,
        body: { jsonrpc: '2.0', method: 'notifications/initialized' },
      }).catch(() => null);

      let nextId = 2;
      let listed;
      try {
        listed = await postRpc({
          url: endpointUrl,
          authHeaders,
          sessionId,
          timeoutMs,
          body: { jsonrpc: '2.0', id: nextId++, method: 'tools/list', params: {} },
        });
      } catch (listError) {
        const detail =
          listError instanceof Error ? listError.message : String(listError);
        if (!sessionId) {
          throw new Error(
            `MCP initialize 未返回 Mcp-Session-Id，且 tools/list 失败（${endpointUrl}）：${detail}`
          );
        }
        throw listError;
      }
      const tools = toolsFromResult(listed.message?.result);
      const listedNames = new Set(tools.map((tool) => tool.name));

      const listTools = async () => tools;

      const callTool = async (name: string, args: Record<string, unknown>) => {
        if (listedNames.size > 0 && !listedNames.has(name)) {
          throw new Error(`MCP 没有工具 ${name}`);
        }
        const called = await postRpc({
          url: endpointUrl,
          authHeaders,
          sessionId,
          timeoutMs,
          body: {
            jsonrpc: '2.0',
            id: nextId++,
            method: 'tools/call',
            params: { name, arguments: args },
          },
        });
        const result = called.message?.result as { isError?: boolean } | undefined;
        const text = textFromToolResult(result);
        if (result?.isError) {
          throw new Error(text || 'MCP 工具执行失败');
        }
        return text;
      };

      return { listTools, callTool };
    } catch (error) {
      lastError = error instanceof Error ? error : new Error(String(error));
    }
  }

  throw lastError || new Error('连接 MCP 失败');
}

export async function listRemoteMcpTools(options: {
  url: string;
  headers?: Record<string, string>;
  apiKey?: string;
  timeoutMs?: number;
}): Promise<McpToolInfo[]> {
  const session = await connectRemoteMcp(options);
  return session.listTools();
}
