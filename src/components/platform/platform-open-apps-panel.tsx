'use client';

import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  Bot,
  ChevronDown,
  Copy,
  KeyRound,
  Loader2,
  Pencil,
  Plus,
  Sparkles,
  Trash2,
} from 'lucide-react';
import { toast } from 'sonner';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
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
  Collapsible,
  CollapsibleContent,
  CollapsibleTrigger,
} from '@/components/ui/collapsible';
import { AgentAvatar } from '@/components/chat/agent-avatar';
import { apiPath } from '@/lib/app-base-path';
import { cn } from '@/lib/utils';

type AppKey = {
  id: number;
  key_prefix: string;
  name: string;
  last_used_at: string | null;
  revoked_at: string | null;
  created_at: string;
};

type RuntimeApp = {
  id: number;
  app_id: string;
  name: string;
  status: 'active' | 'disabled';
  default_credential_profile_id?: number | null;
  created_at: string;
};

type OpenBundle = {
  id: number;
  name: string;
  status: 'active' | 'disabled';
  skill_app_id: number;
  agent_app_id: number;
  skill_app: RuntimeApp;
  agent_app: RuntimeApp;
  skill_keys: AppKey[];
  agent_keys: AppKey[];
  created_at: string;
};

type LegacyRow = {
  kind: 'skill' | 'agent';
  app: RuntimeApp;
  keys: AppKey[];
};

type CredentialProfileLite = {
  id: number;
  name: string;
  gateway_env?: 'test' | 'prod';
  is_default: boolean;
};

type UserSkillLite = {
  id: string;
  displayName: string;
  enabled: boolean;
};

type UserExpertLite = {
  id: string;
  name: string;
  avatar_url?: string;
  enabled: boolean;
};

async function copyText(text: string) {
  try {
    await navigator.clipboard.writeText(text);
    toast.success('已复制');
  } catch {
    window.prompt('复制以下内容', text);
  }
}

type Props = {
  onGotoPlayground?: () => void;
};

/**
 * 主流形态：一个开放应用同时覆盖 Skill（oxsk_）与专家（oxak_）。
 */
