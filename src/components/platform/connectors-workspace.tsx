'use client';

import { useCallback, useEffect, useMemo, useState } from 'react';
import { ArrowLeft, ExternalLink, Loader2 } from 'lucide-react';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import { Textarea } from '@/components/ui/textarea';
import { ConnectorLogo } from '@/components/platform/connector-logo';
import {
  StatusDotBadge,
  type StatusDotTone,
} from '@/components/platform/status-dot-badge';
import { apiPath } from '@/lib/app-base-path';
import { CredentialsWorkspace } from '@/components/platform/credentials-workspace';
import { LakalaGatewayEnvSwitch } from '@/components/platform/lakala-gateway-env-switch';
import { type CredentialSectionKey } from '@/lib/credentials/types';
import {
  readLakalaCredEnvPreference,
  writeLakalaCredEnvPreference,
  type LakalaGatewayEnv,
} from '@/lib/connectors/lakala-open';
import type {
  ConnectorAccountPublic,
  ConnectorAuthField,
  ConnectorId,
  ConnectorKind,
} from '@/lib/connectors/types';
import { cn } from '@/lib/utils';

const ALL_TAB = '__all__';
/** 已保存密钥的展示掩码（不提交；聚焦后可改写） */
const SECRET_MASK = '••••••••••••••••••••';

function kindLabel(kind: ConnectorKind): string {
  return kind === 'query' ? '查询' : '办理';
}

function connectorStatus(
  account: ConnectorAccountPublic | undefined
): { label: string; tone: StatusDotTone } {
  if (!account?.enabled) return { label: '未开通', tone: 'idle' };
  if (!account.configured) return { label: '已开通 · 未配置', tone: 'warn' };
  if (account.probeStatus === 'ready') return { label: '已连接', tone: 'ready' };
  if (account.probeStatus === 'error') return { label: '探测失败', tone: 'error' };
  if (account.probeStatus === 'incomplete') return { label: '未完成', tone: 'warn' };
  return { label: '已开通', tone: 'warn' };
}

function ConnectorStatusBadge({
  account,
  className,
}: {
  account: ConnectorAccountPublic | undefined;
  className?: string;
}) {
  const status = connectorStatus(account);
  return (
    <StatusDotBadge
      label={status.label}
      tone={status.tone}
      className={className}
    />
  );
}

function emptyForm(fields: ConnectorAuthField[]): Record<string, string> {
  const out: Record<string, string> = {};
  for (const field of fields) {
    out[field.key] = field.input === 'select' ? field.options?.[0] || '' : '';
  }
  return out;
}

