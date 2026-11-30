/**
 * 将对话附件物化为：可注入提示的文本 + 可供视觉模型的图片 data URL。
 */
import JSZip from 'jszip';
import type { ChatAttachment } from '@/lib/chat-attachments';
import { parseXlsxRows } from '@/lib/skills/artifact/parse-spreadsheet-table';

const TEXT_BUDGET = 24_000;

export type MaterializedAttachments = {
  /** 拼进用户问题的文本块（文档摘录等） */
  textBlocks: string[];
  /** 视觉模型用的图片 data URL */
  imageDataUrls: string[];
  /** 无法解析时的说明 */
  notes: string[];
};

function dataUrlToBuffer(dataUrl: string): Buffer {
  const comma = dataUrl.indexOf(',');
  const b64 = comma >= 0 ? dataUrl.slice(comma + 1) : dataUrl;
  return Buffer.from(b64, 'base64');
}

function clipText(text: string, max = TEXT_BUDGET): string {
  const t = text.replace(/\u0000/g, '').trim();
  if (t.length <= max) return t;
  return `${t.slice(0, max)}\n…（已截断）`;
}

function decodeUtf8(buf: Buffer): string {
  return clipText(buf.toString('utf8'));
}

function stripXml(xml: string): string {
  return clipText(
    xml
      .replace(/<w:tab\b[^:]*\/>/gi, '\t')
      .replace(/<\/w:p>/gi, '\n')
      .replace(/<[^>]+>/g, '')
      .replace(/&lt;/g, '<')
      .replace(/&gt;/g, '>')
      .replace(/&amp;/g, '&')
      .replace(/&quot;/g, '"')
      .replace(/&#39;/g, "'")
      .replace(/[ \t]+\n/g, '\n')
      .replace(/\n{3,}/g, '\n\n')
  );
}

async function extractDocx(buf: Buffer): Promise<string> {
  const zip = await JSZip.loadAsync(buf);
  const doc = zip.file('word/document.xml');
  if (!doc) throw new Error('无效的 Word 文件');
  return stripXml(await doc.async('string'));
}

function extractPdfTextRough(buf: Buffer): string {
  const raw = buf.toString('latin1');
  const chunks: string[] = [];
  const streamRe = /stream\r?\n([\s\S]*?)endstream/g;
  let m: RegExpExecArray | null;
  while ((m = streamRe.exec(raw))) {
    const body = m[1] || '';
    const texts = [...body.matchAll(/\((?:\\.|[^\\)])*\)/g)].map((x) =>
      x[0]
        .slice(1, -1)
        .replace(/\\n/g, '\n')
        .replace(/\\r/g, '')
        .replace(/\\t/g, '\t')
        .replace(/\\\(/g, '(')
        .replace(/\\\)/g, ')')
        .replace(/\\\\/g, '\\')
    );
    if (texts.length) chunks.push(texts.join(''));
  }
  const joined = chunks.join('\n').replace(/[^\S\n]+/g, ' ').trim();
  return clipText(joined);
}

/** 粗抽 PDF 常把压缩流当正文，需丢掉乱码，避免误导模型 */
function looksLikePdfGarbage(text: string): boolean {
  const sample = text.slice(0, 800);
  if (!sample) return true;
  const weird = sample.replace(
    /[\t\n\r\x20-\x7e\u4e00-\u9fff\u3000-\u303f\uff00-\uffef]/g,
    ''
  );
  if (weird.length / sample.length > 0.25) return true;
  const replacement = (sample.match(/\uFFFD/g) || []).length;
  if (replacement >= 8) return true;
  // 几乎没有汉字/字母数字 → 多半是二进制噪声
  const meaningful = (
    sample.match(/[A-Za-z0-9\u4e00-\u9fff]/g) || []
  ).length;
  return meaningful < 24;
}

function rowsToMarkdown(rows: string[][], maxRows = 80): string {
  const slice = rows.slice(0, maxRows);
  if (!slice.length) return '（空表）';
  const width = Math.min(
    12,
    Math.max(...slice.map((r) => r.length), 1)
  );
  const norm = slice.map((r) =>
    Array.from({ length: width }, (_, i) => String(r[i] ?? '').replace(/\|/g, '\\|'))
  );
  const head = norm[0] || Array.from({ length: width }, () => '');
  const lines = [
    `| ${head.join(' | ')} |`,
    `| ${head.map(() => '---').join(' | ')} |`,
    ...norm.slice(1).map((r) => `| ${r.join(' | ')} |`),
  ];
  if (rows.length > maxRows) {
    lines.push(`\n…共 ${rows.length} 行，已截断`);
  }
  return clipText(lines.join('\n'));
}

