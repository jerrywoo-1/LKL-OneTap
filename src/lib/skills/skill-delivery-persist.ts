/**
 * 会话 Skill 上下文持久化：保留交付摘要，去掉 STS 等密钥。
 * 交付卡片快照可嵌入助手正文（HTML 注释），切会话后仍能还原卡片。
 */
import type { ChatPreviewItem } from '@/lib/chat-preview-types';
import {
  isValidReportPublicUrl,
  normalizeUploadPath,
} from '@/lib/skills/report-public-url';
import {
  isReconSpreadsheetUrl,
  recoverReconFileName,
  recoverReconSpreadsheetUrl,
} from '@/lib/skills/recon-file-url';
import type { SkillContext } from '@/lib/skills/types';

const SECRET_KEY_RE =
  /^(securityToken|accessKeyId|accessKeySecret|accessKey|secret|password|token|private)/i;

/** 写入助手消息末尾；Markdown 渲染不可见，加载时可解析 */
const DELIVERY_MARKER_RE =
  /\n?<!--ontap-delivery:([\s\S]*?)-->\s*$/;

const DELIVERY_SNAPSHOT_KEYS = [
  'filePublicUrl',
  'fileName',
  'fileSize',
  'taskType',
  'taskId',
  'startDate',
  'endDate',
  'reportPublicUrl',
  'reportFileName',
  'reportTitle',
  'reportRowCount',
  /** 本轮下一步建议，切会话后仍可在交付卡展示 */
  'nextSuggestions',
] as const;

const DROP_ROOT_KEYS = new Set([
  'securityToken',
  'accessKeyId',
  'accessKeySecret',
  'expiration',
  'fileLocalPath',
  'filePreview',
]);

/** 用户点「打开上次交付」时的静默指令 */
export const OPEN_LAST_DELIVERY_ACTION = '打开上次交付';

export function sanitizeSkillContextForPersist(
  ctx: SkillContext | Record<string, unknown> | null | undefined
): Record<string, unknown> | null {
  if (!ctx || typeof ctx !== 'object') return null;
  const src = ctx as Record<string, unknown>;
  const out: Record<string, unknown> = {};

  for (const [k, v] of Object.entries(src)) {
    if (DROP_ROOT_KEYS.has(k) || SECRET_KEY_RE.test(k)) continue;
    if (k === 'pending' || k === 'job') {
      // 待确认/进行中任务需要恢复；参数里若有密钥再剥一层
      out[k] = scrubDeep(v);
      continue;
    }
    if (k === 'agentMemory' && v && typeof v === 'object') {
      const mem = v as { slots?: Record<string, unknown>; recentTools?: unknown };
      const slots: Record<string, string> = {};
      if (mem.slots && typeof mem.slots === 'object') {
        for (const [sk, sv] of Object.entries(mem.slots)) {
          if (SECRET_KEY_RE.test(sk) || DROP_ROOT_KEYS.has(sk)) continue;
          if (sv == null || sv === '') continue;
          slots[sk] = String(sv).slice(0, 2000);
        }
      }
      out.agentMemory = {
        slots,
        recentTools: Array.isArray(mem.recentTools)
          ? mem.recentTools.slice(-12)
          : [],
      };
      continue;
    }
    if (k === 'artifacts' && Array.isArray(v)) {
      out.artifacts = scrubDeep(v);
      continue;
    }
    if (typeof v === 'string') {
      out[k] = v.slice(0, 24_000);
      continue;
    }
    if (typeof v === 'number' || typeof v === 'boolean') {
      out[k] = v;
      continue;
    }
    if (v && typeof v === 'object') {
      out[k] = scrubDeep(v);
    }
  }

  return Object.keys(out).length ? out : null;
}

function scrubDeep(value: unknown): unknown {
  if (value == null) return value;
  if (Array.isArray(value)) return value.map(scrubDeep);
  if (typeof value !== 'object') return value;
  const o = value as Record<string, unknown>;
  const next: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(o)) {
    if (SECRET_KEY_RE.test(k) || DROP_ROOT_KEYS.has(k)) continue;
    next[k] = scrubDeep(v);
  }
  return next;
}

