/**
 * 将仓库 skills/{id}/ 打成 zip 落入 uploads/skill-packages，
 * 供运营台「包内容」浏览（与手动上传包同一存储形态）。
 */
import { createHash } from 'crypto';
import { readdir, readFile, stat } from 'fs/promises';
import path from 'path';
import JSZip from 'jszip';
import {
  saveSkillPackage,
  skillPackageExists,
} from '@/lib/skills/skill-package-storage';

const SKIP_NAMES = new Set(['.DS_Store', 'Thumbs.db']);

async function addDirToZip(
  zip: JSZip,
  absDir: string,
  prefix: string
): Promise<number> {
  let count = 0;
  const entries = await readdir(absDir, { withFileTypes: true });
  for (const ent of entries) {
    if (SKIP_NAMES.has(ent.name) || ent.name.startsWith('.')) continue;
    const abs = path.join(absDir, ent.name);
    const rel = prefix ? `${prefix}/${ent.name}` : ent.name;
    if (ent.isDirectory()) {
      count += await addDirToZip(zip, abs, rel);
      continue;
    }
    if (!ent.isFile()) continue;
    const buf = await readFile(abs);
    zip.file(rel, buf);
    count += 1;
  }
  return count;
}

export type SyncRepoSkillPackageResult = {
  ok: boolean;
  fileCount: number;
  package_hash?: string;
  skipped?: boolean;
  error?: string;
};

/**
 * 把 skills/{skillId} 同步为 uploads/skill-packages/{id}/package.zip。
 * @param force 为 false 时若已有 zip 则跳过（避免每次启动重写）
 */
export async function syncRepoSkillPackage(
  skillId: string,
  options?: { force?: boolean }
): Promise<SyncRepoSkillPackageResult> {
  const root = path.join(process.cwd(), 'skills', skillId);
  try {
    const st = await stat(root);
    if (!st.isDirectory()) {
      return { ok: false, fileCount: 0, error: 'not a directory' };
    }
  } catch {
    return { ok: false, fileCount: 0, error: 'skills dir missing' };
  }

  if (!options?.force) {
    const exists = await skillPackageExists(skillId);
    if (exists) {
      return { ok: true, fileCount: 0, skipped: true };
    }
  }

  try {
    const zip = new JSZip();
    const fileCount = await addDirToZip(zip, root, '');
    if (!fileCount) {
      return { ok: false, fileCount: 0, error: 'empty package' };
    }
    const buf = Buffer.from(await zip.generateAsync({ type: 'uint8array' }));
    await saveSkillPackage(skillId, buf);
    const package_hash = createHash('sha256').update(buf).digest('hex');
    return { ok: true, fileCount, package_hash };
  } catch (e) {
    return {
      ok: false,
      fileCount: 0,
      error: e instanceof Error ? e.message : String(e),
    };
  }
}

/** 官方产品组：仓库有包则确保运营台可浏览 */
export const PRODUCT_SKILL_PACKAGE_IDS = [
  'counter-checkout',
  'lakala-scanpay',
  'recon-download-center',
  'lakala-settle',
  'lakala-split',
  'ledger-order-split',
  'ledger-balance-split',
  'ledger-onboarding',
  'lakala-open-invoke',
  'lakala-notify-verify',
] as const;
