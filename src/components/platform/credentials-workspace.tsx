'use client';

import {
  useCallback,
  useEffect,
  useMemo,
  useState,
  type ReactNode,
} from 'react';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Textarea } from '@/components/ui/textarea';
import { Badge } from '@/components/ui/badge';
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
import { Loader2, Pencil, Plus, Star, Trash2 } from 'lucide-react';
import { toast } from 'sonner';
import { useAuth } from '@/contexts/auth-context';
import { SchemaConfigButton } from '@/components/platform/credential-field-schema-panel';
import { LakalaGatewayEnvSwitch } from '@/components/platform/lakala-gateway-env-switch';
import {
  type CredentialFieldDefinition,
  getDefaultFieldSchema,
} from '@/lib/credentials/field-schema';
import {
  readLakalaCredEnvPreference,
  writeLakalaCredEnvPreference,
  type LakalaGatewayEnv,
} from '@/lib/connectors/lakala-open';
import {
  CREDENTIAL_CATEGORY_META,
  CREDENTIAL_SECTIONS,
  normalizeCredentialGatewayEnv,
  type CredentialAssetPublic,
  type CredentialProfilePublic,
  type CredentialSectionKey,
} from '@/lib/credentials/types';
import { apiPath } from '@/lib/app-base-path';
import { cn } from '@/lib/utils';

type FormMode = 'create' | 'edit';

type AssetFormState = {
  name: string;
  fields: Record<string, string>;
  remark: string;
  is_enabled: boolean;
};

type ProfileForm = {
  name: string;
  merchant_asset_id: string;
  org_asset_id: string;
  developer_asset_id: string;
  remark: string;
  is_default: boolean;
  is_enabled: boolean;
};

function emptyAssetForm(
  schema: CredentialFieldDefinition[],
  gatewayEnv: LakalaGatewayEnv = 'test'
): AssetFormState {
  const fields: Record<string, string> = {};
  for (const def of schema) {
    fields[def.key] = def.key === 'env' ? gatewayEnv : '';
  }
  return { name: '', fields, remark: '', is_enabled: true };
}

function emptyProfileForm(): ProfileForm {
  return {
    name: '',
    merchant_asset_id: '',
    org_asset_id: '',
    developer_asset_id: '',
    remark: '',
    is_default: false,
    is_enabled: true,
  };
}

function fieldHint(def: CredentialFieldDefinition): string {
  const parts = [`字段名 ${def.key}`];
  if (def.aliases.length > 0) parts.push(`别名 ${def.aliases.join(', ')}`);
  return parts.join(' · ');
}

function gatewayEnvOfAsset(asset: CredentialAssetPublic | undefined): 'test' | 'prod' {
  if (!asset) return 'test';
  return normalizeCredentialGatewayEnv(asset.fields?.env);
}

/** 商户/渠道：未标注 env 的存量两边都显示，直到编辑保存打上环境 */
function assetMatchesGatewayEnv(
  asset: CredentialAssetPublic,
  gatewayEnv: LakalaGatewayEnv
): boolean {
  const raw = asset.fields?.env;
  if (raw == null || !String(raw).trim()) return true;
  return normalizeCredentialGatewayEnv(raw) === gatewayEnv;
}

function GatewayEnvBadge({ env }: { env: 'test' | 'prod' }) {
  if (env === 'prod') {
    return (
      <Badge
        variant="outline"
        className="border-amber-500/50 text-amber-700 dark:text-amber-400"
      >
        生产
      </Badge>
    );
  }
  return (
    <Badge variant="secondary" className="text-[10px]">
      测试
    </Badge>
  );
}

function formatFieldDisplay(
  def: CredentialFieldDefinition,
  value: string | undefined
): string {
  if (def.key === 'env') {
    return normalizeCredentialGatewayEnv(value) === 'prod' ? '生产' : '测试';
  }
  return value?.trim() || '—';
}

