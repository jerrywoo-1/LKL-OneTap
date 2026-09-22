/**
 * Agent config_values 中的模型白名单 / 默认模型解析（无 DB 依赖，避免循环引用）
 */

export function parseAllowedModelProviderIds(
  configValues: Record<string, string | number | boolean> | null | undefined
): string[] {
  const cfg = configValues || {};
  const raw = cfg.model_provider_ids;
  const fromList: string[] = [];
  if (typeof raw === 'string' && raw.trim()) {
    try {
      const parsed = JSON.parse(raw) as unknown;
      if (Array.isArray(parsed)) {
        for (const x of parsed) {
          const id = String(x).trim();
          if (id) fromList.push(id);
        }
      } else {
        fromList.push(
          ...raw
            .split(/[,，\s]+/)
            .map((s) => s.trim())
            .filter(Boolean)
        );
      }
    } catch {
      fromList.push(
        ...raw
          .split(/[,，\s]+/)
          .map((s) => s.trim())
          .filter(Boolean)
      );
    }
  }
  const single = String(cfg.default_model_provider_id || cfg.model_provider_id || '').trim();
  const ids = [...fromList];
  if (single && !ids.includes(single)) ids.unshift(single);
  return [...new Set(ids)];
}

export function getDefaultModelProviderId(
  configValues: Record<string, string | number | boolean> | null | undefined
): string {
  const cfg = configValues || {};
  const allowed = parseAllowedModelProviderIds(cfg);
  const preferred = String(
    cfg.default_model_provider_id || cfg.model_provider_id || ''
  ).trim();
  if (preferred && allowed.includes(preferred)) return preferred;
  return allowed[0] || preferred || '';
}

export function serializeModelProviderIds(ids: string[]): string {
  return ids.map((x) => x.trim()).filter(Boolean).join(',');
}
