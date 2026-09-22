/** 扣子流式对话 → 前端可展示的处理阶段（不含 Agent 配置改动） */

export type CozeStreamPhase = 'understanding' | 'tool' | 'reasoning' | 'answering';

export interface CozeStreamStatus {
  phase: CozeStreamPhase;
  toolName?: string;
}

export function isCozeStreamPhase(v: unknown): v is CozeStreamPhase {
  return (
    v === 'understanding' ||
    v === 'tool' ||
    v === 'reasoning' ||
    v === 'answering'
  );
}

/** 从 function_call 消息的 content JSON 提取工具名 */
export function parseCozeToolNameFromFunctionCall(content: string): string | null {
  const trimmed = content.trim();
  if (!trimmed.startsWith('{')) return null;
  try {
    const parsed = JSON.parse(trimmed) as { name?: string };
    if (typeof parsed.name === 'string' && parsed.name.trim()) {
      return formatCozeToolDisplayName(parsed.name.trim());
    }
  } catch {
    const nameMatch = trimmed.match(/"name"\s*:\s*"([^"]+)"/);
    if (nameMatch?.[1]) return formatCozeToolDisplayName(nameMatch[1]);
  }
  return null;
}

/** 将扣子插件 id/英文名转为用户可读短标签 */
export function formatCozeToolDisplayName(rawName: string): string {
  const lower = rawName.toLowerCase();
  if (/知识|knowledge|kb|dataset|wiki/.test(lower)) return '知识库';
  if (/search|检索|query|sousuo/.test(lower)) return '检索';
  if (/browser|web|网页|爬/.test(lower)) return '网页查询';
  if (/code|python|脚本/.test(lower)) return '代码工具';

  const segment = rawName.split(/[-_/]/).filter(Boolean)[0] ?? rawName;
  if (segment.length > 16) return '插件';
  return segment;
}

export function formatStreamStatusText(
  status: CozeStreamStatus,
  elapsedSec: number
): string {
  const waitHint = elapsedSec >= 5 ? `（已等待 ${elapsedSec} 秒）` : '';

  switch (status.phase) {
    case 'understanding':
      return `正在理解问题…${waitHint}`;
    case 'tool':
      return status.toolName
        ? `正在调用 ${status.toolName}…${waitHint}`
        : `正在检索相关资料…${waitHint}`;
    case 'reasoning':
      return `正在推理分析…${waitHint}`;
    case 'answering':
      return elapsedSec >= 3 ? `正在生成回答…${waitHint}` : '正在生成回答…';
    default:
      return `正在处理…${waitHint}`;
  }
}

export type SmartChatSseEvent =
  | { type: 'content'; content: string; replace?: boolean; append?: boolean }
  | { type: 'status'; status: CozeStreamStatus }
  | {
      type: 'meta';
      conversationId?: string;
      ragTrace?: RagTrace;
    }
  | { type: 'error'; error: string };

export type RagTraceCitation = {
  apiId: string;
  title: string;
  score: number;
  documentId?: number;
  sourceType?: string;
};

/** OxAgent 检索 / 任务执行过程（供前端「思考/运行过程」展示） */
export type RagTrace = {
  /** rag=知识检索；task=任务型 Skill 执行日志 */
  kind?: 'rag' | 'task';
  steps?: string[];
  retrievalQuery?: string;
  queryRewritten?: boolean;
  reranked?: boolean;
  followupResolved?: boolean;
  answerMode?: string;
  citations?: RagTraceCitation[];
};

function parseRagTraceFromMeta(meta: Record<string, unknown>): RagTrace | undefined {
  const hasSignal =
    typeof meta.retrievalQuery === 'string' ||
    Array.isArray(meta.citations) ||
    typeof meta.answerMode === 'string' ||
    typeof meta.queryRewritten === 'boolean' ||
    typeof meta.reranked === 'boolean' ||
    Array.isArray(meta.steps) ||
    meta.kind === 'task' ||
    meta.kind === 'rag';

  if (!hasSignal) return undefined;

  const citationsRaw = Array.isArray(meta.citations) ? meta.citations : [];
  const citations: RagTraceCitation[] = citationsRaw
    .map((row) => {
      if (!row || typeof row !== 'object') return null;
      const o = row as Record<string, unknown>;
      const title = typeof o.title === 'string' ? o.title : '';
      if (!title && o.apiId == null) return null;
      return {
        apiId: String(o.apiId ?? ''),
        title: title || String(o.apiId ?? '未命名'),
        score: Number(o.score) || 0,
        documentId:
          typeof o.documentId === 'number'
            ? o.documentId
            : o.documentId != null
              ? Number(o.documentId)
              : undefined,
        sourceType: typeof o.sourceType === 'string' ? o.sourceType : undefined,
      };
    })
    .filter(Boolean) as RagTraceCitation[];

  const steps = Array.isArray(meta.steps)
    ? meta.steps.map((s) => String(s)).filter(Boolean)
    : undefined;

  return {
    kind:
      meta.kind === 'task' || meta.answerMode === 'skill'
        ? 'task'
        : meta.kind === 'rag'
          ? 'rag'
          : undefined,
    steps,
    retrievalQuery:
      typeof meta.retrievalQuery === 'string' ? meta.retrievalQuery : undefined,
    queryRewritten:
      typeof meta.queryRewritten === 'boolean' ? meta.queryRewritten : undefined,
    reranked: typeof meta.reranked === 'boolean' ? meta.reranked : undefined,
    followupResolved:
      typeof meta.followupResolved === 'boolean' ? meta.followupResolved : undefined,
    answerMode: typeof meta.answerMode === 'string' ? meta.answerMode : undefined,
    citations: citations.length ? citations : undefined,
  };
}

/** 解析 /api/smart-chat 下发的 SSE JSON 行 */
export function parseSmartChatSsePayload(raw: unknown): SmartChatSseEvent | null {
  if (!raw || typeof raw !== 'object') return null;
  const parsed = raw as Record<string, unknown>;

  if (typeof parsed.error === 'string' && parsed.error) {
    return { type: 'error', error: parsed.error };
  }

  if (parsed.status && typeof parsed.status === 'object') {
    const s = parsed.status as Record<string, unknown>;
    if (isCozeStreamPhase(s.phase)) {
      return {
        type: 'status',
        status: {
          phase: s.phase,
          toolName:
            typeof s.toolName === 'string' && s.toolName.trim()
              ? s.toolName.trim()
              : undefined,
        },
      };
    }
  }

  if (parsed.meta && typeof parsed.meta === 'object') {
    const meta = parsed.meta as Record<string, unknown>;
    const conversationId =
      typeof meta.conversationId === 'string' && meta.conversationId
        ? meta.conversationId
        : undefined;
    const ragTrace = parseRagTraceFromMeta(meta);
    if (conversationId || ragTrace) {
      return { type: 'meta', conversationId, ragTrace };
    }
  }

  if (typeof parsed.content === 'string') {
    return {
      type: 'content',
      content: parsed.content,
      replace: parsed.replace === true,
      append: parsed.append === true,
    };
  }

  return null;
}
