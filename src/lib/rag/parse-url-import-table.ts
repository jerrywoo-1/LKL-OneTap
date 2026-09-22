import { normalizeKnowledgeUrl } from '@/lib/rag/normalize-url';

/**
 * 解析批量「文档名称 + 链接」粘贴文本（Excel/表格复制、TSV、CSV）。
 */

export type UrlImportRow = {
  title: string;
  url: string;
  /** 1-based 原始行号（便于报错） */
  line: number;
};

const URL_RE = /https?:\/\/[^\s,，|;]+/i;

function looksLikeHeader(title: string, url: string): boolean {
  const t = title.toLowerCase();
  const u = url.toLowerCase();
  const titleHeader = /^(名称|标题|文档名|接口名|接口文档|name|title|文档名称)$/i.test(
    title.trim()
  );
  const urlHeader =
    /^(链接|地址|url|link|文档链接|官网链接)$/i.test(url.trim()) ||
    (!URL_RE.test(url) && /^(链接|地址|url|link)/i.test(u));
  return titleHeader || (t.includes('名称') && u.includes('链接'));
}

function extractUrl(raw: string): string | null {
  const m = raw.match(URL_RE);
  if (!m) return null;
  // 保留 hash 路由（拉卡拉 SPA）；仅去掉尾部中文标点
  return m[0].replace(/[)\]}>，。；;]+$/u, '');
}

function splitFields(line: string): string[] {
  if (line.includes('\t')) {
    return line.split('\t').map((s) => s.trim()).filter(Boolean);
  }
  // 中文逗号 / 英文逗号 / 竖线
  if (/[,，|;]/.test(line) && URL_RE.test(line)) {
    const url = extractUrl(line);
    if (url) {
      const before = line.slice(0, line.indexOf(url)).replace(/[,，|;]\s*$/, '').trim();
      return before ? [before, url] : [url];
    }
  }
  // 名称 空格 URL
  const url = extractUrl(line);
  if (url) {
    const before = line.slice(0, line.indexOf(url)).trim();
    return before ? [before, url] : [url];
  }
  return [line.trim()];
}

/**
 * 从粘贴文本解析出 {title, url} 列表；自动去重（同规范化 URL 保留首条）。
 */
export function parseUrlImportTable(raw: string): {
  rows: UrlImportRow[];
  skipped: Array<{ line: number; reason: string; text: string }>;
} {
  const lines = String(raw || '')
    .replace(/^\uFEFF/, '')
    .split(/\r?\n/);
  const rows: UrlImportRow[] = [];
  const skipped: Array<{ line: number; reason: string; text: string }> = [];
  const seenUrl = new Set<string>();

  for (let i = 0; i < lines.length; i++) {
    const lineNo = i + 1;
    const text = lines[i].trim();
    if (!text) continue;

    const parts = splitFields(text);
    let title = '';
    let url = '';

    if (parts.length >= 2) {
      url = extractUrl(text) || extractUrl(parts[parts.length - 1]) || '';
      if (url) {
        title = parts
          .filter((p) => !p.includes(url) && extractUrl(p) !== url)
          .join(' ')
          .trim();
        if (!title) {
          const idx = text.indexOf(url);
          title = text.slice(0, idx).replace(/[,，|\t;]+$/g, '').trim();
        }
      } else {
        title = parts[0];
        url = parts[1];
      }
    } else {
      url = extractUrl(parts[0] || '') || '';
      title = url ? '' : parts[0] || '';
    }

    if (!url || !URL_RE.test(url)) {
      skipped.push({ line: lineNo, reason: '未识别到有效 http(s) 链接', text });
      continue;
    }

    if (looksLikeHeader(title || '名称', url)) {
      skipped.push({ line: lineNo, reason: '疑似表头，已跳过', text });
      continue;
    }

    let canon: string;
    try {
      canon = normalizeKnowledgeUrl(url);
    } catch {
      skipped.push({ line: lineNo, reason: '链接格式无效', text });
      continue;
    }

    const key = canon.toLowerCase();
    if (seenUrl.has(key)) {
      skipped.push({ line: lineNo, reason: '与上文重复链接', text });
      continue;
    }
    seenUrl.add(key);

    rows.push({
      title: (title || '').trim().slice(0, 256),
      url: canon,
      line: lineNo,
    });
  }

  return { rows, skipped };
}