export function getDeliveryFilePublicUrl(
  ctx: SkillContext | Record<string, unknown> | null | undefined
): string | null {
  if (!ctx || typeof ctx !== 'object') return null;
  const bag = ctx as Record<string, unknown>;
  const top = typeof bag.filePublicUrl === 'string' ? bag.filePublicUrl.trim() : '';
  if (top.startsWith('/uploads/')) {
    const recovered = recoverReconSpreadsheetUrl(top);
    return recovered || null;
  }
  const mem = bag.agentMemory as { slots?: Record<string, string> } | undefined;
  const fromMem =
    typeof mem?.slots?.filePublicUrl === 'string'
      ? mem.slots.filePublicUrl.trim()
      : '';
  if (fromMem.startsWith('/uploads/')) {
    const recovered = recoverReconSpreadsheetUrl(fromMem);
    return recovered || null;
  }
  return null;
}

export function buildDeliveryPreviewFromContext(
  ctx: SkillContext | Record<string, unknown> | null | undefined
): ChatPreviewItem | null {
  const url = getDeliveryFilePublicUrl(ctx);
  if (!url) return null;
  const bag = (ctx || {}) as Record<string, unknown>;
  const mem = bag.agentMemory as { slots?: Record<string, string> } | undefined;
  const title =
    (typeof bag.fileName === 'string' && bag.fileName.trim()) ||
    mem?.slots?.fileName?.trim() ||
    '对账文件预览';
  return {
    id: `skill-delivery-${url}`,
    type: 'spreadsheet',
    title,
    url,
  };
}

/** HEAD 探测本地上传文件是否仍在（失败则不自动打开） */
export async function deliveryFileStillAvailable(url: string): Promise<boolean> {
  if (!url.startsWith('/uploads/')) return false;
  try {
    const res = await fetch(url, { method: 'HEAD', credentials: 'include' });
    if (res.ok) return true;
    // 部分静态服务不支持 HEAD
    if (res.status === 405 || res.status === 501) {
      const getRes = await fetch(url, {
        method: 'GET',
        credentials: 'include',
        headers: { Range: 'bytes=0-0' },
      });
      return getRes.ok || getRes.status === 206;
    }
    return false;
  } catch {
    return false;
  }
}

function isUploadOrHttpUrl(url: string): boolean {
  return (
    url.startsWith('/uploads/') ||
    /^https?:\/\//i.test(url)
  );
}

