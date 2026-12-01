/**
 * 对话内「引用历史消息」：把选定消息正文并入本轮用户输入，供模型/Skill 看到。
 * 若引用文案含 /uploads/… 交付链接，可解析并写入 skillContext。
 */
import type { SkillContext } from '@/lib/skills/types';
import { registerArtifactFromContext } from '@/lib/skills/session-artifacts';
import {
  isReconSpreadsheetUrl,
  recoverReconFileName,
  recoverReconSpreadsheetUrl,
} from '@/lib/skills/recon-file-url';

export type ChatMessageQuote = {
  messageId: string;
  role: 'user' | 'assistant';
  content: string;
};

export type QuotedUploadFile = {
  filePublicUrl: string;
  fileName?: string;
};

const QUOTE_BODY_MAX = 2000;
const QUOTE_PREVIEW_MAX = 160;

export function truncateQuoteContent(content: string, max = QUOTE_BODY_MAX): string {
  const t = String(content || '').trim();
  if (!t) return '';
  if (t.length <= max) return t;
  return `${t.slice(0, max)}…`;
}

export function quotePreviewLine(content: string, max = QUOTE_PREVIEW_MAX): string {
  return truncateQuoteContent(content.replace(/\s+/g, ' '), max);
}

export function formatQuotedMessageBlock(quote: ChatMessageQuote): string {
  const who = quote.role === 'assistant' ? '助手' : '用户';
  const body = truncateQuoteContent(quote.content, QUOTE_BODY_MAX);
  return [`【引用本对话 · ${who}】`, body, '——'].join('\n');
}

/** 发送给后端的完整用户文案（引用块 + 本轮输入） */
export function buildMessageWithQuote(
  userText: string,
  quote: ChatMessageQuote | null | undefined
): string {
  const text = String(userText || '').trim();
  if (!quote?.content?.trim()) return text;
  const block = formatQuotedMessageBlock(quote);
  return text ? `${block}\n${text}` : block;
}

/**
 * 拆开「引用块 + 本轮用户话术」。
 * 意图/槽位/taskId 必须用 userText，避免把助手旧文案里的「生成/下载/taskId」当成新指令。
 */
export function splitQuotedChatMessage(message: string): {
  hasQuote: boolean;
  quoteBody: string;
  userText: string;
} {
  const full = String(message || '');
  const headerRe = /^【引用本对话[^\]]*】\r?\n/;
  if (!headerRe.test(full)) {
    return { hasQuote: false, quoteBody: '', userText: full.trim() };
  }
  const withoutHeader = full.replace(headerRe, '');
  const sep = '\n——';
  const idx = withoutHeader.indexOf(sep);
  if (idx < 0) {
    return {
      hasQuote: true,
      quoteBody: withoutHeader.trim(),
      userText: '',
    };
  }
  return {
    hasQuote: true,
    quoteBody: withoutHeader.slice(0, idx).trim(),
    userText: withoutHeader
      .slice(idx + sep.length)
      .replace(/^\r?\n/, '')
      .trim(),
  };
}

/** 本轮是否应优先使用引用气泡里的已落地文件（而非重新查 taskId） */
export function quotedMessageHasUploadFile(message: string): boolean {
  const split = splitQuotedChatMessage(message);
  if (!split.hasQuote) return Boolean(extractUploadFileFromText(message));
  return Boolean(extractUploadFileFromText(split.quoteBody));
}

function decodeUploadPath(raw: string): string {
  let s = raw.trim();
  s = s.replace(/[.,;:!?，。；：！？]+$/g, '');
  try {
    s = decodeURIComponent(s);
  } catch {
    /* keep */
  }
  return s;
}

function fileNameFromUploadUrl(url: string): string {
  const base = url.split('/').pop() || '';
  return base.replace(/^\d+_/, '') || base;
}

/** 从消息正文解析首个可预览的 uploads 文件链接 */
export function extractUploadFileFromText(
  text: string
): QuotedUploadFile | null {
  const raw = String(text || '');
  if (!raw.includes('/uploads/')) return null;

  const re =
    /(?:\[[^\]]*\]\()?(\/uploads\/(?:recon|reports)\/[^\s)\]"'<>]+)/gi;
  let match: RegExpExecArray | null;
  let fallback: QuotedUploadFile | null = null;
  while ((match = re.exec(raw)) !== null) {
    const url = decodeUploadPath(match[1] || match[0]);
    if (!url.startsWith('/uploads/')) continue;
    if (url.includes('..')) continue;
    // recon 下假 html：纠偏为 xlsx；合法 reports html 不当作表格引用
    if (url.startsWith('/uploads/recon/')) {
      const recovered = recoverReconSpreadsheetUrl(url);
      if (recovered && isReconSpreadsheetUrl(recovered)) {
        return {
          filePublicUrl: recovered,
          fileName: recoverReconFileName(fileNameFromUploadUrl(recovered)),
        };
      }
      continue;
    }
    if (url.startsWith('/uploads/reports/') && /\.html?$/i.test(url)) {
      if (!fallback) {
        fallback = {
          filePublicUrl: url,
          fileName: fileNameFromUploadUrl(url),
        };
      }
      continue;
    }
    return {
      filePublicUrl: url,
      fileName: fileNameFromUploadUrl(url),
    };
  }
  return fallback;
}

/**
 * 引用含交付文件时：写入 filePublicUrl，清掉 job/pending/taskId，
 * 避免对账 Skill 误用文件名里的数字当 taskId 去查库。
 */
export function applyQuotedFileToSkillContext(
  ctx: SkillContext | null | undefined,
  quoteContent: string,
  opts?: { skillId?: string }
): SkillContext | null {
  const file = extractUploadFileFromText(quoteContent);
  if (!file) return ctx ?? null;

  const next = { ...(ctx || {}) } as SkillContext & Record<string, unknown>;
  next.filePublicUrl = file.filePublicUrl;
  if (file.fileName) next.fileName = file.fileName;
  next.job = null;
  next.pending = null;
  delete next.taskId;
  delete next.filePath;
  delete next.securityToken;
  delete next.accessKeyId;
  delete next.accessKeySecret;
  delete next.bucketName;
  delete next.endPoint;
  delete next.regionId;
  delete next.requestId;

  return registerArtifactFromContext(next as SkillContext, {
    skillId: opts?.skillId,
    kind: file.filePublicUrl.includes('/reports/')
      ? 'html_report'
      : 'spreadsheet',
  });
}
