/**
 * 从模型输出中抠 JSON 对象（容错：围栏、前后废话、推理段落、非法 0~1 等）
 */
export function extractJsonObject(raw: string): unknown | null {
  let text = String(raw || '')
    .trim()
    .replace(/^\uFEFF/, '')
    .replace(/^```(?:json)?\s*/i, '')
    .replace(/\s*```$/i, '');

  // 常见照抄提示词：confidence:0~1 → 0.8
  text = text.replace(/:\s*0\s*~\s*1\b/g, ': 0.8');
  // 全角引号
  text = text.replace(/[“”]/g, '"').replace(/[‘’]/g, "'");
  // 推理模型常夹杂：…结论如下：{...} / Intent: {...}
  text = text.replace(
    /(?:最终|结论|输出|答案|JSON|json|结果)[：:]\s*/g,
    ''
  );

  const tryParse = (candidate: string): unknown | null => {
    let c = candidate.trim();
    if (!c.startsWith('{')) return null;
    try {
      return JSON.parse(c);
    } catch {
      c = c.replace(/,\s*([}\]])/g, '$1');
      // 单引号键/值（部分模型）
      try {
        const softened = c.replace(
          /([{,]\s*)'([^']+)'\s*:/g,
          '$1"$2":'
        ).replace(/:\s*'([^']*)'/g, ':"$1"');
        return JSON.parse(softened);
      } catch {
        return null;
      }
    }
  };

  // 优先：整段就是对象
  const direct = tryParse(text);
  if (direct && typeof direct === 'object') return direct;

  // 收集所有平衡 {...}，从后往前试（答案常在推理末尾）
  const blocks: string[] = [];
  for (let i = 0; i < text.length; i++) {
    if (text[i] !== '{') continue;
    let depth = 0;
    let inStr = false;
    let esc = false;
    for (let j = i; j < text.length; j++) {
      const ch = text[j]!;
      if (inStr) {
        if (esc) esc = false;
        else if (ch === '\\') esc = true;
        else if (ch === '"') inStr = false;
        continue;
      }
      if (ch === '"') {
        inStr = true;
        continue;
      }
      if (ch === '{') depth += 1;
      else if (ch === '}') {
        depth -= 1;
        if (depth === 0) {
          blocks.push(text.slice(i, j + 1));
          break;
        }
      }
    }
  }

  for (let i = blocks.length - 1; i >= 0; i--) {
    const parsed = tryParse(blocks[i]!);
    if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
      const o = parsed as Record<string, unknown>;
      // 意图/规划常见字段，避免误吃无关对象
      if (
        o.intent != null ||
        o.kind != null ||
        o.steps != null ||
        o.toolIds != null ||
        o.skillId != null
      ) {
        return parsed;
      }
    }
  }

  // 兜底：任意最后一个可解析对象
  for (let i = blocks.length - 1; i >= 0; i--) {
    const parsed = tryParse(blocks[i]!);
    if (parsed && typeof parsed === 'object') return parsed;
  }

  return null;
}

/**
 * 从模型输出中提炼「思考过程」供气泡展示（去掉最终 JSON）。
 */
export function extractModelThinking(
  raw: string,
  reasoningContent?: string | null,
  max = 8000
): string {
  const parts: string[] = [];
  if (reasoningContent?.trim()) {
    parts.push(reasoningContent.trim());
  }
  let text = String(raw || '').trim();
  if (text) {
    // 去掉可解析的 JSON 块，留下前后叙述
    text = text
      .replace(/```(?:json)?[\s\S]*?```/gi, ' ')
      .replace(/\{[^{}]*(?:\{[^{}]*\}[^{}]*)*\}/g, ' ')
      .replace(/\s+/g, ' ')
      .trim();
    if (text.length >= 8) parts.push(text);
  }
  const merged = parts.join(' / ').replace(/\s+/g, ' ').trim();
  if (!merged) return '';
  return merged.length > max ? `${merged.slice(0, max)}…` : merged;
}

export function previewModelJsonFailure(raw: string, max = 160): string {
  const s = String(raw || '').replace(/\s+/g, ' ').trim();
  if (!s) return '（模型空输出）';
  return s.length > max ? `${s.slice(0, max)}…` : s;
}
