import path from 'path';

export const ISV_LOGO_UPLOAD_DIR = path.join(process.cwd(), 'public/uploads/isv');

export const ISV_LOGO_MIME = {
  png: 'image/png',
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
  webp: 'image/webp',
  svg: 'image/svg+xml',
} as const;

export type IsvLogoExt = keyof typeof ISV_LOGO_MIME;

/** 仅允许 {isv-id}.ext */
export function parseIsvLogoFilename(
  filename: string
): { isvId: string; ext: IsvLogoExt } | null {
  const base = path.basename(filename);
  if (base !== filename || base.includes('..')) return null;
  const m = base.match(/^([a-z][a-z0-9-]{1,62})\.(png|jpg|jpeg|webp|svg)$/i);
  if (!m) return null;
  const ext = m[2].toLowerCase() as IsvLogoExt;
  if (!(ext in ISV_LOGO_MIME)) return null;
  return { isvId: m[1], ext };
}

export function isvLogoPublicPath(filename: string): string {
  return `/uploads/isv/${filename}`;
}
