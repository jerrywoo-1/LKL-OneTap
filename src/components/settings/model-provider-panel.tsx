'use client';

import { useCallback, useEffect, useState } from 'react';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Badge } from '@/components/ui/badge';
import { Label } from '@/components/ui/label';
import { Switch } from '@/components/ui/switch';
import {
  Dialog,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from '@/components/ui/alert-dialog';
import {
  Cpu,
  Eye,
  EyeOff,
  Loader2,
  Pencil,
  Plus,
  RefreshCw,
  Trash2,
} from 'lucide-react';
import { isMaskedSecretPlaceholder } from '@/lib/secret-mask';
import { cn } from '@/lib/utils';
import { apiPath } from '@/lib/app-base-path';

type ModelVendorId = 'deepseek' | 'qwen' | 'custom';

type AgentRef = { channel_code: string; channel_name: string };

type ModelRow = {
  id: string;
  name: string;
  vendor: ModelVendorId;
  api_key: string;
  base_url: string;
  chat_model: string;
  enabled: boolean;
  remark: string;
  has_api_key: boolean;
  referenced_by?: AgentRef[];
};

type VendorPreset = Record<
  ModelVendorId,
  { label: string; base_url: string; chat_model: string }
>;

const VENDOR_ORDER: ModelVendorId[] = ['deepseek', 'qwen', 'custom'];

export function ModelProviderPanel() {
  const [rows, setRows] = useState<ModelRow[]>([]);
  const [embeddingMisconfigured, setEmbeddingMisconfigured] = useState<
    Array<{
      id: string;
      name: string;
      chat_model: string;
      referenced_by?: AgentRef[];
    }>
  >([]);
  const [vendors, setVendors] = useState<VendorPreset | null>(null);
  const [loading, setLoading] = useState(true);
  const [message, setMessage] = useState<{ type: 'success' | 'error'; text: string } | null>(
    null
  );
  const [formOpen, setFormOpen] = useState(false);
  const [formMode, setFormMode] = useState<'create' | 'edit'>('create');
  const [saving, setSaving] = useState(false);
  const [showKey, setShowKey] = useState(false);
  const [deleteTarget, setDeleteTarget] = useState<ModelRow | null>(null);
  const [deleting, setDeleting] = useState(false);
  const [form, setForm] = useState({
    id: '',
    name: '',
    vendor: 'deepseek' as ModelVendorId,
    api_key: '',
    base_url: '',
    chat_model: '',
    enabled: true,
    remark: '',
  });

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const res = await fetch(apiPath('/api/ai-models'));
      const data = await res.json();
      if (!data.success) {
        setMessage({ type: 'error', text: data.message || '加载失败' });
        return;
      }
      setRows((data.data || []) as ModelRow[]);
      setEmbeddingMisconfigured(
        Array.isArray(data.embedding_misconfigured)
          ? (data.embedding_misconfigured as Array<{
              id: string;
              name: string;
              chat_model: string;
              referenced_by?: AgentRef[];
            }>)
          : []
      );
      if (data.vendors) setVendors(data.vendors as VendorPreset);
    } catch {
      setMessage({ type: 'error', text: '加载模型配置失败' });
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const applyVendorPreset = (vendor: ModelVendorId, keepId = false) => {
    const p = vendors?.[vendor];
    setForm((prev) => ({
      ...prev,
      vendor,
      id: keepId
        ? prev.id
        : vendor === 'custom'
          ? prev.id || `model_${Date.now().toString(36)}`
          : vendor,
      name: keepId ? prev.name : p?.label || prev.name,
      base_url: p?.base_url || prev.base_url,
      chat_model: p?.chat_model || prev.chat_model,
    }));
  };

  const openCreate = () => {
    setFormMode('create');
    setShowKey(false);
    const p = vendors?.deepseek;
    setForm({
      id: 'deepseek',
      name: p?.label || 'DeepSeek',
      vendor: 'deepseek',
      api_key: '',
      base_url: p?.base_url || 'https://api.deepseek.com/v1',
      chat_model: p?.chat_model || 'deepseek-chat',
      enabled: true,
      remark: '',
    });
    setFormOpen(true);
  };

  const openEdit = (row: ModelRow) => {
    setFormMode('edit');
    setShowKey(false);
    setForm({
      id: row.id,
      name: row.name,
      vendor: row.vendor,
      api_key: row.api_key || '',
      base_url: row.base_url,
      chat_model: row.chat_model,
      enabled: row.enabled,
      remark: row.remark || '',
    });
    setFormOpen(true);
  };

  const submit = async (withTest: boolean) => {
    if (/embedding|text-embed/i.test(form.chat_model.trim())) {
      setMessage({
        type: 'error',
        text: '会话模型不能填写向量模型名，请到「知识与检索」配置 Embedding',
      });
      return;
    }
    setSaving(true);
    setMessage(null);
    try {
      const res = await fetch(apiPath('/api/ai-models'), {
        method: 'POST',
        credentials: 'include',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          ...form,
          api_key: isMaskedSecretPlaceholder(form.api_key) ? undefined : form.api_key,
          test: withTest,
        }),
      });
      const data = await res.json();
      if (!data.success) {
        setMessage({ type: 'error', text: data.message || '保存失败' });
        return;
      }
      setMessage({
        type: data.testOk === false ? 'error' : 'success',
        text: data.message || '已保存',
      });
      setFormOpen(false);
      await load();
    } catch {
      setMessage({ type: 'error', text: '保存失败' });
    } finally {
      setSaving(false);
    }
  };

  const toggleEnabled = async (row: ModelRow, enabled: boolean) => {
    try {
      const res = await fetch(apiPath('/api/ai-models'), {
        method: 'PATCH',
        credentials: 'include',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ id: row.id, enabled }),
      });
      const data = await res.json();
      if (!data.success) {
        setMessage({ type: 'error', text: data.message || '更新失败' });
        return;
      }
      await load();
    } catch {
      setMessage({ type: 'error', text: '更新失败' });
    }
  };

  const requestDelete = (row: ModelRow) => {
    const refs = row.referenced_by || [];
    if (refs.length > 0) {
      setMessage({
        type: 'error',
        text: `「${row.name}」已被 Agent「${refs.map((r) => r.channel_name).join('、')}」选用，无法删除。请先在「Agent」中取消选用。`,
      });
      return;
    }
    setDeleteTarget(row);
  };

  const confirmDelete = async () => {
    if (!deleteTarget) return;
    setDeleting(true);
    setMessage(null);
    try {
      const res = await fetch(
        `/api/ai-models?id=${encodeURIComponent(deleteTarget.id)}`,
        {
          method: 'DELETE',
          credentials: 'include',
        }
      );
      const data = await res.json();
      if (!data.success) {
        setMessage({ type: 'error', text: data.message || '删除失败' });
        return;
      }
      setMessage({ type: 'success', text: '已删除' });
      setDeleteTarget(null);
      await load();
    } catch {
      setMessage({ type: 'error', text: '删除失败' });
    } finally {
      setDeleting(false);
    }
  };

  return (
    <div className="space-y-4">
      <div className="flex items-start justify-end gap-3">
        <div className="flex gap-2 shrink-0">
          <Button type="button" size="sm" onClick={openCreate}>
            <Plus className="h-3.5 w-3.5 mr-1.5" />
            新增会话模型
          </Button>
          <Button type="button" variant="outline" size="sm" onClick={() => void load()}>
            <RefreshCw className="h-3.5 w-3.5 mr-1.5" />
            刷新
          </Button>
        </div>
      </div>

      {embeddingMisconfigured.length > 0 ? (
        <div className="rounded-md border border-amber-300/70 bg-amber-50 px-3 py-2 text-xs text-amber-950 dark:bg-amber-950/40 dark:text-amber-100 space-y-2">
          <p>
            已隐藏 {embeddingMisconfigured.length} 条疑似向量模型配置。请到「知识与检索」配置
            Embedding；不再需要时可在此删除错误条目。
          </p>
          <ul className="space-y-1">
            {embeddingMisconfigured.map((m) => {
              const refs = m.referenced_by || [];
              const blocked = refs.length > 0;
              return (
              <li key={m.id} className="flex flex-wrap items-center justify-between gap-2">
                <span className="font-mono">
                  {m.name}（{m.chat_model}）
                  {blocked ? (
                    <span className="ml-1 text-amber-800 dark:text-amber-200">
                      · 已被 Agent 选用
                    </span>
                  ) : null}
                </span>
                <Button
                  type="button"
                  size="sm"
                  variant="ghost"
                  className="h-7 text-destructive"
                  disabled={blocked}
                  title={
                    blocked
                      ? `已被 ${refs.map((r) => r.channel_name).join('、')} 选用，无法删除`
                      : '删除'
                  }
                  onClick={() =>
                    requestDelete({
                      id: m.id,
                      name: m.name,
                      vendor: 'custom',
                      api_key: '',
                      base_url: '',
                      chat_model: m.chat_model,
                      enabled: false,
                      remark: '',
                      has_api_key: false,
                      referenced_by: refs,
                    })
                  }
                >
                  删除
                </Button>
              </li>
              );
            })}
          </ul>
        </div>
      ) : null}

      {message ? (
        <p
          className={cn(
            'text-sm',
            message.type === 'success' ? 'text-green-600' : 'text-destructive'
          )}
        >
          {message.text}
        </p>
      ) : null}

      {loading ? (
        <div className="flex items-center gap-2 text-sm text-muted-foreground py-8">
          <Loader2 className="h-4 w-4 animate-spin" />
          加载会话模型…
        </div>
      ) : (
        <div className="space-y-2">
          {rows.map((row) => {
            const refs = row.referenced_by || [];
            const blocked = refs.length > 0;
            return (
            <Card key={row.id}>
              <CardHeader className="pb-2">
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div className="space-y-1">
                    <CardTitle className="text-base flex flex-wrap items-center gap-2">
                      <Cpu className="h-4 w-4 text-primary" />
                      {row.name}
                      <Badge
                        variant="secondary"
                        className={cn(
                          'font-normal',
                          row.enabled
                            ? 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-300'
                            : 'bg-slate-500/15 text-slate-600'
                        )}
                      >
                        {row.enabled ? '已启用' : '已停用'}
                      </Badge>
                      <Badge variant="outline" className="font-normal">
                        {vendors?.[row.vendor]?.label || row.vendor}
                      </Badge>
                      {blocked ? (
                        <Badge variant="outline" className="font-normal text-[10px]">
                          Agent 已选用
                        </Badge>
                      ) : null}
                    </CardTitle>
                    <CardDescription>
                      <span className="font-mono text-xs mr-2">{row.id}</span>
                      {row.chat_model}
                      {blocked ? (
                        <span className="block mt-0.5 text-[11px] text-muted-foreground">
                          引用：{refs.map((r) => r.channel_name).join('、')}
                        </span>
                      ) : null}
                    </CardDescription>
                  </div>
                  <div className="flex flex-wrap items-center gap-2">
                    <Button
                      type="button"
                      size="sm"
                      variant="outline"
                      className="h-8"
                      onClick={() => openEdit(row)}
                    >
                      <Pencil className="h-3.5 w-3.5 mr-1" />
                      编辑
                    </Button>
                    <Button
                      type="button"
                      size="sm"
                      variant="ghost"
                      className="h-8 text-destructive"
                      disabled={blocked}
                      title={
                        blocked
                          ? `已被 Agent 选用，请先在「Agent」中取消后再删`
                          : '删除'
                      }
                      onClick={() => requestDelete(row)}
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                    </Button>
                    <div className="flex items-center gap-2 pl-2 border-l">
                      <Label className="text-xs text-muted-foreground">启用</Label>
                      <Switch
                        checked={row.enabled}
                        onCheckedChange={(checked) => void toggleEnabled(row, checked)}
                      />
                    </div>
                  </div>
                </div>
              </CardHeader>
              <CardContent className="pt-0">
                <div className="flex flex-wrap gap-3 text-xs text-muted-foreground">
                  <span className="font-mono break-all">{row.base_url || '—'}</span>
                  <span>{row.has_api_key ? '已配置 Key' : '未配置 Key'}</span>
                  {row.remark ? <span>{row.remark}</span> : null}
                </div>
              </CardContent>
            </Card>
            );
          })}
          {!rows.length ? (
            <p className="text-sm text-muted-foreground py-8 text-center border border-dashed rounded-lg">
              暂无会话模型，点击「新增会话模型」添加 DeepSeek / 千问等对话模型
            </p>
          ) : null}
        </div>
      )}

      <Dialog open={formOpen} onOpenChange={setFormOpen}>
        <DialogContent className="sm:!max-w-lg max-h-[90vh] overflow-y-auto">
          <DialogHeader>
            <DialogTitle>
              {formMode === 'create' ? '新增会话模型' : '编辑会话模型'}
            </DialogTitle>
          </DialogHeader>
          <div className="space-y-3 py-1">
            <div className="space-y-1.5">
              <Label>厂商预设</Label>
              <div className="grid grid-cols-3 gap-2">
                {VENDOR_ORDER.map((v) => (
                  <button
                    key={v}
                    type="button"
                    disabled={formMode === 'edit'}
                    onClick={() => applyVendorPreset(v, formMode === 'edit')}
                    className={cn(
                      'rounded-md border px-2 py-2 text-xs text-left',
                      form.vendor === v
                        ? 'border-primary bg-primary/5'
                        : 'hover:bg-muted/50',
                      formMode === 'edit' && 'opacity-70'
                    )}
                  >
                    {vendors?.[v]?.label || v}
                  </button>
                ))}
              </div>
            </div>
            <div className="grid gap-3 sm:grid-cols-2">
              <div className="space-y-1.5">
                <Label>ID *</Label>
                <Input
                  className="font-mono text-sm"
                  value={form.id}
                  disabled={formMode === 'edit'}
                  onChange={(e) => setForm((p) => ({ ...p, id: e.target.value }))}
                  placeholder="deepseek"
                />
              </div>
              <div className="space-y-1.5">
                <Label>显示名称 *</Label>
                <Input
                  value={form.name}
                  onChange={(e) => setForm((p) => ({ ...p, name: e.target.value }))}
                />
              </div>
            </div>
            <div className="space-y-1.5">
              <Label>API 地址 *</Label>
              <Input
                className="font-mono text-sm"
                value={form.base_url}
                onChange={(e) => setForm((p) => ({ ...p, base_url: e.target.value }))}
                placeholder="https://api.deepseek.com/v1"
              />
            </div>
            <div className="space-y-1.5">
              <Label>对话模型名 *</Label>
              <Input
                className="font-mono text-sm"
                value={form.chat_model}
                onChange={(e) => setForm((p) => ({ ...p, chat_model: e.target.value }))}
                placeholder="deepseek-chat / qwen-plus"
              />
              <p className="text-xs text-muted-foreground">
                填写 Chat 模型名。勿填 text-embedding-*（向量请到「知识与检索」）。
              </p>
            </div>
            <div className="space-y-1.5">
              <Label>API Key</Label>
              <div className="relative">
                <Input
                  type={showKey ? 'text' : 'password'}
                  className="pr-10 font-mono text-sm"
                  value={form.api_key}
                  onChange={(e) => setForm((p) => ({ ...p, api_key: e.target.value }))}
                  placeholder={formMode === 'edit' ? '留空或保持脱敏则不修改' : 'sk-...'}
                  autoComplete="off"
                />
                <Button
                  type="button"
                  variant="ghost"
                  size="sm"
                  className="absolute right-1 top-1 h-7 w-7 p-0"
                  onClick={() => setShowKey((v) => !v)}
                >
                  {showKey ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
                </Button>
              </div>
            </div>
            <div className="space-y-1.5">
              <Label>备注</Label>
              <Input
                value={form.remark}
                onChange={(e) => setForm((p) => ({ ...p, remark: e.target.value }))}
                placeholder="可选"
              />
            </div>
          </div>
          <DialogFooter className="gap-2 sm:gap-0">
            <Button type="button" variant="outline" onClick={() => setFormOpen(false)}>
              取消
            </Button>
            <Button type="button" variant="secondary" disabled={saving} onClick={() => void submit(true)}>
              {saving ? <Loader2 className="h-4 w-4 animate-spin" /> : '保存并测试'}
            </Button>
            <Button type="button" disabled={saving} onClick={() => void submit(false)}>
              保存
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <AlertDialog
        open={Boolean(deleteTarget)}
        onOpenChange={(open) => {
          if (!open && !deleting) setDeleteTarget(null);
        }}
      >
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>确认删除会话模型？</AlertDialogTitle>
            <AlertDialogDescription>
              {deleteTarget
                ? `将永久删除「${deleteTarget.name}」（${deleteTarget.chat_model}），此操作不可恢复。`
                : '将永久删除该会话模型，此操作不可恢复。'}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel disabled={deleting}>取消</AlertDialogCancel>
            <AlertDialogAction
              disabled={deleting}
              className="bg-destructive text-destructive-foreground hover:bg-destructive/90"
              onClick={(e) => {
                e.preventDefault();
                void confirmDelete();
              }}
            >
              {deleting ? <Loader2 className="h-4 w-4 mr-1 animate-spin" /> : null}
              确认删除
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
}
