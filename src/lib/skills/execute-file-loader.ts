/**
 * Skill 执行器：file_loader
 * 使用会话中的 OSS STS 凭证 + filePath 拉取对象，写入本地可访问路径。
 * 不走开放平台签名 HTTP（与 platform_debug 分离）。
 */
import { GetObjectCommand, S3Client } from '@aws-sdk/client-s3';
import { mkdir, unlink, writeFile } from 'fs/promises';
import path from 'path';
import type { SkillToolDefinition } from '@/lib/skills/skill-definition';
import type { SkillContext, SkillToolResult } from '@/lib/skills/types';
import { applyCaptureToContext } from '@/lib/skills/build-tool-params';
import { recordSkillInvocation } from '@/lib/skills/skill-invocation-log';
import { registerArtifactFromContext } from '@/lib/skills/session-artifacts';
import { validateFileArtifact } from '@/lib/skills/validate-file-artifact';

const RECON_UPLOAD_DIR = path.join(process.cwd(), 'public', 'uploads', 'recon');
const MAX_PREVIEW_CHARS = 4000;
const MAX_DOWNLOAD_BYTES = 32 * 1024 * 1024; // 32MB

function ctxVal(ctx: SkillContext, key: string): unknown {
  return (ctx as Record<string, unknown>)[key];
}

function resolveLoaderParams(
  tool: SkillToolDefinition,
  context: SkillContext
): { params: Record<string, string>; error?: string } {
  const params: Record<string, string> = {};
  const missing: string[] = [];
  for (const [rawName, source] of Object.entries(tool.params || {})) {
    const name = String(rawName || '').trim();
    if (!name) continue;
    if (source.type === 'fixed') {
      if (source.value != null && source.value !== '') {
        params[name] = String(source.value);
      }
      continue;
    }
    if (source.type === 'context') {
      const key = source.contextKey || name;
      const v = ctxVal(context, key);
      if (v === undefined || v === null || v === '') {
        missing.push(key);
      } else {
        params[name] = String(v);
      }
      continue;
    }
    // file_loader 不使用 debug/generate
  }
  if (missing.length) {
    return {
      params: {},
      error: `加载文件缺少会话字段：${missing.join('、')}（请先查询任务并获取 OSS 凭证）`,
    };
  }
  return { params };
}

function sanitizeFileName(name: string): string {
  const base = path.basename(name).replace(/[^\w.\u4e00-\u9fff-]+/g, '_');
  return base.slice(0, 180) || `recon_${Date.now()}.bin`;
}

/** 下载中心常返回无后缀文件名；按 path / Content-Type / 魔数补全扩展名 */
function ensureReconFileExtension(options: {
  fileName: string;
  filePath?: string;
  contentType?: string;
  buf?: Buffer;
}): string {
  let name = sanitizeFileName(options.fileName);
  if (/\.(xlsx|xls|csv|tsv|txt)$/i.test(name)) return name;

  const fromPath = options.filePath
    ? path.extname(path.basename(options.filePath))
    : '';
  if (fromPath && /^\.(xlsx|xls|csv|tsv|txt)$/i.test(fromPath)) {
    return `${name}${fromPath}`;
  }

  const ct = (options.contentType || '').toLowerCase();
  if (ct.includes('csv') || ct.includes('text/csv')) return `${name}.csv`;
  if (
    ct.includes('spreadsheet') ||
    ct.includes('excel') ||
    ct.includes('officedocument.spreadsheetml')
  ) {
    return `${name}.xlsx`;
  }

  const buf = options.buf;
  if (buf && buf.length >= 4) {
    // OOXML / zip
    if (buf[0] === 0x50 && buf[1] === 0x4b && buf[2] === 0x03 && buf[3] === 0x04) {
      return `${name}.xlsx`;
    }
    // 旧版 OLE .xls
    if (
      buf[0] === 0xd0 &&
      buf[1] === 0xcf &&
      buf[2] === 0x11 &&
      buf[3] === 0xe0
    ) {
      return `${name}.xls`;
    }
  }

  return name;
}

async function streamToBuffer(
  body: AsyncIterable<Uint8Array> | ReadableStream | Blob | string | Uint8Array
): Promise<Buffer> {
  if (Buffer.isBuffer(body)) return body;
  if (body instanceof Uint8Array) return Buffer.from(body);
  if (typeof body === 'string') return Buffer.from(body);
  const chunks: Buffer[] = [];
  let total = 0;
  // AWS SDK Node.js body is AsyncIterable
  if (body && typeof (body as AsyncIterable<Uint8Array>)[Symbol.asyncIterator] === 'function') {
    for await (const chunk of body as AsyncIterable<Uint8Array>) {
      const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
      total += buf.length;
      if (total > MAX_DOWNLOAD_BYTES) {
        throw new Error(`文件超过 ${MAX_DOWNLOAD_BYTES} 字节上限`);
      }
      chunks.push(buf);
    }
    return Buffer.concat(chunks);
  }
  throw new Error('无法读取对象内容');
}

