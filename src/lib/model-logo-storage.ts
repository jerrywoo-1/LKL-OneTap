import path from 'path';

export const MODEL_LOGO_UPLOAD_DIR = path.join(
  process.cwd(),
  'public/uploads/models'
);

export const MODEL_LOGO_MIME = {
  png: 'image/png',
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
  webp: 'image/webp',
  svg: 'image/svg+xml',
} as const;

export type ModelLogoExt = keyof typeof MODEL_LOGO_MIME;

/** 仅允许 {model_id}.ext，防止路径穿越 */
export function parseModelLogoFilename(
  filename: string
): { modelId: string; ext: ModelLogoExt } | null {
  const base = path.basename(filename);
  if (base !== filename || base.includes('..')) return null;
  const m = base.match(/^([a-zA-Z0-9_-]+)\.(png|jpg|jpeg|webp|svg)$/i);
  if (!m) return null;
  const ext = m[2].toLowerCase() as ModelLogoExt;
  if (!(ext in MODEL_LOGO_MIME)) return null;
  return { modelId: m[1], ext };
}
