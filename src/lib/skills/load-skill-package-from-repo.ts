/**
 * 从仓库 skills/{id}/skill.yaml（或 manifest）加载标准包定义。
 * 包内 tools = 产品组 API 配置真相源；种子/ensureSeeded 优先采用。
 */
import { readFile } from 'fs/promises';
import path from 'path';
import {
  mapManifestToDefinition,
  parseLooseYaml,
} from '@/lib/skills/skill-package-import';
import type { SkillDefinition } from '@/lib/skills/skill-definition';
import { loadSkillMdInstructions } from '@/lib/skills/load-skill-md-instructions';

const MANIFEST_CANDIDATES = [
  'skill.yaml',
  'skill.yml',
  'skill.json',
  'manifest.yaml',
  'manifest.yml',
] as const;

export async function loadSkillPackageFromRepo(
  skillDirName: string
): Promise<SkillDefinition | null> {
  const root = path.join(process.cwd(), 'skills', skillDirName);
  let manifestRaw: string | null = null;
  for (const name of MANIFEST_CANDIDATES) {
    try {
      const text = await readFile(path.join(root, name), 'utf8');
      if (text.trim()) {
        manifestRaw = text;
        break;
      }
    } catch {
      /* next */
    }
  }
  if (!manifestRaw) return null;

  let manifest: unknown;
  try {
    if (manifestRaw.trimStart().startsWith('{')) {
      manifest = JSON.parse(manifestRaw);
    } else {
      manifest = parseLooseYaml(manifestRaw);
    }
  } catch {
    return null;
  }

  const skillMd = await loadSkillMdInstructions(skillDirName);
  const { definition, issues } = mapManifestToDefinition(manifest, {
    skillMd: skillMd || undefined,
  });
  if (issues.some((i) => i.level === 'error')) return null;
  if (!definition.id) return null;
  // 仓库内官方产品包：默认启用/上架由 ensureSeeded 统一处理
  return {
    ...definition,
    source: 'imported_package',
  };
}
