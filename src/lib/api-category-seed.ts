import fs from 'fs';
import path from 'path';
import { parseApiCategoriesFromFileContent, type ApiCategoryConfig } from '@/lib/api-categories-config';
import { apiCategories as staticCategories } from '@/data/static-api-config';

export function resolveStaticApiConfigPath(): string {
  const candidates = [
    process.env.STATIC_API_CONFIG_PATH,
    process.env.COZE_WORKSPACE_PATH
      ? path.join(process.env.COZE_WORKSPACE_PATH, 'src/data/static-api-config.ts')
      : '',
    path.join(process.cwd(), 'src/data/static-api-config.ts'),
  ].filter(Boolean) as string[];

  for (const p of candidates) {
    if (fs.existsSync(p)) return p;
  }
  return path.join(process.cwd(), 'src/data/static-api-config.ts');
}

function categoriesFromStaticImport(): ApiCategoryConfig[] {
  return staticCategories.map((c, index) => ({
    id: c.id,
    name: c.name,
    icon: c.icon || '📄',
    description: c.description || '',
    sortOrder: Number((c as { sort_order?: number }).sort_order ?? index * 10) || 0,
  }));
}

/** 从仓库内 static-api-config.ts 或静态导入读取种子目录（仅用于 DB 首次初始化） */
export function getSeedApiCategories(): ApiCategoryConfig[] {
  try {
    const configPath = resolveStaticApiConfigPath();
    const content = fs.readFileSync(configPath, 'utf-8');
    const parsed = parseApiCategoriesFromFileContent(content);
    if (parsed.length > 0) return parsed;
  } catch (error) {
    console.warn('[api-category-seed] 读取配置文件失败，使用静态导入:', error);
  }
  return categoriesFromStaticImport();
}
