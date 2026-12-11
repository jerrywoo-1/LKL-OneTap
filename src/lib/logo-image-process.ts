/**
 * Logo / 头像上传：允许较大原稿，服务端压缩到展示友好体积。
 */
import sharp from 'sharp';

/** 用户可选文件上限 */
export const LOGO_UPLOAD_MAX_BYTES = 5 * 1024 * 1024;
/** 落盘目标上限（自动压缩后） */
export const LOGO_STORE_TARGET_BYTES = 400 * 1024;
/** SVG 不做位图压缩，单独限制 */
export const LOGO_SVG_MAX_BYTES = 512 * 1024;
/** 最长边像素 */
export const LOGO_MAX_EDGE = 1024;

export type LogoImageExt = 'png' | 'jpg' | 'webp' | 'svg';

export function isPngBuffer(buf: Buffer): boolean {
  return (
    buf.length >= 8 &&
    buf[0] === 0x89 &&
    buf[1] === 0x50 &&
    buf[2] === 0x4e &&
    buf[3] === 0x47
  );
}

export function isJpegBuffer(buf: Buffer): boolean {
  return buf.length >= 3 && buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff;
}

export function isWebpBuffer(buf: Buffer): boolean {
  return (
    buf.length >= 12 &&
    buf.toString('ascii', 0, 4) === 'RIFF' &&
    buf.toString('ascii', 8, 12) === 'WEBP'
  );
}

export function assertSafeSvgContent(text: string): void {
  const sample = text.slice(0, 8000).toLowerCase();
  if (!sample.includes('<svg')) {
    throw new Error('不是有效的 SVG 文件');
  }
  if (
    /<script[\s>]/i.test(text) ||
    /javascript:/i.test(text) ||
    /\bon\w+\s*=/i.test(text) ||
    /<foreignobject/i.test(text)
  ) {
    throw new Error('SVG 包含不允许的内容');
  }
}

function detectKind(buf: Buffer): LogoImageExt | null {
  if (isPngBuffer(buf)) return 'png';
  if (isJpegBuffer(buf)) return 'jpg';
  if (isWebpBuffer(buf)) return 'webp';
  const text = buf.toString('utf8');
  if (text.slice(0, 8000).toLowerCase().includes('<svg')) {
    assertSafeSvgContent(text);
    return 'svg';
  }
  return null;
}

async function compressRaster(
  buf: Buffer
): Promise<{ buffer: Buffer; ext: Exclude<LogoImageExt, 'svg'> }> {
  const base = sharp(buf, { failOn: 'none' }).rotate();
  const meta = await base.metadata();
  const width = meta.width || LOGO_MAX_EDGE;
  const height = meta.height || LOGO_MAX_EDGE;
  const hasAlpha = Boolean(meta.hasAlpha);
  const needsResize = Math.max(width, height) > LOGO_MAX_EDGE;

  const pipeline = () => {
    let img = sharp(buf, { failOn: 'none' }).rotate();
    if (needsResize) {
      img = img.resize({
        width: LOGO_MAX_EDGE,
        height: LOGO_MAX_EDGE,
        fit: 'inside',
        withoutEnlargement: true,
      });
    }
    return img;
  };

  // 有透明通道优先 WebP / PNG；否则 WebP / JPEG
  const qualities = [82, 72, 62, 52, 42];
  let best: { buffer: Buffer; ext: Exclude<LogoImageExt, 'svg'>; bytes: number } | null =
    null;

  for (const q of qualities) {
    const webpBuf = await pipeline().webp({ quality: q, effort: 4 }).toBuffer();
    if (!best || webpBuf.length < best.bytes) {
      best = { buffer: webpBuf, ext: 'webp', bytes: webpBuf.length };
    }
    if (webpBuf.length <= LOGO_STORE_TARGET_BYTES) break;
  }

  if (!best || best.bytes > LOGO_STORE_TARGET_BYTES) {
    if (hasAlpha) {
      const pngBuf = await pipeline()
        .png({ compressionLevel: 9, palette: true })
        .toBuffer();
      if (!best || pngBuf.length < best.bytes) {
        best = { buffer: pngBuf, ext: 'png', bytes: pngBuf.length };
      }
    } else {
      for (const q of qualities) {
        const jpgBuf = await pipeline()
          .jpeg({ quality: q, mozjpeg: true })
          .toBuffer();
        if (!best || jpgBuf.length < best.bytes) {
          best = { buffer: jpgBuf, ext: 'jpg', bytes: jpgBuf.length };
        }
        if (jpgBuf.length <= LOGO_STORE_TARGET_BYTES) break;
      }
    }
  }

  if (!best) {
    throw new Error('图片压缩失败');
  }

  // 压完比原图还大且原图已够小：保留原图格式
  if (buf.length <= LOGO_STORE_TARGET_BYTES && best.bytes >= buf.length) {
    const kind = detectKind(buf);
    if (kind && kind !== 'svg') {
      return { buffer: buf, ext: kind };
    }
  }

  return { buffer: best.buffer, ext: best.ext };
}

/**
 * 校验并规范化 Logo 上传内容。
 * - 原稿 ≤ 5MB
 * - 位图：最长边 ≤ 1024，体积压到约 ≤ 400KB
 * - SVG：不做位图压缩，≤ 512KB
 */
export async function normalizeLogoUpload(buffer: Buffer): Promise<{
  buffer: Buffer;
  ext: LogoImageExt;
}> {
  if (!buffer.length) {
    throw new Error('文件为空');
  }
  if (buffer.length > LOGO_UPLOAD_MAX_BYTES) {
    throw new Error('Logo 文件不能超过 5MB');
  }

  const kind = detectKind(buffer);
  if (!kind) {
    throw new Error(
      '无法识别图片内容。请上传真实的 PNG、JPG、WebP 或 SVG，不要只改扩展名。'
    );
  }

  if (kind === 'svg') {
    if (buffer.length > LOGO_SVG_MAX_BYTES) {
      throw new Error('SVG Logo 不能超过 512KB');
    }
    return { buffer, ext: 'svg' };
  }

  if (buffer.length <= LOGO_STORE_TARGET_BYTES) {
    const meta = await sharp(buffer, { failOn: 'none' }).metadata();
    const edge = Math.max(meta.width || 0, meta.height || 0);
    if (edge > 0 && edge <= LOGO_MAX_EDGE) {
      return { buffer, ext: kind };
    }
  }

  return compressRaster(buffer);
}
