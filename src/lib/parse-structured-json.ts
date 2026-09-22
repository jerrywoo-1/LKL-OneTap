/** 从 LLM 原始输出中提取 JSON 对象（兼容 markdown 代码块与嵌套字符串） */
export function parseStructuredJson(raw: string): unknown {
  const extractTopLevelObjects = (text: string): string[] => {
    const results: string[] = [];
    let depth = 0;
    let start = -1;
    let inString = false;
    let escaped = false;

    for (let i = 0; i < text.length; i++) {
      const ch = text[i];
      if (inString) {
        if (escaped) {
          escaped = false;
        } else if (ch === '\\') {
          escaped = true;
        } else if (ch === '"') {
          inString = false;
        }
        continue;
      }

      if (ch === '"') {
        inString = true;
        continue;
      }
      if (ch === '{') {
        if (depth === 0) start = i;
        depth++;
        continue;
      }
      if (ch === '}') {
        depth--;
        if (depth === 0 && start >= 0) {
          results.push(text.slice(start, i + 1));
          start = -1;
        }
      }
    }
    return results;
  };

  const candidates: string[] = [];
  const trimmed = raw.trim();
  candidates.push(trimmed);

  const fenced = trimmed.match(/```json\s*([\s\S]*?)\s*```/i);
  if (fenced?.[1]) candidates.push(fenced[1].trim());

  const code = trimmed.match(/```\s*([\s\S]*?)\s*```/);
  if (code?.[1]) candidates.push(code[1].trim());

  const objectLike = trimmed.match(/\{[\s\S]*\}/);
  if (objectLike?.[0]) candidates.push(objectLike[0].trim());
  candidates.push(...extractTopLevelObjects(trimmed));

  for (const c of candidates) {
    try {
      const parsed = JSON.parse(c);
      if (typeof parsed === 'string') {
        try {
          return JSON.parse(parsed);
        } catch {
          return parsed;
        }
      }
      if (parsed && typeof parsed === 'object') {
        const obj = parsed as Record<string, unknown>;
        if (typeof obj.data === 'string') {
          try {
            return JSON.parse(obj.data);
          } catch {
            // ignore and continue
          }
        }
      }
      return parsed;
    } catch {
      // try next candidate
    }
  }

  throw new Error('无法从模型输出中提取有效JSON');
}
