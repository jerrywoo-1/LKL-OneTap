'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import {
  Building2,
  Loader2,
  Pencil,
  Plus,
  Trash2,
} from 'lucide-react';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import { Checkbox } from '@/components/ui/checkbox';
import {
  Dialog,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui/table';
import { apiPath } from '@/lib/app-base-path';
import { isvLogoImageSrc } from '@/lib/isv/logo';
import { isvDisplayLabel, type IsvRecord } from '@/lib/isv/types';

type Draft = {
  id: string;
  name: string;
  short_name: string;
  logo_url: string;
  site_url: string;
  remark: string;
  sort_order: string;
  is_enabled: boolean;
};

const emptyDraft = (): Draft => ({
  id: '',
  name: '',
  short_name: '',
  logo_url: '',
  site_url: '',
  remark: '',
  sort_order: '100',
  is_enabled: true,
});

function toDraft(row: IsvRecord): Draft {
  return {
    id: row.id,
    name: row.name,
    short_name: row.shortName,
    logo_url: row.logoUrl || '',
    site_url: row.siteUrl || '',
    remark: row.remark || '',
    sort_order: String(row.sortOrder),
    is_enabled: row.isEnabled,
  };
}

function IsvLogoThumb({
  logoUrl,
  className = 'h-8 w-8',
}: {
  logoUrl: string | null | undefined;
  className?: string;
}) {
  if (!logoUrl?.trim()) {
    return (
      <div
        className={`flex items-center justify-center rounded border bg-muted ${className}`}
      >
        <Building2 className="h-3.5 w-3.5 text-muted-foreground" />
      </div>
    );
  }
  return (
    // eslint-disable-next-line @next/next/no-img-element
    <img
      src={isvLogoImageSrc(logoUrl)}
      alt=""
      className={`rounded border object-contain ${className}`}
    />
  );
}

export function IsvAdminPanel() {
  const [rows, setRows] = useState<IsvRecord[]>([]);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [logoUploading, setLogoUploading] = useState(false);
  const [createOpen, setCreateOpen] = useState(false);
  const [editOpen, setEditOpen] = useState(false);
  const [createForm, setCreateForm] = useState<Draft>(emptyDraft);
  const [editForm, setEditForm] = useState<Draft | null>(null);
  const logoInputRef = useRef<HTMLInputElement>(null);

  const refresh = useCallback(async () => {
    setLoading(true);
    try {
      const res = await fetch(apiPath('/api/admin/isvs'), {
        credentials: 'include',
      });
      const json = await res.json();
      if (!json.success) {
        toast.error(json.message || '加载失败');
        return;
      }
      setRows(Array.isArray(json.data) ? json.data : []);
    } catch {
      toast.error('加载 ISV 失败');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void refresh();
  }, [refresh]);

  async function handleCreate() {
    setSaving(true);
    try {
      const res = await fetch(apiPath('/api/admin/isvs'), {
        method: 'POST',
        credentials: 'include',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          id: createForm.id.trim(),
          name: createForm.name.trim(),
          short_name: createForm.short_name.trim(),
          site_url: createForm.site_url.trim() || null,
          remark: createForm.remark.trim() || null,
          sort_order: Number(createForm.sort_order) || 100,
          is_enabled: createForm.is_enabled,
        }),
      });
      const json = await res.json();
      if (!json.success) {
        toast.error(json.message || '创建失败');
        return;
      }
      toast.success('已创建，可在编辑中上传 Logo');
      setCreateOpen(false);
      setCreateForm(emptyDraft());
      await refresh();
    } catch {
      toast.error('创建失败');
    } finally {
      setSaving(false);
    }
  }

  async function handleSaveEdit() {
    if (!editForm) return;
    setSaving(true);
    try {
      const res = await fetch(apiPath(`/api/admin/isvs/${editForm.id}`), {
        method: 'PATCH',
        credentials: 'include',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          name: editForm.name.trim(),
          short_name: editForm.short_name.trim(),
          site_url: editForm.site_url.trim() || null,
          remark: editForm.remark.trim() || null,
          sort_order: Number(editForm.sort_order) || 100,
          is_enabled: editForm.is_enabled,
        }),
      });
      const json = await res.json();
      if (!json.success) {
        toast.error(json.message || '保存失败');
        return;
      }
      toast.success('已保存');
      setEditOpen(false);
      setEditForm(null);
      await refresh();
    } catch {
      toast.error('保存失败');
    } finally {
      setSaving(false);
    }
  }

  async function uploadLogo(file: File) {
    if (!editForm?.id) return;
    setLogoUploading(true);
    try {
      const body = new FormData();
      body.append('file', file);
      const response = await fetch(
        apiPath(`/api/admin/isvs/${editForm.id}/logo`),
        {
          method: 'POST',
          credentials: 'include',
          body,
        }
      );
      const json = (await response.json()) as {
        success?: boolean;
        message?: string;
        data?: IsvRecord;
      };
      if (!response.ok || !json.success) {
        throw new Error(json.message || '上传失败');
      }
      setEditForm((prev) =>
        prev ? { ...prev, logo_url: json.data?.logoUrl || '' } : prev
      );
      toast.success('Logo 已上传');
      await refresh();
    } catch (error) {
      toast.error(error instanceof Error ? error.message : '上传失败');
    } finally {
      setLogoUploading(false);
      if (logoInputRef.current) logoInputRef.current.value = '';
    }
  }

  async function clearLogo() {
    if (!editForm?.id) return;
    setLogoUploading(true);
    try {
      const response = await fetch(
        apiPath(`/api/admin/isvs/${editForm.id}/logo`),
        {
          method: 'DELETE',
          credentials: 'include',
        }
      );
      const json = (await response.json()) as {
        success?: boolean;
        message?: string;
      };
      if (!response.ok || !json.success) {
        throw new Error(json.message || '清除失败');
      }
      setEditForm((prev) => (prev ? { ...prev, logo_url: '' } : prev));
      toast.success('已清除 Logo');
      await refresh();
    } catch (error) {
      toast.error(error instanceof Error ? error.message : '清除失败');
    } finally {
      setLogoUploading(false);
    }
  }

  async function handleDelete(id: string) {
    if (!window.confirm(`确定删除 ISV「${id}」？技能/连接器中已选简称不会自动清空。`)) {
      return;
    }
    try {
      const res = await fetch(apiPath(`/api/admin/isvs/${id}`), {
        method: 'DELETE',
        credentials: 'include',
      });
      const json = await res.json();
      if (!json.success) {
        toast.error(json.message || '删除失败');
        return;
      }
      toast.success('已删除');
      await refresh();
    } catch {
      toast.error('删除失败');
    }
  }

  function renderFormFields(
    form: Draft,
    setForm: (next: Draft) => void,
    opts: { idEditable: boolean; showLogoUpload?: boolean }
  ) {
    return (
      <div className="grid gap-3 sm:grid-cols-2">
        <div className="space-y-1.5 sm:col-span-2">
          <Label htmlFor="isv-id">ID（slug）</Label>
          <Input
            id="isv-id"
            value={form.id}
            disabled={!opts.idEditable || saving}
            placeholder="如 lakala"
            onChange={(e) => setForm({ ...form, id: e.target.value })}
          />
        </div>
        <div className="space-y-1.5">
          <Label htmlFor="isv-name">名称</Label>
          <Input
            id="isv-name"
            value={form.name}
            disabled={saving}
            placeholder="拉卡拉支付股份有限公司"
            onChange={(e) => setForm({ ...form, name: e.target.value })}
          />
        </div>
        <div className="space-y-1.5">
          <Label htmlFor="isv-short">简称</Label>
          <Input
            id="isv-short"
            value={form.short_name}
            disabled={saving}
            placeholder="拉卡拉"
            onChange={(e) => setForm({ ...form, short_name: e.target.value })}
          />
          <p className="text-[11px] text-muted-foreground">
            写入技能 / 连接器「提供商」字段
          </p>
        </div>
        {opts.showLogoUpload ? (
          <div className="space-y-1.5 sm:col-span-2">
            <Label>Logo</Label>
            <div className="flex flex-wrap items-center gap-3">
              <IsvLogoThumb logoUrl={form.logo_url} className="h-12 w-12" />
              <div className="flex flex-wrap gap-2">
                <input
                  ref={logoInputRef}
                  type="file"
                  accept="image/png,image/jpeg,image/webp,image/svg+xml"
                  className="hidden"
                  onChange={(event) => {
                    const file = event.target.files?.[0];
                    if (file) void uploadLogo(file);
                  }}
                />
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  disabled={logoUploading || saving}
                  onClick={() => logoInputRef.current?.click()}
                >
                  {logoUploading ? (
                    <Loader2 className="mr-1 h-3.5 w-3.5 animate-spin" />
                  ) : null}
                  上传
                </Button>
                <Button
                  type="button"
                  size="sm"
                  variant="ghost"
                  disabled={logoUploading || saving || !form.logo_url}
                  onClick={() => void clearLogo()}
                >
                  清除
                </Button>
              </div>
            </div>
            <p className="text-[11px] text-muted-foreground">
              支持 PNG / JPG / WebP / SVG，原稿不超过 5MB，上传后自动压缩
            </p>
          </div>
        ) : (
          <p className="sm:col-span-2 text-[11px] text-muted-foreground">
            Logo 请在创建后于编辑页上传
          </p>
        )}
        <div className="space-y-1.5 sm:col-span-2">
          <Label htmlFor="isv-site">站点</Label>
          <Input
            id="isv-site"
            value={form.site_url}
            disabled={saving}
            placeholder="https://www.example.com"
            onChange={(e) => setForm({ ...form, site_url: e.target.value })}
          />
        </div>
        <div className="space-y-1.5 sm:col-span-2">
          <Label htmlFor="isv-remark">备注</Label>
          <Input
            id="isv-remark"
            value={form.remark}
            disabled={saving}
            onChange={(e) => setForm({ ...form, remark: e.target.value })}
          />
        </div>
        <div className="space-y-1.5">
          <Label htmlFor="isv-sort">排序</Label>
          <Input
            id="isv-sort"
            value={form.sort_order}
            disabled={saving}
            onChange={(e) => setForm({ ...form, sort_order: e.target.value })}
          />
        </div>
        <label className="flex items-center gap-2 self-end pb-2 text-sm">
          <Checkbox
            checked={form.is_enabled}
            disabled={saving}
            onCheckedChange={(checked) =>
              setForm({ ...form, is_enabled: checked === true })
            }
          />
          启用（可供技能 / 连接器选择）
        </label>
      </div>
    );
  }

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="text-sm text-muted-foreground">
          维护 ISV 主数据后，技能与连接器的「提供商」从此列表选择。
        </p>
        <Button
          size="sm"
          onClick={() => {
            setCreateForm(emptyDraft());
            setCreateOpen(true);
          }}
        >
          <Plus className="h-4 w-4" />
          新建 ISV
        </Button>
      </div>

      <div className="rounded-lg border bg-card">
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead className="w-[72px]">Logo</TableHead>
              <TableHead>名称</TableHead>
              <TableHead className="w-[100px]">简称</TableHead>
              <TableHead className="w-[120px]">ID</TableHead>
              <TableHead>站点</TableHead>
              <TableHead className="w-[72px]">状态</TableHead>
              <TableHead className="w-[100px] text-right">操作</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {loading ? (
              <TableRow>
                <TableCell colSpan={7} className="h-24 text-center text-muted-foreground">
                  <Loader2 className="mx-auto h-5 w-5 animate-spin" />
                </TableCell>
              </TableRow>
            ) : rows.length === 0 ? (
              <TableRow>
                <TableCell colSpan={7} className="h-24 text-center text-muted-foreground">
                  暂无 ISV，请先新建
                </TableCell>
              </TableRow>
            ) : (
              rows.map((row) => (
                <TableRow key={row.id}>
                  <TableCell>
                    <IsvLogoThumb logoUrl={row.logoUrl} />
                  </TableCell>
                  <TableCell className="font-medium">
                    {isvDisplayLabel(row)}
                  </TableCell>
                  <TableCell>{row.shortName}</TableCell>
                  <TableCell className="font-mono text-xs">{row.id}</TableCell>
                  <TableCell className="max-w-[200px] truncate text-xs text-muted-foreground">
                    {row.siteUrl ? (
                      <a
                        href={row.siteUrl}
                        target="_blank"
                        rel="noreferrer"
                        className="text-primary hover:underline"
                      >
                        {row.siteUrl}
                      </a>
                    ) : (
                      '—'
                    )}
                  </TableCell>
                  <TableCell>
                    {row.isEnabled ? (
                      <span className="text-xs text-emerald-600">启用</span>
                    ) : (
                      <span className="text-xs text-muted-foreground">停用</span>
                    )}
                  </TableCell>
                  <TableCell className="text-right">
                    <Button
                      variant="ghost"
                      size="icon"
                      className="h-8 w-8"
                      onClick={() => {
                        setEditForm(toDraft(row));
                        setEditOpen(true);
                      }}
                    >
                      <Pencil className="h-3.5 w-3.5" />
                    </Button>
                    <Button
                      variant="ghost"
                      size="icon"
                      className="h-8 w-8 text-destructive"
                      onClick={() => void handleDelete(row.id)}
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                    </Button>
                  </TableCell>
                </TableRow>
              ))
            )}
          </TableBody>
        </Table>
      </div>

      <Dialog open={createOpen} onOpenChange={setCreateOpen}>
        <DialogContent className="max-w-lg">
          <DialogHeader>
            <DialogTitle>新建 ISV</DialogTitle>
          </DialogHeader>
          {renderFormFields(createForm, setCreateForm, {
            idEditable: true,
            showLogoUpload: false,
          })}
          <DialogFooter>
            <Button variant="outline" onClick={() => setCreateOpen(false)}>
              取消
            </Button>
            <Button disabled={saving} onClick={() => void handleCreate()}>
              {saving ? <Loader2 className="h-4 w-4 animate-spin" /> : '创建'}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <Dialog
        open={editOpen}
        onOpenChange={(open) => {
          setEditOpen(open);
          if (!open) setEditForm(null);
        }}
      >
        <DialogContent className="max-w-lg">
          <DialogHeader>
            <DialogTitle>编辑 ISV</DialogTitle>
          </DialogHeader>
          {editForm
            ? renderFormFields(editForm, setEditForm, {
                idEditable: false,
                showLogoUpload: true,
              })
            : null}
          <DialogFooter>
            <Button variant="outline" onClick={() => setEditOpen(false)}>
              取消
            </Button>
            <Button disabled={saving || !editForm} onClick={() => void handleSaveEdit()}>
              {saving ? <Loader2 className="h-4 w-4 animate-spin" /> : '保存'}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
