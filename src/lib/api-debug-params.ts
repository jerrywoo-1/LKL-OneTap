import type { ApiParameter } from '@/types/api-docs';

export function isParamValueEmpty(value: unknown): boolean {
  if (value === undefined || value === null) return true;
  if (typeof value === 'string') return value.trim() === '';
  if (typeof value === 'number') return Number.isNaN(value);
  if (Array.isArray(value)) return value.length === 0;
  if (typeof value === 'object') return Object.keys(value as object).length === 0;
  return false;
}

function isListType(type: string): boolean {
  return type.toLowerCase().includes('list');
}

function isObjectType(type: string): boolean {
  return type.toLowerCase().includes('object');
}

/**
 * 校验调试请求参数是否满足档案中的必填要求（含 Object/List 嵌套）
 */
export function collectMissingRequiredParams(
  schema: ApiParameter[],
  data: Record<string, unknown>,
  prefix = ''
): string[] {
  const missing: string[] = [];

  for (const param of schema) {
    const label = prefix ? `${prefix}.${param.name}` : param.name;
    const value = data[param.name];
    const hasChildren = Boolean(param.children?.length);
    const list = isListType(param.type);
    const object = isObjectType(param.type);

    if (list && hasChildren) {
      const arr = value as unknown[] | undefined;
      if (param.required && (!Array.isArray(arr) || arr.length === 0)) {
        missing.push(label);
        continue;
      }
      if (Array.isArray(arr)) {
        arr.forEach((item, index) => {
          if (!item || typeof item !== 'object' || Array.isArray(item)) {
            if (param.required) {
              missing.push(`${label}[${index + 1}]`);
            }
            return;
          }
          missing.push(
            ...collectMissingRequiredParams(
              param.children!,
              item as Record<string, unknown>,
              `${label}[${index + 1}]`
            )
          );
        });
      }
      continue;
    }

    if (object && hasChildren) {
      if (param.required && isParamValueEmpty(value)) {
        missing.push(label);
        continue;
      }
      if (value && typeof value === 'object' && !Array.isArray(value)) {
        missing.push(
          ...collectMissingRequiredParams(
            param.children!,
            value as Record<string, unknown>,
            label
          )
        );
      } else if (param.required) {
        missing.push(label);
      }
      continue;
    }

    if (param.required && isParamValueEmpty(value)) {
      missing.push(label);
    }
  }

  return missing;
}

export function validateRequiredApiParams(
  schema: ApiParameter[],
  data: Record<string, unknown>
): { valid: boolean; missing: string[] } {
  const missing = collectMissingRequiredParams(schema, data);
  return { valid: missing.length === 0, missing };
}

/** 与 collectMissingRequiredParams 一致的字段路径 */
export function paramFieldPath(parentPath: string | undefined, name: string): string {
  return parentPath ? `${parentPath}.${name}` : name;
}

export function listItemFieldPath(
  listName: string,
  index: number,
  childName: string
): string {
  return `${listName}[${index + 1}].${childName}`;
}

/** 该字段或其子路径是否在缺失列表中 */
export function isParamFieldInMissingList(missing: string[], fieldPath: string): boolean {
  return missing.some(
    (m) =>
      m === fieldPath ||
      m.startsWith(`${fieldPath}.`) ||
      m.startsWith(`${fieldPath}[`)
  );
}