/** 正文是否像交付轮次（含历史无 marker 的消息） */
export function isDeliveryAssistantContent(text: string): boolean {
  const raw = String(text || '');
  if (DELIVERY_MARKER_RE.test(raw)) return true;
  if (!/##\s*交付完成/.test(raw)) return false;
  if (!/\]\((?:\/uploads\/|https?:\/\/)/i.test(raw)) return false;
  // 纯讲解里带示例链接的排除：没有任务进度且没有 /uploads/ 产物
  if (!/任务进度/.test(raw) && !/\/uploads\//.test(raw)) return false;
  return true;
}

export function stripDeliverySnapshotMarker(content: string): string {
  return String(content || '').replace(DELIVERY_MARKER_RE, '').trimEnd();
}

/** 从 SkillContext 抽出卡片所需字段（不含密钥） */
export function buildDeliverySnapshot(
  ctx: SkillContext | Record<string, unknown> | null | undefined
): SkillContext | null {
  if (!ctx || typeof ctx !== 'object') return null;
  const bag = ctx as Record<string, unknown>;
  const out: Record<string, unknown> = {};
  for (const key of DELIVERY_SNAPSHOT_KEYS) {
    const v = bag[key];
    if (v == null || v === '') continue;
    if (key === 'nextSuggestions' && Array.isArray(v)) {
      out.nextSuggestions = v
        .map((item) => String(item ?? '').trim().slice(0, 40))
        .filter(Boolean)
        .slice(0, 4);
      continue;
    }
    if (typeof v === 'string') out[key] = v.slice(0, 4000);
    else if (typeof v === 'number' || typeof v === 'boolean') out[key] = v;
  }
  let fileUrl =
    typeof out.filePublicUrl === 'string' ? out.filePublicUrl.trim() : '';
  // 纠偏 recon/*_report.html → .xlsx；仍非表格则丢弃
  if (fileUrl) {
    const recovered = recoverReconSpreadsheetUrl(fileUrl);
    if (recovered && isReconSpreadsheetUrl(recovered)) {
      fileUrl = recovered;
      out.filePublicUrl = recovered;
      if (typeof out.fileName === 'string') {
        out.fileName = recoverReconFileName(out.fileName) || out.fileName;
      }
    } else if (/\.html?$/i.test(fileUrl) || fileUrl.includes('/uploads/recon/')) {
      // 伪造 html 或不合法 recon 路径，勿当作交付表格
      delete out.filePublicUrl;
      delete out.fileName;
      delete out.fileSize;
      fileUrl = '';
    }
  }
  let reportUrl =
    typeof out.reportPublicUrl === 'string' ? out.reportPublicUrl.trim() : '';
  // 丢弃模型编造的假报告路径（须 /uploads/reports/{timestamp}_*.html）
  if (reportUrl && !isValidReportPublicUrl(reportUrl)) {
    delete out.reportPublicUrl;
    delete out.reportFileName;
    delete out.reportTitle;
    delete out.reportRowCount;
    reportUrl = '';
  } else if (reportUrl) {
    out.reportPublicUrl = normalizeUploadPath(reportUrl);
  }
  if (!isUploadOrHttpUrl(fileUrl) && !isUploadOrHttpUrl(reportUrl)) {
    return null;
  }
  const job = bag.job;
  if (job && typeof job === 'object') {
    const status = String((job as { status?: unknown }).status || '').trim();
    out.job = { status: status || 'completed' };
  } else {
    out.job = { status: 'completed' };
  }
  return out as SkillContext;
}

export function embedDeliverySnapshotInContent(
  content: string,
  ctx: SkillContext | Record<string, unknown> | null | undefined
): string {
  const snap = buildDeliverySnapshot(ctx);
  if (!snap) return stripDeliverySnapshotMarker(content);
  const body = stripDeliverySnapshotMarker(content);
  try {
    return `${body}\n\n<!--ontap-delivery:${JSON.stringify(snap)}-->`;
  } catch {
    return body;
  }
}

function parseDeliveryMarker(
  content: string
): { content: string; snapshot: SkillContext | null } {
  const raw = String(content || '');
  const match = raw.match(DELIVERY_MARKER_RE);
  if (!match?.[1]) {
    return { content: raw, snapshot: null };
  }
  const stripped = stripDeliverySnapshotMarker(raw);
  try {
    const parsed = JSON.parse(match[1]) as Record<string, unknown>;
    const snap = buildDeliverySnapshot(parsed);
    return { content: stripped, snapshot: snap };
  } catch {
    return { content: stripped, snapshot: null };
  }
}

/** 无 marker 时从 Markdown 链接回推最小交付上下文 */
export function parseDeliveryContextFromMarkdown(
  content: string
): SkillContext | null {
  if (!isDeliveryAssistantContent(content)) return null;
  const text = stripDeliverySnapshotMarker(content);
  const linkRe = /\[([^\]]*)\]\((\/uploads\/[^)\s]+|https?:\/\/[^)\s]+)\)/gi;
  let filePublicUrl = '';
  let fileName = '';
  let reportPublicUrl = '';
  let reportTitle = '';
  let m: RegExpExecArray | null;
  while ((m = linkRe.exec(text))) {
    const label = (m[1] || '').trim();
    const url = (m[2] || '').trim();
    if (!url) continue;
    if (isValidReportPublicUrl(url)) {
      if (!reportPublicUrl) {
        reportPublicUrl = normalizeUploadPath(url);
        reportTitle = label || 'HTML 报告';
      }
      continue;
    }
    // 伪造的 /uploads/recon/*_report.html：纠偏为 xlsx；其它 .html 忽略
    const recovered = recoverReconSpreadsheetUrl(url);
    if (recovered && isReconSpreadsheetUrl(recovered)) {
      if (!filePublicUrl) {
        filePublicUrl = recovered;
        fileName = recoverReconFileName(label) || label || '交付文件';
      }
      continue;
    }
    if (/\.html?$/i.test(url)) continue;
    if (!filePublicUrl && url.startsWith('/uploads/')) {
      filePublicUrl = url;
      fileName = label || '交付文件';
    }
  }
  if (!filePublicUrl && !reportPublicUrl) return null;
  return buildDeliverySnapshot({
    filePublicUrl: filePublicUrl || undefined,
    fileName: fileName || undefined,
    reportPublicUrl: reportPublicUrl || undefined,
    reportTitle: reportTitle || undefined,
    job: { status: 'completed' },
  });
}

/**
 * 加载消息时：剥 marker，并还原 deliveryContext。
 */
export function hydrateAssistantDeliveryContent(content: string): {
  content: string;
  deliveryContext: SkillContext | null;
} {
  const marked = parseDeliveryMarker(content);
  if (marked.snapshot) {
    return { content: marked.content, deliveryContext: marked.snapshot };
  }
  const fromMd = parseDeliveryContextFromMarkdown(content);
  return {
    content: stripDeliverySnapshotMarker(content),
    deliveryContext: fromMd,
  };
}