function buildPreview(buf: Buffer, fileName: string, contentType?: string): string {
  const lower = fileName.toLowerCase();
  const isText =
    /csv|txt|tsv|json|xml|log/i.test(lower) ||
    (contentType || '').startsWith('text/') ||
    (contentType || '').includes('csv');
  if (isText) {
    const text = buf.toString('utf8');
    const lines = text.split(/\r?\n/).slice(0, 30);
    const joined = lines.join('\n');
    return joined.length > MAX_PREVIEW_CHARS
      ? `${joined.slice(0, MAX_PREVIEW_CHARS)}…`
      : joined;
  }
  if (/\.xlsx?$/i.test(lower) || (contentType || '').includes('spreadsheet')) {
    return `Excel 文件已下载（${buf.length} 字节）。可在交付区点击文件卡片打开预览。`;
  }
  return `二进制文件已下载（${buf.length} 字节）。`;
}

export async function executeFileLoaderTool(params: {
  skillId: string;
  tool: SkillToolDefinition;
  context: SkillContext;
}): Promise<{ result: SkillToolResult; context: SkillContext }> {
  const { skillId, tool } = params;
  let context = params.context;
  const resolved = resolveLoaderParams(tool, context);
  if (resolved.error) {
    return {
      result: {
        tool: tool.id,
        apiId: tool.api_id || tool.id,
        ok: false,
        error: resolved.error,
      },
      context,
    };
  }

  const p = resolved.params;
  const filePath = p.filePath;
  const fileName = p.fileName || path.basename(filePath);
  const bucketName = p.bucketName;
  const endPoint = p.endPoint.replace(/^https?:\/\//i, '');
  const regionId = p.regionId || 'cn-shanghai';
  const accessKeyId = p.accessKeyId;
  const accessKeySecret = p.accessKeySecret;
  const securityToken = p.securityToken;

  try {
    const makeClient = (forcePathStyle: boolean) =>
      new S3Client({
        region: regionId,
        endpoint: `https://${endPoint}`,
        credentials: {
          accessKeyId,
          secretAccessKey: accessKeySecret,
          sessionToken: securityToken,
        },
        forcePathStyle,
      });

    let out;
    try {
      out = await makeClient(false).send(
        new GetObjectCommand({
          Bucket: bucketName,
          Key: filePath,
        })
      );
    } catch (firstErr) {
      // 部分 STS / 桶策略需 path-style
      out = await makeClient(true).send(
        new GetObjectCommand({
          Bucket: bucketName,
          Key: filePath,
        })
      );
      void firstErr;
    }

    if (!out.Body) {
      throw new Error('对象为空');
    }
    const buf = await streamToBuffer(out.Body as AsyncIterable<Uint8Array>);
    const contentType = out.ContentType || 'application/octet-stream';
    const safeName = ensureReconFileExtension({
      fileName: `${Date.now()}_${fileName || path.basename(filePath)}`,
      filePath,
      contentType,
      buf,
    });

    await mkdir(RECON_UPLOAD_DIR, { recursive: true });
    const abs = path.join(RECON_UPLOAD_DIR, safeName);
    await writeFile(abs, buf);

    const validation = await validateFileArtifact(abs);
    if (!validation.ok) {
      try {
        await unlink(abs);
      } catch {
        /* ignore */
      }
      console.warn('[file_loader] FILE_VALIDATION_FAILED', {
        skillId,
        reason: validation.reason,
        filePath,
        size: buf.length,
      });
      throw new Error(`FILE_VALIDATION_FAILED:${validation.reason}`);
    }

    const filePublicUrl = `/uploads/recon/${safeName}`;
    const displayName = /\.(xlsx|xls|csv|tsv|txt)$/i.test(fileName)
      ? fileName
      : path.basename(safeName).replace(/^\d+_/, '');
    const filePreview = buildPreview(buf, displayName, contentType);
    const respData: Record<string, unknown> = {
      fileLocalPath: abs,
      filePublicUrl,
      fileSize: buf.length,
      fileName: displayName,
      filePath,
      contentType,
      filePreview,
      sheetHint: /\.xlsx?$/i.test(displayName) || /\.xlsx?$/i.test(safeName)
        ? 'xlsx'
        : 'text',
      fileValidation: validation.meta,
    };

    void recordSkillInvocation({
      skillId,
      toolName: tool.id,
      apiId: tool.api_id || tool.id,
      ok: true,
      code: '000000',
    });

    const summaryKeys = tool.capture?.length
      ? tool.capture
      : Object.keys(respData);
    const summary = Object.fromEntries(
      summaryKeys
        .filter((k) => respData[k] !== undefined && respData[k] !== null)
        .map((k) => [k, respData[k]])
    );

    context = applyCaptureToContext(context, tool.capture, respData);
    context = registerArtifactFromContext(context, {
      skillId,
      kind: 'spreadsheet',
    });

    return {
      result: {
        tool: tool.id,
        apiId: tool.api_id || tool.id,
        ok: true,
        code: '000000',
        msg: '文件已加载',
        summary,
      },
      context,
    };
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    void recordSkillInvocation({
      skillId,
      toolName: tool.id,
      apiId: tool.api_id || tool.id,
      ok: false,
      code: 'FILE_LOAD_FAILED',
    });
    return {
      result: {
        tool: tool.id,
        apiId: tool.api_id || tool.id,
        ok: false,
        code: 'FILE_LOAD_FAILED',
        error: `加载对账文件失败：${message}`,
      },
      context,
    };
  }
}
