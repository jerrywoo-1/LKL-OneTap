/**
 * 会话交付产物登记：按账单区间保留多份文件，避免只记「最近一份」。
 * 不是完整文件管理器；仅 Skill 会话级档案。
 */
import { isValidReportPublicUrl } from '@/lib/skills/report-public-url';
import type { SkillContext } from '@/lib/skills/types';

const MAX_ARTIFACTS = 40;

export type SessionArtifactKind = 'spreadsheet' | 'html_report' | 'file';

export type SessionArtifact = {
  id: string;
  kind: SessionArtifactKind;
  /** 来源 Skill */
  skillId?: string;
  filePublicUrl: string;
  fileName?: string;
  fileSize?: number;
  /** 账单区间 yyyyMMdd */
  startDate?: string;
  endDate?: string;
  taskType?: string;
  taskId?: string;
  /** 关联报告（可选） */
  reportPublicUrl?: string;
  reportTitle?: string;
  createdAt: string;
};

function bagOf(ctx: SkillContext | null | undefined): Record<string, unknown> {
  return { ...(ctx || {}) } as Record<string, unknown>;
}

function isArtifact(raw: unknown): raw is SessionArtifact {
  if (!raw || typeof raw !== 'object') return false;
  const o = raw as Record<string, unknown>;
  const url = typeof o.filePublicUrl === 'string' ? o.filePublicUrl.trim() : '';
  if (!url.startsWith('/uploads/')) return false;
  return true;
}

export function readSessionArtifacts(
  ctx: SkillContext | null | undefined
): SessionArtifact[] {
  const bag = bagOf(ctx);
  const raw = bag.artifacts;
  if (!Array.isArray(raw)) return [];
  const out: SessionArtifact[] = [];
  for (const item of raw) {
    if (!isArtifact(item)) continue;
    const o = item as Record<string, unknown>;
    out.push({
      id: String(o.id || `${o.filePublicUrl}`).slice(0, 120),
      kind:
        o.kind === 'html_report' || o.kind === 'file' || o.kind === 'spreadsheet'
          ? o.kind
          : 'spreadsheet',
      skillId:
        typeof o.skillId === 'string' && o.skillId.trim()
          ? o.skillId.trim().slice(0, 64)
          : undefined,
      filePublicUrl: String(o.filePublicUrl).trim(),
      fileName:
        typeof o.fileName === 'string' && o.fileName.trim()
          ? o.fileName.trim().slice(0, 260)
          : undefined,
      fileSize:
        typeof o.fileSize === 'number' && Number.isFinite(o.fileSize)
          ? o.fileSize
          : undefined,
      startDate:
        typeof o.startDate === 'string' && /^\d{8}$/.test(o.startDate)
          ? o.startDate
          : undefined,
      endDate:
        typeof o.endDate === 'string' && /^\d{8}$/.test(o.endDate)
          ? o.endDate
          : undefined,
      taskType:
        typeof o.taskType === 'string' && o.taskType.trim()
          ? o.taskType.trim().slice(0, 64)
          : undefined,
      taskId:
        typeof o.taskId === 'string' && o.taskId.trim()
          ? o.taskId.trim().slice(0, 128)
          : undefined,
      reportPublicUrl:
        typeof o.reportPublicUrl === 'string' &&
        isValidReportPublicUrl(o.reportPublicUrl)
          ? o.reportPublicUrl.trim()
          : undefined,
      reportTitle:
        typeof o.reportTitle === 'string' && o.reportTitle.trim()
          ? o.reportTitle.trim().slice(0, 200)
          : undefined,
      createdAt:
        typeof o.createdAt === 'string' && o.createdAt.trim()
          ? o.createdAt
          : new Date().toISOString(),
    });
  }
  return out.slice(-MAX_ARTIFACTS);
}

export function writeSessionArtifacts(
  ctx: SkillContext,
  artifacts: SessionArtifact[]
): SkillContext {
  return {
    ...ctx,
    artifacts: artifacts.slice(-MAX_ARTIFACTS),
  } as SkillContext;
}

function sameRange(
  a: { startDate?: string; endDate?: string },
  b: { startDate?: string; endDate?: string }
): boolean {
  if (!a.startDate || !b.startDate) return false;
  if (a.startDate !== b.startDate) return false;
  const ae = a.endDate || a.startDate;
  const be = b.endDate || b.startDate;
  return ae === be;
}

function formatRangeLabel(a: SessionArtifact): string {
  if (a.startDate && a.endDate && a.startDate !== a.endDate) {
    return `${a.startDate}–${a.endDate}`;
  }
  if (a.startDate) return a.startDate;
  return '未标区间';
}