function AssetFieldInputs({
  schema,
  fields,
  onChange,
  editMode,
}: {
  schema: CredentialFieldDefinition[];
  fields: Record<string, string>;
  onChange: (fields: Record<string, string>) => void;
  editMode: boolean;
}) {
  return (
    <>
      {schema.map((def) => (
        <div key={def.key} className="space-y-1.5">
          <Label>
            {def.label}
            {def.required ? <span className="text-destructive"> *</span> : null}
            <span className="ml-1 font-mono text-[10px] font-normal text-muted-foreground">
              ({def.key})
            </span>
          </Label>
          {def.key === 'env' ? (
            <Select
              value={fields[def.key] || 'test'}
              onValueChange={(v) => onChange({ ...fields, [def.key]: v })}
            >
              <SelectTrigger>
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="test">测试</SelectItem>
                <SelectItem value="prod">生产</SelectItem>
              </SelectContent>
            </Select>
          ) : def.key === 'private_key' ? (
            <Textarea
              value={fields[def.key] || ''}
              onChange={(e) => onChange({ ...fields, [def.key]: e.target.value })}
              placeholder={
                editMode
                  ? '留空不修改'
                  : '粘贴私钥，保留换行（-----BEGIN PRIVATE KEY-----）'
              }
              className="min-h-28 font-mono text-xs"
              autoComplete="off"
              spellCheck={false}
            />
          ) : (
            <Input
              type={def.secret ? 'password' : 'text'}
              value={fields[def.key] || ''}
              onChange={(e) => onChange({ ...fields, [def.key]: e.target.value })}
              placeholder={
                def.secret && editMode ? '留空不修改' : def.description || def.label
              }
            />
          )}
          {def.aliases.length > 0 ? (
            <p className="text-[10px] text-muted-foreground">{fieldHint(def)}</p>
          ) : null}
        </div>
      ))}
    </>
  );
}

type CredentialsWorkspaceProps = {
  /** 独立路由页必传；嵌入连接器详情时可省略（内部 Tab） */
  section?: CredentialSectionKey;
  /** 嵌在连接器详情：自带分类 Tab，不再跳下级页 */
  embedded?: boolean;
  hideEnvSwitch?: boolean;
  gatewayEnv?: LakalaGatewayEnv;
  onGatewayEnvChange?: (env: LakalaGatewayEnv) => void;
};

