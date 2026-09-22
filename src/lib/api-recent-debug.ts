const STORAGE_KEY = 'lkl-api-recent-debug';
const MAX_RECENT = 10;

export function loadRecentApiDebugIds(): string[] {
  if (typeof window === 'undefined') return [];
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return [];
    const parsed: unknown = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed.filter((id): id is string => typeof id === 'string' && id.length > 0);
  } catch {
    return [];
  }
}

export function saveRecentApiDebugIds(ids: string[]): void {
  if (typeof window === 'undefined') return;
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(ids.slice(0, MAX_RECENT)));
  } catch {
    // ignore
  }
}

/** 将 apiId 移到最近列表最前，返回新列表 */
export function recordRecentApiDebug(apiId: string): string[] {
  const prev = loadRecentApiDebugIds().filter((id) => id !== apiId);
  const next = [apiId, ...prev].slice(0, MAX_RECENT);
  saveRecentApiDebugIds(next);
  return next;
}

export function resolveRecentApis(
  ids: string[],
  documents: { id: string }[]
): string[] {
  const valid = new Set(documents.map((d) => d.id));
  const resolved = ids.filter((id) => valid.has(id));
  if (resolved.length !== ids.length) {
    saveRecentApiDebugIds(resolved);
  }
  return resolved;
}
