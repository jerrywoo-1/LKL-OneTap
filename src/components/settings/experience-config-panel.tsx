'use client';

import { useCallback, useEffect, useState } from 'react';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Badge } from '@/components/ui/badge';
import { Label } from '@/components/ui/label';
import { Checkbox } from '@/components/ui/checkbox';
import {
  Dialog,
  DialogContent,
  DialogDescription,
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
import { cn } from '@/lib/utils';
import { Check, Code, Database, Pencil, Plus, Star, Trash2 } from 'lucide-react';
import { apiPath } from '@/lib/app-base-path';

export type ExperienceConfig = {
  id: number;
  name: string;
  appid: string;
  serial_no: string;
  merchant_no: string;
  term_no: string;
  /** 脱敏预览；null 表示未配置 */
  private_key: string | null;
  /** 脱敏预览；null 表示未配置 */
  sm4_key: string | null;
  has_private_key?: boolean;
  has_sm4_key?: boolean;
  is_default: boolean;
  is_enabled: boolean;
  remark: string | null;
  created_at?: string;
  updated_at?: string;
};

type FormMode = 'create' | 'edit';

type ExperienceFormState = {
  name: string;
  appid: string;
  serial_no: string;
  merchant_no: string;
  term_no: string;
  private_key: string;
  sm4_key: string;
  is_default: boolean;
  is_enabled: boolean;
  remark: string;
};

function emptyExperienceForm(): ExperienceFormState {
  return {
    name: '',
    appid: '',
    serial_no: '',
    merchant_no: '',
    term_no: '',
    private_key: '',
    sm4_key: '',
    is_default: false,
    is_enabled: true,
    remark: '',
  };
}

type KeyStatus = {
  hasPrivateKey: boolean;
  privateKeyMasked: string | null;
  hasSm4Key: boolean;
  sm4KeyMasked: string | null;
};

function emptyKeyStatus(): KeyStatus {
  return {
    hasPrivateKey: false,
    privateKeyMasked: null,
    hasSm4Key: false,
    sm4KeyMasked: null,
  };
}

function keyStatusFromConfig(config: ExperienceConfig): KeyStatus {
  const hasPrivateKey = config.has_private_key ?? Boolean(config.private_key);
  const hasSm4Key = config.has_sm4_key ?? Boolean(config.sm4_key);
  return {
    hasPrivateKey,
    privateKeyMasked: hasPrivateKey ? config.private_key : null,
    hasSm4Key,
    sm4KeyMasked: hasSm4Key ? config.sm4_key : null,
  };
}

function KeyConfiguredHint({
  configured,
  masked,
  notConfiguredText = '当前未配置',
}: {
  configured: boolean;
  masked: string | null;
  notConfiguredText?: string;
}) {
  if (!configured) {
    return <p className="text-xs text-muted-foreground">{notConfiguredText}</p>;
  }
  return (
    <div className="flex flex-wrap items-center gap-2 rounded-md border border-dashed bg-muted/40 px-2.5 py-1.5">
      <Badge variant="secondary" className="text-[10px] px-1.5 py-0">
        已配置
      </Badge>
      {masked ? (
        <span className="font-mono text-xs text-muted-foreground break-all">{masked}</span>
      ) : null}
    </div>
  );
}

function formFromExperienceConfig(config: ExperienceConfig): ExperienceFormState {
  return {
    name: config.name,
    appid: config.appid,
    serial_no: config.serial_no,
    merchant_no: config.merchant_no,
    term_no: config.term_no,
    private_key: '',
    sm4_key: '',
    is_default: Boolean(config.is_default),
    is_enabled: config.is_enabled !== false,
    remark: config.remark || '',
  };
}

export function ExperienceConfigPanel() {
  const [configs, setConfigs] = useState<ExperienceConfig[]>([]);
  const [loading, setLoading] = useState(true);
  const [formSubmitting, setFormSubmitting] = useState(false);
  const [message, setMessage] = useState<{ type: 'success' | 'error'; text: string } | null>(null);

  const [formOpen, setFormOpen] = useState(false);
  const [formMode, setFormMode] = useState<FormMode>('create');
  const [editingId, setEditingId] = useState<number | null>(null);
  const [form, setForm] = useState<ExperienceFormState>(emptyExperienceForm);
  const [keyStatus, setKeyStatus] = useState<KeyStatus>(emptyKeyStatus);
  const [formError, setFormError] = useState<string | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const response = await fetch(apiPath('/api/ox-experience-config'), {
        credentials: 'include',
      });
      const data = await response.json();
      if (data.success) {
        setConfigs(
          (data.data || []).map((c: ExperienceConfig) => ({
            ...c,
            is_default: Boolean(c.is_default),
            is_enabled: c.is_enabled === undefined ? true : Boolean(c.is_enabled),
          }))
        );
      } else {
        setMessage({ type: 'error', text: data.message || '加载失败' });
      }
    } catch {
      setMessage({ type: 'error', text: '加载体验参数失败' });
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    load();
  }, [load]);

  const openCreateForm = () => {
    setFormMode('create');
    setEditingId(null);
    setForm(emptyExperienceForm());
    setKeyStatus(emptyKeyStatus());
    setFormError(null);
    setFormOpen(true);
  };

  const openEditForm = (config: ExperienceConfig) => {
    setFormMode('edit');
    setEditingId(config.id);
    setForm(formFromExperienceConfig(config));
    setKeyStatus(keyStatusFromConfig(config));
    setFormError(null);
    setFormOpen(true);
  };

  const handleFormChange = (field: keyof ExperienceFormState, value: string | boolean) => {
    setForm((prev) => ({ ...prev, [field]: value }));
  };

  const submitForm = async () => {
    if (!form.name.trim() || !form.appid.trim() || !form.serial_no.trim() || !form.merchant_no.trim() || !form.term_no.trim()) {
      setFormError('请填写配置名称、AppID、序列号、商户号与终端号');
      return;
    }

    setFormSubmitting(true);
    setFormError(null);
    setMessage(null);

    try {
      const url = '/api/ox-experience-config';
      const method = formMode === 'edit' ? 'PUT' : 'POST';
      const body =
        formMode === 'edit' && editingId != null ? { ...form, id: editingId } : form;

      const response = await fetch(apiPath(url), {
        credentials: 'include',
        method,
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
      });
      const data = await response.json();

      if (!data.success) {
        setFormError(data.message || '保存失败');
        return;
      }

      setMessage({ type: 'success', text: formMode === 'edit' ? '已更新' : '已创建' });
      setFormOpen(false);
      await load();
    } catch {
      setFormError(formMode === 'edit' ? '更新失败' : '创建失败');
    } finally {
      setFormSubmitting(false);
    }
  };

  const deleteConfig = async (id: number) => {
    if (!confirm('确定要删除此配置吗？')) return;
    setMessage(null);
    try {
      const response = await fetch(apiPath(`/api/ox-experience-config?id=${id}`), {
        method: 'DELETE',
        credentials: 'include',
      });
      const data = await response.json();
      if (data.success) {
        setMessage({ type: 'success', text: '已删除' });
        if (editingId === id) setFormOpen(false);
        await load();
      } else {
        setMessage({ type: 'error', text: data.message || '删除失败' });
      }
    } catch {
      setMessage({ type: 'error', text: '删除失败' });
    }
  };

  const toggleEnabled = async (id: number, enabled: boolean) => {
    setMessage(null);
    try {
      const response = await fetch(apiPath('/api/ox-experience-config'), {
        method: 'PATCH',
        credentials: 'include',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ id, is_enabled: enabled }),
      });
      const data = await response.json();
      if (data.success) {
        setMessage({ type: 'success', text: data.message || (enabled ? '已启用' : '已禁用') });
        await load();
      } else {
        setMessage({ type: 'error', text: data.message || '操作失败' });
      }
    } catch {
      setMessage({ type: 'error', text: '操作失败' });
    }
  };

  const setAsDefault = async (id: number) => {
    setMessage(null);
    try {
      const response = await fetch(apiPath('/api/ox-experience-config'), {
        method: 'PATCH',
        credentials: 'include',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ id }),
      });
      const data = await response.json();
      if (data.success) {
        setMessage({ type: 'success', text: '已设为默认体验参数' });
        await load();
      } else {
        setMessage({ type: 'error', text: data.message || '操作失败' });
      }
    } catch {
      setMessage({ type: 'error', text: '操作失败' });
    }
  };

  const renderConfigTable = () => (
    <Table className="min-w-[800px]">
      <TableHeader>
        <TableRow>
          <TableHead className="min-w-[140px]">配置名称</TableHead>
          <TableHead className="w-[72px]">状态</TableHead>
          <TableHead className="min-w-[120px]">AppID</TableHead>
          <TableHead className="min-w-[140px]">商户号</TableHead>
          <TableHead className="min-w-[100px]">终端号</TableHead>
          <TableHead className="min-w-[140px]">序列号</TableHead>
          <TableHead className="sticky right-0 z-20 w-[140px] bg-card shadow-[-6px_0_10px_-6px_rgba(0,0,0,0.12)]">
            操作
          </TableHead>
        </TableRow>
      </TableHeader>
      <TableBody>
        {configs.map((config) => (
          <TableRow
            key={config.id}
            className={cn(
              'group',
              !config.is_enabled && 'opacity-60',
              config.is_default && config.is_enabled && 'bg-green-50/90 dark:bg-green-950/35'
            )}
          >
            <TableCell className="font-medium">
              <div className="flex min-w-0 items-center gap-2">
                <span className="truncate" title={config.name}>
                  {config.name}
                </span>
                {config.is_default ? (
                  <Badge className="shrink-0 bg-green-500 text-[10px] px-1.5 py-0">
                    <Check className="h-3 w-3 mr-0.5" />
                    默认
                  </Badge>
                ) : null}
              </div>
            </TableCell>
            <TableCell>
              {config.is_enabled ? (
                <Badge variant="secondary">已启用</Badge>
              ) : (
                <Badge variant="outline">已禁用</Badge>
              )}
            </TableCell>
            <TableCell className="font-mono text-xs" title={config.appid}>
              <span className="block truncate">{config.appid}</span>
            </TableCell>
            <TableCell className="font-mono text-xs" title={config.merchant_no}>
              <span className="block truncate">{config.merchant_no}</span>
            </TableCell>
            <TableCell
              className="font-mono text-xs text-muted-foreground"
              title={config.term_no || undefined}
            >
              <span className="block truncate">{config.term_no || '—'}</span>
            </TableCell>
            <TableCell
              className="font-mono text-xs text-muted-foreground"
              title={config.serial_no}
            >
              <span className="block truncate">{config.serial_no}</span>
            </TableCell>
            <TableCell className="sticky right-0 z-10 bg-card shadow-[-6px_0_10px_-6px_rgba(0,0,0,0.08)] group-hover:bg-muted/50">
              <div className="flex items-center justify-start gap-0.5">
                <Button
                  variant="ghost"
                  size="icon"
                  className="h-8 w-8 shrink-0"
                  title="编辑"
                  onClick={() => openEditForm(config)}
                >
                  <Pencil className="h-4 w-4" />
                </Button>
                {config.is_enabled ? (
                  <Button
                    variant="ghost"
                    size="icon"
                    className="h-8 w-8 shrink-0"
                    title="禁用"
                    onClick={() => toggleEnabled(config.id, false)}
                  >
                    <span className="text-[10px] font-medium">禁</span>
                  </Button>
                ) : (
                  <Button
                    variant="ghost"
                    size="icon"
                    className="h-8 w-8 shrink-0"
                    title="启用"
                    onClick={() => toggleEnabled(config.id, true)}
                  >
                    <span className="text-[10px] font-medium">启</span>
                  </Button>
                )}
                {!config.is_default && config.is_enabled && (
                  <Button
                    variant="ghost"
                    size="icon"
                    className="h-8 w-8 shrink-0"
                    title="设为默认"
                    onClick={() => setAsDefault(config.id)}
                  >
                    <Star className="h-4 w-4" />
                  </Button>
                )}
                <Button
                  variant="ghost"
                  size="icon"
                  className="h-8 w-8 shrink-0 text-destructive hover:bg-destructive/10 hover:text-destructive"
                  title="删除"
                  onClick={() => deleteConfig(config.id)}
                >
                  <Trash2 className="h-4 w-4" />
                </Button>
              </div>
            </TableCell>
          </TableRow>
        ))}
      </TableBody>
    </Table>
  );

  return (
    <>
      <Card>
        <CardHeader>
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div className="flex items-center gap-2 min-w-0">
              <Code className="h-5 w-5 text-purple-600 dark:text-purple-400 shrink-0" />
              <div>
                <CardTitle>体验参数配置</CardTitle>
                <CardDescription className="mt-1">
                  Skill 试跑 / Playground 用沙箱商户与签名材料；与开发者平台「调试参数」隔离
                </CardDescription>
              </div>
            </div>
            <Button size="sm" onClick={openCreateForm} disabled={loading}>
              <Plus className="h-4 w-4 mr-1" />
              新建体验参数
            </Button>
          </div>
        </CardHeader>
        <CardContent className="space-y-4">
          {message && (
            <p
              className={
                message.type === 'success' ? 'text-sm text-green-600' : 'text-sm text-destructive'
              }
            >
              {message.text}
            </p>
          )}
          {loading ? (
            <p className="text-sm text-muted-foreground py-8 text-center">加载中…</p>
          ) : configs.length === 0 ? (
            <div className="text-center py-8 text-muted-foreground border border-dashed rounded-lg">
              <Database className="h-12 w-12 mx-auto mb-3 opacity-30" />
              <p className="text-sm">暂无配置，点击「新建体验参数」进行配置</p>
            </div>
          ) : (
            <div className="rounded-md border">{renderConfigTable()}</div>
          )}
          <p className="text-xs text-muted-foreground">
            供拉宝 Skill App 绑定与 Playground 试跑；请保留一个「默认」体验参数。
          </p>
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle className="text-base">使用说明</CardTitle>
        </CardHeader>
        <CardContent className="text-sm text-muted-foreground space-y-2">
          <p>
            <strong>新建 / 编辑：</strong>通过弹窗填写配置名称、AppID、商户号、私钥等；编辑时会显示已保存私钥/SM4 的脱敏预览，留空输入框表示不修改。
          </p>
          <p>
            <strong>列表操作：</strong>可启用/禁用、设为默认或删除；已启用项会出现在 Skill App「绑定体验参数」下拉中。
          </p>
          <p>
            <strong>默认体验参数：</strong>Skill 试跑 / Playground 未指定绑定时使用默认项。
          </p>
        </CardContent>
      </Card>

      <Dialog
        open={formOpen}
        onOpenChange={(open) => {
          setFormOpen(open);
          if (!open) setFormError(null);
        }}
      >
        <DialogContent className="sm:max-w-lg max-h-[90vh] overflow-y-auto">
          <DialogHeader>
            <DialogTitle>{formMode === 'create' ? '新建体验参数' : '编辑体验参数'}</DialogTitle>
            <DialogDescription>
              {formMode === 'create'
                ? '填写 Skill 试跑所需的 AppID、商户号、私钥等'
                : '修改配置信息；私钥与 SM4 密钥留空则保持已保存的值不变'}
            </DialogDescription>
          </DialogHeader>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-4 py-1">
            <div className="space-y-1.5 md:col-span-2">
              <Label>
                配置名称 <span className="text-red-500">*</span>
              </Label>
              <Input
                value={form.name}
                onChange={(e) => handleFormChange('name', e.target.value)}
                placeholder="例如：测试环境配置"
              />
            </div>

            <div className="space-y-1.5">
              <Label>
                AppID <span className="text-red-500">*</span>
              </Label>
              <Input
                value={form.appid}
                onChange={(e) => handleFormChange('appid', e.target.value)}
                placeholder="OP00000003"
              />
            </div>

            <div className="space-y-1.5">
              <Label>
                序列号 <span className="text-red-500">*</span>
              </Label>
              <Input
                value={form.serial_no}
                onChange={(e) => handleFormChange('serial_no', e.target.value)}
                placeholder="证书序列号"
              />
            </div>

            <div className="space-y-1.5">
              <Label>
                商户号 <span className="text-red-500">*</span>
              </Label>
              <Input
                value={form.merchant_no}
                onChange={(e) => handleFormChange('merchant_no', e.target.value)}
                placeholder="82229007392000A"
              />
            </div>

            <div className="space-y-1.5">
              <Label>
                终端号 <span className="text-red-500">*</span>
              </Label>
              <Input
                value={form.term_no}
                onChange={(e) => handleFormChange('term_no', e.target.value)}
                placeholder="终端号"
              />
            </div>

            <div className="space-y-1.5">
              <Label>SM4密钥</Label>
              {formMode === 'edit' ? (
                <KeyConfiguredHint
                  configured={keyStatus.hasSm4Key}
                  masked={keyStatus.sm4KeyMasked}
                />
              ) : null}
              <Input
                type="password"
                value={form.sm4_key}
                onChange={(e) => handleFormChange('sm4_key', e.target.value)}
                placeholder={formMode === 'edit' ? '留空则不修改；填写新密钥可覆盖' : '可选，全报文加密接口需要'}
                autoComplete="off"
              />
            </div>

            <div className="space-y-1.5 md:col-span-2">
              <Label>私钥</Label>
              {formMode === 'edit' ? (
                <KeyConfiguredHint
                  configured={keyStatus.hasPrivateKey}
                  masked={keyStatus.privateKeyMasked}
                />
              ) : null}
              <textarea
                value={form.private_key}
                onChange={(e) => handleFormChange('private_key', e.target.value)}
                placeholder={
                  formMode === 'edit'
                    ? '留空则不修改；粘贴新私钥可覆盖'
                    : '粘贴私钥内容（-----BEGIN PRIVATE KEY-----...）'
                }
                className="w-full h-24 px-3 py-2 rounded-md border border-input bg-background text-sm resize-none focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                autoComplete="off"
              />
            </div>

            <div className="space-y-1.5 md:col-span-2">
              <Label>备注</Label>
              <Input
                value={form.remark}
                onChange={(e) => handleFormChange('remark', e.target.value)}
                placeholder="配置说明（可选）"
              />
            </div>

            <div className="md:col-span-2 flex flex-col gap-2">
              <div className="flex items-center gap-2">
                <Checkbox
                  id="debug-form-is-enabled"
                  checked={form.is_enabled}
                  onCheckedChange={(checked) => handleFormChange('is_enabled', checked === true)}
                />
                <label htmlFor="debug-form-is-enabled" className="text-sm cursor-pointer">
                  启用（所有用户含访客可在「体验参数」中选择）
                </label>
              </div>
              <div className="flex items-center gap-2">
                <Checkbox
                  id="debug-form-is-default"
                  checked={form.is_default}
                  disabled={!form.is_enabled}
                  onCheckedChange={(checked) => handleFormChange('is_default', checked === true)}
                />
                <label htmlFor="debug-form-is-default" className="text-sm cursor-pointer">
                  设为默认体验参数（未选择时自动使用）
                </label>
              </div>
            </div>

            {formError && <p className="text-sm text-destructive md:col-span-2">{formError}</p>}
          </div>

          <DialogFooter>
            <Button type="button" variant="outline" onClick={() => setFormOpen(false)}>
              取消
            </Button>
            <Button type="button" onClick={submitForm} disabled={formSubmitting}>
              {formSubmitting ? '保存中…' : formMode === 'create' ? '创建' : '保存'}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  );
}