export function CredentialsWorkspace({
  section: sectionProp,
  embedded = false,
  hideEnvSwitch = false,
  gatewayEnv: gatewayEnvProp,
  onGatewayEnvChange,
}: CredentialsWorkspaceProps) {
  const { user } = useAuth();
  const isAdmin = user?.role === 'admin';
  const [sectionState, setSectionState] =
    useState<CredentialSectionKey>('profiles');
  const section = embedded ? sectionState : sectionProp || 'profiles';
  const [gatewayEnvLocal, setGatewayEnvLocal] =
    useState<LakalaGatewayEnv>('test');
  const gatewayEnv = gatewayEnvProp ?? gatewayEnvLocal;
  const [loading, setLoading] = useState(true);
  const [merchantAssets, setMerchantAssets] = useState<CredentialAssetPublic[]>([]);
  const [orgAssets, setOrgAssets] = useState<CredentialAssetPublic[]>([]);
  const [developerAssets, setDeveloperAssets] = useState<CredentialAssetPublic[]>([]);
  const [profiles, setProfiles] = useState<CredentialProfilePublic[]>([]);
  const [merchantSchema, setMerchantSchema] = useState<CredentialFieldDefinition[]>(
    getDefaultFieldSchema('merchant')
  );
  const [orgSchema, setOrgSchema] = useState<CredentialFieldDefinition[]>(
    getDefaultFieldSchema('org')
  );
  const [developerSchema, setDeveloperSchema] = useState<CredentialFieldDefinition[]>(
    getDefaultFieldSchema('developer')
  );
  const [submitting, setSubmitting] = useState(false);

  const [assetDialogOpen, setAssetDialogOpen] = useState(false);
  const [assetCategory, setAssetCategory] = useState<'merchant' | 'org' | 'developer'>(
    'merchant'
  );
  const [assetMode, setAssetMode] = useState<FormMode>('create');
  const [assetEditId, setAssetEditId] = useState<number | null>(null);
  const [assetForm, setAssetForm] = useState<AssetFormState>(
    emptyAssetForm(getDefaultFieldSchema('merchant'))
  );

  const [profileDialogOpen, setProfileDialogOpen] = useState(false);
  const [profileMode, setProfileMode] = useState<FormMode>('create');
  const [profileEditId, setProfileEditId] = useState<number | null>(null);
  const [profileForm, setProfileForm] = useState<ProfileForm>(emptyProfileForm);

  const loadAll = useCallback(async () => {
    setLoading(true);
    try {
      const [mRes, oRes, dRes, pRes, msRes, osRes, dsRes] = await Promise.all([
        fetch(apiPath('/api/credentials/assets?category=merchant'), { credentials: 'include' }),
        fetch(apiPath('/api/credentials/assets?category=org'), { credentials: 'include' }),
        fetch(apiPath('/api/credentials/assets?category=developer'), { credentials: 'include' }),
        fetch(apiPath('/api/credentials/profiles'), { credentials: 'include' }),
        fetch(apiPath('/api/credentials/field-schema?category=merchant'), { credentials: 'include' }),
        fetch(apiPath('/api/credentials/field-schema?category=org'), { credentials: 'include' }),
        fetch(apiPath('/api/credentials/field-schema?category=developer'), { credentials: 'include' }),
      ]);
      const [mData, oData, dData, pData, msData, osData, dsData] = await Promise.all([
        mRes.json(),
        oRes.json(),
        dRes.json(),
        pRes.json(),
        msRes.json(),
        osRes.json(),
        dsRes.json(),
      ]);
      if (mData.success) setMerchantAssets(mData.data || []);
      if (oData.success) setOrgAssets(oData.data || []);
      if (dData.success) setDeveloperAssets(dData.data || []);
      if (pData.success) setProfiles(pData.data || []);
      if (msData.success && Array.isArray(msData.data)) setMerchantSchema(msData.data);
      if (osData.success && Array.isArray(osData.data)) setOrgSchema(osData.data);
      if (dsData.success && Array.isArray(dsData.data)) setDeveloperSchema(dsData.data);
    } catch {
      toast.error('加载凭证失败');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    if (gatewayEnvProp == null) {
      setGatewayEnvLocal(readLakalaCredEnvPreference());
    }
  }, [gatewayEnvProp]);

  useEffect(() => {
    void loadAll();
  }, [loadAll, section]);

  const setGatewayEnv = (env: LakalaGatewayEnv) => {
    writeLakalaCredEnvPreference(env);
    if (onGatewayEnvChange) onGatewayEnvChange(env);
    else setGatewayEnvLocal(env);
  };

  const envFilteredProfiles = useMemo(
    () => profiles.filter((p) => (p.gateway_env || 'test') === gatewayEnv),
    [profiles, gatewayEnv]
  );
  const envFilteredDevelopers = useMemo(
    () =>
      developerAssets.filter((a) => gatewayEnvOfAsset(a) === gatewayEnv),
    [developerAssets, gatewayEnv]
  );
  const envFilteredMerchants = useMemo(
    () => merchantAssets.filter((a) => assetMatchesGatewayEnv(a, gatewayEnv)),
    [merchantAssets, gatewayEnv]
  );
  const envFilteredOrgs = useMemo(
    () => orgAssets.filter((a) => assetMatchesGatewayEnv(a, gatewayEnv)),
    [orgAssets, gatewayEnv]
  );

  const openCreateAsset = (category: 'merchant' | 'org' | 'developer') => {
    const schema =
      category === 'merchant'
        ? merchantSchema
        : category === 'org'
          ? orgSchema
          : developerSchema;
    setAssetCategory(category);
    setAssetMode('create');
    setAssetEditId(null);
    setAssetForm(emptyAssetForm(schema, gatewayEnv));
    setAssetDialogOpen(true);
  };

  const openEditAsset = (row: CredentialAssetPublic) => {
    const schema =
      row.category === 'merchant'
        ? merchantSchema
        : row.category === 'org'
          ? orgSchema
          : developerSchema;
    const fields: Record<string, string> = {};
    for (const def of schema) {
      fields[def.key] = row.fields[def.key] || '';
      if (def.key === 'env' && !String(fields[def.key] || '').trim()) {
        fields[def.key] = gatewayEnv;
      }
      if (def.secret) fields[def.key] = '';
    }
    setAssetCategory(
      row.category === 'merchant' || row.category === 'org' || row.category === 'developer'
        ? row.category
        : 'merchant'
    );
    setAssetMode('edit');
    setAssetEditId(row.id);
    setAssetForm({
      name: row.name,
      fields,
      remark: row.remark || '',
      is_enabled: row.is_enabled,
    });
    setAssetDialogOpen(true);
  };

  const saveAsset = async () => {
    if (!assetForm.name.trim()) {
      toast.error('请填写名称');
      return;
    }
    setSubmitting(true);
    try {
      const payload = {
        category: assetCategory,
        name: assetForm.name.trim(),
        fields: assetForm.fields,
        remark: assetForm.remark.trim(),
        is_enabled: assetForm.is_enabled,
        merge_fields: assetMode === 'edit',
      };
      const res = await fetch(apiPath('/api/credentials/assets'), {
        method: assetMode === 'create' ? 'POST' : 'PUT',
        credentials: 'include',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(
          assetMode === 'edit' ? { ...payload, id: assetEditId } : payload
        ),
      });
      const data = await res.json();
      if (!data.success) {
        toast.error(data.message || '保存失败');
        return;
      }
      toast.success(assetMode === 'create' ? '已创建' : '已保存');
      setAssetDialogOpen(false);
      await loadAll();
    } catch {
      toast.error('保存失败');
    } finally {
      setSubmitting(false);
    }
  };

  const deleteAsset = async (id: number) => {
    if (!confirm('确认删除该凭证？已被组合引用的条目可能无法使用。')) return;
    try {
      const res = await fetch(apiPath(`/api/credentials/assets/${id}`), {
        method: 'DELETE',
        credentials: 'include',
      });
      const data = await res.json();
      if (!data.success) {
        toast.error(data.message || '删除失败');
        return;
      }
      toast.success('已删除');
      await loadAll();
    } catch {
      toast.error('删除失败');
    }
  };

  const openCreateProfile = () => {
    setProfileMode('create');
    setProfileEditId(null);
    setProfileForm(emptyProfileForm());
    setProfileDialogOpen(true);
  };

  const openEditProfile = (row: CredentialProfilePublic) => {
    setProfileMode('edit');
    setProfileEditId(row.id);
    setProfileForm({
      name: row.name,
      merchant_asset_id: row.merchant_asset_id ? String(row.merchant_asset_id) : '',
      org_asset_id: row.org_asset_id ? String(row.org_asset_id) : '',
      developer_asset_id: row.developer_asset_id ? String(row.developer_asset_id) : '',
      remark: row.remark || '',
      is_default: row.is_default,
      is_enabled: row.is_enabled,
    });
    setProfileDialogOpen(true);
  };

  const saveProfile = async () => {
    if (
      !profileForm.name.trim() ||
      !profileForm.merchant_asset_id ||
      !profileForm.developer_asset_id
    ) {
      toast.error('请填写名称并选择商户信息与开发参数');
      return;
    }
    setSubmitting(true);
    try {
      const payload = {
        name: profileForm.name.trim(),
        merchant_asset_id: Number(profileForm.merchant_asset_id),
        org_asset_id:
          profileForm.org_asset_id && profileForm.org_asset_id !== 'none'
            ? Number(profileForm.org_asset_id)
            : null,
        developer_asset_id: Number(profileForm.developer_asset_id),
        remark: profileForm.remark.trim(),
        is_default: profileForm.is_default,
        is_enabled: profileForm.is_enabled,
      };
      const res = await fetch(apiPath('/api/credentials/profiles'), {
        method: profileMode === 'create' ? 'POST' : 'PUT',
        credentials: 'include',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(
          profileMode === 'edit' ? { ...payload, id: profileEditId } : payload
        ),
      });
      const data = await res.json();
      if (!data.success) {
        toast.error(data.message || '保存失败');
        return;
      }
      toast.success(profileMode === 'create' ? '已创建' : '已保存');
      setProfileDialogOpen(false);
      await loadAll();
    } catch {
      toast.error('保存失败');
    } finally {
      setSubmitting(false);
    }
  };

  const setDefaultProfile = async (id: number) => {
    try {
      const res = await fetch(apiPath('/api/credentials/profiles'), {
        method: 'PATCH',
        credentials: 'include',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ id }),
      });
      const data = await res.json();
      if (!data.success) {
        toast.error(data.message || '操作失败');
        return;
      }
      toast.success('已设为默认');
      await loadAll();
    } catch {
      toast.error('操作失败');
    }
  };

  const deleteProfile = async (id: number) => {
    if (!confirm('确认删除该凭证组合？')) return;
    try {
      const res = await fetch(apiPath(`/api/credentials/profiles?id=${id}`), {
        method: 'DELETE',
        credentials: 'include',
      });
      const data = await res.json();
      if (!data.success) {
        toast.error(data.message || '删除失败');
        return;
      }
      toast.success('已删除');
      await loadAll();
    } catch {
      toast.error('删除失败');
    }
  };

  const renderAssetTable = (
    category: 'merchant' | 'org' | 'developer',
    assets: CredentialAssetPublic[],
    schema: CredentialFieldDefinition[]
  ) => {
    const meta = CREDENTIAL_CATEGORY_META[category];
    // 顶部已按环境过滤，列表不再重复「环境」列
    const listColumns = schema
      .filter((d) => !d.secret && d.key !== 'env')
      .slice(0, 3);

    const table = assets.length === 0 ? (
      <p className="py-10 text-center text-sm text-muted-foreground">
        当前环境暂无{meta.label}
        <button
          type="button"
          className="ml-1 text-primary underline-offset-2 hover:underline"
          onClick={() => openCreateAsset(category)}
        >
          新建
        </button>
      </p>
    ) : (
      <Table>
        <TableHeader>
          <TableRow>
            <TableHead>名称</TableHead>
            {listColumns.map((def) => (
              <TableHead key={def.key}>{def.label}</TableHead>
            ))}
            <TableHead>状态</TableHead>
            <TableHead className="text-right">操作</TableHead>
          </TableRow>
        </TableHeader>
        <TableBody>
          {assets.map((row) => (
            <TableRow key={row.id}>
              <TableCell className="font-medium">{row.name}</TableCell>
              {listColumns.map((def) => (
                <TableCell key={def.key} className="font-mono text-xs">
                  {formatFieldDisplay(def, row.fields[def.key])}
                </TableCell>
              ))}
              <TableCell>
                <Badge variant={row.is_enabled ? 'secondary' : 'outline'}>
                  {row.is_enabled ? '启用' : '禁用'}
                </Badge>
              </TableCell>
              <TableCell className="text-right space-x-1">
                <Button
                  type="button"
                  size="sm"
                  variant="ghost"
                  onClick={() => openEditAsset(row)}
                >
                  <Pencil className="h-3.5 w-3.5" />
                </Button>
                <Button
                  type="button"
                  size="sm"
                  variant="ghost"
                  className="text-destructive"
                  onClick={() => void deleteAsset(row.id)}
                >
                  <Trash2 className="h-3.5 w-3.5" />
                </Button>
              </TableCell>
            </TableRow>
          ))}
        </TableBody>
      </Table>
    );

    const dialog = (
      <Dialog
        open={assetDialogOpen && assetCategory === category}
        onOpenChange={setAssetDialogOpen}
      >
        <DialogContent className="max-w-md max-h-[85vh] overflow-y-auto">
          <DialogHeader>
            <DialogTitle>
              {assetMode === 'create' ? `新建${meta.label}` : `编辑${meta.label}`}
            </DialogTitle>
          </DialogHeader>
          <div className="space-y-3 py-2">
            <div className="space-y-1.5">
              <Label>名称</Label>
              <Input
                value={assetForm.name}
                onChange={(e) =>
                  setAssetForm((f) => ({ ...f, name: e.target.value }))
                }
              />
            </div>
            <AssetFieldInputs
              schema={schema}
              fields={assetForm.fields}
              onChange={(fields) => setAssetForm((f) => ({ ...f, fields }))}
              editMode={assetMode === 'edit'}
            />
            <div className="space-y-1.5">
              <Label>备注</Label>
              <Input
                value={assetForm.remark}
                onChange={(e) =>
                  setAssetForm((f) => ({ ...f, remark: e.target.value }))
                }
              />
            </div>
            <label className="flex items-center gap-2 text-sm">
              <Checkbox
                checked={assetForm.is_enabled}
                onCheckedChange={(v) =>
                  setAssetForm((f) => ({ ...f, is_enabled: Boolean(v) }))
                }
              />
              启用
            </label>
          </div>
          <DialogFooter>
            <Button
              type="button"
              onClick={() => void saveAsset()}
              disabled={submitting}
            >
              {submitting ? <Loader2 className="h-4 w-4 animate-spin" /> : '保存'}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    );

    if (embedded) {
      return (
        <div className="space-y-0">
          {table}
          {dialog}
        </div>
      );
    }

    return (
      <div className="mx-auto w-full max-w-5xl space-y-6">
        <Card>
          <CardHeader className="flex flex-row items-start justify-between gap-4">
            <div>
              <CardTitle>{meta.label}</CardTitle>
              <CardDescription>{meta.description}</CardDescription>
            </div>
            <div className="flex flex-wrap gap-2">
              <SchemaConfigButton
                category={category}
                categoryLabel={meta.label}
                isAdmin={isAdmin}
                onSaved={() => void loadAll()}
              />
              <Button
                type="button"
                size="sm"
                onClick={() => openCreateAsset(category)}
              >
                <Plus className="mr-1 h-4 w-4" />
                新建
              </Button>
            </div>
          </CardHeader>
          <CardContent>{table}</CardContent>
        </Card>
        {dialog}
      </div>
    );
  };

  const envSwitchBar = hideEnvSwitch ? null : (
    <LakalaGatewayEnvSwitch
      value={gatewayEnv}
      onChange={setGatewayEnv}
      hint="切换后只看该环境的商户、渠道、开发参数与凭证组合。"
    />
  );

  const createLabel =
    section === 'profiles'
      ? '新建组合'
      : section === 'merchant'
        ? '新建商户'
        : section === 'org'
          ? '新建渠道'
          : '新建参数';

  const onCreateCurrent = () => {
    if (section === 'profiles') openCreateProfile();
    else if (section === 'merchant') openCreateAsset('merchant');
    else if (section === 'org') openCreateAsset('org');
    else openCreateAsset('developer');
  };

  const schemaCategory =
    section === 'merchant' || section === 'org' || section === 'developer'
      ? section
      : null;

  const sectionTabs = embedded ? (
    <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border pb-0">
      <div
        role="tablist"
        aria-label="凭证分类"
        className="-mb-px flex flex-wrap gap-0"
      >
        {CREDENTIAL_SECTIONS.map((item) => {
          const active = section === item.key;
          return (
            <button
              key={item.key}
              type="button"
              role="tab"
              aria-selected={active}
              className={cn(
                'border-b-2 px-3 py-2 text-sm transition-colors',
                active
                  ? 'border-foreground font-medium text-foreground'
                  : 'border-transparent text-muted-foreground hover:text-foreground'
              )}
              onClick={() => setSectionState(item.key)}
            >
              {item.label}
            </button>
          );
        })}
      </div>
      <div className="flex flex-wrap items-center gap-1.5 pb-2">
        {schemaCategory ? (
          <SchemaConfigButton
            category={schemaCategory}
            categoryLabel={CREDENTIAL_CATEGORY_META[schemaCategory].label}
            isAdmin={isAdmin}
            onSaved={() => void loadAll()}
          />
        ) : null}
        <Button type="button" size="sm" onClick={onCreateCurrent}>
          <Plus className="mr-1 h-4 w-4" />
          {createLabel}
        </Button>
      </div>
    </div>
  ) : null;

  const shellClass = embedded
    ? 'w-full space-y-3'
    : 'mx-auto w-full max-w-5xl space-y-4';

  if (loading) {
    return (
      <div className={cn(shellClass, 'flex items-center gap-2 text-sm text-muted-foreground')}>
        <Loader2 className="h-4 w-4 animate-spin" />
        加载凭证…
      </div>
    );
  }

  let body: ReactNode = null;

  if (section === 'merchant') {
    body = renderAssetTable('merchant', envFilteredMerchants, merchantSchema);
  } else if (section === 'org') {
    body = renderAssetTable('org', envFilteredOrgs, orgSchema);
  } else if (section === 'developer') {
    body = renderAssetTable(
      'developer',
      envFilteredDevelopers,
      developerSchema
    );
  } else {
    const profileTable =
      envFilteredProfiles.length === 0 ? (
        <p className="py-10 text-center text-sm text-muted-foreground">
          当前环境暂无凭证组合
          <button
            type="button"
            className="ml-1 text-primary underline-offset-2 hover:underline"
            onClick={openCreateProfile}
          >
            新建组合
          </button>
        </p>
      ) : (
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>名称</TableHead>
              {!embedded ? <TableHead>环境</TableHead> : null}
              <TableHead>商户信息</TableHead>
              <TableHead>渠道信息</TableHead>
              <TableHead>开发参数</TableHead>
              <TableHead>状态</TableHead>
              <TableHead className="text-right">操作</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {envFilteredProfiles.map((row) => (
              <TableRow key={row.id}>
                <TableCell className="font-medium">
                  <span className="inline-flex items-center gap-1.5">
                    {row.name}
                    {row.is_default ? (
                      <Badge variant="secondary" className="text-[10px]">
                        默认
                      </Badge>
                    ) : null}
                  </span>
                </TableCell>
                {!embedded ? (
                  <TableCell>
                    <GatewayEnvBadge env={row.gateway_env || 'test'} />
                  </TableCell>
                ) : null}
                <TableCell className="text-sm">
                  {row.merchant_asset_name || `#${row.merchant_asset_id}`}
                </TableCell>
                <TableCell className="text-sm">
                  {row.org_asset_name
                    ? row.org_asset_name
                    : row.org_asset_id
                      ? `#${row.org_asset_id}`
                      : '—'}
                </TableCell>
                <TableCell className="text-sm">
                  {row.developer_asset_name || `#${row.developer_asset_id}`}
                </TableCell>
                <TableCell>
                  <Badge variant={row.is_enabled ? 'secondary' : 'outline'}>
                    {row.is_enabled ? '启用' : '禁用'}
                  </Badge>
                </TableCell>
                <TableCell className="text-right space-x-1">
                  {!row.is_default && row.is_enabled ? (
                    <Button
                      type="button"
                      size="sm"
                      variant="ghost"
                      title="设为默认"
                      onClick={() => void setDefaultProfile(row.id)}
                    >
                      <Star className="h-3.5 w-3.5" />
                    </Button>
                  ) : null}
                  <Button
                    type="button"
                    size="sm"
                    variant="ghost"
                    onClick={() => openEditProfile(row)}
                  >
                    <Pencil className="h-3.5 w-3.5" />
                  </Button>
                  <Button
                    type="button"
                    size="sm"
                    variant="ghost"
                    className="text-destructive"
                    onClick={() => void deleteProfile(row.id)}
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                  </Button>
                </TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      );

    const profileDialog = (
        <Dialog open={profileDialogOpen} onOpenChange={setProfileDialogOpen}>
          <DialogContent className="max-w-md">
            <DialogHeader>
              <DialogTitle>
                {profileMode === 'create' ? '新建凭证组合' : '编辑凭证组合'}
              </DialogTitle>
            </DialogHeader>
            <div className="space-y-3 py-2">
              <div className="space-y-1.5">
                <Label>名称</Label>
                <Input
                  value={profileForm.name}
                  onChange={(e) =>
                    setProfileForm((f) => ({ ...f, name: e.target.value }))
                  }
                />
              </div>
              <div className="space-y-1.5">
                <Label>商户信息</Label>
                <Select
                  value={profileForm.merchant_asset_id}
                  onValueChange={(v) =>
                    setProfileForm((f) => ({ ...f, merchant_asset_id: v }))
                  }
                >
                  <SelectTrigger>
                    <SelectValue placeholder="选择商户信息" />
                  </SelectTrigger>
                  <SelectContent>
                    {envFilteredMerchants
                      .filter((a) => a.is_enabled)
                      .map((a) => (
                        <SelectItem key={a.id} value={String(a.id)}>
                          {a.name}（
                          {a.fields[merchantSchema[0]?.key || 'merchant_no'] ||
                            '—'}
                          ）
                        </SelectItem>
                      ))}
                  </SelectContent>
                </Select>
              </div>
              <div className="space-y-1.5">
                <Label>渠道信息（可选）</Label>
                <Select
                  value={profileForm.org_asset_id || 'none'}
                  onValueChange={(v) =>
                    setProfileForm((f) => ({
                      ...f,
                      org_asset_id: v === 'none' ? '' : v,
                    }))
                  }
                >
                  <SelectTrigger>
                    <SelectValue placeholder="不绑定渠道信息" />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="none">不绑定</SelectItem>
                    {envFilteredOrgs
                      .filter((a) => a.is_enabled)
                      .map((a) => (
                        <SelectItem key={a.id} value={String(a.id)}>
                          {a.name}（
                          {a.fields[orgSchema[0]?.key || 'org_no'] || '—'}）
                        </SelectItem>
                      ))}
                  </SelectContent>
                </Select>
              </div>
              <div className="space-y-1.5">
                <Label>开发参数</Label>
                <Select
                  value={profileForm.developer_asset_id}
                  onValueChange={(v) =>
                    setProfileForm((f) => ({ ...f, developer_asset_id: v }))
                  }
                >
                  <SelectTrigger>
                    <SelectValue placeholder="选择开发参数" />
                  </SelectTrigger>
                  <SelectContent>
                    {envFilteredDevelopers
                      .filter((a) => a.is_enabled)
                      .map((a) => {
                        const appid =
                          a.fields.appid ||
                          a.fields[
                            developerSchema.find(
                              (d) => !d.secret && d.key !== 'env'
                            )?.key || 'appid'
                          ] ||
                          '—';
                        return (
                          <SelectItem key={a.id} value={String(a.id)}>
                            {a.name}（{appid}）
                          </SelectItem>
                        );
                      })}
                  </SelectContent>
                </Select>
              </div>
              <div className="space-y-1.5">
                <Label>备注</Label>
                <Input
                  value={profileForm.remark}
                  onChange={(e) =>
                    setProfileForm((f) => ({ ...f, remark: e.target.value }))
                  }
                />
              </div>
              <label className="flex items-center gap-2 text-sm">
                <Checkbox
                  checked={profileForm.is_default}
                  onCheckedChange={(v) =>
                    setProfileForm((f) => ({ ...f, is_default: Boolean(v) }))
                  }
                />
                设为当前环境默认组合
              </label>
              <label className="flex items-center gap-2 text-sm">
                <Checkbox
                  checked={profileForm.is_enabled}
                  onCheckedChange={(v) =>
                    setProfileForm((f) => ({ ...f, is_enabled: Boolean(v) }))
                  }
                />
                启用
              </label>
            </div>
            <DialogFooter>
              <Button
                type="button"
                onClick={() => void saveProfile()}
                disabled={submitting}
              >
                {submitting ? (
                  <Loader2 className="h-4 w-4 animate-spin" />
                ) : (
                  '保存'
                )}
              </Button>
            </DialogFooter>
          </DialogContent>
        </Dialog>
    );

    body = embedded ? (
      <>
        {profileTable}
        {profileDialog}
      </>
    ) : (
      <>
        <Card>
          <CardHeader className="flex flex-row items-start justify-between gap-4">
            <div>
              <CardTitle>凭证组合</CardTitle>
              <CardDescription>
                引用商户、渠道与开发参数；默认标记按环境隔离。
              </CardDescription>
            </div>
            <Button type="button" size="sm" onClick={openCreateProfile}>
              <Plus className="mr-1 h-4 w-4" />
              新建组合
            </Button>
          </CardHeader>
          <CardContent>{profileTable}</CardContent>
        </Card>
        {profileDialog}
      </>
    );
  }

  return (
    <div className={shellClass}>
      {envSwitchBar}
      {sectionTabs}
      {body}
    </div>
  );
}