async function extractOne(
  att: ChatAttachment
): Promise<{ text?: string; image?: string; note?: string }> {
  const mime = String(att.mime || '').toLowerCase();
  const name = att.name || 'file';
  const lower = name.toLowerCase();

  if (att.kind === 'image' || mime.startsWith('image/') || att.dataUrl.startsWith('data:image/')) {
    return { image: att.dataUrl };
  }

  const buf = dataUrlToBuffer(att.dataUrl);

  if (
    mime === 'application/pdf' ||
    lower.endsWith('.pdf')
  ) {
    const text = extractPdfTextRough(buf);
    if (text.length >= 40 && !looksLikePdfGarbage(text)) {
      return { text: `【附件 ${name} · PDF 摘录】\n${text}` };
    }
    return {
      note: `附件「${name}」为 PDF（${buf.length} bytes），本机粗抽无法得到可读正文（扫描件或压缩流）。文件已在聊天会话中，应由文档解析连接器 / OCR 处理，不要向用户索要本机路径。`,
    };
  }

  if (
    mime.includes('wordprocessingml') ||
    lower.endsWith('.docx')
  ) {
    try {
      const text = await extractDocx(buf);
      if (!text) {
        return { note: `附件「${name}」Word 正文为空。` };
      }
      return { text: `【附件 ${name} · Word】\n${text}` };
    } catch (error) {
      return {
        note: `附件「${name}」Word 解析失败：${
          error instanceof Error ? error.message : '未知错误'
        }`,
      };
    }
  }

  if (
    mime.includes('spreadsheetml') ||
    lower.endsWith('.xlsx')
  ) {
    try {
      const rows = await parseXlsxRows(buf);
      return {
        text: `【附件 ${name} · Excel】\n${rowsToMarkdown(rows)}`,
      };
    } catch (error) {
      return {
        note: `附件「${name}」Excel 解析失败：${
          error instanceof Error ? error.message : '未知错误'
        }`,
      };
    }
  }

  if (
    mime.startsWith('text/') ||
    mime === 'application/json' ||
    /\.(txt|md|markdown|csv|tsv|json)$/i.test(lower)
  ) {
    const text = decodeUtf8(buf);
    if (!text) return { note: `附件「${name}」内容为空。` };
    return { text: `【附件 ${name}】\n${text}` };
  }

  return {
    note: `已收到附件「${name}」（${mime || '未知类型'}），当前无法解析正文。`,
  };
}

export async function materializeChatAttachments(
  attachments: ChatAttachment[] | null | undefined
): Promise<MaterializedAttachments> {
  const list = Array.isArray(attachments) ? attachments : [];
  const textBlocks: string[] = [];
  const imageDataUrls: string[] = [];
  const notes: string[] = [];

  for (const att of list) {
    try {
      const part = await extractOne(att);
      if (part.image) imageDataUrls.push(part.image);
      if (part.text) textBlocks.push(part.text);
      if (part.note) notes.push(part.note);
    } catch (error) {
      notes.push(
        `附件「${att.name}」处理失败：${
          error instanceof Error ? error.message : '未知错误'
        }`
      );
    }
  }

  return { textBlocks, imageDataUrls, notes };
}

/** 拼装带附件上下文的纯文本用户消息（供检索 / 非视觉路径） */
export function composeMessageWithAttachmentText(
  message: string,
  materialized: MaterializedAttachments
): string {
  const parts = [message.trim()];
  if (materialized.textBlocks.length) {
    parts.push(materialized.textBlocks.join('\n\n'));
  }
  if (materialized.notes.length) {
    parts.push(materialized.notes.join('\n'));
  }
  if (materialized.imageDataUrls.length) {
    parts.push(
      `（用户同时上传了 ${materialized.imageDataUrls.length} 张图片，请结合图片内容回答。）`
    );
  }
  return parts.filter(Boolean).join('\n\n');
}
