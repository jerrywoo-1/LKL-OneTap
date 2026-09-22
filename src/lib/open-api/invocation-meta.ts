/** 对客 Open API 调用元信息（Agent / Skill 共用） */

export type OpenInvocationVia = 'http' | 'mcp' | 'console';

export type LlmTokenUsage = {
  prompt_tokens: number;
  completion_tokens: number;
  total_tokens: number;
};

export function parseLlmTokenUsage(raw: unknown): LlmTokenUsage | null {
  if (!raw || typeof raw !== 'object') return null;
  const u = raw as Record<string, unknown>;
  const prompt = Number(u.prompt_tokens);
  const completion = Number(u.completion_tokens);
  const total = Number(u.total_tokens);
  if (![prompt, completion, total].every((n) => Number.isFinite(n) && n >= 0)) {
    return null;
  }
  return {
    prompt_tokens: Math.round(prompt),
    completion_tokens: Math.round(completion),
    total_tokens: Math.round(total || prompt + completion),
  };
}

export function addLlmTokenUsage(
  a: LlmTokenUsage | null | undefined,
  b: LlmTokenUsage | null | undefined
): LlmTokenUsage | null {
  if (!a && !b) return null;
  if (!a) return b ?? null;
  if (!b) return a;
  return {
    prompt_tokens: a.prompt_tokens + b.prompt_tokens,
    completion_tokens: a.completion_tokens + b.completion_tokens,
    total_tokens: a.total_tokens + b.total_tokens,
  };
}

export function normalizeOpenInvocationVia(
  value: string | null | undefined
): OpenInvocationVia | null {
  if (value === 'http' || value === 'mcp' || value === 'console') return value;
  return null;
}

export function formatOpenInvocationVia(via: string | null | undefined): string {
  if (via === 'mcp') return 'MCP';
  if (via === 'console') return '控制台';
  if (via === 'http') return 'HTTP';
  return '—';
}
