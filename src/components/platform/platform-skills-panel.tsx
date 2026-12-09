'use client';

import { useCallback, useEffect, useMemo, useState } from 'react';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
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
import {
  ChevronDown,
  Loader2,
  Plus,
  Sparkles,
  Copy,
  Trash2,
  KeyRound,
  Pencil,
  RefreshCw,
} from 'lucide-react';
import { toast } from 'sonner';
import { formatOpenInvocationVia } from '@/lib/open-api/invocation-meta';
import {
  sectionMetaForGroup,
  type AiSectionKey,
} from '@/lib/platform-ai-nav';
import { SkillOpenPlayground } from '@/components/platform/skill-open-playground';
import { SkillMarketPanels } from '@/components/platform/skill-market-panels';
import { PlatformMcpServersPanel } from '@/components/platform/platform-mcp-servers-panel';
import {
  Collapsible,
  CollapsibleContent,
  CollapsibleTrigger,
} from '@/components/ui/collapsible';
import { cn } from '@/lib/utils';
import { apiPath } from '@/lib/app-base-path';

type UserSkillLite = {
  id: string;
  displayName: string;
  description: string;
  category: string;
  provider: string;
  enabled: boolean;
};

type CredentialProfileLite = {
  id: number;
  name: string;
  merchant_asset_name?: string | null;
  developer_asset_name?: string | null;
  gateway_env?: 'test' | 'prod';
  is_default: boolean;
};

type AppKey = {
  id: number;
  key_prefix: string;
  name: string;
  last_used_at: string | null;
  revoked_at: string | null;
  created_at: string;
};

type SkillAppRow = {
  id: number;
  /** 对外 8 位 app_id */
  app_id: string;
  name: string;
  bound_debug_config_id: number | null;
  default_credential_profile_id: number | null;
  status: 'active' | 'disabled';
  created_at: string;
  keys: AppKey[];
};

type InvocationRow = {
  id: number;
  request_id: string;
  app_id: number;
  app_code?: string;
  app_name?: string;
  skill_id: string;
  tool_id: string;
  api_id: string;
  status: string;
  ok: boolean;
  code: string | null;
  message: string | null;
  dry_run: boolean;
  via?: string | null;
  duration_ms: number | null;
  prompt_tokens?: number | null;
  completion_tokens?: number | null;
  total_tokens?: number | null;
  created_at: string;
};

type PlatformSkillsPanelProps = {
  section: AiSectionKey;
  onSectionChange?: (section: AiSectionKey) => void;
  /** 由开放接入壳层提供页头时隐藏自带标题 */
  hideHeader?: boolean;
};

async function copyText(text: string) {
  try {
    await navigator.clipboard.writeText(text);
    toast.success('已复制');
  } catch {
    window.prompt('复制以下内容', text);
  }
}

/**
 * 前台 AI服务 → Skills 各子页内容（二级导航由 PlatformAiSidebar 承担）。
 */
