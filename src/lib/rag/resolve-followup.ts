/**
 * RAG 多轮指代：从近期对话还原「当前在聊哪个接口」，供检索与事实题拼装使用。
 */

export type HistoryItem = { role: string; content: string };

export type ConversationFocus = {
  apiId?: string;
  title?: string;
  /** 最近一轮较完整的用户问法，便于补全短追问 */
  lastSubstantiveUserQuery?: string;
  /** 最近助手回复中提到的字段名（snake_case 等） */
  recentFields?: string[];
};

const FOLLOWUP_RE =
  /^(那|然后|还有|接着|另外|再问|请问)?\s*(它|这个|该|上面|前述|刚才|同个|同一个)?\s*(接口|api)?\s*(的)?\s*(请求参数|响应|返回|出参|入参|参数|字段|错误码|路径|地址|url|使用说明|注意事项|怎么用|如何调用)?\s*(有哪些|是什么|呢|吗)?\s*[？?！!。.]*$/i;

const PRONOUN_RE =
  /它的|这个接口|该接口|上面的|刚才的|同一个接口|前述接口|这个 api|该 api|这个字段|该字段|上面的字段|前述字段|这个参数|该参数|上面的参数/i;

const SHORT_FACTOID_RE =
  /^(请求参数|响应|返回|出参|入参|参数|字段|错误码|路径|地址|url|使用说明|注意事项)(有哪些|是什么)?[？?！!。.]*$/i;

/** 「这个字段的用途是啥」「该参数什么意思」等指代 + 用途类追问 */
const FIELD_PURPOSE_RE =
  /(这个|该|上面的|前述的|刚才的)?\s*(字段|参数|入参|出参).{0,12}(用途|作用|含义|意思|干嘛|干什么|用来|做什么|是啥|是什么)/i;

const DEICTIC_FIELD_RE =
  /^(那|然后|还有|接着|另外|再问|请问)?.*(这个|该|上面|前述|刚才).{0,6}(字段|参数|入参|出参).{0,24}(呢|吗|？|\?)?\s*$/i;

export function needsFollowupResolution(query: string): boolean {
  const q = query.trim();
  if (!q) return false;
  if (FOLLOWUP_RE.test(q)) return true;
  if (PRONOUN_RE.test(q)) return true;
  if (FIELD_PURPOSE_RE.test(q) && q.length <= 40) return true;
  if (DEICTIC_FIELD_RE.test(q) && q.length <= 40) return true;
  if (q.length <= 16 && SHORT_FACTOID_RE.test(q)) return true;
  // 「那响应呢」「参数呢」等极短追问
  if (q.length <= 12 && /参数|响应|返回|错误码|路径|url|地址|说明|字段/.test(q)) {
    return true;
  }
  // 「这个…呢/吗」且较短：多半在指上文
  if (
    q.length <= 24 &&
    /^(那|然后|还有)?.*(它|这个|该|上面|刚才|前述)/.test(q) &&
    /字段|参数|用途|含义|意思|呢|吗|说明/.test(q)
  ) {
    return true;
  }
  return false;
}

function uniqKeepOrder(items: string[]): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const raw of items) {
    const v = raw.trim();
    if (!v) continue;
    const key = v.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(v);
  }
  return out;
}

/** 从助手回复中抽取近期提到的字段名，供「这个字段」类追问锚定 */
export function extractRecentFieldsFromText(text: string): string[] {
  const src = String(text || '');
  const fromTicks = [...src.matchAll(/`([a-z][a-z0-9_]{2,47})`/gi)].map((m) => m[1]);
  const fromBoldCode = [...src.matchAll(/\*\*`?([a-z][a-z0-9_]{2,47})`?\*\*/gi)].map(
    (m) => m[1]
  );
  const skip = /^(http|https|json|null|true|false|post|get|put|api|url)$/i;
  return uniqKeepOrder([...fromTicks, ...fromBoldCode])
    .filter((f) => !skip.test(f))
    .slice(0, 16);
}

