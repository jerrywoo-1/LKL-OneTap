/**
 * 三方 Skills 包 zip 落盘（运营审计；不对外静态暴露）
 */
import { mkdir, readFile, stat, unlink, writeFile } from 'fs/promises';
import path from 'path';
import JSZip from 'jszip';
import { normalizePackageInnerPath, resolvePackageInnerPath } from '@/lib/skills/skill-package-path';

export { normalizePackageInnerPath, resolvePackageInnerPath } from '@/lib/skills/skill-package-path';

export const SKILL_PACKAGE_ROOT = path.join(
  process.cwd(),
  'uploads/skill-packages'
);

const PACKAGE_FILENAME = 'package.zip';
const MAX_PREVIEW_BYTES = 256 * 1024;
/** 对客 iframe 加载 HTML 体验页上限 */
const MAX_ASSET_BYTES = 2 * 1024 * 1024;

const SKILL_PACKAGE_HTML_EXT = new Set(['.html', '.htm']);

export type SkillPackageFileNode = {
  name: string;
  path: string;
  type: 'file' | 'dir';
  size?: number;
  children?: SkillPackageFileNode[];
};

export type SkillPackageFilePreview = {
  path: string;
  size: number;
  previewable: boolean;
  truncated?: boolean;
  mime?: string;
  content?: string;
  message?: string;
};

const TEXT_EXT = new Set([
  '.md',
  '.markdown',
  '.txt',
  '.yaml',
  '.yml',
  '.json',
  '.xml',
  '.html',
  '.htm',
  '.css',
  '.js',
  '.ts',
  '.tsx',
  '.jsx',
  '.py',
  '.sh',
  '.bash',
  '.java',
  '.go',
  '.rs',
  '.sql',
  '.env',
  '.ini',
  '.toml',
  '.csv',
  '.log',
  '.mdx',
  '.cer',
  '.pem',
  '.crt',
  '.properties',
]);

function skillDir(skillId: string): string {
  const safe = skillId.replace(/[^a-zA-Z0-9_-]/g, '_');
  return path.join(SKILL_PACKAGE_ROOT, safe);
}

function packagePath(skillId: string): string {
  return path.join(skillDir(skillId), PACKAGE_FILENAME);
}

function guessMime(filename: string): string {
  const ext = path.extname(filename).toLowerCase();
  if (ext === '.json') return 'application/json';
  if (ext === '.yaml' || ext === '.yml') return 'text/yaml';
  if (ext === '.html' || ext === '.htm') return 'text/html';
  if (ext === '.md' || ext === '.markdown') return 'text/markdown';
  return 'text/plain';
}

function isTextPreviewable(filename: string): boolean {
  const ext = path.extname(filename).toLowerCase();
  return TEXT_EXT.has(ext) || !ext;
}

export function buildFileTreeFromPaths(
  entries: Array<{ path: string; size: number }>
): SkillPackageFileNode[] {
  const root: SkillPackageFileNode[] = [];
  const dirMap = new Map<string, SkillPackageFileNode>();

  const ensureDir = (dirPath: string): SkillPackageFileNode[] => {
    if (!dirPath) return root;
    const existing = dirMap.get(dirPath);
    if (existing?.children) return existing.children;
    const parts = dirPath.split('/');
    let current = root;
    let built = '';
    for (const part of parts) {
      built = built ? `${built}/${part}` : part;
      let node = dirMap.get(built);
      if (!node) {
        node = { name: part, path: built, type: 'dir', children: [] };
        dirMap.set(built, node);
        current.push(node);
      }
      current = node.children!;
    }
    return current;
  };

  const sorted = [...entries].sort((a, b) => a.path.localeCompare(b.path));
  for (const entry of sorted) {
    const parts = entry.path.split('/');
    const fileName = parts.pop()!;
    const parent = parts.join('/');
    const parentChildren = ensureDir(parent);
    parentChildren.push({
      name: fileName,
      path: entry.path,
      type: 'file',
      size: entry.size,
    });
  }

  const sortNodes = (nodes: SkillPackageFileNode[]) => {
    nodes.sort((a, b) => {
      if (a.type !== b.type) return a.type === 'dir' ? -1 : 1;
      return a.name.localeCompare(b.name);
    });
    for (const n of nodes) {
      if (n.children?.length) sortNodes(n.children);
    }
  };
  sortNodes(root);
  return root;
}

export async function buildFileTreeFromZipBuffer(
  buffer: Buffer
): Promise<SkillPackageFileNode[]> {
  const zip = await JSZip.loadAsync(buffer);
  const entries: Array<{ path: string; size: number }> = [];
  for (const name of Object.keys(zip.files)) {
    const entry = zip.files[name];
    if (!entry || entry.dir) continue;
    const normalized = normalizePackageInnerPath(name);
    if (!normalized) continue;
    const data = await entry.async('uint8array');
    entries.push({ path: normalized, size: data.byteLength });
  }
  return buildFileTreeFromPaths(entries);
}

