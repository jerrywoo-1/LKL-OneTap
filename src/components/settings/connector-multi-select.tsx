'use client';

import { useEffect, useMemo, useState } from 'react';
import { Check, ChevronsUpDown, X } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from '@/components/ui/popover';
import { apiPath } from '@/lib/app-base-path';
import { cn } from '@/lib/utils';
import type { ConnectorCatalogRecord } from '@/lib/connectors/types';

type Option = { id: string; name: string; published: boolean };

type Props = {
  id?: string;
  value: string[];
  onChange: (next: string[]) => void;
  disabled?: boolean;
  placeholder?: string;
  /** 已选上限；缺省不限制 */
  max?: number;
};

/**
 * 从连接器目录多选 id。展示名优先，写入仍是目录 id。
 */
export function ConnectorMultiSelect({
  id,
  value,
  onChange,
  disabled,
  placeholder = '选择连接器',
  max,
}: Props) {
  const [open, setOpen] = useState(false);
  const [loading, setLoading] = useState(true);
  const [options, setOptions] = useState<Option[]>([]);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const res = await fetch(apiPath('/api/admin/connectors'), {
          credentials: 'include',
        });
        const json = await res.json();
        if (!cancelled && json.success && Array.isArray(json.data)) {
          const rows = (json.data as ConnectorCatalogRecord[])
            .map((r) => ({
              id: r.id,
              name: r.name || r.id,
              published: Boolean(r.isPublished),
            }))
            .sort((a, b) => {
              if (a.published !== b.published) return a.published ? -1 : 1;
              return a.name.localeCompare(b.name, 'zh-CN');
            });
          setOptions(rows);
        }
      } catch {
        /* ignore */
      } finally {
        if (!cancelled) setLoading(false);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, []);

  const byId = useMemo(() => {
    const map = new Map<string, Option>();
    for (const o of options) map.set(o.id, o);
    return map;
  }, [options]);

  const selected = useMemo(
    () =>
      value.map((id) => ({
        id,
        name: byId.get(id)?.name || id,
        published: byId.get(id)?.published ?? true,
        unknown: !byId.has(id) && options.length > 0,
      })),
    [value, byId, options.length]
  );

  const toggle = (cid: string) => {
    if (value.includes(cid)) {
      onChange(value.filter((x) => x !== cid));
      return;
    }
    if (max != null && value.length >= max) return;
    onChange([...value, cid]);
  };

  const label =
    selected.length === 0
      ? placeholder
      : selected.length <= 2
        ? selected.map((s) => s.name).join('、')
        : `${selected
            .slice(0, 2)
            .map((s) => s.name)
            .join('、')} 等 ${selected.length} 个`;

  return (
    <div className="space-y-2">
      <Popover open={open} onOpenChange={setOpen}>
        <PopoverTrigger asChild>
          <Button
            id={id}
            type="button"
            variant="outline"
            role="combobox"
            aria-expanded={open}
            disabled={disabled || loading}
            className="h-9 w-full justify-between font-normal"
          >
            <span
              className={cn(
                'truncate text-left text-sm',
                !selected.length && 'text-muted-foreground'
              )}
            >
              {loading ? '加载连接器…' : label}
            </span>
            <ChevronsUpDown className="ml-2 h-3.5 w-3.5 shrink-0 opacity-50" />
          </Button>
        </PopoverTrigger>
        <PopoverContent
          className="w-[var(--radix-popover-trigger-width)] p-0"
          align="start"
        >
          <div className="max-h-64 overflow-y-auto py-1">
            {options.length === 0 ? (
              <p className="px-3 py-2 text-xs text-muted-foreground">
                暂无连接器目录，请先在「工具 → 连接器」运营上架。
              </p>
            ) : (
              options.map((o) => {
                const checked = value.includes(o.id);
                const atMax =
                  max != null && !checked && value.length >= max;
                return (
                  <button
                    key={o.id}
                    type="button"
                    disabled={atMax}
                    className={cn(
                      'flex w-full items-center gap-2 px-3 py-2 text-left text-sm hover:bg-accent',
                      atMax && 'opacity-40'
                    )}
                    onClick={() => toggle(o.id)}
                  >
                    <Check
                      className={cn(
                        'h-3.5 w-3.5 shrink-0',
                        checked ? 'opacity-100' : 'opacity-0'
                      )}
                    />
                    <span className="min-w-0 flex-1 truncate">{o.name}</span>
                    <span className="shrink-0 font-mono text-[10px] text-muted-foreground">
                      {o.id}
                    </span>
                    {!o.published ? (
                      <Badge
                        variant="outline"
                        className="shrink-0 font-normal text-[9px]"
                      >
                        未上架
                      </Badge>
                    ) : null}
                  </button>
                );
              })
            )}
          </div>
        </PopoverContent>
      </Popover>

      {selected.length ? (
        <div className="flex flex-wrap gap-1.5">
          {selected.map((s) => (
            <Badge
              key={s.id}
              variant="secondary"
              className="gap-1 font-normal text-[10px]"
            >
              <span>{s.name}</span>
              {s.unknown ? (
                <span className="font-mono text-muted-foreground">
                  ({s.id})
                </span>
              ) : null}
              <button
                type="button"
                className="rounded-sm opacity-60 hover:opacity-100"
                aria-label={`移除 ${s.name}`}
                disabled={disabled}
                onClick={() => onChange(value.filter((x) => x !== s.id))}
              >
                <X className="h-3 w-3" />
              </button>
            </Badge>
          ))}
        </div>
      ) : null}
    </div>
  );
}
