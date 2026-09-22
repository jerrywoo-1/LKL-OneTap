/**
 * 从仓库 skills/{id}/SKILL.md 读取正文作为 instructions（仅服务端种子/合并用）。
 */
import { readFile } from 'fs/promises';
import path from 'path';

function stripYamlFrontmatter(text: string): string {
  const t = text.replace(/^\uFEFF/, '');
  if (!t.startsWith('---')) return t;
  const end = t.indexOf('\n---', 3);
  if (end < 0) return t;
  const after = t.slice(end + 4);
  return after.replace(/^\r?\n/, '');
}

export async function loadSkillMdInstructions(
  skillDirName: string,
  maxLen = 20000
): Promise<string | null> {
  const filePath = path.join(
    process.cwd(),
    'skills',
    skillDirName,
    'SKILL.md'
  );
  try {
    const raw = await readFile(filePath, 'utf8');
    const body = stripYamlFrontmatter(raw).trim();
    if (!body) return null;
    return body.slice(0, maxLen);
  } catch {
    return null;
  }
}
