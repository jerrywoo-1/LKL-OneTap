/**
 * 从 SkillContext 解析已落地 uploads 文件的绝对路径。
 */
import path from 'path';
import type { SkillContext } from '@/lib/skills/types';
import { resolveReconUploadAbs } from '@/lib/chat-preview-spreadsheet';

function ctxVal(ctx: SkillContext, key: string): unknown {
  return (ctx as Record<string, unknown>)[key];
}

function resolveOne(
  context: SkillContext,
  keys: { local?: string; public?: string },
  missingHint: string
): { abs: string | null; error?: string; publicUrl?: string } {
  const localKey = keys.local || 'fileLocalPath';
  const publicKey = keys.public || 'filePublicUrl';
  const local = ctxVal(context, localKey);
  if (typeof local === 'string' && local.trim()) {
    const uploadsRoot = path.join(process.cwd(), 'public', 'uploads');
    const resolved = path.resolve(local.trim());
    if (
      resolved.startsWith(uploadsRoot + path.sep) ||
      resolved === uploadsRoot
    ) {
      return { abs: resolved };
    }
  }
  const pub = ctxVal(context, publicKey);
  if (typeof pub === 'string' && pub.trim()) {
    const abs = resolveReconUploadAbs(pub.trim());
    if (abs) return { abs, publicUrl: pub.trim() };
    let decoded = pub.trim();
    try {
      decoded = decodeURIComponent(decoded);
    } catch {
      /* ignore */
    }
    const rel = decoded.startsWith('/') ? decoded.slice(1) : decoded;
    if (rel.startsWith('uploads/') && !rel.includes('..')) {
      return {
        abs: path.join(process.cwd(), 'public', rel),
        publicUrl: pub.trim(),
      };
    }
    return { abs: null, error: `无法解析文件路径：${pub}` };
  }
  return { abs: null, error: missingHint };
}

export function resolvePrimaryUploadSource(context: SkillContext): {
  abs: string | null;
  error?: string;
  publicUrl?: string;
} {
  return resolveOne(context, {}, '缺少 filePublicUrl / fileLocalPath。请先拉取或上传表格文件。');
}

/** 对比用第二份文件；缺省时尝试从 artifacts 取最近两份表格。 */
export function resolveCompareUploadSources(context: SkillContext): {
  a: { abs: string; publicUrl?: string; label: string } | null;
  b: { abs: string; publicUrl?: string; label: string } | null;
  error?: string;
} {
  const a = resolveOne(context, {}, '');
  let b = resolveOne(
    context,
    {
      local: 'fileLocalPathB',
      public: 'filePublicUrlB',
    },
    ''
  );
  if (!b.abs) {
    b = resolveOne(
      context,
      { local: 'compareFileLocalPath', public: 'compareFilePublicUrl' },
      ''
    );
  }

  const artifacts = Array.isArray(context.artifacts) ? context.artifacts : [];
  const sheets = artifacts.filter(
    (x) =>
      x &&
      (x.kind === 'spreadsheet' || x.kind === 'file') &&
      typeof x.filePublicUrl === 'string' &&
      x.filePublicUrl.trim()
  );

  if ((!a.abs || !b.abs) && sheets.length >= 2) {
    const last = sheets[sheets.length - 1]!;
    const prev = sheets[sheets.length - 2]!;
    if (!a.abs) {
      const abs = resolveReconUploadAbs(last.filePublicUrl) ||
        (last.filePublicUrl.startsWith('/uploads/')
          ? path.join(process.cwd(), 'public', last.filePublicUrl.slice(1))
          : null);
      if (abs) {
        return {
          a: {
            abs,
            publicUrl: last.filePublicUrl,
            label: last.fileName || path.basename(last.filePublicUrl),
          },
          b: (() => {
            const absB =
              resolveReconUploadAbs(prev.filePublicUrl) ||
              (prev.filePublicUrl.startsWith('/uploads/')
                ? path.join(process.cwd(), 'public', prev.filePublicUrl.slice(1))
                : null);
            return absB
              ? {
                  abs: absB,
                  publicUrl: prev.filePublicUrl,
                  label: prev.fileName || path.basename(prev.filePublicUrl),
                }
              : null;
          })(),
        };
      }
    }
    if (a.abs && !b.abs) {
      const other = sheets
        .slice()
        .reverse()
        .find((s) => s.filePublicUrl !== a.publicUrl);
      if (other) {
        const absB =
          resolveReconUploadAbs(other.filePublicUrl) ||
          (other.filePublicUrl.startsWith('/uploads/')
            ? path.join(process.cwd(), 'public', other.filePublicUrl.slice(1))
            : null);
        if (absB) {
          b = { abs: absB, publicUrl: other.filePublicUrl };
        }
      }
    }
  }

  if (!a.abs) {
    return {
      a: null,
      b: null,
      error:
        '对比报告需要两份表格。请先拉取/上传两份文件，或在会话中提供 filePublicUrl 与 filePublicUrlB。',
    };
  }
  if (!b.abs) {
    return {
      a: {
        abs: a.abs,
        publicUrl: a.publicUrl,
        label: path.basename(a.abs),
      },
      b: null,
      error:
        '已找到第一份表格，仍缺第二份。请再拉取对比区间的文件，或指定 filePublicUrlB / compareFilePublicUrl。',
    };
  }
  return {
    a: {
      abs: a.abs,
      publicUrl: a.publicUrl,
      label: path.basename(a.abs),
    },
    b: {
      abs: b.abs,
      publicUrl: b.publicUrl,
      label: path.basename(b.abs),
    },
  };
}
