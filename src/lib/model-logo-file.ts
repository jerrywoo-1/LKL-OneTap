import path from 'path';
import {
  MODEL_LOGO_MIME,
  MODEL_LOGO_UPLOAD_DIR,
  parseModelLogoFilename,
} from '@/lib/model-logo-storage';

export function resolveModelLogoFile(
  filename: string
): { filePath: string; mime: string } | null {
  const parsed = parseModelLogoFilename(filename);
  if (!parsed) return null;
  const base = path.basename(filename);
  return {
    filePath: path.join(MODEL_LOGO_UPLOAD_DIR, base),
    mime: MODEL_LOGO_MIME[parsed.ext],
  };
}
