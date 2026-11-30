'use client';

import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';

const CATEGORY_NONE = '__none__';

/** 仅选择已有分类；新增请到「分类管理」 */
export function SkillCategoryField({
  id,
  value,
  options,
  onChange,
  disabled,
}: {
  id: string;
  value: string;
  options: string[];
  onChange: (next: string) => void;
  disabled?: boolean;
}) {
  const trimmed = value.trim();
  const optionSet = new Set(options.map((label) => label.trim()).filter(Boolean));
  const orphan = trimmed && !optionSet.has(trimmed) ? trimmed : null;
  const selectValue = !trimmed ? CATEGORY_NONE : trimmed;

  return (
    <Select
      value={selectValue}
      disabled={disabled}
      onValueChange={(next) => {
        onChange(next === CATEGORY_NONE ? '' : next);
      }}
    >
      <SelectTrigger id={id}>
        <SelectValue placeholder="选择分类" />
      </SelectTrigger>
      <SelectContent>
        <SelectItem value={CATEGORY_NONE}>无分类（仅「全部」）</SelectItem>
        {orphan ? (
          <SelectItem value={orphan}>{orphan}（未在目录）</SelectItem>
        ) : null}
        {options.map((label) => (
          <SelectItem key={label} value={label}>
            {label}
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  );
}
