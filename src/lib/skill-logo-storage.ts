import path from 'path';

export const SKILL_LOGO_UPLOAD_DIR = path.join(
  process.cwd(),
  'public/uploads/skills'
);

export type SkillLogoExt = 'png' | 'jpg' | 'jpeg' | 'webp' | 'svg';

export function skillLogoPublicPath(filename: string): string {
  return `/uploads/skills/${filename}`;
}