export async function readFileFromZipBuffer(
  buffer: Buffer,
  innerPath: string
): Promise<SkillPackageFilePreview> {
  const normalized = normalizePackageInnerPath(innerPath);
  if (!normalized) {
    return {
      path: innerPath,
      size: 0,
      previewable: false,
      message: '路径非法',
    };
  }
  const zip = await JSZip.loadAsync(buffer);
  const zipPaths = Object.keys(zip.files).filter((name) => !zip.files[name]?.dir);
  const resolved = resolvePackageInnerPath(zipPaths, innerPath);
  const hit = resolved
    ? Object.keys(zip.files).find((name) => {
        const n = normalizePackageInnerPath(name);
        return n === resolved && !zip.files[name]?.dir;
      })
    : undefined;
  if (!hit) {
    return {
      path: normalized,
      size: 0,
      previewable: false,
      message: '文件不存在',
    };
  }
  const entry = zip.files[hit]!;
  const data = await entry.async('uint8array');
  const size = data.byteLength;
  const resolvedPath = resolved || normalized;
  const fileName = resolvedPath.split('/').pop() || resolvedPath;
  if (!isTextPreviewable(fileName)) {
    return {
      path: resolvedPath,
      size,
      previewable: false,
      mime: 'application/octet-stream',
      message: '二进制文件，不支持预览',
    };
  }
  const truncated = size > MAX_PREVIEW_BYTES;
  const slice = truncated ? data.slice(0, MAX_PREVIEW_BYTES) : data;
  return {
    path: resolvedPath,
    size,
    previewable: true,
    truncated,
    mime: guessMime(fileName),
    content: Buffer.from(slice).toString('utf8'),
  };
}

export async function skillPackageExists(skillId: string): Promise<boolean> {
  try {
    const st = await stat(packagePath(skillId));
    return st.isFile();
  } catch {
    return false;
  }
}

export async function saveSkillPackage(
  skillId: string,
  buffer: Buffer
): Promise<void> {
  const dir = skillDir(skillId);
  await mkdir(dir, { recursive: true });
  await writeFile(packagePath(skillId), buffer);
}

export async function deleteSkillPackage(skillId: string): Promise<void> {
  try {
    await unlink(packagePath(skillId));
  } catch {
    /* ignore */
  }
}

export async function readStoredPackageBuffer(
  skillId: string
): Promise<Buffer | null> {
  try {
    return await readFile(packagePath(skillId));
  } catch {
    return null;
  }
}

/** 包内 HTML 体验页路径（相对 zip 根） */
export async function listStoredPackageHtmlPaths(skillId: string): Promise<string[]> {
  const buf = await readStoredPackageBuffer(skillId);
  if (!buf) return [];
  const zip = await JSZip.loadAsync(buf);
  const paths: string[] = [];
  for (const name of Object.keys(zip.files)) {
    if (zip.files[name]?.dir) continue;
    const normalized = normalizePackageInnerPath(name);
    if (!normalized) continue;
    const ext = path.extname(normalized).toLowerCase();
    if (!SKILL_PACKAGE_HTML_EXT.has(ext)) continue;
    paths.push(normalized);
  }
  return paths.sort();
}

export async function listStoredPackageTree(
  skillId: string
): Promise<SkillPackageFileNode[] | null> {
  const buf = await readStoredPackageBuffer(skillId);
  if (!buf) return null;
  return buildFileTreeFromZipBuffer(buf);
}

export async function readStoredPackageFile(
  skillId: string,
  innerPath: string
): Promise<SkillPackageFilePreview | null> {
  const buf = await readStoredPackageBuffer(skillId);
  if (!buf) return null;
  return readFileFromZipBuffer(buf, innerPath);
}

/** 读取包内 HTML 静态资源（供会话 iframe 预览；较 preview 提高体积上限） */
export async function readStoredPackageHtmlAsset(
  skillId: string,
  innerPath: string
): Promise<{ path: string; mime: string; body: Buffer } | null> {
  const normalized = normalizePackageInnerPath(innerPath);
  if (!normalized) return null;
  const fileName = normalized.split('/').pop() || normalized;
  const ext = path.extname(fileName).toLowerCase();
  if (!SKILL_PACKAGE_HTML_EXT.has(ext)) return null;

  const buf = await readStoredPackageBuffer(skillId);
  if (!buf) return null;

  const zip = await JSZip.loadAsync(buf);
  const zipPaths = Object.keys(zip.files).filter((name) => !zip.files[name]?.dir);
  const resolved = resolvePackageInnerPath(zipPaths, innerPath);
  const hit = resolved
    ? Object.keys(zip.files).find((name) => {
        const n = normalizePackageInnerPath(name);
        return n === resolved && !zip.files[name]?.dir;
      })
    : undefined;
  if (!hit) return null;

  const entry = zip.files[hit]!;
  const data = await entry.async('uint8array');
  if (data.byteLength > MAX_ASSET_BYTES) return null;

  return {
    path: resolved!,
    mime: 'text/html; charset=utf-8',
    body: Buffer.from(data),
  };
}
