'use client';

import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from 'react';
import {
  ChevronDown,
  Loader2,
  Pencil,
  Plus,
  RotateCcw,
  Search,
  Tags,
  Trash2,
} from 'lucide-react';
import { toast } from 'sonner';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Checkbox } from '@/components/ui/checkbox';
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
  Dialog,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui/table';
import { Textarea } from '@/components/ui/textarea';
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from '@/components/ui/tooltip';
import { ConnectorLogo } from '@/components/platform/connector-logo';
import { IsvProviderField } from '@/components/settings/isv-provider-field';
import { TaxonomyCategoryManageDialog } from '@/components/settings/taxonomy-category-manage-dialog';
import { apiPath } from '@/lib/app-base-path';
import {
  CONNECTOR_SEED_CATEGORIES,
  type ConnectorAuthField,
  type ConnectorAuthInject,
  type ConnectorCatalogRecord,
} from '@/lib/connectors/types';
import { fetchProviderLogoUrl } from '@/lib/isv/reuse-provider-logo';
import { cn } from '@/lib/utils';

const CATEGORY_NONE = '__none__';
const FILTER_ALL = '__all__';
const FILTER_UNCATEGORIZED = '__uncategorized__';
const LIST_PAGE_SIZE_DEFAULT = 20;

/** 仅选择已有分类；新增请到「分类管理」 */
function ConnectorCategoryField({
  id,
  value,
  options,
  onChange,
}: {
  id: string;
  value: string;
  options: string[];
  onChange: (next: string) => void;
}) {
  const trimmed = value.trim();
  const optionSet = new Set(options.map((label) => label.trim()).filter(Boolean));
  const orphan = trimmed && !optionSet.has(trimmed) ? trimmed : null;
  const selectValue = !trimmed ? CATEGORY_NONE : trimmed;

  return (
    <Select
      value={selectValue}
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

type AuthFieldDraft = {
  key: string;
  label: string;
  input: ConnectorAuthField['input'];
  secret: boolean;
  required: boolean;
  inject: ConnectorAuthInject;
  headerName: string;
  placeholder: string;
};

type CreateForm = {
  id: string;
  name: string;
  summary: string;
  kind: 'action' | 'query';
  endpoint_url: string;
  logo_url: string;
  key_apply_url: string;
  category: string;
  provider: string;
  is_published: boolean;
  sort_order: string;
  auth_fields: AuthFieldDraft[];
};

type EditForm = {
  name: string;
  summary: string;
  kind: 'action' | 'query';
  transport_label: string;
  endpoint_url: string;
  logo_url: string;
  key_apply_url: string;
  category: string;
  provider: string;
  is_published: boolean;
  sort_order: string;
  auth_fields: AuthFieldDraft[];
};

function defaultBearerAuthDraft(): AuthFieldDraft[] {
  return [
    {
      key: 'api_key',
      label: 'API Key / Token',
      input: 'password',
      secret: true,
      required: true,
      inject: 'bearer',
      headerName: '',
      placeholder: 'Bearer Token 或开放平台 API Key',
    },
  ];
}

function defaultDualHeaderAuthDraft(): AuthFieldDraft[] {
  return [
    {
      key: 'app_id',
      label: 'App ID',
      input: 'text',
      secret: false,
      required: true,
      inject: 'header',
      headerName: 'x-ti-app-id',
      placeholder: '应用 App ID',
    },
    {
      key: 'secret_code',
      label: 'Secret Code',
      input: 'password',
      secret: true,
      required: true,
      inject: 'header',
      headerName: 'x-ti-secret-code',
      placeholder: '应用密钥',
    },
  ];
}

function emptyAuthFieldDraft(
  inject: ConnectorAuthInject = 'bearer'
): AuthFieldDraft {
  return {
    key: '',
    label: '',
    input: inject === 'bearer' ? 'password' : 'text',
    secret: inject === 'bearer',
    required: true,
    inject,
    headerName: '',
    placeholder: '',
  };
}

type AuthTemplateId = 'bearer' | 'dual_header' | 'custom';

function detectAuthTemplate(fields: AuthFieldDraft[]): AuthTemplateId {
  if (
    fields.length === 1 &&
    fields[0]?.inject === 'bearer' &&
    (fields[0].key === 'api_key' || !fields[0].key.trim())
  ) {
    return 'bearer';
  }
  if (
    fields.length === 2 &&
    fields.every((f) => f.inject === 'header') &&
    fields.some((f) => f.headerName.includes('app-id') || f.key === 'app_id') &&
    fields.some(
      (f) => f.headerName.includes('secret') || f.key.includes('secret')
    )
  ) {
    return 'dual_header';
  }
  return 'custom';
}

function FormSection({
  title,
  description,
  children,
}: {
  title: string;
  description?: string;
  children: ReactNode;
}) {
  return (
    <div className="space-y-3 rounded-lg border bg-muted/20 p-3">
      <div className="space-y-0.5">
        <p className="text-sm font-medium">{title}</p>
        {description ? (
          <p className="text-[11px] text-muted-foreground">{description}</p>
        ) : null}
      </div>
      <div className="space-y-3">{children}</div>
    </div>
  );
}

function authFieldsToDraft(fields: ConnectorAuthField[]): AuthFieldDraft[] {
  if (!fields.length) return defaultBearerAuthDraft();
  return fields.map((field) => ({
    key: field.key,
    label: field.label,
    input: field.input,
    secret: Boolean(field.secret),
    required: field.required !== false,
    inject:
      field.inject === 'header' || field.inject === 'none' || field.inject === 'bearer'
        ? field.inject
        : field.headerName
          ? 'header'
          : field.secret || field.key === 'api_key'
            ? 'bearer'
            : 'none',
    headerName: field.headerName || '',
    placeholder: field.placeholder || '',
  }));
}

function slugAuthKey(raw: string): string {
  const slug = raw
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '')
    .slice(0, 48);
  return slug || 'field';
}

function draftToAuthFields(drafts: AuthFieldDraft[]): ConnectorAuthField[] {
  return drafts
    .map((draft) => {
      const label = draft.label.trim() || draft.key.trim();
      const key = draft.key.trim() || slugAuthKey(label);
      return {
        key,
        label: label || key,
        input: draft.input,
        secret: draft.secret || draft.input === 'password',
        required: draft.required,
        inject: draft.inject,
        headerName:
          draft.inject === 'header'
            ? draft.headerName.trim() || undefined
            : undefined,
        placeholder: draft.placeholder.trim() || undefined,
      };
    })
    .filter((field) => field.key);
}

function emptyCreate(): CreateForm {
  return {
    id: '',
    name: '',
    summary: '',
    kind: 'query',
    endpoint_url: 'https://',
    logo_url: '',
    key_apply_url: '',
    category: '',
    provider: '',
    is_published: false,
    sort_order: '100',
    auth_fields: defaultBearerAuthDraft(),
  };
}

function AuthFieldsEditor({
  value,
  onChange,
  disabled,
}: {
  value: AuthFieldDraft[];
  onChange: (next: AuthFieldDraft[]) => void;
  disabled?: boolean;
}) {
  const [advancedOpen, setAdvancedOpen] = useState<Record<number, boolean>>({});
  const template = detectAuthTemplate(value);

  const updateAt = (index: number, patch: Partial<AuthFieldDraft>) => {
    onChange(value.map((row, i) => (i === index ? { ...row, ...patch } : row)));
  };

  const applyTemplate = (id: AuthTemplateId) => {
    if (id === 'bearer') onChange(defaultBearerAuthDraft());
    else if (id === 'dual_header') onChange(defaultDualHeaderAuthDraft());
    setAdvancedOpen({});
  };

  const previewLabels = value
    .map((row) => row.label.trim() || row.key.trim())
    .filter(Boolean);

  return (
    <div className="space-y-3">
      <div className="space-y-1.5">
        <p className="text-xs text-muted-foreground">
          先选常见模板；这里配置的是「用户开通时要填什么」，系统按出站方式带到 MCP 请求。
        </p>
        <div className="flex flex-wrap gap-2">
          {(
            [
              { id: 'bearer' as const, label: '单 Bearer Token' },
              { id: 'dual_header' as const, label: '双 Header（AppId + Secret）' },
              { id: 'custom' as const, label: '自定义' },
            ] as const
          ).map((item) => (
            <Button
              key={item.id}
              type="button"
              size="sm"
              variant={template === item.id ? 'secondary' : 'outline'}
              disabled={disabled}
              onClick={() => {
                if (item.id === 'custom') return;
                applyTemplate(item.id);
              }}
            >
              {item.label}
            </Button>
          ))}
        </div>
      </div>

      {value.map((row, index) => {
        const open = Boolean(advancedOpen[index]);
        return (
          <div
            key={`auth-${index}`}
            className="space-y-2.5 rounded-md border bg-background p-3"
          >
            <div className="flex items-center justify-between gap-2">
              <p className="text-xs font-medium text-muted-foreground">
                字段 {index + 1}
              </p>
              <Button
                type="button"
                size="sm"
                variant="ghost"
                className="h-7 text-muted-foreground"
                disabled={disabled || value.length <= 1}
                onClick={() => onChange(value.filter((_, i) => i !== index))}
              >
                <Trash2 className="mr-1 h-3.5 w-3.5" />
                删除
              </Button>
            </div>

            <div className="space-y-1.5">
              <Label>用户看到的名称</Label>
              <Input
                value={row.label}
                disabled={disabled}
                placeholder="如 API Key / Token"
                onChange={(event) =>
                  updateAt(index, { label: event.target.value })
                }
              />
            </div>

            <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
              <div className="space-y-1.5">
                <Label>出站方式</Label>
                <Select
                  value={row.inject}
                  disabled={disabled}
                  onValueChange={(next) =>
                    updateAt(index, {
                      inject: next as ConnectorAuthInject,
                      secret:
                        next === 'bearer'
                          ? true
                          : next === 'header'
                            ? row.secret
                            : row.secret,
                      input:
                        next === 'bearer' && row.input === 'text'
                          ? 'password'
                          : row.input,
                    })
                  }
                >
                  <SelectTrigger>
                    <SelectValue placeholder="出站方式" />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="bearer">
                      Authorization Bearer
                    </SelectItem>
                    <SelectItem value="header">自定义 HTTP 头</SelectItem>
                    <SelectItem value="none">仅备注（不出站）</SelectItem>
                  </SelectContent>
                </Select>
              </div>
              {row.inject === 'header' ? (
                <div className="space-y-1.5">
                  <Label>HTTP 头名</Label>
                  <Input
                    value={row.headerName}
                    disabled={disabled}
                    placeholder="如 x-ti-app-id"
                    onChange={(event) =>
                      updateAt(index, { headerName: event.target.value })
                    }
                  />
                </div>
              ) : (
                <div className="space-y-1.5">
                  <Label className="text-muted-foreground">说明</Label>
                  <p className="rounded-md border border-dashed px-3 py-2 text-xs text-muted-foreground">
                    {row.inject === 'bearer'
                      ? '请求头：Authorization: Bearer <用户填写值>'
                      : '仅存档，不会带到 MCP 请求'}
                  </p>
                </div>
              )}
            </div>

            <button
              type="button"
              className="flex items-center gap-1 text-xs text-muted-foreground hover:text-foreground"
              disabled={disabled}
              onClick={() =>
                setAdvancedOpen((prev) => ({ ...prev, [index]: !open }))
              }
            >
              <ChevronDown
                className={cn('h-3.5 w-3.5 transition-transform', open && 'rotate-180')}
              />
              高级（字段 key、输入类型等）
            </button>

            {open ? (
              <div className="space-y-2 rounded-md border border-dashed bg-muted/30 p-2.5">
                <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                  <div className="space-y-1.5">
                    <Label>字段 key</Label>
                    <Input
                      value={row.key}
                      disabled={disabled}
                      placeholder="如 api_key"
                      className="font-mono text-xs"
                      onChange={(event) =>
                        updateAt(index, { key: event.target.value })
                      }
                    />
                  </div>
                  <div className="space-y-1.5">
                    <Label>输入类型</Label>
                    <Select
                      value={row.input}
                      disabled={disabled}
                      onValueChange={(next) =>
                        updateAt(index, {
                          input: next as ConnectorAuthField['input'],
                          secret: next === 'password' ? true : row.secret,
                        })
                      }
                    >
                      <SelectTrigger>
                        <SelectValue placeholder="输入类型" />
                      </SelectTrigger>
                      <SelectContent>
                        <SelectItem value="text">文本</SelectItem>
                        <SelectItem value="password">密码</SelectItem>
                        <SelectItem value="textarea">多行</SelectItem>
                      </SelectContent>
                    </Select>
                  </div>
                </div>
                <div className="space-y-1.5">
                  <Label>输入提示（可选）</Label>
                  <Input
                    value={row.placeholder}
                    disabled={disabled}
                    placeholder="用户输入框占位文案"
                    onChange={(event) =>
                      updateAt(index, { placeholder: event.target.value })
                    }
                  />
                </div>
                <div className="flex flex-wrap gap-4">
                  <label className="flex items-center gap-2 text-xs">
                    <Checkbox
                      checked={row.required}
                      disabled={disabled}
                      onCheckedChange={(checked) =>
                        updateAt(index, { required: checked === true })
                      }
                    />
                    必填
                  </label>
                  <label className="flex items-center gap-2 text-xs">
                    <Checkbox
                      checked={row.secret}
                      disabled={disabled}
                      onCheckedChange={(checked) =>
                        updateAt(index, { secret: checked === true })
                      }
                    />
                    密钥（脱敏存储）
                  </label>
                </div>
              </div>
            ) : null}
          </div>
        );
      })}

      <div className="flex flex-wrap items-center gap-2">
        <Button
          type="button"
          size="sm"
          variant="outline"
          disabled={disabled}
          onClick={() => onChange([...value, emptyAuthFieldDraft('bearer')])}
        >
          <Plus className="mr-1 h-3.5 w-3.5" />
          添加字段
        </Button>
      </div>

      <div className="rounded-md border border-dashed bg-muted/40 px-3 py-2 text-xs text-muted-foreground">
        {previewLabels.length ? (
          <>
            用户开通时将填写：
            <span className="font-medium text-foreground">
              {previewLabels.join('、')}
            </span>
          </>
        ) : (
          '请至少配置一个带名称的鉴权字段'
        )}
      </div>
    </div>
  );
}

export function ConnectorAdminPanel() {
  const [rows, setRows] = useState<ConnectorCatalogRecord[]>([]);
  const [restorable, setRestorable] = useState<Array<{ id: string; name: string }>>(
    []
  );
  const [removeTarget, setRemoveTarget] = useState<ConnectorCatalogRecord | null>(
    null
  );
  const [restoreTarget, setRestoreTarget] = useState<{
    id: string;
    name: string;
  } | null>(null);
  const [confirmBusy, setConfirmBusy] = useState(false);
  const [loading, setLoading] = useState(true);
  const [createOpen, setCreateOpen] = useState(false);
  const [editOpen, setEditOpen] = useState(false);
  const [categoryManageOpen, setCategoryManageOpen] = useState(false);
  const [saving, setSaving] = useState(false);
  const [logoUploading, setLogoUploading] = useState(false);
  const [createForm, setCreateForm] = useState<CreateForm>(emptyCreate);
  const [editId, setEditId] = useState<string | null>(null);
  const [editForm, setEditForm] = useState<EditForm | null>(null);
  const logoInputRef = useRef<HTMLInputElement>(null);
  const [taxonomyOrder, setTaxonomyOrder] = useState<string[]>([]);
  const [taxonomyReady, setTaxonomyReady] = useState(false);
  const [listQuery, setListQuery] = useState('');
  const [listCategory, setListCategory] = useState(FILTER_ALL);
  const [listPublish, setListPublish] = useState<'all' | 'published' | 'unpublished'>(
    'all'
  );
  const [listPage, setListPage] = useState(1);
  const [listPageSize, setListPageSize] = useState(LIST_PAGE_SIZE_DEFAULT);

  const usageCounts = useMemo(() => {
    const counts: Record<string, number> = {};
    for (const row of rows) {
      const label = row.category?.trim();
      if (!label) continue;
      counts[label] = (counts[label] || 0) + 1;
    }
    return counts;
  }, [rows]);

  /** 目录加载后只信 taxonomy；避免已删除的种子分类又混进下拉 */
  const categoryOptions = useMemo(() => {
    if (taxonomyReady) {
      return [...taxonomyOrder];
    }
    const set = new Set<string>();
    for (const label of Object.values(CONNECTOR_SEED_CATEGORIES)) {
      if (label.trim()) set.add(label.trim());
    }
    for (const row of rows) {
      if (row.category?.trim()) set.add(row.category.trim());
    }
    return [...set].sort((a, b) => a.localeCompare(b, 'zh-CN'));
  }, [rows, taxonomyOrder, taxonomyReady]);

  const filteredRows = useMemo(() => {
    const q = listQuery.trim().toLowerCase();
    return rows.filter((row) => {
      if (listPublish === 'published' && !row.isPublished) return false;
      if (listPublish === 'unpublished' && row.isPublished) return false;
      const cat = row.category?.trim() || '';
      if (listCategory === FILTER_UNCATEGORIZED) {
        if (cat) return false;
      } else if (listCategory !== FILTER_ALL && cat !== listCategory) {
        return false;
      }
      if (!q) return true;
      const hay = `${row.name} ${row.id} ${row.summary || ''} ${row.provider || ''}`.toLowerCase();
      return hay.includes(q);
    });
  }, [rows, listQuery, listCategory, listPublish]);

  const listTotalPages = Math.max(
    1,
    Math.ceil(filteredRows.length / listPageSize)
  );
  const pagedRows = useMemo(() => {
    const page = Math.min(listPage, listTotalPages);
    const start = (page - 1) * listPageSize;
    return filteredRows.slice(start, start + listPageSize);
  }, [filteredRows, listPage, listPageSize, listTotalPages]);

  useEffect(() => {
    setListPage(1);
  }, [listQuery, listCategory, listPublish, listPageSize]);

  useEffect(() => {
    if (listPage > listTotalPages) setListPage(listTotalPages);
  }, [listPage, listTotalPages]);

  const loadTaxonomy = useCallback(async (): Promise<string[] | null> => {
    try {
      const response = await fetch(apiPath('/api/admin/connectors/categories'), {
        credentials: 'include',
      });
      const json = (await response.json()) as {
        success?: boolean;
        data?: { categories?: Array<{ name: string }> };
      };
      if (!response.ok || !json.success) return null;
      const names = (json.data?.categories || [])
        .map((row) => row.name)
        .filter(Boolean);
      setTaxonomyOrder(names);
      setTaxonomyReady(true);
      return names;
    } catch {
      /* 下拉仍可用种子 / 列表推导 */
      return null;
    }
  }, []);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const response = await fetch(apiPath('/api/admin/connectors'), {
        credentials: 'include',
      });
      const json = (await response.json()) as {
        success?: boolean;
        message?: string;
        data?: ConnectorCatalogRecord[];
        restorable?: Array<{ id: string; name: string }>;
      };
      if (!response.ok || !json.success) {
        throw new Error(json.message || '加载失败');
      }
      setRows(json.data || []);
      setRestorable(json.restorable || []);
    } catch (error) {
      toast.error(error instanceof Error ? error.message : '加载失败');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
    void loadTaxonomy();
  }, [load, loadTaxonomy]);

  function openEdit(row: ConnectorCatalogRecord) {
    setEditId(row.id);
    setEditForm({
      name: row.name,
      summary: row.summary,
      kind: row.kind,
      transport_label: row.transportLabel,
      endpoint_url: row.endpointUrl || '',
      logo_url: row.logoUrl || '',
      key_apply_url: row.keyApplyUrl || '',
      category: row.category || '',
      provider: row.provider || '',
      is_published: row.isPublished,
      sort_order: String(row.sortOrder),
      auth_fields: authFieldsToDraft(row.authFields || []),
    });
    setEditOpen(true);
  }

  async function uploadLogo(file: File) {
    if (!editId) return;
    setLogoUploading(true);
    try {
      const body = new FormData();
      body.append('file', file);
      const response = await fetch(apiPath(`/api/admin/connectors/${editId}/logo`), {
        method: 'POST',
        credentials: 'include',
        body,
      });
      const json = (await response.json()) as {
        success?: boolean;
        message?: string;
        data?: ConnectorCatalogRecord;
      };
      if (!response.ok || !json.success) throw new Error(json.message || '上传失败');
      setEditForm((prev) =>
        prev ? { ...prev, logo_url: json.data?.logoUrl || '' } : prev
      );
      toast.success('Logo 已上传');
      await load();
    } catch (error) {
      toast.error(error instanceof Error ? error.message : '上传失败');
    } finally {
      setLogoUploading(false);
      if (logoInputRef.current) logoInputRef.current.value = '';
    }
  }

  async function clearLogo() {
    if (!editId) return;
    setLogoUploading(true);
    try {
      const response = await fetch(apiPath(`/api/admin/connectors/${editId}/logo`), {
        method: 'DELETE',
        credentials: 'include',
      });
      const json = (await response.json()) as { success?: boolean; message?: string };
      if (!response.ok || !json.success) throw new Error(json.message || '清除失败');
      setEditForm((prev) => (prev ? { ...prev, logo_url: '' } : prev));
      toast.success('已清除 Logo');
      await load();
    } catch (error) {
      toast.error(error instanceof Error ? error.message : '清除失败');
    } finally {
      setLogoUploading(false);
    }
  }

  async function reuseProviderLogo(target: 'create' | 'edit') {
    const provider =
      target === 'edit' ? editForm?.provider?.trim() : createForm.provider.trim();
    setLogoUploading(true);
    try {
      const result = await fetchProviderLogoUrl(provider);
      if ('error' in result) {
        toast.error(result.error);
        return;
      }
      if (target === 'edit') {
        setEditForm((prev) =>
          prev ? { ...prev, logo_url: result.logoUrl } : prev
        );
      } else {
        setCreateForm((prev) => ({ ...prev, logo_url: result.logoUrl }));
      }
      toast.success('已复用供应商 Logo');
    } finally {
      setLogoUploading(false);
    }
  }

  async function createConnector() {
    setSaving(true);
    try {
      const authFields = draftToAuthFields(createForm.auth_fields);
      if (!authFields.length) {
        throw new Error('请至少配置一个鉴权字段，或选用「单 Bearer Token」模板');
      }
      for (const field of authFields) {
        if (field.inject === 'header' && !field.headerName) {
          throw new Error(`字段 ${field.key || field.label} 须填写 Header 名`);
        }
      }
      const response = await fetch(apiPath('/api/admin/connectors'), {
        method: 'POST',
        credentials: 'include',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          id: createForm.id.trim(),
          name: createForm.name.trim(),
          summary: createForm.summary.trim(),
          kind: createForm.kind,
          endpoint_url: createForm.endpoint_url.trim(),
          logo_url: createForm.logo_url.trim() || null,
          key_apply_url: createForm.key_apply_url.trim() || null,
          category: createForm.category.trim() || null,
          provider: createForm.provider.trim() || null,
          auth_fields: authFields,
          is_published: createForm.is_published,
          sort_order: Number(createForm.sort_order) || 100,
        }),
      });
      const json = (await response.json()) as { success?: boolean; message?: string };
      if (!response.ok || !json.success) throw new Error(json.message || '创建失败');
      toast.success('已创建远程 MCP 连接器');
      setCreateOpen(false);
      setCreateForm(emptyCreate());
      await load();
    } catch (error) {
      toast.error(error instanceof Error ? error.message : '创建失败');
    } finally {
      setSaving(false);
    }
  }

  async function saveEdit() {
    if (!editId || !editForm) return;
    setSaving(true);
    try {
      const authFields = draftToAuthFields(editForm.auth_fields);
      if (!authFields.length) {
        throw new Error('请至少配置一个鉴权字段');
      }
      for (const field of authFields) {
        if (field.inject === 'header' && !field.headerName) {
          throw new Error(`字段 ${field.key || field.label} 须填写 Header 名`);
        }
      }
      const body: Record<string, unknown> = {
        name: editForm.name.trim(),
        summary: editForm.summary.trim(),
        kind: editForm.kind,
        transport_label: editForm.transport_label.trim(),
        logo_url: editForm.logo_url.trim() || null,
        key_apply_url: editForm.key_apply_url.trim() || null,
        category: editForm.category.trim() || null,
        provider: editForm.provider.trim() || null,
        auth_fields: authFields,
        is_published: editForm.is_published,
        sort_order: Number(editForm.sort_order) || 0,
      };
      if (editForm.endpoint_url.trim()) {
        body.endpoint_url = editForm.endpoint_url.trim();
      }
      const response = await fetch(apiPath(`/api/admin/connectors/${editId}`), {
        method: 'PUT',
        credentials: 'include',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
      });
      const json = (await response.json()) as { success?: boolean; message?: string };
      if (!response.ok || !json.success) throw new Error(json.message || '保存失败');
      toast.success('已保存');
      setEditOpen(false);
      await load();
    } catch (error) {
      toast.error(error instanceof Error ? error.message : '保存失败');
    } finally {
      setSaving(false);
    }
  }

  async function confirmRemove() {
    if (!removeTarget) return;
    setConfirmBusy(true);
    try {
      const response = await fetch(
        apiPath(`/api/admin/connectors/${removeTarget.id}`),
        { method: 'DELETE', credentials: 'include' }
      );
      const json = (await response.json()) as { success?: boolean; message?: string };
      if (!response.ok || !json.success) throw new Error(json.message || '移除失败');
      toast.success(json.message || '已移除');
      setRemoveTarget(null);
      await load();
    } catch (error) {
      toast.error(error instanceof Error ? error.message : '移除失败');
    } finally {
      setConfirmBusy(false);
    }
  }

  async function confirmRestore() {
    if (!restoreTarget) return;
    setConfirmBusy(true);
    try {
      const response = await fetch(apiPath('/api/admin/connectors'), {
        method: 'POST',
        credentials: 'include',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'restore', id: restoreTarget.id }),
      });
      const json = (await response.json()) as { success?: boolean; message?: string };
      if (!response.ok || !json.success) throw new Error(json.message || '恢复失败');
      toast.success(json.message || '已从预置恢复');
      setRestoreTarget(null);
      await load();
    } catch (error) {
      toast.error(error instanceof Error ? error.message : '恢复失败');
    } finally {
      setConfirmBusy(false);
    }
  }

  function renderRowActions(row: ConnectorCatalogRecord) {
    return (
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
              className="h-8 w-8 text-destructive hover:text-destructive"
              aria-label="移除"
              onClick={() => setRemoveTarget(row)}
            >
              <Trash2 className="h-3.5 w-3.5" />
            </Button>
          </TooltipTrigger>
          <TooltipContent side="top">移除</TooltipContent>
        </Tooltip>
      </div>
    );
  }

  return (
    <div className="space-y-4">
      <Card>
        <CardHeader className="flex flex-col gap-3 space-y-0 sm:flex-row sm:items-start sm:justify-between">
          <div className="min-w-0 space-y-1.5">
            <CardTitle className="text-base">连接器目录</CardTitle>
            <CardDescription className="max-w-3xl">
              运营上架后，用户在「工具 → 连接器」开通并填写密钥。新增仅支持提供方托管的远程
              MCP（https 端点固定，用户不能自填地址）。预置项可移除（写墓碑、不会自动种回），也可从预置恢复；仅临时隐藏请用下架。
            </CardDescription>
          </div>
          <div className="flex w-full shrink-0 flex-wrap gap-2 sm:w-auto sm:justify-end">
            <Button
              type="button"
              size="sm"
              variant="outline"
              onClick={() => setCategoryManageOpen(true)}
            >
              <Tags className="mr-1 h-4 w-4" />
              分类管理
            </Button>
            {restorable.length > 0 ? (
              <Select
                onValueChange={(id) => {
                  const hit = restorable.find((item) => item.id === id);
                  if (hit) setRestoreTarget(hit);
                }}
              >
                <SelectTrigger className="h-8 w-auto min-w-[9rem] gap-1 text-xs">
                  <RotateCcw className="h-3.5 w-3.5" />
                  <SelectValue placeholder="从预置恢复" />
                </SelectTrigger>
                <SelectContent>
                  {restorable.map((item) => (
                    <SelectItem key={item.id} value={item.id}>
                      {item.name}
                      <span className="ml-1 font-mono text-[10px] text-muted-foreground">
                        {item.id}
                      </span>
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            ) : null}
            <Button type="button" size="sm" onClick={() => setCreateOpen(true)}>
              <Plus className="mr-1 h-4 w-4" />
              新增远程 MCP
            </Button>
          </div>
        </CardHeader>
        <CardContent className="space-y-3">
          <div className="flex flex-wrap items-center gap-2">
            <div className="relative min-w-[12rem] flex-1 sm:max-w-xs">
              <Search className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-muted-foreground" />
              <Input
                value={listQuery}
                onChange={(e) => setListQuery(e.target.value)}
                placeholder="搜索名称 / ID"
                className="h-8 pl-8 text-xs"
              />
            </div>
            <Select value={listCategory} onValueChange={setListCategory}>
              <SelectTrigger className="h-8 w-[9.5rem] text-xs">
                <SelectValue placeholder="分类" />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value={FILTER_ALL}>全部分类</SelectItem>
                <SelectItem value={FILTER_UNCATEGORIZED}>无分类</SelectItem>
                {categoryOptions.map((label) => (
                  <SelectItem key={label} value={label}>
                    {label}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
            <Select
              value={listPublish}
              onValueChange={(v) =>
                setListPublish(v as 'all' | 'published' | 'unpublished')
              }
            >
              <SelectTrigger className="h-8 w-[8rem] text-xs">
                <SelectValue placeholder="上架状态" />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="all">全部状态</SelectItem>
                <SelectItem value="published">已上架</SelectItem>
                <SelectItem value="unpublished">未上架</SelectItem>
              </SelectContent>
            </Select>
            <div className="flex items-center gap-1.5">
              <Label className="text-xs text-muted-foreground whitespace-nowrap">
                每页
              </Label>
              <Select
                value={String(listPageSize)}
                onValueChange={(v) => setListPageSize(Number(v) || 20)}
              >
                <SelectTrigger className="h-8 w-[4.5rem] text-xs">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {[10, 20, 50].map((n) => (
                    <SelectItem key={n} value={String(n)}>
                      {n}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
          </div>

          <div className="overflow-x-auto rounded-lg border bg-card">
            <Table className="min-w-[640px]">
              <TableHeader>
                <TableRow>
                  <TableHead className="min-w-[220px]">连接器</TableHead>
                  <TableHead className="w-[100px]">分类</TableHead>
                  <TableHead className="w-[72px]">状态</TableHead>
                  <TableHead className="min-w-[140px]">备注</TableHead>
                  <TableHead className="w-[100px] text-right">操作</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {loading ? (
                  <TableRow>
                    <TableCell
                      colSpan={5}
                      className="h-24 text-center text-muted-foreground"
                    >
                      加载中…
                    </TableCell>
                  </TableRow>
                ) : rows.length === 0 ? (
                  <TableRow>
                    <TableCell
                      colSpan={5}
                      className="h-24 text-center text-muted-foreground"
                    >
                      暂无连接器，可新增远程 MCP 或从预置恢复
                    </TableCell>
                  </TableRow>
                ) : filteredRows.length === 0 ? (
                  <TableRow>
                    <TableCell
                      colSpan={5}
                      className="h-24 text-center text-muted-foreground"
                    >
                      无匹配连接器，请调整搜索或筛选
                    </TableCell>
                  </TableRow>
                ) : (
                  pagedRows.map((row) => (
                    <TableRow
                      key={row.id}
                      className={!row.isPublished ? 'opacity-60' : undefined}
                    >
                      <TableCell className="align-middle">
                        <div className="flex min-w-0 items-center gap-2.5">
                          <ConnectorLogo
                            logoUrl={row.logoUrl}
                            name={row.name}
                            size="sm"
                          />
                          <div className="min-w-0">
                            <div className="flex flex-wrap items-center gap-1.5">
                              <span className="font-medium text-foreground">
                                {row.name}
                              </span>
                              {row.isSystem ? (
                                <Badge
                                  variant="outline"
                                  className="h-5 px-1.5 text-[10px] font-normal"
                                >
                                  预置
                                </Badge>
                              ) : null}
                            </div>
                            <p className="truncate font-mono text-[11px] text-muted-foreground">
                              {row.id}
                            </p>
                          </div>
                        </div>
                      </TableCell>
                      <TableCell className="align-middle text-sm text-muted-foreground whitespace-nowrap">
                        {row.category || '—'}
                      </TableCell>
                      <TableCell className="align-middle">
                        {row.isPublished ? (
                          <span className="text-xs text-emerald-600">已上架</span>
                        ) : (
                          <span className="text-xs text-muted-foreground">未上架</span>
                        )}
                      </TableCell>
                      <TableCell className="align-middle max-w-[180px]">
                        <span
                          className="line-clamp-1 text-xs text-muted-foreground"
                          title={row.summary || ''}
                        >
                          {row.summary || '—'}
                        </span>
                      </TableCell>
                      <TableCell className="align-middle text-right">
                        {renderRowActions(row)}
                      </TableCell>
                    </TableRow>
                  ))
                )}
              </TableBody>
            </Table>
          </div>
          {!loading && filteredRows.length > 0 ? (
            <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-muted-foreground">
              <span>
                共 {filteredRows.length} 条
                {filteredRows.length !== rows.length
                  ? `（全量 ${rows.length}）`
                  : ''}{' '}
                · 第 {Math.min(listPage, listTotalPages)}/{listTotalPages} 页
              </span>
              <div className="flex items-center gap-2">
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  className="h-7"
                  disabled={listPage <= 1}
                  onClick={() => setListPage((p) => Math.max(1, p - 1))}
                >
                  上一页
                </Button>
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  className="h-7"
                  disabled={listPage >= listTotalPages}
                  onClick={() =>
                    setListPage((p) => Math.min(listTotalPages, p + 1))
                  }
                >
                  下一页
                </Button>
              </div>
            </div>
          ) : null}
        </CardContent>
      </Card>

      <AlertDialog
        open={Boolean(removeTarget)}
        onOpenChange={(open) => {
          if (!open && !confirmBusy) setRemoveTarget(null);
        }}
      >
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>确认移除连接器？</AlertDialogTitle>
            <AlertDialogDescription>
              {removeTarget?.isSystem
                ? `将移除系统预置「${removeTarget.name}」（${removeTarget.id}）。移除后不会自动种回，可稍后「从预置恢复」。仅临时隐藏请改用下架。`
                : `将移除连接器「${removeTarget?.name || ''}」（${removeTarget?.id || ''}）。`}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel disabled={confirmBusy}>取消</AlertDialogCancel>
            <AlertDialogAction
              disabled={confirmBusy}
              className="bg-destructive text-destructive-foreground hover:bg-destructive/90"
              onClick={(e) => {
                e.preventDefault();
                void confirmRemove();
              }}
            >
              {confirmBusy ? (
                <Loader2 className="mr-1 h-4 w-4 animate-spin" />
              ) : null}
              确认移除
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>

      <AlertDialog
        open={Boolean(restoreTarget)}
        onOpenChange={(open) => {
          if (!open && !confirmBusy) setRestoreTarget(null);
        }}
      >
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>从预置恢复连接器？</AlertDialogTitle>
            <AlertDialogDescription>
              将按代码种子恢复「{restoreTarget?.name || ''}」（
              {restoreTarget?.id || ''}），写入连接器目录（默认同种子上架状态）。
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel disabled={confirmBusy}>取消</AlertDialogCancel>
            <AlertDialogAction
              disabled={confirmBusy}
              onClick={(e) => {
                e.preventDefault();
                void confirmRestore();
              }}
            >
              {confirmBusy ? (
                <Loader2 className="mr-1 h-4 w-4 animate-spin" />
              ) : null}
              确认恢复
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>

      <TaxonomyCategoryManageDialog
        open={categoryManageOpen}
        onOpenChange={setCategoryManageOpen}
        kind="connector"
        usageCounts={usageCounts}
        onChanged={async () => {
          await load();
          const names = await loadTaxonomy();
          if (!names) return;
          const allowed = new Set(names);
          setCreateForm((prev) =>
            prev.category.trim() && !allowed.has(prev.category.trim())
              ? { ...prev, category: '' }
              : prev
          );
          setEditForm((prev) =>
            prev?.category.trim() && !allowed.has(prev.category.trim())
              ? { ...prev, category: '' }
              : prev
          );
        }}
      />

      <Dialog open={createOpen} onOpenChange={setCreateOpen}>
        <DialogContent className="max-h-[90vh] w-[calc(100%-2rem)] max-w-[calc(100%-2rem)] overflow-y-auto sm:!max-w-3xl">
          <DialogHeader>
            <DialogTitle>新增远程 MCP 连接器</DialogTitle>
          </DialogHeader>
          <div className="space-y-4">
            <FormSection
              title="基本信息"
              description="连接器身份与远程 MCP 地址"
            >
              <div className="grid gap-3 sm:grid-cols-2">
                <div className="space-y-1.5">
                  <Label htmlFor="conn-id">ID（slug）</Label>
                  <Input
                    id="conn-id"
                    value={createForm.id}
                    placeholder="例如 partner-credit"
                    onChange={(event) =>
                      setCreateForm((prev) => ({
                        ...prev,
                        id: event.target.value,
                      }))
                    }
                  />
                </div>
                <div className="space-y-1.5">
                  <Label htmlFor="conn-name">名称</Label>
                  <Input
                    id="conn-name"
                    value={createForm.name}
                    onChange={(event) =>
                      setCreateForm((prev) => ({
                        ...prev,
                        name: event.target.value,
                      }))
                    }
                  />
                </div>
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="conn-summary">说明</Label>
                <Textarea
                  id="conn-summary"
                  rows={2}
                  value={createForm.summary}
                  onChange={(event) =>
                    setCreateForm((prev) => ({
                      ...prev,
                      summary: event.target.value,
                    }))
                  }
                />
              </div>
              <div className="grid gap-3 sm:grid-cols-2">
                <div className="space-y-1.5">
                  <Label>类型</Label>
                  <Select
                    value={createForm.kind}
                    onValueChange={(value) =>
                      setCreateForm((prev) => ({
                        ...prev,
                        kind: value === 'action' ? 'action' : 'query',
                      }))
                    }
                  >
                    <SelectTrigger>
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value="query">查询</SelectItem>
                      <SelectItem value="action">办理</SelectItem>
                    </SelectContent>
                  </Select>
                </div>
                <div className="space-y-1.5">
                  <Label htmlFor="conn-url">MCP 端点（https）</Label>
                  <Input
                    id="conn-url"
                    value={createForm.endpoint_url}
                    placeholder="https://provider.example.com/mcp/"
                    onChange={(event) =>
                      setCreateForm((prev) => ({
                        ...prev,
                        endpoint_url: event.target.value,
                      }))
                    }
                  />
                </div>
              </div>
            </FormSection>

            <FormSection
              title="用户开通鉴权"
              description="用户在「工具 → 连接器」开通时按此填写密钥"
            >
              <AuthFieldsEditor
                value={createForm.auth_fields}
                disabled={saving}
                onChange={(auth_fields) =>
                  setCreateForm((prev) => ({ ...prev, auth_fields }))
                }
              />
            </FormSection>

            <FormSection
              title="展示与上架"
              description="市场卡片展示与目录排序"
            >
              <div className="space-y-1.5">
                <Label htmlFor="conn-provider">提供商（可选）</Label>
                <IsvProviderField
                  id="conn-provider"
                  value={createForm.provider}
                  onChange={(provider) =>
                    setCreateForm((prev) => ({ ...prev, provider }))
                  }
                />
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="conn-logo">Logo（可选）</Label>
                <Input
                  id="conn-logo"
                  value={createForm.logo_url}
                  placeholder="https://… 或创建后上传；也可复用供应商"
                  onChange={(event) =>
                    setCreateForm((prev) => ({
                      ...prev,
                      logo_url: event.target.value,
                    }))
                  }
                />
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  disabled={logoUploading || !createForm.provider.trim()}
                  onClick={() => void reuseProviderLogo('create')}
                >
                  复用供应商 Logo
                </Button>
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="conn-key-apply">官方 Key 申请入口（可选）</Label>
                <Input
                  id="conn-key-apply"
                  value={createForm.key_apply_url}
                  placeholder="https://… 厂商控制台或文档"
                  onChange={(event) =>
                    setCreateForm((prev) => ({
                      ...prev,
                      key_apply_url: event.target.value,
                    }))
                  }
                />
              </div>
              <div className="grid gap-3 sm:grid-cols-2">
                <div className="space-y-1.5">
                  <Label htmlFor="conn-category">工具页分类（可选）</Label>
                  <p className="text-[11px] text-muted-foreground">
                    仅可选已有分类；新增请到「分类管理」。
                  </p>
                  <ConnectorCategoryField
                    key={`create-cat-${createOpen}`}
                    id="conn-category"
                    value={createForm.category}
                    options={categoryOptions}
                    onChange={(category) =>
                      setCreateForm((prev) => ({ ...prev, category }))
                    }
                  />
                </div>
                <div className="space-y-1.5">
                  <Label htmlFor="conn-sort">排序</Label>
                  <Input
                    id="conn-sort"
                    value={createForm.sort_order}
                    onChange={(event) =>
                      setCreateForm((prev) => ({
                        ...prev,
                        sort_order: event.target.value,
                      }))
                    }
                  />
                </div>
              </div>
              <label className="flex items-center gap-2 text-sm">
                <Checkbox
                  checked={createForm.is_published}
                  onCheckedChange={(checked) =>
                    setCreateForm((prev) => ({
                      ...prev,
                      is_published: checked === true,
                    }))
                  }
                />
                创建后立即上架
              </label>
            </FormSection>
          </div>
          <DialogFooter>
            <Button type="button" variant="outline" onClick={() => setCreateOpen(false)}>
              取消
            </Button>
            <Button type="button" disabled={saving} onClick={() => void createConnector()}>
              {saving ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : null}
              创建
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <Dialog open={editOpen} onOpenChange={setEditOpen}>
        <DialogContent className="max-h-[90vh] w-[calc(100%-2rem)] max-w-[calc(100%-2rem)] overflow-y-auto sm:!max-w-3xl">
          <DialogHeader>
            <DialogTitle>编辑连接器 {editId}</DialogTitle>
          </DialogHeader>
          {editForm ? (
            <div className="space-y-4">
              <FormSection
                title="基本信息"
                description="连接器身份与远程 MCP 地址"
              >
                <div className="grid gap-3 sm:grid-cols-2">
                  <div className="space-y-1.5">
                    <Label htmlFor="edit-name">名称</Label>
                    <Input
                      id="edit-name"
                      value={editForm.name}
                      onChange={(event) =>
                        setEditForm((prev) =>
                          prev ? { ...prev, name: event.target.value } : prev
                        )
                      }
                    />
                  </div>
                  <div className="space-y-1.5">
                    <Label htmlFor="edit-transport">传输展示名</Label>
                    <Input
                      id="edit-transport"
                      value={editForm.transport_label}
                      onChange={(event) =>
                        setEditForm((prev) =>
                          prev
                            ? { ...prev, transport_label: event.target.value }
                            : prev
                        )
                      }
                    />
                  </div>
                </div>
                <div className="space-y-1.5">
                  <Label htmlFor="edit-summary">说明</Label>
                  <Textarea
                    id="edit-summary"
                    rows={2}
                    value={editForm.summary}
                    onChange={(event) =>
                      setEditForm((prev) =>
                        prev ? { ...prev, summary: event.target.value } : prev
                      )
                    }
                  />
                </div>
                <div className="space-y-1.5">
                  <Label htmlFor="edit-url">MCP 端点</Label>
                  <Input
                    id="edit-url"
                    value={editForm.endpoint_url}
                    placeholder="仅 remote_mcp 需要"
                    onChange={(event) =>
                      setEditForm((prev) =>
                        prev
                          ? { ...prev, endpoint_url: event.target.value }
                          : prev
                      )
                    }
                  />
                </div>
              </FormSection>

              <FormSection
                title="用户开通鉴权"
                description="用户在「工具 → 连接器」开通时按此填写密钥"
              >
                <AuthFieldsEditor
                  value={editForm.auth_fields}
                  disabled={saving}
                  onChange={(auth_fields) =>
                    setEditForm((prev) =>
                      prev ? { ...prev, auth_fields } : prev
                    )
                  }
                />
              </FormSection>

              <FormSection
                title="展示与上架"
                description="市场卡片展示与目录排序"
              >
                <div className="space-y-1.5">
                  <Label htmlFor="edit-provider">提供商</Label>
                  <IsvProviderField
                    id="edit-provider"
                    value={editForm.provider}
                    onChange={(provider) =>
                      setEditForm((prev) =>
                        prev ? { ...prev, provider } : prev
                      )
                    }
                  />
                </div>
                <div className="space-y-1.5">
                  <Label>Logo</Label>
                  <div className="flex flex-wrap items-center gap-3">
                    <ConnectorLogo
                      logoUrl={editForm.logo_url}
                      name={editForm.name}
                      size="lg"
                    />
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
                        disabled={logoUploading}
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
                        variant="outline"
                        disabled={logoUploading || !editForm.provider.trim()}
                        onClick={() => void reuseProviderLogo('edit')}
                      >
                        复用供应商 Logo
                      </Button>
                      <Button
                        type="button"
                        size="sm"
                        variant="ghost"
                        disabled={logoUploading || !editForm.logo_url}
                        onClick={() => void clearLogo()}
                      >
                        清除
                      </Button>
                    </div>
                  </div>
                  <Input
                    className="mt-2"
                    value={editForm.logo_url}
                    placeholder="或粘贴 https://… 外链"
                    onChange={(event) =>
                      setEditForm((prev) =>
                        prev ? { ...prev, logo_url: event.target.value } : prev
                      )
                    }
                  />
                </div>
                <div className="space-y-1.5">
                  <Label htmlFor="edit-key-apply">官方 Key 申请入口</Label>
                  <Input
                    id="edit-key-apply"
                    value={editForm.key_apply_url}
                    placeholder="https://… 用户开通页会显示「去申请」"
                    onChange={(event) =>
                      setEditForm((prev) =>
                        prev
                          ? { ...prev, key_apply_url: event.target.value }
                          : prev
                      )
                    }
                  />
                </div>
                <div className="grid gap-3 sm:grid-cols-2">
                  <div className="space-y-1.5">
                    <Label htmlFor="edit-category">工具页分类</Label>
                    <p className="text-[11px] text-muted-foreground">
                      仅可选已有分类；新增请到「分类管理」。
                    </p>
                    <ConnectorCategoryField
                      key={`edit-cat-${editId}`}
                      id="edit-category"
                      value={editForm.category}
                      options={categoryOptions}
                      onChange={(category) =>
                        setEditForm((prev) =>
                          prev ? { ...prev, category } : prev
                        )
                      }
                    />
                  </div>
                  <div className="space-y-1.5">
                    <Label htmlFor="edit-sort">排序</Label>
                    <Input
                      id="edit-sort"
                      value={editForm.sort_order}
                      onChange={(event) =>
                        setEditForm((prev) =>
                          prev
                            ? { ...prev, sort_order: event.target.value }
                            : prev
                        )
                      }
                    />
                  </div>
                </div>
                <label className="flex items-start gap-2 text-sm">
                  <Checkbox
                    className="mt-0.5"
                    checked={editForm.is_published}
                    onCheckedChange={(checked) =>
                      setEditForm((prev) =>
                        prev
                          ? { ...prev, is_published: checked === true }
                          : prev
                      )
                    }
                  />
                  <span>
                    <span className="block">对客上架</span>
                    <span className="block text-[11px] text-muted-foreground">
                      关闭即下架，用户在「工具 → 连接器」中不可见
                    </span>
                  </span>
                </label>
              </FormSection>
            </div>
          ) : null}
          <DialogFooter>
            <Button type="button" variant="outline" onClick={() => setEditOpen(false)}>
              取消
            </Button>
            <Button type="button" disabled={saving} onClick={() => void saveEdit()}>
              {saving ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : null}
              保存
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
