'use client';

import { useEffect, useState } from 'react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Checkbox } from '@/components/ui/checkbox';
import {
  Dialog,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui/table';
import { Loader2, Plus, Settings2, Trash2 } from 'lucide-react';
import { toast } from 'sonner';
import type { CredentialFieldDefinition } from '@/lib/credentials/field-schema';
import { apiPath } from '@/lib/app-base-path';

type SchemaRow = CredentialFieldDefinition & { aliasesText: string };

function toRows(fields: CredentialFieldDefinition[]): SchemaRow[] {
  return fields.map((f) => ({
    ...f,
    aliasesText: (f.aliases || []).join(', '),
  }));
}

function fromRows(rows: SchemaRow[]): CredentialFieldDefinition[] {
  return rows.map((r) => ({
    key: r.key.trim(),
    label: r.label.trim(),
    aliases: r.aliasesText
      .split(/[,，\s]+/)
      .map((a) => a.trim())
      .filter(Boolean),
    required: Boolean(r.required),
    secret: Boolean(r.secret),
    description: r.description?.trim() || undefined,
  }));
}

type CredentialFieldSchemaDialogProps = {
  category: 'merchant' | 'org' | 'developer';
  categoryLabel: string;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onSaved: () => void;
};

export function CredentialFieldSchemaDialog({
  category,
  categoryLabel,
  open,
  onOpenChange,
  onSaved,
}: CredentialFieldSchemaDialogProps) {
  const [loading, setLoading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [rows, setRows] = useState<SchemaRow[]>([]);

  useEffect(() => {
    if (!open) return;
    let cancelled = false;
    (async () => {
      setLoading(true);
      try {
        const res = await fetch(apiPath(`/api/credentials/field-schema?category=${category}`), {
          credentials: 'include',
        });
        const data = await res.json();
        if (!cancelled && data.success && Array.isArray(data.data)) {
          setRows(toRows(data.data));
        }
      } catch {
        if (!cancelled) toast.error('加载字段定义失败');
      } finally {
        if (!cancelled) setLoading(false);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [open, category]);

  const addRow = () => {
    setRows((prev) => [
      ...prev,
      {
        key: '',
        label: '',
        aliases: [],
        aliasesText: '',
        required: false,
        secret: false,
      },
    ]);
  };

  const save = async () => {
    const fields = fromRows(rows).filter((f) => f.key && f.label);
    if (fields.length === 0) {
      toast.error('至少保留一个有效字段');
      return;
    }
    setSaving(true);
    try {
      const res = await fetch(apiPath('/api/credentials/field-schema'), {
        method: 'PUT',
        credentials: 'include',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ category, fields }),
      });
      const data = await res.json();
      if (!data.success) {
        toast.error(data.message || '保存失败');
        return;
      }
      toast.success('字段定义已保存');
      onOpenChange(false);
      onSaved();
    } catch {
      toast.error('保存失败');
    } finally {
      setSaving(false);
    }
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-3xl max-h-[85vh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle>{categoryLabel} · 字段定义</DialogTitle>
        </DialogHeader>
        <p className="text-xs text-muted-foreground">
          配置中文标签、主字段名（英文 key）及多个 API 别名。Skill 组参时会按参数名自动匹配 key 或别名。
        </p>
        {loading ? (
          <div className="flex justify-center py-8">
            <Loader2 className="h-5 w-5 animate-spin text-muted-foreground" />
          </div>
        ) : (
          <div className="space-y-3">
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>中文标签</TableHead>
                  <TableHead>主字段名</TableHead>
                  <TableHead>别名（逗号分隔）</TableHead>
                  <TableHead>必填</TableHead>
                  <TableHead>密钥</TableHead>
                  <TableHead />
                </TableRow>
              </TableHeader>
              <TableBody>
                {rows.map((row, idx) => (
                  <TableRow key={idx}>
                    <TableCell>
                      <Input
                        value={row.label}
                        onChange={(e) => {
                          const v = e.target.value;
                          setRows((prev) =>
                            prev.map((r, i) => (i === idx ? { ...r, label: v } : r))
                          );
                        }}
                        className="h-8 text-xs"
                      />
                    </TableCell>
                    <TableCell>
                      <Input
                        value={row.key}
                        onChange={(e) => {
                          const v = e.target.value;
                          setRows((prev) =>
                            prev.map((r, i) => (i === idx ? { ...r, key: v } : r))
                          );
                        }}
                        className="h-8 font-mono text-xs"
                        placeholder="merchant_no"
                      />
                    </TableCell>
                    <TableCell>
                      <Input
                        value={row.aliasesText}
                        onChange={(e) => {
                          const v = e.target.value;
                          setRows((prev) =>
                            prev.map((r, i) =>
                              i === idx ? { ...r, aliasesText: v } : r
                            )
                          );
                        }}
                        className="h-8 font-mono text-xs"
                        placeholder="mch_id, merchantNo"
                      />
                    </TableCell>
                    <TableCell>
                      <Checkbox
                        checked={Boolean(row.required)}
                        onCheckedChange={(v) => {
                          setRows((prev) =>
                            prev.map((r, i) =>
                              i === idx ? { ...r, required: Boolean(v) } : r
                            )
                          );
                        }}
                      />
                    </TableCell>
                    <TableCell>
                      <Checkbox
                        checked={Boolean(row.secret)}
                        onCheckedChange={(v) => {
                          setRows((prev) =>
                            prev.map((r, i) =>
                              i === idx ? { ...r, secret: Boolean(v) } : r
                            )
                          );
                        }}
                      />
                    </TableCell>
                    <TableCell>
                      <Button
                        type="button"
                        size="sm"
                        variant="ghost"
                        className="text-destructive"
                        onClick={() =>
                          setRows((prev) => prev.filter((_, i) => i !== idx))
                        }
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </Button>
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
            <Button type="button" size="sm" variant="outline" onClick={addRow}>
              <Plus className="mr-1 h-3.5 w-3.5" />
              添加字段
            </Button>
          </div>
        )}
        <DialogFooter>
          <Button type="button" variant="outline" onClick={() => onOpenChange(false)}>
            取消
          </Button>
          <Button type="button" disabled={saving || loading} onClick={() => void save()}>
            {saving ? <Loader2 className="h-4 w-4 animate-spin" /> : '保存'}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

export function SchemaConfigButton({
  category,
  categoryLabel,
  isAdmin,
  onSaved,
}: {
  category: 'merchant' | 'org' | 'developer';
  categoryLabel: string;
  isAdmin: boolean;
  onSaved: () => void;
}) {
  const [open, setOpen] = useState(false);
  if (!isAdmin) return null;
  return (
    <>
      <Button type="button" size="sm" variant="outline" onClick={() => setOpen(true)}>
        <Settings2 className="mr-1 h-3.5 w-3.5" />
        字段定义
      </Button>
      <CredentialFieldSchemaDialog
        category={category}
        categoryLabel={categoryLabel}
        open={open}
        onOpenChange={setOpen}
        onSaved={onSaved}
      />
    </>
  );
}