function extractFocusFromAssistant(text: string): ConversationFocus | null {
  const ref = text.match(/参考：\s*`([^`]+)`/);
  const mdRef = text.match(/参考：\s*\[([^\]]+)\]\((https?:\/\/[^)]+)\)/);
  const named = text.match(/根据知识库「([^」]+)」\s*（\s*`([^`]+)`\s*）/);
  const titled = text.match(/根据知识库「([^」]+)」/);
  const mdNamed = text.match(
    /根据知识库「([^」]+)」\s*（\s*\[[^\]]+\]\((https?:\/\/[^)]+)\)\s*）/
  );
  let apiId = (named?.[2] || ref?.[1] || '').trim();
  // 忽略内部 u:hash，避免当作接口焦点
  if (/^u:[a-f0-9]+/i.test(apiId)) apiId = '';
  const title = (
    mdNamed?.[1] ||
    named?.[1] ||
    titled?.[1] ||
    mdRef?.[1] ||
    ''
  ).trim();
  const recentFields = extractRecentFieldsFromText(text);
  if (!apiId && !title && recentFields.length === 0) return null;
  return {
    apiId: apiId || undefined,
    title: title || undefined,
    recentFields: recentFields.length ? recentFields : undefined,
  };
}

function isSubstantiveUserQuery(text: string): boolean {
  const t = text.trim();
  if (t.length < 6) return false;
  if (needsFollowupResolution(t) && t.length <= 24) return false;
  return /接口|参数|字段|收银台|扫码|退货|分账|创建|查询|关单|支付|下单|api|url|路径/.test(
    t
  );
}

/** 从近几轮对话提取当前焦点接口 */
export function extractConversationFocus(history: HistoryItem[]): ConversationFocus {
  const focus: ConversationFocus = {};
  const recent = history.slice(-12);

  for (let i = recent.length - 1; i >= 0; i--) {
    const item = recent[i];
    const content = String(item.content || '').trim();
    if (!content) continue;

    if (item.role === 'assistant') {
      const fromAsst = extractFocusFromAssistant(content);
      if (fromAsst) {
        if (!focus.apiId && fromAsst.apiId) focus.apiId = fromAsst.apiId;
        if (!focus.title && fromAsst.title) focus.title = fromAsst.title;
        if (!focus.recentFields?.length && fromAsst.recentFields?.length) {
          focus.recentFields = fromAsst.recentFields;
        }
      }
    }

    if (
      (item.role === 'user' || item.role === 'human') &&
      !focus.lastSubstantiveUserQuery &&
      isSubstantiveUserQuery(content)
    ) {
      focus.lastSubstantiveUserQuery = content.slice(0, 200);
    }

    if (
      (focus.apiId || focus.title) &&
      focus.lastSubstantiveUserQuery &&
      focus.recentFields?.length
    ) {
      break;
    }
  }

  return focus;
}

export type ResolvedRagQuery = {
  /** 用户原始问题（展示/拼装意图仍以它为主） */
  originalQuery: string;
  /** 检索与 embedding 用的补全问句 */
  retrievalQuery: string;
  /** 拼装/意图用的问句（追问时并入焦点接口名） */
  answerQuery: string;
  focus: ConversationFocus;
  resolved: boolean;
};

/**
 * 将「那它的响应呢 / 这个字段用途」补全为带焦点接口的检索问句。
 */
export function resolveRagQuery(
  message: string,
  history: HistoryItem[] = []
): ResolvedRagQuery {
  const originalQuery = message.trim();
  const focus = extractConversationFocus(history);
  const hasFocus = Boolean(
    focus.apiId ||
      focus.title ||
      focus.lastSubstantiveUserQuery ||
      (focus.recentFields && focus.recentFields.length > 0)
  );

  if (!needsFollowupResolution(originalQuery) || !hasFocus) {
    return {
      originalQuery,
      retrievalQuery: originalQuery,
      answerQuery: originalQuery,
      focus,
      resolved: false,
    };
  }

  const fieldHint =
    /字段|参数|入参|出参|用途|含义|意思/.test(originalQuery) && focus.recentFields?.length
      ? focus.recentFields.slice(0, 8).join(' ')
      : '';

  const subject =
    [focus.title, focus.apiId].filter(Boolean).join(' ') ||
    focus.lastSubstantiveUserQuery ||
    '';

  const answerQuery = subject
    ? `${subject} ${originalQuery}`.trim()
    : originalQuery;
  const retrievalQuery = [
    focus.title,
    focus.apiId,
    focus.lastSubstantiveUserQuery,
    fieldHint,
    originalQuery,
  ]
    .filter(Boolean)
    .join(' ')
    .trim();

  return {
    originalQuery,
    retrievalQuery: retrievalQuery || originalQuery,
    answerQuery: answerQuery || originalQuery,
    focus,
    resolved: true,
  };
}
