/**
 * 从流式 chunk 提取增量文本。
 * 部分上游会先推送逐 token 增量，再推送一次累积全文；若二者前缀不一致，
 * 直接拼接会导致「会排查解答我是拉卡拉…」这类语序错乱。
 *
 * 另：OxAgent 原文拼装会按固定长度切片推送（互不为前缀），必须追加而非覆盖，
 * 否则界面只剩最后一片（表现为只看到「同系列其它接口 / 参考」）。
 */

function normalizeChunk(s: string): string {
  return s.replace(/\s+/g, ' ').trim();
}

export type StreamDeltaResult = {
  delta: string;
  next: string;
  /** 用 incoming 覆盖已展示内容（completed 全文与 delta 累积不一致时） */
  replace?: boolean;
};

/** 扣子 delta 为增量、completed 为从头全文时，识别「重启发全文」 */
function looksLikeRestartedFullText(accumulated: string, incoming: string): boolean {
  if (!accumulated || !incoming || incoming.startsWith(accumulated)) {
    return false;
  }
  const headLen = Math.min(28, accumulated.length, incoming.length);
  if (headLen < 14) return false;
  if (accumulated.slice(0, headLen) !== incoming.slice(0, headLen)) {
    return false;
  }
  return incoming.length >= accumulated.length * 0.65;
}

export function extractStreamDelta(
  accumulated: string,
  incoming: string
): StreamDeltaResult {
  if (!incoming) {
    return { delta: '', next: accumulated };
  }
  if (!accumulated) {
    return { delta: incoming, next: incoming };
  }
  if (incoming === accumulated) {
    return { delta: '', next: accumulated };
  }
  if (incoming.startsWith(accumulated)) {
    const suffix = incoming.slice(accumulated.length);
    if (!suffix) {
      return { delta: '', next: incoming };
    }
    if (normalizeChunk(suffix) === normalizeChunk(accumulated)) {
      return { delta: '', next: incoming };
    }
    return { delta: suffix, next: incoming };
  }
  // 仅跳过「很短且已出现过」的重传碎片；长切片即使碰巧是子串也要追加
  // （否则 RAG 定长切片遇到重复字符/表格行会被误判丢弃）
  if (incoming.length <= 48 && accumulated.includes(incoming)) {
    return { delta: '', next: accumulated };
  }
  if (incoming.length >= accumulated.length && incoming.endsWith(accumulated)) {
    const prefix = incoming.slice(0, incoming.length - accumulated.length);
    if (normalizeChunk(prefix) === normalizeChunk(accumulated)) {
      return { delta: '', next: incoming };
    }
  }
  if (looksLikeRestartedFullText(accumulated, incoming)) {
    return { delta: '', next: incoming, replace: true };
  }

  // 真增量切片（OpenAI delta / RAG / remote_mcp 定长片）：互不为前缀 → 追加
  // 阈值需覆盖 RAG(~120) 与 guidance-remote-mcp finish 分片(~800)
  if (
    !incoming.startsWith(accumulated) &&
    !accumulated.startsWith(incoming) &&
    !accumulated.includes(incoming) &&
    incoming.length <= 2048
  ) {
    return { delta: incoming, next: accumulated + incoming };
  }

  // 仅当共享开头时才视为「completed 重发全文」；否则追加，避免长切片冲掉前文
  if (incoming.length >= accumulated.length * 0.75 && accumulated.length >= 20) {
    const headLen = Math.min(24, accumulated.length, incoming.length);
    if (accumulated.slice(0, headLen) === incoming.slice(0, headLen)) {
      return { delta: '', next: incoming, replace: true };
    }
  }
  return { delta: incoming, next: accumulated + incoming };
}

/**
 * 对完整回复做保守去重（连续重复段落、整段首尾重复、重复开头署名）。
 */
export function dedupeAssistantReply(text: string): string {
  const trimmed = text.trim();
  if (!trimmed) return text;

  const signature = '我是拉卡拉开放平台';
  const firstIdx = trimmed.indexOf(signature);
  if (firstIdx >= 0) {
    const secondIdx = trimmed.indexOf(signature, firstIdx + signature.length);
    if (secondIdx > firstIdx + 16) {
      const part1 = trimmed.slice(0, secondIdx).trim();
      const part2 = trimmed.slice(secondIdx).trim();
      return part2.length >= part1.length ? part2 : part1;
    }
  }

  if (trimmed.length >= 40) {
    const mid = Math.floor(trimmed.length / 2);
    const first = trimmed.slice(0, mid).trim();
    const second = trimmed.slice(mid).trim();
    if (first && first === second) {
      return first;
    }
  }

  const paragraphs = trimmed.split(/\n{2,}/);
  if (paragraphs.length < 2) return text;

  const kept: string[] = [];
  let prevNorm = '';
  let removed = false;

  for (const p of paragraphs) {
    const norm = normalizeChunk(p);
    if (!norm) continue;
    if (norm === prevNorm) {
      removed = true;
      continue;
    }
    kept.push(p);
    prevNorm = norm;
  }

  return removed ? kept.join('\n\n') : text;
}