/** 登记/更新一份表格交付；同区间同 kind 则覆盖 */
export function registerSessionArtifact(
  ctx: SkillContext,
  partial: Omit<SessionArtifact, 'id' | 'createdAt'> & {
    id?: string;
    createdAt?: string;
  }
): SkillContext {
  const url = String(partial.filePublicUrl || '').trim();
  if (!url.startsWith('/uploads/')) return ctx;

  const list = readSessionArtifacts(ctx);
  const nextItem: SessionArtifact = {
    id:
      partial.id ||
      `art_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`,
    kind: partial.kind || 'spreadsheet',
    skillId: partial.skillId,
    filePublicUrl: url,
    fileName: partial.fileName,
    fileSize: partial.fileSize,
    startDate: partial.startDate,
    endDate: partial.endDate,
    taskType: partial.taskType,
    taskId: partial.taskId,
    reportPublicUrl: partial.reportPublicUrl,
    reportTitle: partial.reportTitle,
    createdAt: partial.createdAt || new Date().toISOString(),
  };

  const filtered = list.filter((x) => {
    if (x.filePublicUrl === nextItem.filePublicUrl) return false;
    if (
      nextItem.startDate &&
      x.kind === nextItem.kind &&
      sameRange(x, nextItem)
    ) {
      return false;
    }
    return true;
  });
  filtered.push(nextItem);
  return writeSessionArtifacts(ctx, filtered);
}

/** 按账单区间查找（优先精确匹配；可回退仅 startDate） */
export function findSessionArtifact(params: {
  ctx: SkillContext | null | undefined;
  startDate?: string;
  endDate?: string;
  kind?: SessionArtifactKind;
}): SessionArtifact | null {
  const list = readSessionArtifacts(params.ctx);
  if (!list.length) return null;
  const kind = params.kind || 'spreadsheet';
  const candidates = list.filter((x) => x.kind === kind).reverse();

  if (params.startDate) {
    const end = params.endDate || params.startDate;
    const exact = candidates.find(
      (x) =>
        x.startDate === params.startDate &&
        (x.endDate || x.startDate) === end
    );
    if (exact) return exact;
    const byStart = candidates.find((x) => x.startDate === params.startDate);
    if (byStart) return byStart;
    return null;
  }

  return candidates[0] || null;
}

/** 把登记项激活为当前工作槽位（供回放/后续报告） */
export function activateSessionArtifact(
  ctx: SkillContext,
  art: SessionArtifact
): SkillContext {
  const next = { ...ctx } as SkillContext & Record<string, unknown>;
  next.filePublicUrl = art.filePublicUrl;
  if (art.fileName) next.fileName = art.fileName;
  if (art.fileSize != null) next.fileSize = art.fileSize;
  if (art.startDate) next.startDate = art.startDate;
  if (art.endDate) next.endDate = art.endDate;
  if (art.taskType) next.taskType = art.taskType;
  if (art.taskId) next.taskId = art.taskId;
  if (art.reportPublicUrl) next.reportPublicUrl = art.reportPublicUrl;
  if (art.reportTitle) next.reportTitle = art.reportTitle;
  return next;
}

export function formatArtifactsCatalog(ctx: SkillContext | null | undefined): string {
  const list = readSessionArtifacts(ctx).filter((x) => x.kind === 'spreadsheet');
  if (!list.length) return '';
  const lines = list
    .slice(-8)
    .map((a) => {
      const name = a.fileName || a.filePublicUrl;
      const tt = a.taskType ? ` · ${a.taskType}` : '';
      return `- ${formatRangeLabel(a)}${tt}：${name}`;
    });
  return ['本会话已登记交付：', ...lines].join('\n');
}

export function artifactRangeSuggestions(
  ctx: SkillContext | null | undefined
): string[] {
  const list = readSessionArtifacts(ctx).filter((x) => x.kind === 'spreadsheet');
  const out: string[] = [];
  const seen = new Set<string>();
  for (const a of [...list].reverse()) {
    if (!a.startDate) continue;
    const label =
      a.startDate && a.endDate && a.startDate.slice(0, 6) === a.endDate.slice(0, 6)
        ? `打开${Number(a.startDate.slice(4, 6))}月账单`
        : `打开${a.startDate}账单`;
    if (seen.has(label)) continue;
    seen.add(label);
    out.push(label);
    if (out.length >= 3) break;
  }
  return out;
}

/** 从当前 context 槽位登记（file_loader / 报告成功后调用） */
export function registerArtifactFromContext(
  ctx: SkillContext,
  opts?: { skillId?: string; kind?: SessionArtifactKind }
): SkillContext {
  const bag = bagOf(ctx);
  const url =
    typeof bag.filePublicUrl === 'string' ? bag.filePublicUrl.trim() : '';
  if (!url.startsWith('/uploads/')) return ctx;

  const startDate =
    typeof bag.startDate === 'string' && /^\d{8}$/.test(bag.startDate)
      ? bag.startDate
      : undefined;
  const endDate =
    typeof bag.endDate === 'string' && /^\d{8}$/.test(bag.endDate)
      ? bag.endDate
      : undefined;

  return registerSessionArtifact(ctx, {
    kind: opts?.kind || 'spreadsheet',
    skillId: opts?.skillId,
    filePublicUrl: url,
    fileName:
      typeof bag.fileName === 'string' ? bag.fileName.trim() : undefined,
    fileSize:
      typeof bag.fileSize === 'number' ? bag.fileSize : undefined,
    startDate,
    endDate,
    taskType:
      typeof bag.taskType === 'string' ? bag.taskType.trim() : undefined,
    taskId: typeof bag.taskId === 'string' ? bag.taskId.trim() : undefined,
    reportPublicUrl:
      typeof bag.reportPublicUrl === 'string' &&
      isValidReportPublicUrl(bag.reportPublicUrl)
        ? bag.reportPublicUrl.trim()
        : undefined,
    reportTitle:
      typeof bag.reportTitle === 'string'
        ? bag.reportTitle.trim()
        : undefined,
  });
}
