'use client';

import { useEffect, useState } from 'react';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import { apiPath } from '@/lib/app-base-path';
import { isvLogoImageSrc } from '@/lib/isv/logo';
import {
  isvDisplayLabel,
  type IsvRecord,
  resolveIsvByProvider,
} from '@/lib/isv/types';

const PROVIDER_NONE = '__none__';

type Props = {
  id?: string;
  value: string;
  onChange: (next: string) => void;
  disabled?: boolean;
  /** 未匹配到列表时是否保留为只读项（默认 true） */
  keepLegacy?: boolean;
};

/**
 * 提供商下拉：选项来自 ISV 主数据。
 * 写入 skill/connector.provider 的是 ISV 简称（兼容历史自由文本）。
 */
export function IsvProviderField({
  id,
  value,
  onChange,
  disabled,
  keepLegacy = true,
}: Props) {
  const [options, setOptions] = useState<IsvRecord[]>([]);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const res = await fetch(apiPath('/api/isvs'), { credentials: 'include' });
        const json = await res.json();
        if (!cancelled && json.success && Array.isArray(json.data)) {
          setOptions(json.data as IsvRecord[]);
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

  const trimmed = value.trim();
  const matched = resolveIsvByProvider(trimmed, options);
  const legacy =
    keepLegacy && trimmed && !matched
      ? trimmed
      : null;
  const selectValue = !trimmed
    ? PROVIDER_NONE
    : matched
      ? matched.shortName
      : legacy || PROVIDER_NONE;

  return (
    <Select
      value={selectValue}
      disabled={disabled || loading}
      onValueChange={(next) => {
        if (next === PROVIDER_NONE) {
          onChange('');
          return;
        }
        onChange(next);
      }}
    >
      <SelectTrigger id={id}>
        <SelectValue placeholder={loading ? '加载中…' : '选择提供商'} />
      </SelectTrigger>
      <SelectContent>
        <SelectItem value={PROVIDER_NONE}>无提供商</SelectItem>
        {legacy ? (
          <SelectItem value={legacy}>历史值：{legacy}</SelectItem>
        ) : null}
        {options.map((isv) => (
          <SelectItem key={isv.id} value={isv.shortName}>
            <span className="inline-flex items-center gap-2">
              {isv.logoUrl ? (
                // eslint-disable-next-line @next/next/no-img-element
                <img
                  src={isvLogoImageSrc(isv.logoUrl)}
                  alt=""
                  className="h-4 w-4 rounded object-contain"
                />
              ) : null}
              {isvDisplayLabel(isv)}
            </span>
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  );
}