export function PlatformOpenAppsPanel({ onGotoPlayground }: Props) {
  const [loading, setLoading] = useState(true);
  const [bundles, setBundles] = useState<OpenBundle[]>([]);
  const [legacy, setLegacy] = useState<LegacyRow[]>([]);
  const [profiles, setProfiles] = useState<CredentialProfileLite[]>([]);

  const [createOpen, setCreateOpen] = useState(false);
  const [createName, setCreateName] = useState('');
  const [createProfileId, setCreateProfileId] = useState('none');
  const [creating, setCreating] = useState(false);

  const [editOpen, setEditOpen] = useState(false);
  const [editBundle, setEditBundle] = useState<OpenBundle | null>(null);
  const [editName, setEditName] = useState('');
  const [editProfileId, setEditProfileId] = useState('none');
  const [savingEdit, setSavingEdit] = useState(false);

  const [revealedKeys, setRevealedKeys] = useState<{
    skill?: string | null;
    agent?: string | null;
  } | null>(null);

  const [keysOpenIds, setKeysOpenIds] = useState<Set<number>>(() => new Set());
  const [createKeyOpen, setCreateKeyOpen] = useState(false);
  const [createKeyTarget, setCreateKeyTarget] = useState<{
    kind: 'skill' | 'agent';
    appId: number;
    bundleId: number;
  } | null>(null);
  const [createKeyName, setCreateKeyName] = useState('');
  const [creatingKey, setCreatingKey] = useState(false);

  const [authOpen, setAuthOpen] = useState(false);
  const [authBundle, setAuthBundle] = useState<OpenBundle | null>(null);
  const [authTab, setAuthTab] = useState<'skill' | 'agent'>('skill');
  const [userSkills, setUserSkills] = useState<UserSkillLite[]>([]);
  const [userExperts, setUserExperts] = useState<UserExpertLite[]>([]);
  const [entitledSkills, setEntitledSkills] = useState<string[]>([]);
  const [entitledExperts, setEntitledExperts] = useState<string[]>([]);
  const [authLoading, setAuthLoading] = useState(false);
  const [entitlingId, setEntitlingId] = useState<string | null>(null);

  const enabledSkills = useMemo(
    () => userSkills.filter((s) => s.enabled),
    [userSkills]
  );
  const enabledExperts = useMemo(
    () => userExperts.filter((e) => e.enabled),
    [userExperts]
  );

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const [appsRes, profilesRes] = await Promise.all([
        fetch(apiPath('/api/open-apps'), { credentials: 'include' }),
        fetch(apiPath('/api/credentials/profiles?enabled=1'), {
          credentials: 'include',
        }),
      ]);
      const appsData = await appsRes.json();
      const profilesData = await profilesRes.json();
      if (!appsData.success) {
        toast.error(appsData.message || '加载应用失败');
        setBundles([]);
        setLegacy([]);
      } else {
        setBundles(
          Array.isArray(appsData.data?.bundles) ? appsData.data.bundles : []
        );
        setLegacy(
          Array.isArray(appsData.data?.legacy) ? appsData.data.legacy : []
        );
      }
      if (profilesData.success && Array.isArray(profilesData.data)) {
        setProfiles(
          profilesData.data.map(
            (c: {
              id: number;
              name: string;
              gateway_env?: string;
              is_default: boolean;
            }) => ({
              id: c.id,
              name: c.name,
              gateway_env: c.gateway_env === 'prod' ? 'prod' : 'test',
              is_default: c.is_default,
            })
          )
        );
      }
    } catch {
      toast.error('加载应用失败');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const handleCreate = async () => {
    if (!createName.trim()) {
      toast.error('请填写应用名称');
      return;
    }
    setCreating(true);
    try {
      const res = await fetch(apiPath('/api/open-apps'), {
        method: 'POST',
        credentials: 'include',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          name: createName.trim(),
          default_credential_profile_id:
            createProfileId === 'none' ? null : Number(createProfileId),
          create_keys: true,
        }),
      });
      const data = await res.json();
      if (!data.success) {
        toast.error(data.message || '创建失败');
        return;
      }
      toast.success('开放应用已创建');
      setCreateOpen(false);
      setCreateName('');
      setCreateProfileId('none');
      setRevealedKeys({
        skill: data.data?.skill_api_key || null,
        agent: data.data?.agent_api_key || null,
      });
      await load();
    } catch {
      toast.error('创建失败');
    } finally {
      setCreating(false);
    }
  };

  const openEdit = (bundle: OpenBundle) => {
    setEditBundle(bundle);
    setEditName(bundle.name);
    setEditProfileId(
      bundle.skill_app.default_credential_profile_id != null
        ? String(bundle.skill_app.default_credential_profile_id)
        : 'none'
    );
    setEditOpen(true);
  };

  const handleSave = async () => {
    if (!editBundle) return;
    setSavingEdit(true);
    try {
      const res = await fetch(apiPath(`/api/open-apps/${editBundle.id}`), {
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
      toast.success('已保存');
      setEditOpen(false);
      setEditBundle(null);
      await load();
    } catch {
      toast.error('保存失败');
    } finally {
      setSavingEdit(false);
    }
  };

  const disableBundle = async (id: number) => {
    if (!confirm('确认停用该开放应用？Skill / 专家密钥将同时失效。')) return;
    try {
      const res = await fetch(apiPath(`/api/open-apps/${id}`), {
        method: 'DELETE',
        credentials: 'include',
      });
      const data = await res.json();
      if (!data.success) {
        toast.error(data.message || '停用失败');
        return;
      }
      toast.success('已停用');
      await load();
    } catch {
      toast.error('停用失败');
    }
  };

  const disableLegacy = async (row: LegacyRow) => {
    if (!confirm(`确认停用存量应用「${row.app.name}」？`)) return;
    try {
      const path =
        row.kind === 'skill'
          ? `/api/skill-apps/${row.app.id}`
          : `/api/agent-apps/${row.app.id}`;
      const res = await fetch(apiPath(path), {
        method: 'DELETE',
        credentials: 'include',
      });
      const data = await res.json();
      if (!data.success) {
        toast.error(data.message || '停用失败');
        return;
      }
      toast.success('已停用');
      await load();
    } catch {
      toast.error('停用失败');
    }
  };

  const openCreateKey = (
    bundleId: number,
    kind: 'skill' | 'agent',
    appId: number
  ) => {
    setCreateKeyTarget({ bundleId, kind, appId });
    setCreateKeyName('');
    setCreateKeyOpen(true);
  };

  const handleCreateKey = async () => {
    if (!createKeyTarget) return;
    const name = createKeyName.trim();
    if (!name) {
      toast.error('请填写 Key 名称/备注');
      return;
    }
    setCreatingKey(true);
    try {
      const path =
        createKeyTarget.kind === 'skill'
          ? `/api/skill-apps/${createKeyTarget.appId}/keys`
          : `/api/agent-apps/${createKeyTarget.appId}/keys`;
      const res = await fetch(apiPath(path), {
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
      setKeysOpenIds((prev) => new Set(prev).add(createKeyTarget.bundleId));
      setCreateKeyOpen(false);
      setCreateKeyTarget(null);
      if (data.data?.api_key) {
        setRevealedKeys(
          createKeyTarget.kind === 'skill'
            ? { skill: data.data.api_key, agent: null }
            : { skill: null, agent: data.data.api_key }
        );
      }
      await load();
    } catch {
      toast.error('创建 Key 失败');
    } finally {
      setCreatingKey(false);
    }
  };

  const revokeKey = async (
    kind: 'skill' | 'agent',
    appId: number,
    keyId: number
  ) => {
    if (!confirm('确认撤销该 API Key？撤销后不可恢复。')) return;
    try {
      const path =
        kind === 'skill'
          ? `/api/skill-apps/${appId}/keys?keyId=${keyId}`
          : `/api/agent-apps/${appId}/keys?keyId=${keyId}`;
      const res = await fetch(apiPath(path), {
        method: 'DELETE',
        credentials: 'include',
      });
      const data = await res.json();
      if (!data.success) {
        toast.error(data.message || '撤销失败');
        return;
      }
      toast.success('已撤销');
      await load();
    } catch {
      toast.error('撤销失败');
    }
  };

  const openAuth = async (bundle: OpenBundle) => {
    setAuthBundle(bundle);
    setAuthTab('skill');
    setAuthOpen(true);
    setAuthLoading(true);
    try {
      const [skillsRes, expertsRes, skillEntRes, agentEntRes] =
        await Promise.all([
          fetch(apiPath('/api/skills/user-accounts'), { credentials: 'include' }),
          fetch(apiPath('/api/experts/user-accounts'), {
            credentials: 'include',
          }),
          fetch(
            apiPath(
              `/api/skill-entitlements?appId=${encodeURIComponent(String(bundle.skill_app_id))}`
            ),
            { credentials: 'include' }
          ),
          fetch(
            apiPath(
              `/api/agent-entitlements?appId=${encodeURIComponent(String(bundle.agent_app_id))}`
            ),
            { credentials: 'include' }
          ),
        ]);
      const skillsData = await skillsRes.json();
      const expertsData = await expertsRes.json();
      const skillEntData = await skillEntRes.json();
      const agentEntData = await agentEntRes.json();

      setUserSkills(
        Array.isArray(skillsData.data)
          ? skillsData.data.map(
              (r: { id: string; displayName?: string; enabled?: boolean }) => ({
                id: String(r.id),
                displayName: String(r.displayName || r.id),
                enabled: Boolean(r.enabled),
              })
            )
          : []
      );
      setUserExperts(
        Array.isArray(expertsData.data)
          ? expertsData.data.map(
              (r: {
                id: string;
                name?: string;
                avatar_url?: string;
                enabled?: boolean;
              }) => ({
                id: String(r.id),
                name: String(r.name || r.id),
                avatar_url: r.avatar_url,
                enabled: Boolean(r.enabled),
              })
            )
          : []
      );
      setEntitledSkills(
        Array.isArray(skillEntData.data)
          ? skillEntData.data
              .filter((e: { status?: string }) => e.status !== 'disabled')
              .map((e: { skill_id: string }) => String(e.skill_id))
          : []
      );
      setEntitledExperts(
        Array.isArray(agentEntData.data)
          ? agentEntData.data
              .filter((e: { status?: string }) => e.status === 'active')
              .map((e: { channel_code: string }) => String(e.channel_code))
          : []
      );
    } catch {
      toast.error('加载授权列表失败');
    } finally {
      setAuthLoading(false);
    }
  };

  const authorizeSkill = async (skillId: string) => {
    if (!authBundle) return;
    setEntitlingId(skillId);
    try {
      const res = await fetch(apiPath('/api/skill-entitlements'), {
        method: 'POST',
        credentials: 'include',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          app_id: authBundle.skill_app_id,
          skill_id: skillId,
        }),
      });
      const data = await res.json();
      if (!data.success) {
        toast.error(data.message || '授权失败');
        return;
      }
      toast.success('已授权 Skill');
      setEntitledSkills((prev) =>
        prev.includes(skillId) ? prev : [...prev, skillId]
      );
    } catch {
      toast.error('授权失败');
    } finally {
      setEntitlingId(null);
    }
  };

  const revokeSkill = async (skillId: string) => {
    if (!authBundle) return;
    if (!confirm('确认取消该 Skill 授权？')) return;
    setEntitlingId(skillId);
    try {
      const res = await fetch(
        apiPath(
          `/api/skill-entitlements?appId=${authBundle.skill_app_id}&skillId=${encodeURIComponent(skillId)}`
        ),
        { method: 'DELETE', credentials: 'include' }
      );
      const data = await res.json();
      if (!data.success) {
        toast.error(data.message || '取消失败');
        return;
      }
      toast.success('已取消');
      setEntitledSkills((prev) => prev.filter((id) => id !== skillId));
    } catch {
      toast.error('取消失败');
    } finally {
      setEntitlingId(null);
    }
  };

  const authorizeExpert = async (channelCode: string) => {
    if (!authBundle) return;
    setEntitlingId(channelCode);
    try {
      const res = await fetch(apiPath('/api/agent-entitlements'), {
        method: 'POST',
        credentials: 'include',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          appId: authBundle.agent_app_id,
          channel_code: channelCode,
        }),
      });
      const data = await res.json();
      if (!data.success) {
        toast.error(data.message || '授权失败');
        return;
      }
      toast.success('已授权专家');
      setEntitledExperts((prev) =>
        prev.includes(channelCode) ? prev : [...prev, channelCode]
      );
    } catch {
      toast.error('授权失败');
    } finally {
      setEntitlingId(null);
    }
  };

  const revokeExpert = async (channelCode: string) => {
    if (!authBundle) return;
    if (!confirm('确认取消该专家授权？')) return;
    setEntitlingId(channelCode);
    try {
      const res = await fetch(apiPath('/api/agent-entitlements'), {
        method: 'POST',
        credentials: 'include',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          appId: authBundle.agent_app_id,
          channel_code: channelCode,
          status: 'disabled',
        }),
      });
      const data = await res.json();
      if (!data.success) {
        toast.error(data.message || '取消失败');
        return;
      }
      toast.success('已取消');
      setEntitledExperts((prev) => prev.filter((id) => id !== channelCode));
    } catch {
      toast.error('取消失败');
    } finally {
      setEntitlingId(null);
    }
  };

  return (
    <div className="space-y-4">
      <Card>
        <CardHeader className="flex flex-row items-start justify-between gap-3 space-y-0">
          <div>
            <CardTitle className="text-base">APP & Keys</CardTitle>
            <CardDescription>
              一个应用同时覆盖 Skill（oxsk_）与专家（oxak_）。先在「工具」开通能力，再在此授权后即可
              Playground / MCP / HTTP 调用。
            </CardDescription>
          </div>
          <Button type="button" size="sm" onClick={() => setCreateOpen(true)}>
            <Plus className="mr-1 h-4 w-4" />
            创建应用
          </Button>
        </CardHeader>
        <CardContent>
          {loading ? (
            <div className="flex items-center justify-center gap-2 py-10 text-sm text-muted-foreground">
              <Loader2 className="h-4 w-4 animate-spin" />
              加载中…
            </div>
          ) : bundles.length === 0 && legacy.length === 0 ? (
            <div className="rounded-lg border border-dashed px-4 py-10 text-center text-sm text-muted-foreground">
              还没有开放应用。创建一个后会同时生成 Skill 与专家两套密钥。
            </div>
          ) : (
            <ul className="space-y-3">
              {bundles.map((bundle) => {
                const skillActive = bundle.skill_keys.filter(
                  (k) => !k.revoked_at
                ).length;
                const agentActive = bundle.agent_keys.filter(
                  (k) => !k.revoked_at
                ).length;
                const keysOpen = keysOpenIds.has(bundle.id);
                return (
                  <li key={bundle.id} className="rounded-lg border px-4 py-3">
                    <div className="flex flex-wrap items-start justify-between gap-2">
                      <div className="min-w-0 space-y-1">
                        <div className="flex flex-wrap items-center gap-2">
                          <p className="text-sm font-medium">{bundle.name}</p>
                          <Badge
                            variant="secondary"
                            className={
                              bundle.status === 'active'
                                ? 'bg-emerald-500/15 text-emerald-700'
                                : undefined
                            }
                          >
                            {bundle.status === 'active' ? '启用' : '停用'}
                          </Badge>
                          <Badge variant="outline" className="text-[10px] font-normal">
                            统一应用
                          </Badge>
                        </div>
                        <p className="font-mono text-[10px] text-muted-foreground">
                          skill={bundle.skill_app.app_id} · agent=
                          {bundle.agent_app.app_id} · Key {skillActive}+
                          {agentActive}
                        </p>
                      </div>
                      <div className="flex flex-wrap items-center gap-1">
                        <Button
                          type="button"
                          size="sm"
                          variant="outline"
                          disabled={bundle.status !== 'active'}
                          onClick={() => void openAuth(bundle)}
                        >
                          <Sparkles className="mr-1 h-3.5 w-3.5" />
                          授权能力
                        </Button>
                        <Button
                          type="button"
                          size="sm"
                          variant="outline"
                          onClick={() => openEdit(bundle)}
                        >
                          <Pencil className="mr-1 h-3.5 w-3.5" />
                          编辑
                        </Button>
                        {bundle.status === 'active' ? (
                          <Button
                            type="button"
                            size="sm"
                            variant="ghost"
                            className="text-destructive"
                            onClick={() => void disableBundle(bundle.id)}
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
                          if (open) next.add(bundle.id);
                          else next.delete(bundle.id);
                          return next;
                        });
                      }}
                      className="mt-2 border-t border-border/60 pt-2"
                    >
                      <CollapsibleTrigger asChild>
                        <button
                          type="button"
                          className="inline-flex items-center gap-1.5 rounded-md px-1 py-1 text-xs text-muted-foreground transition-colors hover:bg-muted/60 hover:text-foreground"
                        >
                          <ChevronDown
                            className={cn(
                              'h-3.5 w-3.5 transition-transform',
                              keysOpen && 'rotate-180'
                            )}
                          />
                          <KeyRound className="h-3.5 w-3.5" />
                          API Keys · Skill {skillActive} / 专家 {agentActive}
                        </button>
                      </CollapsibleTrigger>
                      <CollapsibleContent className="space-y-3 pt-2">
                        {(
                          [
                            {
                              kind: 'skill' as const,
                              label: 'Skill（oxsk_）',
                              appId: bundle.skill_app_id,
                              keys: bundle.skill_keys,
                            },
                            {
                              kind: 'agent' as const,
                              label: '专家（oxak_）',
                              appId: bundle.agent_app_id,
                              keys: bundle.agent_keys,
                            },
                          ] as const
                        ).map((block) => (
                          <div key={block.kind} className="space-y-1.5">
                            <div className="flex items-center justify-between gap-2">
                              <p className="text-[11px] font-medium text-muted-foreground">
                                {block.label}
                              </p>
                              <Button
                                type="button"
                                size="sm"
                                variant="ghost"
                                className="h-7 px-2 text-xs"
                                disabled={bundle.status !== 'active'}
                                onClick={() =>
                                  openCreateKey(
                                    bundle.id,
                                    block.kind,
                                    block.appId
                                  )
                                }
                              >
                                <Plus className="mr-1 h-3.5 w-3.5" />
                                新建
                              </Button>
                            </div>
                            {block.keys.length === 0 ? (
                              <p className="rounded-md border border-dashed px-3 py-2 text-xs text-muted-foreground">
                                暂无密钥
                              </p>
                            ) : (
                              block.keys.map((k) => (
                                <div
                                  key={k.id}
                                  className="flex flex-wrap items-center justify-between gap-2 rounded-md bg-muted/40 px-2 py-1.5 text-xs"
                                >
                                  <div className="min-w-0">
                                    <span className="font-medium">
                                      {k.name || '默认'}
                                    </span>
                                    <span className="ml-2 font-mono text-muted-foreground">
                                      {k.key_prefix}…
                                    </span>
                                    {k.revoked_at ? (
                                      <Badge
                                        variant="outline"
                                        className="ml-1 text-[10px]"
                                      >
                                        已撤销
                                      </Badge>
                                    ) : null}
                                  </div>
                                  {!k.revoked_at ? (
                                    <Button
                                      type="button"
                                      size="sm"
                                      variant="ghost"
                                      className="h-7 text-destructive"
                                      onClick={() =>
                                        void revokeKey(
                                          block.kind,
                                          block.appId,
                                          k.id
                                        )
                                      }
                                    >
                                      撤销
                                    </Button>
                                  ) : null}
                                </div>
                              ))
                            )}
                          </div>
                        ))}
                      </CollapsibleContent>
                    </Collapsible>
                  </li>
                );
              })}

              {legacy.map((row) => (
                <li
                  key={`${row.kind}-${row.app.id}`}
                  className="rounded-lg border border-dashed px-4 py-3"
                >
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="min-w-0 space-y-1">
                      <div className="flex flex-wrap items-center gap-2">
                        <p className="text-sm font-medium">{row.app.name}</p>
                        <Badge variant="outline" className="text-[10px]">
                          存量 · {row.kind === 'skill' ? '仅 Skill' : '仅专家'}
                        </Badge>
                      </div>
                      <p className="font-mono text-[10px] text-muted-foreground">
                        app_id={row.app.app_id} · 建议改用上方统一应用
                      </p>
                    </div>
                    <div className="flex items-center gap-2">
                      {onGotoPlayground ? (
                        <Button
                          type="button"
                          size="sm"
                          variant="outline"
                          onClick={onGotoPlayground}
                        >
                          去试跑
                        </Button>
                      ) : null}
                      <Button
                        type="button"
                        size="sm"
                        variant="ghost"
                        className="text-destructive"
                        onClick={() => void disableLegacy(row)}
                      >
                        <Trash2 className="mr-1 h-3.5 w-3.5" />
                        停用
                      </Button>
                    </div>
                  </div>
                </li>
              ))}
            </ul>
          )}
        </CardContent>
      </Card>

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
                placeholder="例如：联调网关"
              />
            </div>
            <div className="space-y-1.5">
              <Label>Skill 默认凭证组合（可选）</Label>
              <Select value={createProfileId} onValueChange={setCreateProfileId}>
                <SelectTrigger>
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="none">不绑定</SelectItem>
                  {profiles.map((c) => (
                    <SelectItem key={c.id} value={String(c.id)}>
                      {c.gateway_env === 'prod' ? '[生产] ' : '[测试] '}
                      {c.name}
                      {c.is_default ? '（默认）' : ''}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
            <p className="text-[11px] text-muted-foreground">
              将同时创建 Skill 与专家运行时，并各生成一把默认 Key（oxsk_ / oxak_）。
            </p>
          </div>
          <DialogFooter>
            <Button type="button" variant="outline" onClick={() => setCreateOpen(false)}>
              取消
            </Button>
            <Button type="button" disabled={creating} onClick={() => void handleCreate()}>
              {creating ? <Loader2 className="h-4 w-4 animate-spin" /> : '创建'}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <Dialog
        open={editOpen}
        onOpenChange={(o) => {
          setEditOpen(o);
          if (!o) setEditBundle(null);
        }}
      >
        <DialogContent>
          <DialogHeader>
            <DialogTitle>编辑开放应用</DialogTitle>
          </DialogHeader>
          <div className="space-y-3 py-2">
            <div className="space-y-1.5">
              <Label>应用名称</Label>
              <Input value={editName} onChange={(e) => setEditName(e.target.value)} />
            </div>
            <div className="space-y-1.5">
              <Label>Skill 默认凭证组合</Label>
              <Select value={editProfileId} onValueChange={setEditProfileId}>
                <SelectTrigger>
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="none">不绑定</SelectItem>
                  {profiles.map((c) => (
                    <SelectItem key={c.id} value={String(c.id)}>
                      {c.gateway_env === 'prod' ? '[生产] ' : '[测试] '}
                      {c.name}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
          </div>
          <DialogFooter>
            <Button type="button" variant="outline" onClick={() => setEditOpen(false)}>
              取消
            </Button>
            <Button type="button" disabled={savingEdit} onClick={() => void handleSave()}>
              {savingEdit ? <Loader2 className="h-4 w-4 animate-spin" /> : '保存'}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <Dialog
        open={createKeyOpen}
        onOpenChange={(o) => {
          setCreateKeyOpen(o);
          if (!o) setCreateKeyTarget(null);
        }}
      >
        <DialogContent>
          <DialogHeader>
            <DialogTitle>
              新建{' '}
              {createKeyTarget?.kind === 'agent' ? '专家' : 'Skill'} Key
            </DialogTitle>
          </DialogHeader>
          <div className="space-y-3 py-2">
            <Label>名称 / 备注</Label>
            <Input
              value={createKeyName}
              onChange={(e) => setCreateKeyName(e.target.value)}
              placeholder="例如：联调、生产"
            />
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
        open={Boolean(revealedKeys)}
        onOpenChange={(o) => !o && setRevealedKeys(null)}
      >
        <DialogContent>
          <DialogHeader>
            <DialogTitle>请保存 API Key</DialogTitle>
          </DialogHeader>
          <p className="text-sm text-muted-foreground">
            明文仅展示一次。Skill 接口用 oxsk_，专家接口用 oxak_。
          </p>
          <div className="space-y-3">
            {revealedKeys?.skill ? (
              <div className="space-y-1">
                <p className="text-xs font-medium">Skill Key</p>
                <div className="flex items-center gap-2">
                  <code className="flex-1 break-all rounded-md bg-muted px-2 py-2 text-xs">
                    {revealedKeys.skill}
                  </code>
                  <Button
                    type="button"
                    size="icon"
                    variant="outline"
                    onClick={() => void copyText(revealedKeys.skill!)}
                  >
                    <Copy className="h-4 w-4" />
                  </Button>
                </div>
              </div>
            ) : null}
            {revealedKeys?.agent ? (
              <div className="space-y-1">
                <p className="text-xs font-medium">专家 Key</p>
                <div className="flex items-center gap-2">
                  <code className="flex-1 break-all rounded-md bg-muted px-2 py-2 text-xs">
                    {revealedKeys.agent}
                  </code>
                  <Button
                    type="button"
                    size="icon"
                    variant="outline"
                    onClick={() => void copyText(revealedKeys.agent!)}
                  >
                    <Copy className="h-4 w-4" />
                  </Button>
                </div>
              </div>
            ) : null}
          </div>
          <DialogFooter>
            <Button type="button" onClick={() => setRevealedKeys(null)}>
              已保存
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <Dialog
        open={authOpen}
        onOpenChange={(o) => {
          setAuthOpen(o);
          if (!o) setAuthBundle(null);
        }}
      >
        <DialogContent className="flex max-h-[min(90vh,640px)] flex-col gap-0 overflow-hidden p-0 sm:max-w-lg">
          <DialogHeader className="shrink-0 border-b px-6 py-4">
            <DialogTitle>
              授权能力
              {authBundle ? ` · ${authBundle.name}` : ''}
            </DialogTitle>
          </DialogHeader>
          <div className="shrink-0 border-b px-6 py-2">
            <div className="inline-flex rounded-lg border bg-muted/40 p-0.5">
              {(
                [
                  { id: 'skill' as const, label: 'Skill', Icon: Sparkles },
                  { id: 'agent' as const, label: '专家', Icon: Bot },
                ] as const
              ).map((tab) => (
                <button
                  key={tab.id}
                  type="button"
                  onClick={() => setAuthTab(tab.id)}
                  className={cn(
                    'inline-flex items-center gap-1.5 rounded-md px-3 py-1.5 text-xs font-medium',
                    authTab === tab.id
                      ? 'bg-background text-foreground shadow-sm'
                      : 'text-muted-foreground'
                  )}
                >
                  <tab.Icon className="h-3.5 w-3.5" />
                  {tab.label}
                </button>
              ))}
            </div>
          </div>
          <div className="min-h-0 flex-1 space-y-3 overflow-y-auto px-6 py-4">
            {authLoading ? (
              <div className="flex items-center justify-center gap-2 py-10 text-sm text-muted-foreground">
                <Loader2 className="h-4 w-4 animate-spin" />
                加载中…
              </div>
            ) : authTab === 'skill' ? (
              enabledSkills.length === 0 ? (
                <p className="rounded-lg border border-dashed px-4 py-8 text-center text-sm text-muted-foreground">
                  请先在「工具 → 技能」开通 Skill
                </p>
              ) : (
                <ul className="space-y-2">
                  {enabledSkills.map((item) => {
                    const entitled = entitledSkills.includes(item.id);
                    return (
                      <li
                        key={item.id}
                        className="flex items-center justify-between gap-2 rounded-lg border px-3 py-2.5"
                      >
                        <div className="min-w-0">
                          <p className="truncate text-sm font-medium">
                            {item.displayName}
                          </p>
                          <p className="font-mono text-[10px] text-muted-foreground">
                            {item.id}
                          </p>
                        </div>
                        <Button
                          type="button"
                          size="sm"
                          variant={entitled ? 'outline' : 'default'}
                          disabled={entitlingId === item.id}
                          onClick={() =>
                            void (entitled
                              ? revokeSkill(item.id)
                              : authorizeSkill(item.id))
                          }
                        >
                          {entitlingId === item.id ? (
                            <Loader2 className="h-4 w-4 animate-spin" />
                          ) : entitled ? (
                            '取消'
                          ) : (
                            '授权'
                          )}
                        </Button>
                      </li>
                    );
                  })}
                </ul>
              )
            ) : enabledExperts.length === 0 ? (
              <p className="rounded-lg border border-dashed px-4 py-8 text-center text-sm text-muted-foreground">
                请先在「工具 → 专家」开通专家
              </p>
            ) : (
              <ul className="space-y-2">
                {enabledExperts.map((item) => {
                  const entitled = entitledExperts.includes(item.id);
                  return (
                    <li
                      key={item.id}
                      className="flex items-center justify-between gap-2 rounded-lg border px-3 py-2.5"
                    >
                      <div className="flex min-w-0 items-center gap-2">
                        <AgentAvatar
                          avatarUrl={item.avatar_url}
                          size="sm"
                          alt={item.name}
                        />
                        <div className="min-w-0">
                          <p className="truncate text-sm font-medium">
                            {item.name}
                          </p>
                          <p className="font-mono text-[10px] text-muted-foreground">
                            {item.id}
                          </p>
                        </div>
                      </div>
                      <Button
                        type="button"
                        size="sm"
                        variant={entitled ? 'outline' : 'default'}
                        disabled={entitlingId === item.id}
                        onClick={() =>
                          void (entitled
                            ? revokeExpert(item.id)
                            : authorizeExpert(item.id))
                        }
                      >
                        {entitlingId === item.id ? (
                          <Loader2 className="h-4 w-4 animate-spin" />
                        ) : entitled ? (
                          '取消'
                        ) : (
                          '授权'
                        )}
                      </Button>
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
    </div>
  );
}
