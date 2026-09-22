/**
 * 解析 / 写入 static-api-config.ts 中的 apiCategories
 */
export interface ApiCategoryConfig {
  id: string;
  name: string;
  icon: string;
  description: string;
  sortOrder: number;
}

const CATEGORY_ITEM_REGEX =
  /\{\s*id:\s*['"`]([^'"`]+)['"`]\s*,\s*name:\s*['"`]([^'"`]+)['"`]\s*,\s*icon:\s*['"`]([^'"`]*)['"`]\s*,\s*description:\s*['"`]([^'"`]*)['"`](?:\s*,\s*sort_order:\s*(\d+))?\s*\}/g;

export function parseApiCategoriesFromFileContent(content: string): ApiCategoryConfig[] {
  const match = content.match(/export const apiCategories[^=]*=\s*\[([\s\S]*?)\];/);
  if (!match) return [];

  const categories: ApiCategoryConfig[] = [];
  const arrayContent = match[1];
  let itemMatch: RegExpExecArray | null;
  let index = 0;
  CATEGORY_ITEM_REGEX.lastIndex = 0;
  while ((itemMatch = CATEGORY_ITEM_REGEX.exec(arrayContent)) !== null) {
    categories.push({
      id: itemMatch[1],
      name: itemMatch[2],
      icon: itemMatch[3] || '📄',
      description: itemMatch[4] || '',
      sortOrder: itemMatch[5] !== undefined ? Number(itemMatch[5]) : index * 10,
    });
    index += 1;
  }
  return categories;
}

function escapeTsSingleQuoted(value: string): string {
  return value.replace(/\\/g, '\\\\').replace(/'/g, "\\'");
}

export function formatCategoryLine(category: ApiCategoryConfig): string {
  const { id, name, icon, description, sortOrder } = category;
  return `  { id: '${escapeTsSingleQuoted(id)}', name: '${escapeTsSingleQuoted(name)}', icon: '${escapeTsSingleQuoted(icon)}', description: '${escapeTsSingleQuoted(description)}', sort_order: ${sortOrder} },`;
}

export function buildApiCategoriesBlock(categories: ApiCategoryConfig[]): string {
  const sorted = [...categories].sort(
    (a, b) => a.sortOrder - b.sortOrder || a.name.localeCompare(b.name, 'zh-CN')
  );
  return `export const apiCategories = [\n${sorted.map(formatCategoryLine).join('\n')}\n];`;
}

export function replaceApiCategoriesInFile(
  content: string,
  categories: ApiCategoryConfig[]
): string | null {
  if (!/export const apiCategories = \[[\s\S]*?\];/.test(content)) {
    return null;
  }
  return content.replace(/export const apiCategories = \[[\s\S]*?\];/, buildApiCategoriesBlock(categories));
}