export function PlatformSkillsPanel({
  section,
  onSectionChange,
  hideHeader = false,
}: PlatformSkillsPanelProps) {
  const meta = sectionMetaForGroup('skills', section);

  const [appsLoading, setAppsLoading] = useState(false);
  const [apps, setApps] = useState<SkillAppRow[]>([]);
  const [credentialProfiles, setCredentialProfiles] = useState<CredentialProfileLite[]>([]);
  const [createOpen, setCreateOpen] = useState(false);
  const [createName, setCreateName] = useState('');
  const [createProfileId, setCreateProfileId] = useState<string>('none');
  const [creating, setCreating] = useState(false);
  const [revealedKey, setRevealedKey] = useState<string | null>(null);
  const [editOpen, setEditOpen] = useState(false);
  const [editAppId, setEditAppId] = useState<number | null>(null);
  const [editName, setEditName] = useState('');
  const [editProfileId, setEditProfileId] = useState<string>('none');
  const [savingEdit, setSavingEdit] = useState(false);
  const [createKeyOpen, setCreateKeyOpen] = useState(false);
  const [createKeyAppId, setCreateKeyAppId] = useState<number | null>(null);
  const [createKeyName, setCreateKeyName] = useState('');
  const [creatingKey, setCreatingKey] = useState(false);

  const [logsLoading, setLogsLoading] = useState(false);
  const [logs, setLogs] = useState<InvocationRow[]>([]);
  const [logsTotal, setLogsTotal] = useState(0);
  const [logsPage, setLogsPage] = useState(1);
  const [logsAppFilter, setLogsAppFilter] = useState<string>('all');

  const [keysOpenIds, setKeysOpenIds] = useState<Set<number>>(() => new Set());
  const [authOpen, setAuthOpen] = useState(false);
  const [authApp, setAuthApp] = useState<SkillAppRow | null>(null);
  const [userSkills, setUserSkills] = useState<UserSkillLite[]>([]);
  const [userSkillsLoading, setUserSkillsLoading] = useState(false);
  const [entitledIds, setEntitledIds] = useState<string[]>([]);
  const [entsLoading, setEntsLoading] = useState(false);
  const [entitlingId, setEntitlingId] = useState<string | null>(null);

  const enabledUserSkills = useMemo(
    () => userSkills.filter((s) => s.enabled),
    [userSkills]
  );
  const entitledSet = useMemo(() => new Set(entitledIds), [entitledIds]);
  const authAppId = authApp ? String(authApp.id) : '';

  const loadApps = useCallback(async () => {
    setAppsLoading(true);
    try {
      const [appsRes, profilesRes] = await Promise.all([
        fetch(apiPath('/api/skill-apps'), { credentials: 'include' }),
        fetch(apiPath('/api/credentials/profiles?enabled=1'), { credentials: 'include' }),
      ]);
      const appsData = await appsRes.json();
      const profilesData = await profilesRes.json();
      if (appsData.success) {
        setApps(Array.isArray(appsData.data) ? appsData.data : []);
      } else {
        toast.error(appsData.message || '加载应用失败');
      }
      if (profilesData.success && Array.isArray(profilesData.data)) {
        setCredentialProfiles(
          profilesData.data.map((c: CredentialProfileLite) => ({
            id: c.id,
            name: c.name,
            merchant_asset_name: c.merchant_asset_name,
            developer_asset_name: c.developer_asset_name,
            gateway_env: c.gateway_env === 'prod' ? 'prod' : 'test',
            is_default: c.is_default,
          }))
        );
      }
    } catch {
      toast.error('加载应用失败');
    } finally {
      setAppsLoading(false);
    }
  }, []);

  const loadUserSkills = useCallback(async () => {
    setUserSkillsLoading(true);
    try {
      const res = await fetch(apiPath('/api/skills/user-accounts'), {
        credentials: 'include',
      });
      const data = await res.json();
      if (!data.success || !Array.isArray(data.data)) {
        setUserSkills([]);
        return;
      }
      setUserSkills(
        data.data.map(
          (row: {
            id: string;
            displayName?: string;
            description?: string;
            category?: string;
            provider?: string;
            enabled?: boolean;
          }) => ({
            id: String(row.id),
            displayName: String(row.displayName || row.id),
            description: String(row.description || ''),
            category: String(row.category || ''),
            provider: String(row.provider || ''),
            enabled: Boolean(row.enabled),
          })
        )
      );
    } catch {
      setUserSkills([]);
    } finally {
      setUserSkillsLoading(false);
    }
  }, []);

  const loadEntitlements = useCallback(async (selectedAppId: string) => {
    if (!selectedAppId) {
      setEntitledIds([]);
      return;
    }
    setEntsLoading(true);
    try {
      const res = await fetch(
        apiPath(
          `/api/skill-entitlements?appId=${encodeURIComponent(selectedAppId)}`
        ),
        { credentials: 'include' }
      );
      const data = await res.json();
      if (!data.success || !Array.isArray(data.data)) {
        setEntitledIds([]);
        return;
      }
      setEntitledIds(
        data.data
          .filter((e: { status?: string }) => e.status !== 'disabled')
          .map((e: { skill_id: string }) => String(e.skill_id))
      );
    } catch {
      setEntitledIds([]);
    } finally {
      setEntsLoading(false);
    }
  }, []);

  const openAuthSkills = (app: SkillAppRow) => {
    setAuthApp(app);
    setAuthOpen(true);
    void loadUserSkills();
    void loadEntitlements(String(app.id));
  };

  const authorizeSkill = async (skillId: string) => {
    if (!authAppId) {
      toast.error('请先选择应用');
      return;
    }
    setEntitlingId(skillId);
    try {
      const res = await fetch(apiPath('/api/skill-entitlements'), {
        method: 'POST',
        credentials: 'include',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          app_id: Number(authAppId),
          skill_id: skillId,
        }),
      });
      const data = await res.json();
      if (!data.success) {
        toast.error(data.message || '授权失败');
        return;
      }
      toast.success('已授权给应用');
      await loadEntitlements(authAppId);
    } catch {
      toast.error('授权失败');
    } finally {
      setEntitlingId(null);
    }
  };

  const revokeSkill = async (skillId: string) => {
    if (!authAppId) return;
    if (!confirm('确认取消该应用对此 Skill 的调用权限？')) return;
    setEntitlingId(skillId);
    try {
      const res = await fetch(
        apiPath(
          `/api/skill-entitlements?appId=${encodeURIComponent(authAppId)}&skillId=${encodeURIComponent(skillId)}`
        ),
        { method: 'DELETE', credentials: 'include' }
      );
      const data = await res.json();
      if (!data.success) {
        toast.error(data.message || '取消失败');
        return;
      }
      toast.success('已取消授权');
      await loadEntitlements(authAppId);
    } catch {
      toast.error('取消失败');
    } finally {
      setEntitlingId(null);
    }
  };

  const loadLogs = useCallback(async () => {
    setLogsLoading(true);
    try {
      const params = new URLSearchParams({
        page: String(logsPage),
        pageSize: '20',
      });
      if (logsAppFilter !== 'all') params.set('appId', logsAppFilter);
      const res = await fetch(apiPath(`/api/skill-apps/invocations?${params}`), {
        credentials: 'include',
      });
      const data = await res.json();
      if (!data.success) {
        toast.error(data.message || '加载请求日志失败');
        setLogs([]);
        return;
      }
      setLogs(data.data?.items || []);
      setLogsTotal(Number(data.data?.total) || 0);
    } catch {
      toast.error('加载请求日志失败');
    } finally {
      setLogsLoading(false);
    }
  }, [logsPage, logsAppFilter]);

  useEffect(() => {
    if (section === 'apps') void loadApps();
  }, [section, loadApps]);

  useEffect(() => {
    if (section === 'logs') {
      void loadApps();
      void loadLogs();
    }
  }, [section, loadApps, loadLogs]);

  const handleCreateApp = async () => {
    if (!createName.trim()) {
      toast.error('请填写应用名称');
      return;
    }
    setCreating(true);
    try {
      const res = await fetch(apiPath('/api/skill-apps'), {
        method: 'POST',
        credentials: 'include',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          name: createName.trim(),
          default_credential_profile_id:
            createProfileId === 'none' ? null : Number(createProfileId),
          create_key: true,
        }),
      });
      const data = await res.json();
      if (!data.success) {
        toast.error(data.message || '创建失败');
        return;
      }
      toast.success('应用已创建');
      setCreateOpen(false);
      setCreateName('');
      setCreateProfileId('none');
      if (data.data?.api_key) setRevealedKey(data.data.api_key);
      await loadApps();
    } catch {
      toast.error('创建失败');
    } finally {
      setCreating(false);
    }
  };

  const openCreateKey = (appId: number) => {
    setCreateKeyAppId(appId);
    setCreateKeyName('');
    setCreateKeyOpen(true);
  };

  const handleCreateKey = async () => {
    if (createKeyAppId == null) return;
    const name = createKeyName.trim();
    if (!name) {
      toast.error('请填写 Key 名称/备注');
      return;
    }
    setCreatingKey(true);
    try {
      const res = await fetch(apiPath(`/api/skill-apps/${createKeyAppId}/keys`), {
        method: 'POST',
        credentials: 'include',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ name }),
      });
      const data = await res.json();
      if (!data.success) {
        toast.error(data.message || '创建 Key 失败');
        return;
      }
      const appIdForKeys = createKeyAppId;
      setCreateKeyOpen(false);
      setCreateKeyAppId(null);
      setCreateKeyName('');
      if (data.data?.api_key) setRevealedKey(data.data.api_key);
      if (appIdForKeys != null) {
        setKeysOpenIds((prev) => new Set(prev).add(appIdForKeys));
      }
      await loadApps();
    } catch {
      toast.error('创建 Key 失败');
    } finally {
      setCreatingKey(false);
    }
  };

  const revokeKey = async (appId: number, keyId: number) => {
    if (!confirm('确认撤销该 API Key？撤销后不可恢复。')) return;
    try {
      const res = await fetch(apiPath(`/api/skill-apps/${appId}/keys?keyId=${keyId}`), {
        method: 'DELETE',
        credentials: 'include',
      });
      const data = await res.json();
      if (!data.success) {
        toast.error(data.message || '撤销失败');
        return;
      }
      toast.success('已撤销');
      await loadApps();
    } catch {
      toast.error('撤销失败');
    }
  };

  const disableApp = async (appId: number) => {
    if (!confirm('确认停用该应用？停用后 API Key 将无法调用。')) return;
    try {
      const res = await fetch(apiPath(`/api/skill-apps/${appId}`), {
        method: 'DELETE',
        credentials: 'include',
      });
      const data = await res.json();
      if (!data.success) {
        toast.error(data.message || '停用失败');
        return;
      }
      toast.success('已停用');
      await loadApps();
    } catch {
      toast.error('停用失败');
    }
  };

  const openEditApp = (app: SkillAppRow) => {
    setEditAppId(app.id);
    setEditName(app.name);
    setEditProfileId(
      app.default_credential_profile_id != null
        ? String(app.default_credential_profile_id)
        : 'none'
    );
    setEditOpen(true);
  };

  const handleSaveApp = async () => {
    if (editAppId == null) return;
    if (!editName.trim()) {
      toast.error('请填写应用名称');
      return;
    }
    setSavingEdit(true);
    try {
      const res = await fetch(apiPath(`/api/skill-apps/${editAppId}`), {
        method: 'PATCH',
        credentials: 'include',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          name: editName.trim(),
          default_credential_profile_id:
            editProfileId === 'none' ? null : Number(editProfileId),
        }),
      });
      const data = await res.json();
      if (!data.success) {
        toast.error(data.message || '保存失败');
        return;
      }
      toast.success('应用已更新');
      setEditOpen(false);
      setEditAppId(null);
      await loadApps();
    } catch {
      toast.error('保存失败');
    } finally {
      setSavingEdit(false);
    }
  };

  return (
    <div
      className={
        hideHeader
          ? 'w-full min-w-0 space-y-6'
          : 'mx-auto w-full min-w-0 max-w-6xl space-y-6'
      }
    >
      {!hideHeader ? (
        <div className="space-y-1">
          <h1 className="flex items-center gap-2 text-xl font-semibold tracking-tight">
            <Sparkles className="h-5 w-5 text-primary" />
            {meta.label}
          </h1>
          <p className="text-sm text-muted-foreground">{meta.description}</p>
        </div>
      ) : null}

      {section === 'catalog' ? (
        <SkillMarketPanels
          onGotoApps={() => onSectionChange?.('apps')}
          onGotoPlayground={() => onSectionChange?.('docs')}
        />
      ) : null}

      {section === 'docs' ? (
        <SkillOpenPlayground
          onGotoApps={() => onSectionChange?.('apps')}
          onGotoMcp={() => onSectionChange?.('mcp')}
        />
      ) : null}

      {section === 'mcp' ? (
        <PlatformMcpServersPanel
          kind="skill"
          onGotoKeys={() => onSectionChange?.('apps')}
        />
      ) : null}

      {section === 'apps' ? (
        <Card>
          <CardHeader className="flex flex-row items-start justify-between gap-3 space-y-0">
            <div>
              <CardTitle className="text-base">APP & Keys</CardTitle>
              <CardDescription>
                创建应用与密钥（HTTP / MCP 共用 oxsk_），并可绑定体验参数；在应用卡片上授权
                Skill 供 Playground / MCP 调用。
              </CardDescription>
            </div>
            <Button type="button" size="sm" onClick={() => setCreateOpen(true)}>
              <Plus className="mr-1 h-4 w-4" />
              创建应用
            </Button>
          </CardHeader>
          <CardContent>
            {appsLoading ? (
              <div className="flex items-center justify-center gap-2 py-10 text-sm text-muted-foreground">
                <Loader2 className="h-4 w-4 animate-spin" />
                加载中…
              </div>
            ) : apps.length === 0 ? (
              <div className="rounded-lg border border-dashed px-4 py-10 text-center text-sm text-muted-foreground">
                还没有应用。创建一个后即可获得密钥，用于 HTTP 或 MCP 调用已上架 Skill。
              </div>
            ) : (
              <ul className="space-y-3">
                {apps.map((app) => {
                  const keys = app.keys || [];
                  const activeKeyCount = keys.filter((k) => !k.revoked_at).length;
                  const keysOpen = keysOpenIds.has(app.id);
                  return (
                    <li
                      key={app.id}
                      className="rounded-lg border px-4 py-3"
                    >
                      <div className="flex flex-wrap items-start justify-between gap-2">
                        <div className="min-w-0 space-y-1">
                          <div className="flex flex-wrap items-center gap-2">
                            <p className="text-sm font-medium">{app.name}</p>
                            <Badge
                              variant="secondary"
                              className={
                                app.status === 'active'
                                  ? 'bg-emerald-500/15 text-emerald-700'
                                  : undefined
                              }
                            >
                              {app.status === 'active' ? '启用' : '停用'}
                            </Badge>
                          </div>
                          <p className="font-mono text-[10px] text-muted-foreground">
                            app_id={app.app_id || app.id}
                            {app.default_credential_profile_id
                              ? ` · 凭证 #${app.default_credential_profile_id}`
                              : ' · 未绑定凭证'}
                            {` · Key ${activeKeyCount}/${keys.length}`}
                          </p>
                        </div>
                        <div className="flex flex-wrap items-center gap-1">
                          <Button
                            type="button"
                            size="sm"
                            variant="outline"
                            disabled={app.status !== 'active'}
                            onClick={() => openAuthSkills(app)}
                          >
                            <Sparkles className="mr-1 h-3.5 w-3.5" />
                            授权 Skill
                          </Button>
                          <Button
                            type="button"
                            size="sm"
                            variant="outline"
                            onClick={() => openEditApp(app)}
                          >
                            <Pencil className="mr-1 h-3.5 w-3.5" />
                            编辑
                          </Button>
                          {app.status === 'active' ? (
                            <Button
                              type="button"
                              size="sm"
                              variant="ghost"
                              className="text-destructive"
                              onClick={() => void disableApp(app.id)}
                            >
                              <Trash2 className="h-3.5 w-3.5" />
                            </Button>
                          ) : null}
                        </div>
                      </div>

                      <Collapsible
                        open={keysOpen}
                        onOpenChange={(open) => {
                          setKeysOpenIds((prev) => {
                            const next = new Set(prev);
                            if (open) next.add(app.id);
                            else next.delete(app.id);
                            return next;
                          });
                        }}
                        className="mt-2 border-t border-border/60 pt-2"
                      >
                        <div className="flex items-center justify-between gap-2">
                          <CollapsibleTrigger asChild>
                            <button
                              type="button"
                              className="inline-flex min-w-0 items-center gap-1.5 rounded-md px-1 py-1 text-xs text-muted-foreground transition-colors hover:bg-muted/60 hover:text-foreground"
                            >
                              <ChevronDown
                                className={cn(
                                  'h-3.5 w-3.5 shrink-0 transition-transform',
                                  keysOpen && 'rotate-180'
                                )}
                              />
                              <KeyRound className="h-3.5 w-3.5 shrink-0" />
                              <span>
                                API Keys
                                {keys.length
                                  ? ` · ${activeKeyCount} 有效`
                                  : ' · 未创建'}
                              </span>
                            </button>
                          </CollapsibleTrigger>
                          <Button
                            type="button"
                            size="sm"
                            variant="ghost"
                            className="h-7 px-2 text-xs"
                            disabled={app.status !== 'active'}
                            onClick={() => openCreateKey(app.id)}
                          >
                            <Plus className="mr-1 h-3.5 w-3.5" />
                            新建
                          </Button>
                        </div>
                        <CollapsibleContent className="space-y-1.5 pt-2">
                          {keys.length === 0 ? (
                            <p className="rounded-md border border-dashed px-3 py-3 text-xs text-muted-foreground">
                              暂无 API Key。可点右上角「新建」生成 oxsk_。
                            </p>
                          ) : (
                            keys.map((k) => (
                              <div
                                key={k.id}
                                className="flex flex-wrap items-center justify-between gap-2 rounded-md bg-muted/40 px-2 py-1.5 text-xs"
                              >
                                <div className="min-w-0 space-y-0.5">
                                  <div className="flex flex-wrap items-center gap-1.5">
                                    <span className="font-medium text-foreground">
                                      {k.name || '默认'}
                                    </span>
                                    {k.revoked_at ? (
                                      <Badge
                                        variant="outline"
                                        className="text-[10px]"
                                      >
                                        已撤销
                                      </Badge>
                                    ) : null}
                                  </div>
                                  <span className="font-mono text-muted-foreground">
                                    {k.key_prefix}…
                                  </span>
                                </div>
                                <span className="text-muted-foreground">
                                  {k.last_used_at
                                    ? `最近使用 ${k.last_used_at}`
                                    : `创建于 ${k.created_at}`}
                                </span>
                                {!k.revoked_at ? (
                                  <Button
                                    type="button"
                                    size="sm"
                                    variant="ghost"
                                    className="h-7 text-destructive"
                                    onClick={() => void revokeKey(app.id, k.id)}
                                  >
                                    撤销
                                  </Button>
                                ) : null}
                              </div>
                            ))
                          )}
                        </CollapsibleContent>
                      </Collapsible>
                    </li>
                  );
                })}
              </ul>
            )}
          </CardContent>
        </Card>
      ) : null}

      {section === 'logs' ? (
        <Card className="min-w-0 overflow-hidden">
          <CardHeader className="flex flex-row flex-wrap items-start justify-between gap-3 space-y-0">
            <div className="min-w-0">
              <CardTitle className="text-base">请求日志</CardTitle>
              <CardDescription>按应用查看对客 Skill Invoke / Confirm 历史</CardDescription>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <Select
                value={logsAppFilter}
                onValueChange={(v) => {
                  setLogsAppFilter(v);
                  setLogsPage(1);
                }}
              >
                <SelectTrigger className="h-8 w-[12rem] text-xs">
                  <SelectValue placeholder="全部应用" />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="all">全部应用</SelectItem>
                  {apps.map((a) => (
                    <SelectItem key={a.id} value={String(a.id)}>
                      {a.name}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
              <Button
                type="button"
                size="sm"
                variant="outline"
                className="h-8"
                disabled={logsLoading}
                onClick={() => void loadLogs()}
              >
                <RefreshCw
                  className={`mr-1 h-3.5 w-3.5 ${logsLoading ? 'animate-spin' : ''}`}
                />
                刷新
              </Button>
            </div>
          </CardHeader>
          <CardContent>
            {logsLoading ? (
              <div className="flex items-center justify-center gap-2 py-10 text-sm text-muted-foreground">
                <Loader2 className="h-4 w-4 animate-spin" />
                加载中…
              </div>
            ) : logs.length === 0 ? (
              <div className="rounded-lg border border-dashed px-4 py-10 text-center text-sm text-muted-foreground">
                暂无请求日志。用 API Key 调用 Invoke 后将显示于此。
              </div>
            ) : (
              <div className="min-w-0 space-y-3">
                <div className="min-w-0 overflow-hidden rounded-md border">
                  <Table className="w-full table-fixed">
                    <TableHeader>
                      <TableRow>
                        <TableHead className="w-[9rem]">时间</TableHead>
                        <TableHead className="w-[6.5rem]">应用</TableHead>
                        <TableHead className="w-[3.5rem]">方式</TableHead>
                        <TableHead className="w-[28%]">Skill / 工具</TableHead>
                        <TableHead>状态</TableHead>
                        <TableHead className="w-[4rem]">Tokens</TableHead>
                        <TableHead className="w-[4.5rem]">耗时</TableHead>
                      </TableRow>
                    </TableHeader>
                    <TableBody>
                      {logs.map((row) => {
                        const appName =
                          row.app_name ||
                          apps.find((a) => a.id === row.app_id)?.name ||
                          '应用';
                        const appCode =
                          row.app_code ||
                          apps.find((a) => a.id === row.app_id)?.app_id ||
                          `#${row.app_id}`;
                        const toolLine = [row.tool_id, row.api_id]
                          .filter(Boolean)
                          .join(' · ');
                        return (
                          <TableRow key={row.id}>
                            <TableCell className="truncate text-xs tabular-nums">
                              {row.created_at}
                            </TableCell>
                            <TableCell className="min-w-0 text-xs">
                              <div
                                className="truncate font-medium"
                                title={appName}
                              >
                                {appName}
                              </div>
                              <div
                                className="truncate font-mono text-[10px] text-muted-foreground"
                                title={String(appCode)}
                              >
                                {appCode}
                              </div>
                            </TableCell>
                            <TableCell className="truncate text-xs">
                              {formatOpenInvocationVia(row.via)}
                            </TableCell>
                            <TableCell className="min-w-0 text-xs">
                              <div
                                className="truncate font-mono"
                                title={row.skill_id || undefined}
                              >
                                {row.skill_id || '—'}
                              </div>
                              {toolLine ? (
                                <div
                                  className="truncate text-muted-foreground"
                                  title={toolLine}
                                >
                                  {toolLine}
                                </div>
                              ) : null}
                            </TableCell>
                            <TableCell className="min-w-0">
                              <div className="flex min-w-0 flex-col gap-0.5">
                                <Badge
                                  variant="secondary"
                                  className={
                                    row.ok
                                      ? 'w-fit max-w-full truncate bg-emerald-500/15 text-emerald-700'
                                      : row.status === 'needs_confirm'
                                        ? 'w-fit max-w-full truncate bg-amber-500/15 text-amber-800'
                                        : 'w-fit max-w-full truncate'
                                  }
                                  title={
                                    row.code
                                      ? `${row.status} · ${row.code}`
                                      : row.status
                                  }
                                >
                                  {row.status}
                                  {row.code ? ` · ${row.code}` : ''}
                                </Badge>
                                {row.message ? (
                                  <p
                                    className="truncate text-[10px] text-muted-foreground"
                                    title={row.message}
                                  >
                                    {row.message}
                                  </p>
                                ) : null}
                              </div>
                            </TableCell>
                            <TableCell className="tabular-nums text-xs">
                              {row.total_tokens != null ? (
                                <span
                                  title={`prompt ${row.prompt_tokens ?? '—'} · completion ${row.completion_tokens ?? '—'}`}
                                >
                                  {row.total_tokens}
                                </span>
                              ) : (
                                '—'
                              )}
                            </TableCell>
                            <TableCell className="tabular-nums text-xs">
                              {row.duration_ms != null
                                ? `${row.duration_ms}ms`
                                : '—'}
                            </TableCell>
                          </TableRow>
                        );
                      })}
                    </TableBody>
                  </Table>
                </div>
                <div className="flex items-center justify-between text-xs text-muted-foreground">
                  <span>
                    共 {logsTotal} 条 · 第 {logsPage} 页
                  </span>
                  <div className="flex gap-2">
                    <Button
                      type="button"
                      size="sm"
                      variant="outline"
                      disabled={logsPage <= 1}
                      onClick={() => setLogsPage((p) => Math.max(1, p - 1))}
                    >
                      上一页
                    </Button>
                    <Button
                      type="button"
                      size="sm"
                      variant="outline"
                      disabled={logsPage * 20 >= logsTotal}
                      onClick={() => setLogsPage((p) => p + 1)}
                    >
                      下一页
                    </Button>
                  </div>
                </div>
              </div>
            )}
          </CardContent>
        </Card>
      ) : null}

      <Dialog
        open={createKeyOpen}
        onOpenChange={(o) => {
          setCreateKeyOpen(o);
          if (!o) {
            setCreateKeyAppId(null);
            setCreateKeyName('');
          }
        }}
      >
        <DialogContent>
          <DialogHeader>
            <DialogTitle>新建 API Key</DialogTitle>
          </DialogHeader>
          <div className="space-y-3 py-2">
            <div className="space-y-1.5">
              <Label>名称 / 备注</Label>
              <Input
                value={createKeyName}
                onChange={(e) => setCreateKeyName(e.target.value)}
                placeholder="例如：WorkBuddy、联调环境、生产网关"
                maxLength={64}
                autoFocus
                onKeyDown={(e) => {
                  if (e.key === 'Enter') {
                    e.preventDefault();
                    void handleCreateKey();
                  }
                }}
              />
              <p className="text-[11px] text-muted-foreground">
                用于区分同一应用下多把 Key 的用途；明文 Key 仍仅展示一次。
              </p>
            </div>
          </div>
          <DialogFooter>
            <Button type="button" variant="outline" onClick={() => setCreateKeyOpen(false)}>
              取消
            </Button>
            <Button
              type="button"
              disabled={creatingKey}
              onClick={() => void handleCreateKey()}
            >
              {creatingKey ? <Loader2 className="h-4 w-4 animate-spin" /> : '创建'}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <Dialog
        open={authOpen}
        onOpenChange={(o) => {
          setAuthOpen(o);
          if (!o) {
            setAuthApp(null);
            setEntitledIds([]);
            setEntitlingId(null);
          }
        }}
      >
        <DialogContent className="flex max-h-[min(90vh,640px)] flex-col gap-0 overflow-hidden p-0 sm:max-w-lg">
          <DialogHeader className="shrink-0 border-b px-6 py-4">
            <DialogTitle>
              授权 Skill
              {authApp ? ` · ${authApp.name}` : ''}
            </DialogTitle>
          </DialogHeader>
          <div className="min-h-0 flex-1 space-y-3 overflow-y-auto px-6 py-4">
            <p className="text-xs text-muted-foreground">
              仅展示本账号已在「工具 → 技能」开通的 Skill。授权后可供 Playground / MCP /
              HTTP 调用。
            </p>
            {userSkillsLoading || entsLoading ? (
              <div className="flex items-center justify-center gap-2 py-10 text-sm text-muted-foreground">
                <Loader2 className="h-4 w-4 animate-spin" />
                加载中…
              </div>
            ) : enabledUserSkills.length === 0 ? (
              <div className="rounded-lg border border-dashed px-4 py-8 text-center text-sm text-muted-foreground">
                尚未开通任何已上架 Skill。请先到「工具 → 技能」开通。
              </div>
            ) : (
              <ul className="space-y-2">
                {enabledUserSkills.map((item) => {
                  const entitled = entitledSet.has(item.id);
                  return (
                    <li
                      key={item.id}
                      className="flex flex-wrap items-center justify-between gap-2 rounded-lg border px-3 py-2.5"
                    >
                      <div className="min-w-0 flex-1 space-y-0.5">
                        <div className="flex flex-wrap items-center gap-1.5">
                          <p className="truncate text-sm font-medium">
                            {item.displayName}
                          </p>
                          {entitled ? (
                            <Badge
                              variant="secondary"
                              className="bg-emerald-500/15 text-[10px] text-emerald-700"
                            >
                              已授权
                            </Badge>
                          ) : null}
                        </div>
                        <p className="font-mono text-[10px] text-muted-foreground truncate">
                          {item.id}
                        </p>
                      </div>
                      {entitled ? (
                        <Button
                          type="button"
                          size="sm"
                          variant="outline"
                          disabled={entitlingId === item.id}
                          onClick={() => void revokeSkill(item.id)}
                        >
                          {entitlingId === item.id ? (
                            <Loader2 className="h-4 w-4 animate-spin" />
                          ) : (
                            '取消'
                          )}
                        </Button>
                      ) : (
                        <Button
                          type="button"
                          size="sm"
                          disabled={entitlingId === item.id}
                          onClick={() => void authorizeSkill(item.id)}
                        >
                          {entitlingId === item.id ? (
                            <Loader2 className="h-4 w-4 animate-spin" />
                          ) : (
                            '授权'
                          )}
                        </Button>
                      )}
                    </li>
                  );
                })}
              </ul>
            )}
          </div>
          <DialogFooter className="shrink-0 border-t px-6 py-3">
            <Button type="button" variant="outline" onClick={() => setAuthOpen(false)}>
              关闭
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <Dialog
        open={editOpen}
        onOpenChange={(o) => {
          setEditOpen(o);
          if (!o) setEditAppId(null);
        }}
      >
        <DialogContent>
          <DialogHeader>
            <DialogTitle>编辑应用</DialogTitle>
          </DialogHeader>
          <div className="space-y-3 py-2">
            <div className="space-y-1.5">
              <Label>应用名称</Label>
              <Input
                value={editName}
                onChange={(e) => setEditName(e.target.value)}
                placeholder="例如：收银联调"
                maxLength={128}
              />
            </div>
            <div className="space-y-1.5">
              <Label>绑定凭证组合</Label>
              <Select value={editProfileId} onValueChange={setEditProfileId}>
                <SelectTrigger>
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="none">不绑定（回退平台体验参数）</SelectItem>
                  {credentialProfiles.map((c) => (
                    <SelectItem key={c.id} value={String(c.id)}>
                      {c.gateway_env === 'prod' ? '[生产] ' : '[测试] '}
                      {c.name}
                      {c.is_default ? '（默认）' : ''}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
              <p className="text-[11px] text-muted-foreground">
                请在「工具 → 连接器 → 拉卡拉开放平台」维护商户信息与开发参数后创建组合。
              </p>
            </div>
          </div>
          <DialogFooter>
            <Button type="button" variant="outline" onClick={() => setEditOpen(false)}>
              取消
            </Button>
            <Button type="button" disabled={savingEdit} onClick={() => void handleSaveApp()}>
              {savingEdit ? <Loader2 className="h-4 w-4 animate-spin" /> : '保存'}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <Dialog open={createOpen} onOpenChange={setCreateOpen}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>创建开放应用</DialogTitle>
          </DialogHeader>
          <div className="space-y-3 py-2">
            <div className="space-y-1.5">
              <Label>应用名称</Label>
              <Input
                value={createName}
                onChange={(e) => setCreateName(e.target.value)}
                placeholder="例如：收银联调"
              />
            </div>
            <div className="space-y-1.5">
              <Label>绑定凭证组合</Label>
              <Select value={createProfileId} onValueChange={setCreateProfileId}>
                <SelectTrigger>
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="none">不绑定（回退平台体验参数）</SelectItem>
                  {credentialProfiles.map((c) => (
                    <SelectItem key={c.id} value={String(c.id)}>
                      {c.gateway_env === 'prod' ? '[生产] ' : '[测试] '}
                      {c.name}
                      {c.is_default ? '（默认）' : ''}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
              <p className="text-[11px] text-muted-foreground">
                对客调用优先使用凭证组合；未绑定时回退平台体验参数（仅试跑场景）。
              </p>
            </div>
          </div>
          <DialogFooter>
            <Button type="button" variant="outline" onClick={() => setCreateOpen(false)}>
              取消
            </Button>
            <Button type="button" disabled={creating} onClick={() => void handleCreateApp()}>
              {creating ? <Loader2 className="h-4 w-4 animate-spin" /> : '创建并生成 Key'}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <Dialog open={Boolean(revealedKey)} onOpenChange={(o) => !o && setRevealedKey(null)}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>请保存 API Key</DialogTitle>
          </DialogHeader>
          <p className="text-sm text-muted-foreground">
            明文仅展示一次，关闭后无法再次查看。请立即复制保存。
          </p>
          <div className="flex items-center gap-2">
            <code className="flex-1 break-all rounded-md bg-muted px-2 py-2 text-xs">
              {revealedKey}
            </code>
            <Button
              type="button"
              size="icon"
              variant="outline"
              onClick={() => revealedKey && void copyText(revealedKey)}
            >
              <Copy className="h-4 w-4" />
            </Button>
          </div>
          <DialogFooter>
            <Button type="button" onClick={() => setRevealedKey(null)}>
              已保存
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