export function ConnectorsWorkspace({
  connectorId,
  onSelect,
  onBack,
  onOpenCredential,
}: {
  connectorId: ConnectorId | null;
  onSelect: (id: ConnectorId) => void;
  onBack: () => void;
  onOpenCredential: (section: CredentialSectionKey) => void;
}) {
  const [accounts, setAccounts] = useState<ConnectorAccountPublic[]>([]);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [probing, setProbing] = useState(false);
  const [enabling, setEnabling] = useState(false);
  const [form, setForm] = useState<Record<string, string>>({});
  /** 密钥字段是否处于「正在更换」；未更换时用掩码占位，避免看起来像没填 */
  const [secretEditing, setSecretEditing] = useState<Record<string, boolean>>({});
  const [categoryTab, setCategoryTab] = useState(ALL_TAB);
  const [categoryOrder, setCategoryOrder] = useState<string[]>([]);
  const [lakalaEnv, setLakalaEnv] = useState<LakalaGatewayEnv>('test');

  useEffect(() => {
    setLakalaEnv(readLakalaCredEnvPreference());
  }, [connectorId]);

  const categoryTabs = useMemo(() => {
    const counts = new Map<string, number>();
    for (const item of accounts) {
      const label = item.category?.trim();
      if (!label) continue;
      counts.set(label, (counts.get(label) || 0) + 1);
    }
    const labels = [...counts.keys()];
    const order = new Map(categoryOrder.map((name, index) => [name, index]));
    labels.sort((a, b) => {
      const ao = order.has(a) ? (order.get(a) as number) : Number.MAX_SAFE_INTEGER;
      const bo = order.has(b) ? (order.get(b) as number) : Number.MAX_SAFE_INTEGER;
      if (ao !== bo) return ao - bo;
      return a.localeCompare(b, 'zh-CN');
    });
    return labels.map((label) => ({
      label,
      count: counts.get(label) || 0,
    }));
  }, [accounts, categoryOrder]);

  const visibleAccounts = useMemo(() => {
    if (categoryTab === ALL_TAB) return accounts;
    return accounts.filter((item) => item.category === categoryTab);
  }, [accounts, categoryTab]);

  useEffect(() => {
    if (categoryTab === ALL_TAB) return;
    if (!categoryTabs.some((tab) => tab.label === categoryTab)) {
      setCategoryTab(ALL_TAB);
    }
  }, [categoryTab, categoryTabs]);

  const applyConnectorForm = useCallback(
    (current: ConnectorAccountPublic | undefined) => {
      if (!current) return;
      const nextForm = emptyForm(current.authFields);
      for (const field of current.authFields) {
        if (field.secret) continue;
        if (current.fields[field.key] != null) {
          nextForm[field.key] = current.fields[field.key];
        }
      }
      setForm(nextForm);
      setSecretEditing({});
      if (current.adapter === 'lakala_credentials') {
        const pref =
          current.preferredGatewayEnv === 'prod' ||
          current.preferredGatewayEnv === 'test'
            ? current.preferredGatewayEnv
            : readLakalaCredEnvPreference();
        setLakalaEnv(pref);
        writeLakalaCredEnvPreference(pref);
      }
    },
    []
  );

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const response = await fetch(apiPath('/api/connectors'), {
        credentials: 'include',
      });
      const json = (await response.json()) as {
        success?: boolean;
        message?: string;
        data?: ConnectorAccountPublic[];
        categoryOrder?: string[];
      };
      if (!response.ok || !json.success) {
        throw new Error(json.message || '加载失败');
      }
      const next = json.data || [];
      setCategoryOrder(
        Array.isArray(json.categoryOrder) ? json.categoryOrder : []
      );
      setAccounts(next);
      applyConnectorForm(next.find((item) => item.id === connectorId));
    } catch (error) {
      toast.error(error instanceof Error ? error.message : '加载失败');
    } finally {
      setLoading(false);
    }
  }, [applyConnectorForm, connectorId]);

  // 首屏拉目录；切二级连接器时若已有数据只切表单，避免整页二次 loading
  useEffect(() => {
    if (accounts.length === 0) {
      void load();
      return;
    }
    applyConnectorForm(accounts.find((item) => item.id === connectorId));
    // eslint-disable-next-line react-hooks/exhaustive-deps -- 仅在进页/切 connector 时同步，避免 load 变更循环
  }, [connectorId]);

  const current = accounts.find((item) => item.id === connectorId);

  async function persistLakalaEnv(env: LakalaGatewayEnv) {
    setLakalaEnv(env);
    writeLakalaCredEnvPreference(env);
    if (!connectorId) return;
    try {
      const response = await fetch(apiPath(`/api/connectors/${connectorId}`), {
        method: 'PATCH',
        credentials: 'include',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ preferredGatewayEnv: env }),
      });
      const json = (await response.json()) as {
        success?: boolean;
        message?: string;
        data?: ConnectorAccountPublic;
      };
      if (!response.ok || !json.success) {
        throw new Error(json.message || '保存出站环境失败');
      }
      if (json.data) {
        setAccounts((prev) =>
          prev.map((row) => (row.id === json.data!.id ? json.data! : row))
        );
      }
      toast.success(
        env === 'prod'
          ? '已设为生产：对话默认走出站生产（话术含「测试」时仍可走测试）'
          : '已设为测试：对话默认走出站测试（话术含「生产」时仍可走生产）'
      );
    } catch (error) {
      toast.error(error instanceof Error ? error.message : '保存出站环境失败');
    }
  }

  async function enable() {
    if (!connectorId) return;
    setEnabling(true);
    try {
      const response = await fetch(apiPath(`/api/connectors/${connectorId}/enable`), {
        method: 'POST',
        credentials: 'include',
      });
      const json = (await response.json()) as { success?: boolean; message?: string };
      if (!response.ok || !json.success) throw new Error(json.message || '开通失败');
      toast.success('已开通');
      await load();
    } catch (error) {
      toast.error(error instanceof Error ? error.message : '开通失败');
    } finally {
      setEnabling(false);
    }
  }

  async function disable() {
    if (!connectorId) return;
    setEnabling(true);
    try {
      const response = await fetch(apiPath(`/api/connectors/${connectorId}/enable`), {
        method: 'DELETE',
        credentials: 'include',
      });
      const json = (await response.json()) as { success?: boolean; message?: string };
      if (!response.ok || !json.success) throw new Error(json.message || '取消失败');
      toast.success('已取消开通');
      await load();
    } catch (error) {
      toast.error(error instanceof Error ? error.message : '取消失败');
    } finally {
      setEnabling(false);
    }
  }

  async function saveFields() {
    if (!connectorId || !current) return;
    setSaving(true);
    try {
      const response = await fetch(apiPath(`/api/connectors/${connectorId}`), {
        method: 'PUT',
        credentials: 'include',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(form),
      });
      const json = (await response.json()) as { success?: boolean; message?: string };
      if (!response.ok || !json.success) throw new Error(json.message || '保存失败');
      setForm((prev) => {
        const next = { ...prev };
        for (const field of current.authFields) {
          if (field.secret) next[field.key] = '';
        }
        return next;
      });
      setSecretEditing({});
      toast.success('已保存');
      await load();
    } catch (error) {
      toast.error(error instanceof Error ? error.message : '保存失败');
    } finally {
      setSaving(false);
    }
  }

  async function clearAccount() {
    if (!connectorId || current?.adapter === 'lakala_credentials') return;
    setSaving(true);
    try {
      const response = await fetch(apiPath(`/api/connectors/${connectorId}`), {
        method: 'DELETE',
        credentials: 'include',
      });
      const json = (await response.json()) as { success?: boolean; message?: string };
      if (!response.ok || !json.success) throw new Error(json.message || '清除失败');
      setForm(emptyForm(current?.authFields || []));
      setSecretEditing({});
      toast.success('已清除账号');
      await load();
    } catch (error) {
      toast.error(error instanceof Error ? error.message : '清除失败');
    } finally {
      setSaving(false);
    }
  }

  async function probe() {
    if (!connectorId || current?.adapter === 'lakala_credentials') {
      await load();
      return;
    }
    setProbing(true);
    try {
      const response = await fetch(apiPath(`/api/connectors/${connectorId}/probe`), {
        method: 'POST',
        credentials: 'include',
      });
      const json = (await response.json()) as { message?: string; success?: boolean };
      if (json.success) toast.success(json.message || '已连通');
      else toast.error(json.message || '探测失败');
      await load();
    } catch (error) {
      toast.error(error instanceof Error ? error.message : '探测失败');
    } finally {
      setProbing(false);
    }
  }

  if (loading && accounts.length === 0) {
    return (
      <div className="flex h-40 items-center justify-center text-muted-foreground">
        <Loader2 className="mr-2 h-4 w-4 animate-spin" />
        加载连接器…
      </div>
    );
  }

  if (!connectorId) {
    return (
      <div className="mx-auto flex max-w-5xl flex-col gap-4">
        <div>
          <h1 className="text-lg font-semibold">连接器</h1>
          <p className="mt-1 text-sm text-muted-foreground">
            开通后填写该连接器要求的密钥。目录由运营上架，任务里由技能按已开通账号调用。
          </p>
        </div>
        {accounts.length === 0 ? (
          <p className="rounded-lg border border-dashed px-4 py-10 text-center text-sm text-muted-foreground">
            暂无已上架的连接器。请联系运营在「运营 → 连接器」发布。
          </p>
        ) : (
          <>
            <div
              className="flex flex-wrap items-center gap-x-4 gap-y-2 text-sm"
              role="tablist"
              aria-label="连接器分类"
            >
              <button
                type="button"
                role="tab"
                aria-selected={categoryTab === ALL_TAB}
                onClick={() => setCategoryTab(ALL_TAB)}
                className={cn(
                  'transition-colors',
                  categoryTab === ALL_TAB
                    ? 'font-medium text-foreground underline underline-offset-4'
                    : 'text-muted-foreground hover:text-foreground'
                )}
              >
                全部 {accounts.length}
              </button>
              {categoryTabs.map((tab) => {
                const active = categoryTab === tab.label;
                return (
                  <button
                    key={tab.label}
                    type="button"
                    role="tab"
                    aria-selected={active}
                    onClick={() => setCategoryTab(tab.label)}
                    className={cn(
                      'transition-colors',
                      active
                        ? 'font-medium text-foreground underline underline-offset-4'
                        : 'text-muted-foreground hover:text-foreground'
                    )}
                  >
                    {tab.label} {tab.count}
                  </button>
                );
              })}
            </div>
            {visibleAccounts.length === 0 ? (
              <p className="rounded-lg border border-dashed px-4 py-10 text-center text-sm text-muted-foreground">
                该分类下暂无连接器。
              </p>
            ) : (
              <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-3">
                {visibleAccounts.map((item) => {
                  const count = item.capabilities.length || 0;
                  return (
                    <button
                      key={item.id}
                      type="button"
                      onClick={() => onSelect(item.id)}
                      className={cn(
                        'flex h-full flex-col rounded-xl border border-border bg-card p-4 text-left shadow-sm transition-colors',
                        'hover:border-primary/40 hover:bg-muted/40'
                      )}
                    >
                      <div className="flex min-w-0 items-start gap-3">
                        <ConnectorLogo logoUrl={item.logoUrl} name={item.name} size="md" />
                        <div className="min-w-0 flex-1">
                          <div className="flex items-start justify-between gap-2">
                            <span className="min-w-0 text-base font-semibold leading-snug">
                              {item.name}
                            </span>
                            <ConnectorStatusBadge
                              account={item}
                              className="shrink-0"
                            />
                          </div>
                          <span className="mt-1 block text-xs text-muted-foreground">
                            {[
                              item.provider?.trim() || null,
                              item.transport,
                              kindLabel(item.kind),
                              item.category || null,
                            ]
                              .filter(Boolean)
                              .join(' · ')}
                          </span>
                          <p className="mt-2 line-clamp-2 text-[11px] leading-snug text-muted-foreground">
                            {item.summary}
                          </p>
                          <p className="mt-3 text-xs text-muted-foreground">
                            {count > 0 ? `${count} 个能力` : '尚未拉取能力'}
                          </p>
                        </div>
                      </div>
                    </button>
                  );
                })}
              </div>
            )}
          </>
        )}
      </div>
    );
  }

  return (
    <div className="mx-auto flex max-w-3xl flex-col gap-4">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <Button type="button" variant="ghost" className="-ml-3 mb-1 h-8 px-3" onClick={onBack}>
            <ArrowLeft className="mr-1 h-4 w-4" />
            全部连接器
          </Button>
          <div className="flex items-start gap-3">
            <ConnectorLogo
              logoUrl={current?.logoUrl}
              name={current?.name || connectorId}
              size="lg"
            />
            <div className="min-w-0">
              <h1 className="text-lg font-semibold">{current?.name || connectorId}</h1>
              {(current?.provider?.trim() || current?.category) && (
                <p className="mt-1 text-xs text-muted-foreground">
                  {[current?.provider?.trim() || null, current?.category || null]
                    .filter(Boolean)
                    .join(' · ')}
                </p>
              )}
              <p className="mt-1 text-sm text-muted-foreground">{current?.summary}</p>
            </div>
          </div>
        </div>
        <ConnectorStatusBadge account={current} />
      </div>

      {current?.probeMessage ? (
        <p className="text-sm text-muted-foreground">{current.probeMessage}</p>
      ) : null}

      {!current?.enabled ? (
        <Card>
          <CardHeader>
            <CardTitle className="text-base">开通连接器</CardTitle>
            <CardDescription>
              开通后才能保存密钥并供任务调用。端点由运营配置，你只需要完成本连接器要求的鉴权。
            </CardDescription>
          </CardHeader>
          <CardContent className="flex flex-wrap items-center gap-3">
            <Button type="button" disabled={enabling} onClick={() => void enable()}>
              {enabling ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : null}
              开通
            </Button>
            {current?.keyApplyUrl ? (
              <a
                href={current.keyApplyUrl}
                target="_blank"
                rel="noreferrer"
                className="inline-flex items-center gap-1.5 text-sm text-primary underline-offset-4 hover:underline"
              >
                先去官方申请 Key
                <ExternalLink className="h-3.5 w-3.5" />
              </a>
            ) : null}
          </CardContent>
        </Card>
      ) : null}

      {current?.enabled && current.adapter === 'lakala_credentials' ? (
        <div className="space-y-3 rounded-xl border border-border bg-card p-4 sm:p-5">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="min-w-0">
              <h2 className="text-base font-semibold">凭证</h2>
              <p className="mt-0.5 text-xs text-muted-foreground">
                按环境维护；对话出站可被话术意图覆盖
              </p>
            </div>
            <LakalaGatewayEnvSwitch
              value={lakalaEnv}
              onChange={(env) => void persistLakalaEnv(env)}
            />
          </div>
          <CredentialsWorkspace
            embedded
            hideEnvSwitch
            gatewayEnv={lakalaEnv}
            onGatewayEnvChange={(env) => void persistLakalaEnv(env)}
          />
        </div>
      ) : null}

      {current?.enabled && current.adapter !== 'lakala_credentials' ? (
        <Card>
          <CardHeader>
            <CardTitle className="text-base">鉴权配置</CardTitle>
            <CardDescription>
              只填写本连接器要求的字段（Bearer Token 或厂商自定义 Header）。密钥保存在服务端，不会出现在任务对话里。
            </CardDescription>
          </CardHeader>
          <CardContent className="space-y-3">
            {current.keyApplyUrl ? (
              <a
                href={current.keyApplyUrl}
                target="_blank"
                rel="noreferrer"
                className="inline-flex items-center gap-1.5 text-sm text-primary underline-offset-4 hover:underline"
              >
                前往官方获取 API Key
                <ExternalLink className="h-3.5 w-3.5" />
              </a>
            ) : null}
            {current.authFields.map((field) => {
              const savedSecret =
                Boolean(field.secret) && Boolean(current.secretFlags[field.key]);
              const editingSecret = Boolean(secretEditing[field.key]);
              const showSecretMask =
                savedSecret && !editingSecret && !(form[field.key] || '').trim();
              const secretHint = savedSecret
                ? editingSecret
                  ? '输入新密钥后保存；若留空保存则保持原密钥不变'
                  : '已保存。点击输入框可更换'
                : null;
              const beginSecretEdit = () => {
                if (!savedSecret || editingSecret) return;
                setSecretEditing((prev) => ({ ...prev, [field.key]: true }));
              };
              const endSecretEditIfEmpty = () => {
                if (!savedSecret) return;
                if ((form[field.key] || '').trim()) return;
                setSecretEditing((prev) => ({ ...prev, [field.key]: false }));
              };
              const onSecretChange = (value: string) => {
                let next = value;
                if (showSecretMask || /^•+$/.test(next)) {
                  next = next.replaceAll('•', '');
                }
                setSecretEditing((prev) => ({ ...prev, [field.key]: true }));
                setForm((prev) => ({ ...prev, [field.key]: next }));
              };

              return (
              <div key={field.key} className="space-y-1.5">
                <Label htmlFor={`conn-${field.key}`}>
                  {field.label}
                  {field.inject === 'header' && field.headerName ? (
                    <span className="ml-2 font-mono text-[10px] font-normal text-muted-foreground">
                      Header: {field.headerName}
                    </span>
                  ) : field.inject === 'bearer' ||
                    (!field.inject &&
                      (field.secret || field.key === 'api_key')) ? (
                    <span className="ml-2 text-[10px] font-normal text-muted-foreground">
                      Bearer
                    </span>
                  ) : null}
                </Label>
                {field.input === 'textarea' ? (
                  <Textarea
                    id={`conn-${field.key}`}
                    rows={5}
                    value={showSecretMask ? SECRET_MASK : form[field.key] || ''}
                    placeholder={
                      savedSecret ? undefined : field.placeholder || field.label
                    }
                    onFocus={field.secret ? beginSecretEdit : undefined}
                    onBlur={field.secret ? endSecretEditIfEmpty : undefined}
                    onChange={(event) =>
                      field.secret
                        ? onSecretChange(event.target.value)
                        : setForm((prev) => ({
                            ...prev,
                            [field.key]: event.target.value,
                          }))
                    }
                  />
                ) : field.input === 'select' ? (
                  <Select
                    value={form[field.key] || field.options?.[0] || ''}
                    onValueChange={(value) =>
                      setForm((prev) => ({ ...prev, [field.key]: value }))
                    }
                  >
                    <SelectTrigger id={`conn-${field.key}`}>
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      {(field.options || []).map((option) => (
                        <SelectItem key={option} value={option}>
                          {option}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                ) : (
                  <Input
                    id={`conn-${field.key}`}
                    type={
                      field.secret || field.input === 'password'
                        ? showSecretMask
                          ? 'text'
                          : 'password'
                        : 'text'
                    }
                    autoComplete="off"
                    spellCheck={false}
                    value={showSecretMask ? SECRET_MASK : form[field.key] || ''}
                    placeholder={
                      savedSecret ? undefined : field.placeholder || field.label
                    }
                    className={showSecretMask ? 'tracking-widest text-muted-foreground' : undefined}
                    onFocus={beginSecretEdit}
                    onBlur={endSecretEditIfEmpty}
                    onChange={(event) =>
                      field.secret
                        ? onSecretChange(event.target.value)
                        : setForm((prev) => ({
                            ...prev,
                            [field.key]: event.target.value,
                          }))
                    }
                  />
                )}
                {secretHint ? (
                  <p className="text-xs text-muted-foreground">{secretHint}</p>
                ) : null}
              </div>
              );
            })}
            <div className="flex flex-wrap gap-2">
              <Button type="button" disabled={saving} onClick={() => void saveFields()}>
                {saving ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : null}
                保存
              </Button>
              <Button
                type="button"
                variant="outline"
                disabled={probing || !current.configured}
                onClick={() => void probe()}
              >
                {probing ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : null}
                {current.adapter === 'stdio_mcp' ? '拉起本机 MCP' : '测试连通并拉取工具'}
              </Button>
              <Button
                type="button"
                variant="ghost"
                disabled={saving || !current.configured}
                onClick={() => void clearAccount()}
              >
                清除密钥
              </Button>
            </div>
          </CardContent>
        </Card>
      ) : null}

      {current?.enabled ? (
        <div className="flex flex-wrap gap-2">
          <Button type="button" variant="outline" disabled={enabling} onClick={() => void disable()}>
            {enabling ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : null}
            取消开通
          </Button>
        </div>
      ) : null}

      {current?.enabled ? (
        <Card>
          <CardHeader>
            <CardTitle className="text-base">能力</CardTitle>
            <CardDescription>
              {current.adapter === 'lakala_credentials'
                ? '具体接口仍由已上架的 api_id 决定，技能编排时引用。'
                : current.adapter === 'stdio_mcp'
                  ? '探测成功后会换成进程实际返回的列表。'
                  : '保存密钥后点测试连通，列表来自对方 tools/list。'}
            </CardDescription>
          </CardHeader>
          <CardContent>
            {(current.capabilities || []).length === 0 ? (
              <p className="text-sm text-muted-foreground">还没有能力列表。</p>
            ) : (
              <ul className="space-y-2">
                {current.capabilities.map((tool) => (
                  <li key={tool.name} className="text-sm">
                    <span className="font-medium">{tool.name}</span>
                    {tool.description ? (
                      <span className="text-muted-foreground"> · {tool.description}</span>
                    ) : null}
                  </li>
                ))}
              </ul>
            )}
          </CardContent>
        </Card>
      ) : null}
    </div>
  );
}
