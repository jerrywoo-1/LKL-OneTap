'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { Button } from '@/components/ui/button';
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
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from '@/components/ui/tooltip';
import {
  Eye,
  EyeOff,
  ImagePlus,
  Loader2,
  Pencil,
  Plus,
  Power,
  PowerOff,
  RefreshCw,
  Trash2,
} from 'lucide-react';
import { ModelLogo } from '@/components/chat/model-logo';
import { isMaskedSecretPlaceholder } from '@/lib/secret-mask';
import { cn } from '@/lib/utils';
import { apiPath } from '@/lib/app-base-path';

import {
  MODEL_VENDOR_ORDER,
  MODEL_VENDOR_PRESETS,
  type ModelVendorId,
  type ModelVendorPreset,
} from '@/lib/model-vendor-presets';

type AgentRef = { channel_code: string; channel_name: string };

type ModelRow = {
  id: string;
  name: string;
  vendor: ModelVendorId;
  api_key: string;
  base_url: string;
  chat_model: string;
  logo_url?: string;
  enabled: boolean;
  remark: string;
  has_api_key: boolean;
  referenced_by?: AgentRef[];
};

type VendorPreset = Record<ModelVendorId, ModelVendorPreset>;

const VENDOR_ORDER: ModelVendorId[] = MODEL_VENDOR_ORDER;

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
  const [pendingLogoFile, setPendingLogoFile] = useState<File | null>(null);
  const [logoPreviewUrl, setLogoPreviewUrl] = useState<string | null>(null);
  const [logoUploading, setLogoUploading] = useState(false);
  const logoInputRef = useRef<HTMLInputElement>(null);
  const [form, setForm] = useState({
    id: '',
    name: '',
    vendor: 'deepseek' as ModelVendorId,
    api_key: '',
    base_url: '',
    chat_model: '',
    logo_url: '',
    enabled: true,
    remark: '',
  });

  useEffect(() => {
    return () => {
      if (logoPreviewUrl) URL.revokeObjectURL(logoPreviewUrl);
    };
  }, [logoPreviewUrl]);

  const resetLogoPicker = () => {
    if (logoPreviewUrl) URL.revokeObjectURL(logoPreviewUrl);
    setLogoPreviewUrl(null);
    setPendingLogoFile(null);
    if (logoInputRef.current) logoInputRef.current.value = '';
  };

  const uploadLogoForModel = async (modelId: string, file: File) => {
    const body = new FormData();
    body.append('file', file);
    body.append('model_id', modelId);
    const res = await fetch(apiPath('/api/ai-models/logo'), {
      method: 'POST',
      credentials: 'include',
      body,
    });
    const data = await res.json();
    if (!data.success) {
      throw new Error(data.error || data.message || 'Logo 上传失败');
    }
    return String(data.data?.logo_url || '');
  };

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
    const p = vendors?.[vendor] || MODEL_VENDOR_PRESETS[vendor];
    setForm((prev) => ({
      ...prev,
      vendor,
      id: keepId
        ? prev.id
        : vendor === 'custom'
          ? prev.id || `model_${Date.now().toString(36)}`
          : vendor,
      name: keepId ? prev.name : p.label || prev.name,
      base_url: p.base_url || (vendor === 'custom' ? prev.base_url : ''),
      chat_model: p.chat_model || (vendor === 'custom' ? prev.chat_model : ''),
      remark:
        vendor === 'anthropic' && !keepId
          ? '官方 Messages API 非 OpenAI 形态；若连通失败请改用兼容网关地址'
          : keepId
            ? prev.remark
            : '',
    }));
  };

  const openCreate = () => {
    setFormMode('create');
    setShowKey(false);
    resetLogoPicker();
    const p = vendors?.deepseek;
    setForm({
      id: 'deepseek',
      name: p?.label || 'DeepSeek',
      vendor: 'deepseek',
      api_key: '',
      base_url: p?.base_url || 'https://api.deepseek.com/v1',
      chat_model: p?.chat_model || 'deepseek-chat',
      logo_url: '',
      enabled: true,
      remark: '',
    });
    setFormOpen(true);
  };

  const openEdit = (row: ModelRow) => {
    setFormMode('edit');
    setShowKey(false);
    resetLogoPicker();
    setForm({
      id: row.id,
      name: row.name,
      vendor: row.vendor,
      api_key: row.api_key || '',
      base_url: row.base_url,
      chat_model: row.chat_model,
      logo_url: row.logo_url || '',
      enabled: row.enabled,
      remark: row.remark || '',
    });
    setFormOpen(true);
  };

  const onLogoFileSelected = async (file: File | null) => {
    if (!file) return;
    if (file.size > 5 * 1024 * 1024) {
      setMessage({ type: 'error', text: 'Logo 文件不能超过 5MB' });
      return;
    }
    if (formMode === 'edit' && form.id) {
      setLogoUploading(true);
      try {
        const logoUrl = await uploadLogoForModel(form.id, file);
        setForm((p) => ({ ...p, logo_url: logoUrl }));
        resetLogoPicker();
        setMessage({ type: 'success', text: 'Logo 已更新' });
        await load();
      } catch (e) {
        setMessage({
          type: 'error',
          text: e instanceof Error ? e.message : 'Logo 上传失败',
        });
      } finally {
        setLogoUploading(false);
      }
      return;
    }
    if (logoPreviewUrl) URL.revokeObjectURL(logoPreviewUrl);
    setPendingLogoFile(file);
    setLogoPreviewUrl(URL.createObjectURL(file));
  };

  const clearLogo = async () => {
    resetLogoPicker();
    if (formMode === 'edit' && form.id && form.logo_url) {
      setLogoUploading(true);
      try {
        const res = await fetch(apiPath('/api/ai-models'), {
          method: 'PATCH',
          credentials: 'include',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ id: form.id, logo_url: '' }),
        });
        const data = await res.json();
        if (!data.success) {
          setMessage({ type: 'error', text: data.message || '恢复默认失败' });
          return;
        }
        setForm((p) => ({ ...p, logo_url: '' }));
        setMessage({ type: 'success', text: '已恢复厂商默认 Logo' });
        await load();
      } catch {
        setMessage({ type: 'error', text: '恢复默认失败' });
      } finally {
        setLogoUploading(false);
      }
      return;
    }
    setForm((p) => ({ ...p, logo_url: '' }));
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
          api_key: isMaskedSecretPlaceholder(form.api_key)
            ? undefined
            : form.api_key,
          test: withTest,
        }),
      });
      const data = await res.json();
      if (!data.success) {
        setMessage({ type: 'error', text: data.message || '保存失败' });
        return;
      }
      const savedId =
        typeof data.data?.id === 'string' ? data.data.id : form.id;
      if (pendingLogoFile && savedId) {
        try {
          await uploadLogoForModel(savedId, pendingLogoFile);
        } catch (e) {
          setMessage({
            type: 'error',
            text: `模型已保存，但 Logo 上传失败：${
              e instanceof Error ? e.message : '未知错误'
            }`,
          });
          setFormOpen(false);
          resetLogoPicker();
          await load();
          return;
        }
      }
      setMessage({
        type: data.testOk === false ? 'error' : 'success',
        text: data.message || '已保存',
      });
      setFormOpen(false);
      resetLogoPicker();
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
    <div className="w-full min-w-0 space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="min-w-0 flex-1 text-sm text-muted-foreground">
          配置 DeepSeek / 千问等对话模型，供场景专家白名单选用。
        </p>
        <div className="flex shrink-0 gap-2">
          <Button type="button" size="sm" onClick={openCreate}>
            <Plus className="mr-1.5 h-3.5 w-3.5" />
            新增会话模型
          </Button>
          <Button
            type="button"
            variant="outline"
            size="sm"
            onClick={() => void load()}
          >
            <RefreshCw className="mr-1.5 h-3.5 w-3.5" />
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

      <div className="w-full min-w-0 overflow-x-auto rounded-lg border bg-card">
        <Table className="w-full min-w-[36rem] table-fixed lg:min-w-0">
          <TableHeader>
            <TableRow>
              <TableHead className="w-[18%]">名称</TableHead>
              <TableHead className="w-[10%]">厂商</TableHead>
              <TableHead className="w-[16%]">模型</TableHead>
              <TableHead className="hidden w-[20%] md:table-cell">
                Base URL
              </TableHead>
              <TableHead className="w-[7%]">Key</TableHead>
              <TableHead className="w-[7%]">状态</TableHead>
              <TableHead className="hidden w-[12%] lg:table-cell">引用</TableHead>
              <TableHead className="sticky right-0 z-10 w-[10%] min-w-[7rem] bg-card text-right shadow-[-6px_0_10px_-6px_rgba(0,0,0,0.08)]">
                操作
              </TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {loading ? (
              <TableRow>
                <TableCell colSpan={8} className="h-24 text-center text-muted-foreground">
                  <span className="inline-flex items-center gap-2">
                    <Loader2 className="h-4 w-4 animate-spin" />
                    加载会话模型…
                  </span>
                </TableCell>
              </TableRow>
            ) : rows.length === 0 ? (
              <TableRow>
                <TableCell colSpan={8} className="h-24 text-center text-muted-foreground">
                  暂无会话模型，点击「新增会话模型」添加 DeepSeek / 千问等对话模型
                </TableCell>
              </TableRow>
            ) : (
              rows.map((row) => {
                const refs = row.referenced_by || [];
                const blocked = refs.length > 0;
                return (
                  <TableRow
                    key={row.id}
                    className={!row.enabled ? 'opacity-60' : undefined}
                  >
                    <TableCell className="max-w-0 align-middle">
                      <div className="flex min-w-0 items-center gap-2.5">
                        <ModelLogo
                          vendor={row.vendor}
                          logoUrl={row.logo_url}
                          size="md"
                          alt={row.name}
                        />
                        <div className="min-w-0">
                          <div className="truncate font-medium" title={row.name}>
                            {row.name}
                          </div>
                          <p
                            className="truncate font-mono text-[11px] text-muted-foreground"
                            title={row.id}
                          >
                            {row.id}
                          </p>
                        </div>
                      </div>
                    </TableCell>
                    <TableCell className="max-w-0 align-middle text-sm text-muted-foreground">
                      <span className="block truncate">
                        {vendors?.[row.vendor]?.label ||
                          MODEL_VENDOR_PRESETS[row.vendor]?.label ||
                          row.vendor}
                      </span>
                    </TableCell>
                    <TableCell className="max-w-0 align-middle">
                      <span
                        className="block truncate font-mono text-xs"
                        title={row.chat_model}
                      >
                        {row.chat_model}
                      </span>
                    </TableCell>
                    <TableCell className="hidden max-w-0 align-middle md:table-cell">
                      <span
                        className="block truncate font-mono text-xs text-muted-foreground"
                        title={row.base_url || ''}
                      >
                        {row.base_url || '—'}
                      </span>
                    </TableCell>
                    <TableCell className="align-middle text-xs whitespace-nowrap">
                      {row.has_api_key ? (
                        <span className="text-emerald-600">已配</span>
                      ) : (
                        <span className="text-muted-foreground">未配</span>
                      )}
                    </TableCell>
                    <TableCell className="align-middle whitespace-nowrap">
                      {row.enabled ? (
                        <span className="text-xs text-emerald-600">启用</span>
                      ) : (
                        <span className="text-xs text-muted-foreground">停用</span>
                      )}
                    </TableCell>
                    <TableCell className="hidden max-w-0 align-middle lg:table-cell">
                      {blocked ? (
                        <span
                          className="block truncate text-xs text-muted-foreground"
                          title={refs.map((r) => r.channel_name).join('、')}
                        >
                          {refs.map((r) => r.channel_name).join('、')}
                        </span>
                      ) : (
                        <span className="text-xs text-muted-foreground">—</span>
                      )}
                    </TableCell>
                    <TableCell className="sticky right-0 z-10 bg-card align-middle text-right shadow-[-6px_0_10px_-6px_rgba(0,0,0,0.08)]">
                      <div className="inline-flex items-center justify-end gap-0.5">
                        <Tooltip>
                          <TooltipTrigger asChild>
                            <Button
                              type="button"
                              size="icon"
                              variant="ghost"
                              className="h-8 w-8"
                              aria-label="编辑"
                              onClick={() => openEdit(row)}
                            >
                              <Pencil className="h-3.5 w-3.5" />
                            </Button>
                          </TooltipTrigger>
                          <TooltipContent side="top">编辑</TooltipContent>
                        </Tooltip>
                        <Tooltip>
                          <TooltipTrigger asChild>
                            <Button
                              type="button"
                              size="icon"
                              variant="ghost"
                              className="h-8 w-8"
                              aria-label={row.enabled ? '停用' : '启用'}
                              onClick={() => void toggleEnabled(row, !row.enabled)}
                            >
                              {row.enabled ? (
                                <PowerOff className="h-3.5 w-3.5" />
                              ) : (
                                <Power className="h-3.5 w-3.5" />
                              )}
                            </Button>
                          </TooltipTrigger>
                          <TooltipContent side="top">
                            {row.enabled ? '停用' : '启用'}
                          </TooltipContent>
                        </Tooltip>
                        <Tooltip>
                          <TooltipTrigger asChild>
                            <Button
                              type="button"
                              size="icon"
                              variant="ghost"
                              className="h-8 w-8 text-destructive hover:text-destructive"
                              aria-label="删除"
                              disabled={blocked}
                              onClick={() => requestDelete(row)}
                            >
                              <Trash2 className="h-3.5 w-3.5" />
                            </Button>
                          </TooltipTrigger>
                          <TooltipContent side="top">
                            {blocked
                              ? '已被 Agent 选用，请先取消引用'
                              : '删除'}
                          </TooltipContent>
                        </Tooltip>
                      </div>
                    </TableCell>
                  </TableRow>
                );
              })
            )}
          </TableBody>
        </Table>
      </div>

      <Dialog open={formOpen} onOpenChange={setFormOpen}>
        <DialogContent className="sm:!max-w-xl max-h-[90vh] overflow-y-auto">
          <DialogHeader>
            <DialogTitle>
              {formMode === 'create' ? '新增会话模型' : '编辑会话模型'}
            </DialogTitle>
          </DialogHeader>
          <div className="space-y-3 py-1">
            <div className="space-y-1.5">
              <Label>厂商预设</Label>
              <p className="text-[11px] text-muted-foreground">
                选择后自动填充 API 地址与主流对话模型名，可再按控制台实际模型 ID 微调。
              </p>
              <div className="grid grid-cols-2 gap-2 sm:grid-cols-3">
                {VENDOR_ORDER.map((v) => (
                  <button
                    key={v}
                    type="button"
                    disabled={formMode === 'edit'}
                    onClick={() => applyVendorPreset(v, formMode === 'edit')}
                    className={cn(
                      'flex items-center gap-2 rounded-md border px-2 py-2 text-left text-xs',
                      form.vendor === v
                        ? 'border-primary bg-primary/5'
                        : 'hover:bg-muted/50',
                      formMode === 'edit' && 'opacity-70'
                    )}
                  >
                    <ModelLogo
                      vendor={v}
                      size="sm"
                      alt={vendors?.[v]?.label || MODEL_VENDOR_PRESETS[v].label}
                    />
                    <span>
                      {vendors?.[v]?.label || MODEL_VENDOR_PRESETS[v].label}
                    </span>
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
                placeholder="deepseek-chat / qwen-plus（勿填 auto）"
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
              <Label>Logo</Label>
              <p className="text-xs text-muted-foreground">
                支持 PNG / JPG / WebP / SVG，原稿不超过 5MB，上传后自动压缩。未上传时使用厂商默认标。
              </p>
              <div className="flex items-center gap-3">
                {logoPreviewUrl ? (
                  // eslint-disable-next-line @next/next/no-img-element
                  <img
                    src={logoPreviewUrl}
                    alt="预览"
                    className="h-10 w-10 shrink-0 rounded-md object-cover"
                  />
                ) : (
                  <ModelLogo
                    vendor={form.vendor}
                    logoUrl={form.logo_url}
                    size="lg"
                    alt={form.name || form.vendor}
                  />
                )}
                <div className="flex flex-wrap gap-2">
                  <input
                    ref={logoInputRef}
                    type="file"
                    accept="image/png,image/jpeg,image/webp,image/svg+xml,.png,.jpg,.jpeg,.webp,.svg"
                    className="hidden"
                    onChange={(e) => {
                      const f = e.target.files?.[0] ?? null;
                      e.target.value = '';
                      void onLogoFileSelected(f);
                    }}
                  />
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    disabled={saving || logoUploading}
                    onClick={() => logoInputRef.current?.click()}
                  >
                    <ImagePlus className="mr-1 h-4 w-4" />
                    {logoUploading
                      ? '上传中…'
                      : form.logo_url || pendingLogoFile
                        ? '更换'
                        : '上传图片'}
                  </Button>
                  {form.logo_url || pendingLogoFile ? (
                    <Button
                      type="button"
                      variant="ghost"
                      size="sm"
                      disabled={saving || logoUploading}
                      onClick={() => void clearLogo()}
                    >
                      恢复默认
                    </Button>
                  ) : null}
                </div>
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
