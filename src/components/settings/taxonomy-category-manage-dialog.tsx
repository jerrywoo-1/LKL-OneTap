'use client';

import { useCallback, useEffect, useState } from 'react';
import { ArrowDown, ArrowUp, Loader2, Pencil, Plus, Trash2 } from 'lucide-react';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import {
  Dialog,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { apiPath } from '@/lib/app-base-path';

export type TaxonomyManageKind = 'connector' | 'skill';

type CategoryRow = {
  name: string;
  sortOrder: number;
  count: number;
};

type Props = {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  kind: TaxonomyManageKind;
  /** 客户端统计的挂载数量（优先于接口里的 count） */
  usageCounts?: Record<string, number>;
  onChanged?: () => void | Promise<void>;
};

function apiBase(kind: TaxonomyManageKind) {
  return kind === 'connector'
    ? '/api/admin/connectors/categories'
    : '/api/admin/skills/categories';
}

function entityLabel(kind: TaxonomyManageKind) {
  return kind === 'connector' ? '连接器' : '技能';
}

export function TaxonomyCategoryManageDialog({
  open,
  onOpenChange,
  kind,
  usageCounts,
  onChanged,
}: Props) {
  const [loading, setLoading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [rows, setRows] = useState<CategoryRow[]>([]);
  const [editing, setEditing] = useState<string | null>(null);
  const [draftName, setDraftName] = useState('');
  const [newName, setNewName] = useState('');

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const response = await fetch(apiPath(apiBase(kind)), {
        credentials: 'include',
      });
      const json = (await response.json()) as {
        success?: boolean;
        message?: string;
        data?: { categories?: CategoryRow[] };
      };
      if (!response.ok || !json.success) {
        throw new Error(json.message || '加载分类失败');
      }
      const list = json.data?.categories || [];
      setRows(
        list.map((row) => ({
          ...row,
          count: usageCounts?.[row.name] ?? row.count ?? 0,
        }))
      );
    } catch (error) {
      toast.error(error instanceof Error ? error.message : '加载分类失败');
    } finally {
      setLoading(false);
    }
  }, [kind, usageCounts]);

  useEffect(() => {
    if (!open) return;
    setEditing(null);
    setNewName('');
    void load();
  }, [open, load]);

  useEffect(() => {
    if (!usageCounts) return;
    setRows((prev) =>
      prev.map((row) => ({
        ...row,
        count: usageCounts[row.name] ?? row.count,
      }))
    );
  }, [usageCounts]);

  async function persistOrder(next: CategoryRow[]) {
    setSaving(true);
    try {
      const response = await fetch(apiPath(apiBase(kind)), {
        method: 'PUT',
        credentials: 'include',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ names: next.map((row) => row.name) }),
      });
      const json = (await response.json()) as {
        success?: boolean;
        message?: string;
      };
      if (!response.ok || !json.success) {
        throw new Error(json.message || '保存排序失败');
      }
      setRows(next.map((row, index) => ({ ...row, sortOrder: index })));
      toast.success(json.message || '已保存分类排序');
      await onChanged?.();
    } catch (error) {
      toast.error(error instanceof Error ? error.message : '保存排序失败');
      await load();
    } finally {
      setSaving(false);
    }
  }

  async function move(index: number, delta: -1 | 1) {
    const target = index + delta;
    if (target < 0 || target >= rows.length) return;
    const next = [...rows];
    const [item] = next.splice(index, 1);
    next.splice(target, 0, item);
    setRows(next);
    await persistOrder(next);
  }

  async function create() {
    const name = newName.trim();
    if (!name) {
      toast.error('请输入分类名称');
      return;
    }
    setSaving(true);
    try {
      const response = await fetch(apiPath(apiBase(kind)), {
        method: 'POST',
        credentials: 'include',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ name }),
      });
      const json = (await response.json()) as {
        success?: boolean;
        message?: string;
      };
      if (!response.ok || !json.success) {
        throw new Error(json.message || '新增失败');
      }
      toast.success(json.message || `已新增分类「${name}」`);
      setNewName('');
      await onChanged?.();
      await load();
    } catch (error) {
      toast.error(error instanceof Error ? error.message : '新增失败');
    } finally {
      setSaving(false);
    }
  }

  async function rename(from: string) {
    const to = draftName.trim();
    if (!to || to === from) {
      setEditing(null);
      return;
    }
    setSaving(true);
    try {
      const response = await fetch(apiPath(apiBase(kind)), {
        method: 'PATCH',
        credentials: 'include',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ from, to }),
      });
      const json = (await response.json()) as {
        success?: boolean;
        message?: string;
      };
      if (!response.ok || !json.success) {
        throw new Error(json.message || '重命名失败');
      }
      toast.success(json.message || '已重命名');
      setEditing(null);
      await onChanged?.();
      await load();
    } catch (error) {
      toast.error(error instanceof Error ? error.message : '重命名失败');
    } finally {
      setSaving(false);
    }
  }

  async function remove(name: string, count: number) {
    if (
      !window.confirm(
        `删除分类「${name}」？将清空 ${count} 个已挂载${entityLabel(kind)}的分类属性。`
      )
    ) {
      return;
    }
    setSaving(true);
    try {
      const response = await fetch(apiPath(apiBase(kind)), {
        method: 'DELETE',
        credentials: 'include',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ category: name }),
      });
      const json = (await response.json()) as {
        success?: boolean;
        message?: string;
      };
      if (!response.ok || !json.success) {
        throw new Error(json.message || '删除失败');
      }
      toast.success(json.message || '已删除分类');
      await onChanged?.();
      await load();
    } catch (error) {
      toast.error(error instanceof Error ? error.message : '删除失败');
    } finally {
      setSaving(false);
    }
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-lg">
        <DialogHeader>
          <DialogTitle>分类管理</DialogTitle>
        </DialogHeader>
        <p className="text-sm text-muted-foreground">
          在此新增、重命名、排序或删除分类。编辑{entityLabel(kind)}
          时仅可选择已有分类；删除会将该分类下实体的分类属性置空（仅出现在「全部」）。
        </p>
        <div className="flex gap-2">
          <Input
            value={newName}
            maxLength={32}
            placeholder="新分类名称，如：供应链"
            disabled={saving || loading}
            onChange={(e) => setNewName(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter') {
                e.preventDefault();
                void create();
              }
            }}
          />
          <Button
            type="button"
            size="sm"
            className="shrink-0"
            disabled={saving || loading || !newName.trim()}
            onClick={() => void create()}
          >
            <Plus className="mr-1 h-3.5 w-3.5" />
            新增
          </Button>
        </div>
        {loading ? (
          <div className="flex items-center gap-2 py-8 text-sm text-muted-foreground">
            <Loader2 className="h-4 w-4 animate-spin" />
            加载分类…
          </div>
        ) : rows.length === 0 ? (
          <p className="text-sm text-muted-foreground">暂无分类，请先新增。</p>
        ) : (
          <div className="max-h-[50vh] space-y-2 overflow-y-auto">
            {rows.map((row, index) => {
              const count = usageCounts?.[row.name] ?? row.count;
              const isEditing = editing === row.name;
              return (
                <div
                  key={row.name}
                  className="flex items-center gap-2 rounded-md border px-2 py-1.5"
                >
                  <div className="flex shrink-0 flex-col">
                    <Button
                      type="button"
                      size="icon"
                      variant="ghost"
                      className="h-6 w-6"
                      disabled={saving || index === 0}
                      title="上移"
                      onClick={() => void move(index, -1)}
                    >
                      <ArrowUp className="h-3.5 w-3.5" />
                    </Button>
                    <Button
                      type="button"
                      size="icon"
                      variant="ghost"
                      className="h-6 w-6"
                      disabled={saving || index === rows.length - 1}
                      title="下移"
                      onClick={() => void move(index, 1)}
                    >
                      <ArrowDown className="h-3.5 w-3.5" />
                    </Button>
                  </div>
                  <div className="min-w-0 flex-1">
                    {isEditing ? (
                      <Input
                        value={draftName}
                        autoFocus
                        maxLength={32}
                        disabled={saving}
                        onChange={(e) => setDraftName(e.target.value)}
                        onKeyDown={(e) => {
                          if (e.key === 'Enter') void rename(row.name);
                          if (e.key === 'Escape') setEditing(null);
                        }}
                      />
                    ) : (
                      <div className="flex min-w-0 items-center gap-2">
                        <span className="truncate text-sm font-medium">
                          {row.name}
                        </span>
                        <span className="shrink-0 text-xs text-muted-foreground">
                          ({count})
                        </span>
                      </div>
                    )}
                  </div>
                  {isEditing ? (
                    <>
                      <Button
                        type="button"
                        size="sm"
                        disabled={saving}
                        onClick={() => void rename(row.name)}
                      >
                        保存
                      </Button>
                      <Button
                        type="button"
                        size="sm"
                        variant="ghost"
                        disabled={saving}
                        onClick={() => setEditing(null)}
                      >
                        取消
                      </Button>
                    </>
                  ) : (
                    <>
                      <Button
                        type="button"
                        size="icon"
                        variant="ghost"
                        className="h-7 w-7 shrink-0"
                        title="重命名"
                        disabled={saving}
                        onClick={() => {
                          setEditing(row.name);
                          setDraftName(row.name);
                        }}
                      >
                        <Pencil className="h-3.5 w-3.5" />
                      </Button>
                      <Button
                        type="button"
                        size="icon"
                        variant="ghost"
                        className="h-7 w-7 shrink-0 text-muted-foreground hover:text-destructive"
                        title={`删除分类「${row.name}」`}
                        disabled={saving}
                        onClick={() => void remove(row.name, count)}
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </Button>
                    </>
                  )}
                </div>
              );
            })}
          </div>
        )}
        <DialogFooter>
          <Button
            type="button"
            variant="outline"
            onClick={() => onOpenChange(false)}
          >
            关闭
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
