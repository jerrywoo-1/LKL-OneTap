'use client';

import { useCallback, useEffect, useMemo, useState } from 'react';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Textarea } from '@/components/ui/textarea';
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
import {
  Bot,
  ChevronDown,
  Copy,
  KeyRound,
  Loader2,
  Pencil,
  Play,
  Plus,
  RefreshCw,
  Trash2,
} from 'lucide-react';
import { toast } from 'sonner';
import { formatOpenInvocationVia } from '@/lib/open-api/invocation-meta';
import {
  sectionMetaForGroup,
  type AiSectionKey,
} from '@/lib/platform-ai-nav';
import { PlatformMcpServersPanel } from '@/components/platform/platform-mcp-servers-panel';
import { AgentAvatar } from '@/components/chat/agent-avatar';
import {
  Collapsible,
  CollapsibleContent,
  CollapsibleTrigger,
} from '@/components/ui/collapsible';
import { cn } from '@/lib/utils';
import { apiPath, browserPublicSiteBase } from '@/lib/app-base-path';
import { OpenApiEndpointBanner } from '@/components/platform/open-api-endpoint-banner';

type UserExpertLite = {
  id: string;
  name: string;
  description: string;
  avatar_url?: string;
  enabled: boolean;
};

type CatalogItem = {
  id: string;
  name: string;
  description: string;
  channel_type: string;
  is_default: boolean;
  avatar_url?: string;
};

type AppKey = {
  id: number;
  key_prefix: string;
  name: string;
  last_used_at: string | null;
  revoked_at: string | null;
  created_at: string;
};

type AgentAppRow = {
  id: number;
  /** 对外 8 位 app_id */
  app_id: string;
  name: string;
  status: 'active' | 'disabled';
  created_at: string;
  keys: AppKey[];
};

type EntitlementRow = {
  app_id: number;
  channel_code: string;
  status: 'active' | 'disabled';
  created_at: string;
  updated_at: string;
};

type InvocationRow = {
  id: number;
  request_id: string;
  app_id: number;
  app_code?: string;
  app_name?: string;
  channel_code: string;
  via?: string | null;
  status: string;
  ok: boolean;
  code: string | null;
  message: string | null;
  duration_ms: number | null;
  prompt_tokens?: number | null;
  completion_tokens?: number | null;
  total_tokens?: number | null;
  created_at: string;
};

type PlatformAgentOpenPanelProps = {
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

function originBase() {
  // 必须含挂载前缀（默认 /onetap），否则外部 curl 会打到错误路径
  return browserPublicSiteBase();
}

/**
 * 前台 AI服务 → OxAgent Open API 各子页（二级导航由 PlatformAiSidebar 承担）。
 */
export function PlatformAgentOpenPanel({
  section,
  onSectionChange,
  hideHeader = false,
}: PlatformAgentOpenPanelProps) {
  const meta = sectionMetaForGroup('agents', section);

  const [appsLoading, setAppsLoading] = useState(false);
  const [apps, setApps] = useState<AgentAppRow[]>([]);

  const [catalogLoading, setCatalogLoading] = useState(false);
  const [catalog, setCatalog] = useState<CatalogItem[]>([]);
  const [catalogAppId, setCatalogAppId] = useState<string>('');
  const [entitledCodes, setEntitledCodes] = useState<Set<string>>(new Set());
  const [entitling, setEntitling] = useState<string | null>(null);
  const [keysOpenIds, setKeysOpenIds] = useState<Set<number>>(() => new Set());
  const [authOpen, setAuthOpen] = useState(false);
  const [authApp, setAuthApp] = useState<AgentAppRow | null>(null);
  const [userExperts, setUserExperts] = useState<UserExpertLite[]>([]);
  const [userExpertsLoading, setUserExpertsLoading] = useState(false);
  const [entsLoading, setEntsLoading] = useState(false);

  const [createOpen, setCreateOpen] = useState(false);
  const [createName, setCreateName] = useState('');
  const [creating, setCreating] = useState(false);
  const [revealedKey, setRevealedKey] = useState<string | null>(null);
  const [editOpen, setEditOpen] = useState(false);
  const [editAppId, setEditAppId] = useState<number | null>(null);
  const [editName, setEditName] = useState('');
  const [savingEdit, setSavingEdit] = useState(false);
  const [createKeyOpen, setCreateKeyOpen] = useState(false);
  const [createKeyAppId, setCreateKeyAppId] = useState<number | null>(null);
  const [createKeyName, setCreateKeyName] = useState('');
  const [creatingKey, setCreatingKey] = useState(false);

  const [docsAppId, setDocsAppId] = useState('');
  const [docsAgentId, setDocsAgentId] = useState('');
  const [docsMessage, setDocsMessage] = useState('聚合收银台怎么对接？');
  const [docsSessionId, setDocsSessionId] = useState('');
  const [docsEntitled, setDocsEntitled] = useState<EntitlementRow[]>([]);
  const [docsResult, setDocsResult] = useState('');
  const [docsSending, setDocsSending] = useState(false);
  const [docsEntLoading, setDocsEntLoading] = useState(false);

  const [logsLoading, setLogsLoading] = useState(false);
  const [logs, setLogs] = useState<InvocationRow[]>([]);
  const [logsTotal, setLogsTotal] = useState(0);
  const [logsPage, setLogsPage] = useState(1);
  const [logsAppFilter, setLogsAppFilter] = useState<string>('all');
  const [logDetail, setLogDetail] = useState<InvocationRow | null>(null);

  const activeApps = useMemo(
    () => apps.filter((a) => a.status === 'active'),
    [apps]
  );
  const enabledUserExperts = useMemo(
    () => userExperts.filter((e) => e.enabled),
    [userExperts]
  );
  const authAppId = authApp ? String(authApp.id) : '';
  const entitleTargetAppId = authOpen && authAppId ? authAppId : catalogAppId;

  const loadApps = useCallback(async () => {
    setAppsLoading(true);
    try {
      const res = await fetch(apiPath('/api/agent-apps'), { credentials: 'include' });
      const data = await res.json();
      if (data.success) {
        const list = (Array.isArray(data.data) ? data.data : []) as AgentAppRow[];
        setApps(list);
        return list;
      }
      toast.error(data.message || '加载应用失败');
      setApps([]);
      return [] as AgentAppRow[];
    } catch {
      toast.error('加载应用失败');
      setApps([]);
      return [] as AgentAppRow[];
    } finally {
      setAppsLoading(false);
    }
  }, []);

  const loadCatalog = useCallback(async () => {
    setCatalogLoading(true);
    try {
      const res = await fetch(apiPath('/api/agent-entitlements'), { credentials: 'include' });
      const data = await res.json();
      if (data.success && Array.isArray(data.data)) {
        setCatalog(data.data as CatalogItem[]);
      } else {
        setCatalog([]);
        if (!data.success) toast.error(data.message || '加载目录失败');
      }
    } catch {
      toast.error('加载目录失败');
      setCatalog([]);
    } finally {
      setCatalogLoading(false);
    }
  }, []);

  const loadEntitledForApp = useCallback(async (appId: string) => {
    if (!appId) {
      setEntitledCodes(new Set());
      return;
    }
    setEntsLoading(true);
    try {
      const res = await fetch(
        apiPath(`/api/agent-entitlements?appId=${encodeURIComponent(appId)}`),
        { credentials: 'include' }
      );
      const data = await res.json();
      if (!data.success || !Array.isArray(data.data)) {
        setEntitledCodes(new Set());
        return;
      }
      const codes = new Set<string>();
      for (const e of data.data as EntitlementRow[]) {
        if (e.status === 'active') codes.add(e.channel_code);
      }
      setEntitledCodes(codes);
    } catch {
      setEntitledCodes(new Set());
    } finally {
      setEntsLoading(false);
    }
  }, []);

  const loadUserExperts = useCallback(async () => {
    setUserExpertsLoading(true);
    try {
      const res = await fetch(apiPath('/api/experts/user-accounts'), {
        credentials: 'include',
      });
      const data = await res.json();
      if (!data.success || !Array.isArray(data.data)) {
        setUserExperts([]);
        return;
      }
      setUserExperts(
        data.data.map(
          (row: {
            id: string;
            name?: string;
            description?: string;
            avatar_url?: string;
            enabled?: boolean;
          }) => ({
            id: String(row.id),
            name: String(row.name || row.id),
            description: String(row.description || ''),
            avatar_url: row.avatar_url,
            enabled: Boolean(row.enabled),
          })
        )
      );
    } catch {
      setUserExperts([]);
    } finally {
      setUserExpertsLoading(false);
    }
  }, []);

  const loadDocsEntitlements = useCallback(async (appId: string) => {
    if (!appId) {
      setDocsEntitled([]);
      setDocsAgentId('');
      return;
    }
    setDocsEntLoading(true);
    try {
      const res = await fetch(
        apiPath(`/api/agent-entitlements?appId=${encodeURIComponent(appId)}`),
        { credentials: 'include' }
      );
      const data = await res.json();
      const list = (
        data.success && Array.isArray(data.data) ? data.data : []
      ) as EntitlementRow[];
      const active = list.filter((e) => e.status === 'active');
      setDocsEntitled(active);
      setDocsAgentId((prev) => {
        if (prev && active.some((e) => e.channel_code === prev)) return prev;
        return active[0]?.channel_code || '';
      });
    } catch {
      setDocsEntitled([]);
      setDocsAgentId('');
    } finally {
      setDocsEntLoading(false);
    }
  }, []);

  const loadLogs = useCallback(async () => {
    setLogsLoading(true);
    try {
      const params = new URLSearchParams({
        page: String(logsPage),
        pageSize: '20',
      });
      if (logsAppFilter !== 'all') params.set('appId', logsAppFilter);
      const res = await fetch(apiPath(`/api/agent-apps/invocations?${params}`), {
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
    if (section === 'catalog') {
      void (async () => {
        const list = await loadApps();
        await loadCatalog();
        const first = list.find((a) => a.status === 'active');
        setCatalogAppId((prev) => {
          if (prev && list.some((a) => String(a.id) === prev && a.status === 'active')) {
            return prev;
          }
          return first ? String(first.id) : '';
        });
      })();
    }
  }, [section, loadApps, loadCatalog]);

  useEffect(() => {
    if (section === 'catalog') {
      void loadEntitledForApp(catalogAppId);
    }
  }, [section, catalogAppId, loadEntitledForApp]);

  useEffect(() => {
    if (section === 'docs') {
      void loadCatalog();
      void (async () => {
        const list = await loadApps();
        const first = list.find((a) => a.status === 'active');
        setDocsAppId((prev) => {
          if (prev && list.some((a) => String(a.id) === prev && a.status === 'active')) {
            return prev;
          }
          return first ? String(first.id) : '';
        });
      })();
    }
  }, [section, loadApps, loadCatalog]);

  useEffect(() => {
    if (section === 'docs') {
      void loadDocsEntitlements(docsAppId);
    }
  }, [section, docsAppId, loadDocsEntitlements]);

  useEffect(() => {
    if (section === 'apps') void loadApps();
  }, [section, loadApps]);

  useEffect(() => {
    if (section === 'logs') {
      void loadApps();
      void loadLogs();
    }
  }, [section, loadApps, loadLogs]);

  const openAuthExperts = (app: AgentAppRow) => {
    setAuthApp(app);
    setAuthOpen(true);
    void loadUserExperts();
    void loadEntitledForApp(String(app.id));
  };

  const handleEntitle = async (channelCode: string) => {
    if (!entitleTargetAppId) {
      toast.error('请先选择应用；若无应用请先在「APP & Keys」创建');
      onSectionChange?.('apps');
      return;
    }
    setEntitling(channelCode);
    try {
      const res = await fetch(apiPath('/api/agent-entitlements'), {
        method: 'POST',
        credentials: 'include',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          appId: Number(entitleTargetAppId),
          channel_code: channelCode,
        }),
      });
      const data = await res.json();
      if (!data.success) {
        toast.error(data.message || '授权失败');
        return;
      }
      toast.success('已授权给应用');
      await loadEntitledForApp(entitleTargetAppId);
    } catch {
      toast.error('授权失败');
    } finally {
      setEntitling(null);
    }
  };

  const handleRevokeExpert = async (channelCode: string) => {
    if (!entitleTargetAppId) return;
    if (!confirm('确认取消该应用对此专家的调用权限？')) return;
    setEntitling(channelCode);
    try {
      const res = await fetch(apiPath('/api/agent-entitlements'), {
        method: 'POST',
        credentials: 'include',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          appId: Number(entitleTargetAppId),
          channel_code: channelCode,
          status: 'disabled',
        }),
      });
      const data = await res.json();
      if (!data.success) {
        toast.error(data.message || '取消失败');
        return;
      }
      toast.success('已取消授权');
      await loadEntitledForApp(entitleTargetAppId);
    } catch {
      toast.error('取消失败');
    } finally {
      setEntitling(null);
    }
  };

  const handleCreateApp = async () => {
    if (!createName.trim()) {
      toast.error('请填写应用名称');
      return;
    }
    setCreating(true);
    try {
      const res = await fetch(apiPath('/api/agent-apps'), {
        method: 'POST',
        credentials: 'include',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          name: createName.trim(),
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
      const res = await fetch(apiPath(`/api/agent-apps/${createKeyAppId}/keys`), {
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
      const res = await fetch(apiPath(`/api/agent-apps/${appId}/keys?keyId=${keyId}`), {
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
      const res = await fetch(apiPath(`/api/agent-apps/${appId}`), {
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

  const openEditApp = (app: AgentAppRow) => {
    setEditAppId(app.id);
    setEditName(app.name);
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
      const res = await fetch(apiPath(`/api/agent-apps/${editAppId}`), {
        method: 'PATCH',
        credentials: 'include',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ name: editName.trim() }),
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

  const agentNameByCode = useCallback(
    (code: string) => catalog.find((c) => c.id === code)?.name || code,
    [catalog]
  );

  const docsCurl = useMemo(() => {
    const body = {
      message: docsMessage || '你好',
      session_id: docsSessionId || undefined,
      agent_id: docsAgentId || undefined,
    };
    return `curl -N -X POST '${originBase()}/api/v1/agents/chat' \\
  -H 'Authorization: Bearer oxak_你的密钥' \\
  -H 'Content-Type: application/json' \\
  -H 'Accept: text/event-stream' \\
  -d '${JSON.stringify(body)}'`;
  }, [docsMessage, docsSessionId, docsAgentId]);

  const sendDocsChat = async () => {
    if (!docsAppId) {
      toast.error('请选择应用');
      onSectionChange?.('apps');
      return;
    }
    if (!docsMessage.trim()) {
      toast.error('请填写 message');
      return;
    }
    if (!docsAgentId && docsEntitled.length === 0) {
      toast.error('请先在 Agents 目录为该应用授权 OxAgent');
      onSectionChange?.('catalog');
      return;
    }

    setDocsSending(true);
    setDocsResult('');
    try {
      const res = await fetch(apiPath(`/api/agent-apps/${docsAppId}/chat`), {
        method: 'POST',
        credentials: 'include',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          message: docsMessage.trim(),
          session_id: docsSessionId || undefined,
          agent_id: docsAgentId || undefined,
        }),
      });

      const headerSession = res.headers.get('X-Session-Id');
      if (headerSession) setDocsSessionId(headerSession);

      const ct = res.headers.get('Content-Type') || '';
      if (!res.ok || !ct.includes('text/event-stream')) {
        const data = await res.json().catch(() => null);
        toast.error(data?.message || `请求失败（${res.status}）`);
        setDocsResult(
          typeof data === 'object' && data
            ? JSON.stringify(data, null, 2)
            : `HTTP ${res.status}`
        );
        return;
      }

      const reader = res.body?.getReader();
      if (!reader) {
        toast.error('无法读取流式响应');
        return;
      }

      const decoder = new TextDecoder();
      let buffer = '';
      let assembled = '';
      let gotSession = Boolean(headerSession);

      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        buffer += decoder.decode(value, { stream: true });
        const parts = buffer.split('\n');
        buffer = parts.pop() || '';

        for (const line of parts) {
          const trimmed = line.trim();
          if (!trimmed.startsWith('data:')) continue;
          const payload = trimmed.slice(5).trim();
          if (!payload || payload === '[DONE]') continue;
          try {
            const obj = JSON.parse(payload) as Record<string, unknown>;
            const meta = obj.meta as Record<string, unknown> | undefined;
            if (!gotSession && meta && typeof meta.session_id === 'string') {
              setDocsSessionId(meta.session_id);
              gotSession = true;
            }
            if (typeof obj.content === 'string' && obj.content) {
              if (obj.replace === true) {
                assembled = obj.content;
              } else {
                assembled += obj.content;
              }
              setDocsResult(assembled);
            }
          } catch {
            // ignore non-JSON SSE lines
          }
        }
      }
    } catch {
      toast.error('发送失败');
    } finally {
      setDocsSending(false);
    }
  };

  return (
    <div
      className={
        hideHeader ? 'w-full space-y-6' : 'mx-auto w-full max-w-6xl space-y-6'
      }
    >
      {!hideHeader ? (
        <div className="space-y-1">
          <h1 className="flex items-center gap-2 text-xl font-semibold tracking-tight">
            <Bot className="h-5 w-5 text-primary" />
            {meta.label}
          </h1>
          <p className="text-sm text-muted-foreground">{meta.description}</p>
        </div>
      ) : null}

      {section === 'catalog' ? (
        <Card>
          <CardHeader className="flex flex-row flex-wrap items-start justify-between gap-3 space-y-0">
            <div>
              <CardTitle className="text-base">可授权 OxAgent</CardTitle>
              <CardDescription>
                请先在「工具 → 专家」开通账号，再选择应用授权；授权后可在 Playground 试跑。
              </CardDescription>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <Select value={catalogAppId || undefined} onValueChange={setCatalogAppId}>
                <SelectTrigger className="h-8 w-[14rem] text-xs">
                  <SelectValue placeholder="选择应用" />
                </SelectTrigger>
                <SelectContent>
                  {activeApps.map((a) => (
                    <SelectItem key={a.id} value={String(a.id)}>
                      {a.name}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
              {activeApps.length === 0 ? (
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  className="h-8"
                  onClick={() => onSectionChange?.('apps')}
                >
                  去创建应用
                </Button>
              ) : null}
            </div>
          </CardHeader>
          <CardContent>
            {catalogLoading || appsLoading ? (
              <div className="flex items-center justify-center gap-2 py-10 text-sm text-muted-foreground">
                <Loader2 className="h-4 w-4 animate-spin" />
                加载中…
              </div>
            ) : catalog.length === 0 ? (
              <div className="rounded-lg border border-dashed px-4 py-10 text-center text-sm text-muted-foreground">
                暂无可开通的 OxAgent。请在设置中启用 openai_rag 类型 Agent。
              </div>
            ) : (
              <ul className="space-y-3">
                {catalog.map((item) => {
                  const entitled = entitledCodes.has(item.id);
                  return (
                    <li
                      key={item.id}
                      className="flex flex-wrap items-start justify-between gap-3 rounded-lg border px-4 py-3"
                    >
                      <div className="flex min-w-0 flex-1 items-start gap-3">
                        <AgentAvatar
                          avatarUrl={item.avatar_url}
                          size="md"
                          alt={item.name}
                        />
                        <div className="min-w-0 space-y-1">
                          <div className="flex flex-wrap items-center gap-2">
                            <p className="text-sm font-medium">{item.name}</p>
                            {item.is_default ? (
                              <Badge variant="secondary" className="text-[10px]">
                                默认
                              </Badge>
                            ) : null}
                            {entitled ? (
                              <Badge
                                variant="secondary"
                                className="bg-emerald-500/15 text-emerald-700 text-[10px]"
                              >
                                已开通
                              </Badge>
                            ) : null}
                          </div>
                          <p className="text-xs text-muted-foreground line-clamp-2">
                            {item.description}
                          </p>
                          <p className="font-mono text-[10px] text-muted-foreground">
                            agent_id={item.id}
                          </p>
                        </div>
                      </div>
                      <Button
                        type="button"
                        size="sm"
                        disabled={
                          !catalogAppId || entitled || entitling === item.id
                        }
                        onClick={() => void handleEntitle(item.id)}
                      >
                        {entitling === item.id ? (
                          <Loader2 className="h-4 w-4 animate-spin" />
                        ) : entitled ? (
                          '已授权'
                        ) : (
                          '授权给应用'
                        )}
                      </Button>
                    </li>
                  );
                })}
              </ul>
            )}
          </CardContent>
        </Card>
      ) : null}

      {section === 'docs' ? (
        <div className="space-y-4">
          <Card>
            <CardHeader>
              <CardTitle className="text-base">对接步骤</CardTitle>
              <CardDescription>
                1）在「工具 → 专家」开通账号 → 2）「APP & Keys」创建应用并保存 oxak_ Key →
                3）授权至少一个 OxAgent → 4）调用 Chat SSE（多轮带回 session_id）。MCP 见侧栏。
              </CardDescription>
            </CardHeader>
          </Card>

          <Card>
            <CardHeader>
              <CardTitle className="text-base">Playground</CardTitle>
              <CardDescription>
                站内登录态试跑，不暴露明文 Key。响应为 SSE 流。
              </CardDescription>
            </CardHeader>
            <CardContent className="space-y-4">
              <OpenApiEndpointBanner
                path="/api/v1/agents/chat"
                hint="站内试跑不经过此地址；外部渠道只填根地址，用 oxak_ 鉴权。根地址已含 /onetap。"
              />
              {appsLoading ? (
                <div className="flex items-center justify-center gap-2 py-8 text-sm text-muted-foreground">
                  <Loader2 className="h-4 w-4 animate-spin" />
                  加载中…
                </div>
              ) : activeApps.length === 0 ? (
                <div className="rounded-lg border border-dashed px-4 py-8 text-center text-sm text-muted-foreground">
                  还没有应用。
                  <Button
                    type="button"
                    variant="link"
                    className="px-1"
                    onClick={() => onSectionChange?.('apps')}
                  >
                    去创建
                  </Button>
                </div>
              ) : (
                <>
                  <div className="grid gap-4 sm:grid-cols-2">
                    <div className="space-y-1.5">
                      <Label>应用</Label>
                      <Select value={docsAppId || undefined} onValueChange={setDocsAppId}>
                        <SelectTrigger>
                          <SelectValue placeholder="选择应用" />
                        </SelectTrigger>
                        <SelectContent>
                          {activeApps.map((a) => (
                            <SelectItem key={a.id} value={String(a.id)}>
                              {a.name}
                            </SelectItem>
                          ))}
                        </SelectContent>
                      </Select>
                    </div>
                    <div className="space-y-1.5">
                      <Label>agent_id</Label>
                      <Select
                        value={docsAgentId || undefined}
                        onValueChange={setDocsAgentId}
                        disabled={docsEntLoading || docsEntitled.length === 0}
                      >
                        <SelectTrigger>
                          <SelectValue
                            placeholder={
                              docsEntLoading
                                ? '加载开通列表…'
                                : docsEntitled.length === 0
                                  ? '请先开通 OxAgent'
                                  : '选择 Agent'
                            }
                          />
                        </SelectTrigger>
                        <SelectContent>
                          {docsEntitled.map((e) => (
                            <SelectItem key={e.channel_code} value={e.channel_code}>
                              {agentNameByCode(e.channel_code)}（{e.channel_code}）
                            </SelectItem>
                          ))}
                        </SelectContent>
                      </Select>
                    </div>
                  </div>

                  <div className="space-y-1.5">
                    <Label>session_id</Label>
                    <div className="flex gap-2">
                      <Input
                        value={docsSessionId}
                        onChange={(e) => setDocsSessionId(e.target.value)}
                        placeholder="首次可留空，服务端会分配"
                        className="font-mono text-xs"
                      />
                      <Button
                        type="button"
                        size="sm"
                        variant="outline"
                        onClick={() => setDocsSessionId('')}
                      >
                        清空
                      </Button>
                    </div>
                  </div>

                  <div className="space-y-1.5">
                    <Label>message</Label>
                    <Textarea
                      value={docsMessage}
                      onChange={(e) => setDocsMessage(e.target.value)}
                      rows={3}
                      placeholder="输入自然语言问题"
                    />
                  </div>

                  <Button
                    type="button"
                    disabled={docsSending}
                    onClick={() => void sendDocsChat()}
                  >
                    {docsSending ? (
                      <Loader2 className="mr-1 h-4 w-4 animate-spin" />
                    ) : (
                      <Play className="mr-1 h-4 w-4" />
                    )}
                    发送
                  </Button>

                  <div className="space-y-1.5">
                    <Label>回复</Label>
                    <div className="min-h-[8rem] whitespace-pre-wrap rounded-md border bg-muted/30 px-3 py-2 text-sm">
                      {docsResult || (
                        <span className="text-muted-foreground">发送后流式内容将显示于此</span>
                      )}
                    </div>
                  </div>
                </>
              )}
            </CardContent>
          </Card>

          <Card>
            <CardHeader className="flex flex-row items-start justify-between gap-3 space-y-0">
              <div>
                <CardTitle className="text-base">curl 示例</CardTitle>
                <CardDescription>
                  完整 URL 已含站点前缀（默认 /onetap）；开发者平台 base_url
                  须填同一根地址，勿只填域名 Origin。
                </CardDescription>
              </div>
              <Button
                type="button"
                size="sm"
                variant="outline"
                onClick={() => void copyText(docsCurl)}
              >
                <Copy className="mr-1 h-3.5 w-3.5" />
                复制
              </Button>
            </CardHeader>
            <CardContent>
              <pre className="overflow-x-auto rounded-md bg-muted px-3 py-2 text-[11px] leading-relaxed">
                {docsCurl}
              </pre>
            </CardContent>
          </Card>

          <p className="text-xs text-muted-foreground rounded-md border border-dashed px-3 py-2">
            需要 MCP 客户端接入时，请前往侧栏「MCP Servers」查看端点与配置。
            <Button
              type="button"
              variant="link"
              className="h-auto px-1 text-xs"
              onClick={() => onSectionChange?.('mcp')}
            >
              打开 MCP Servers
            </Button>
          </p>
        </div>
      ) : null}

      {section === 'mcp' ? (
        <PlatformMcpServersPanel
          kind="agent"
          onGotoKeys={() => onSectionChange?.('apps')}
        />
      ) : null}

      {section === 'apps' ? (
        <Card>
          <CardHeader className="flex flex-row items-start justify-between gap-3 space-y-0">
            <div>
              <CardTitle className="text-base">APP & Keys</CardTitle>
              <CardDescription>
                创建 OxAgent 应用与密钥（HTTP / MCP 共用 oxak_）；在应用卡片上授权专家供
                Playground / MCP 调用。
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
                还没有应用。创建一个后即可获得 oxak_ Key 调用已开通 OxAgent。
              </div>
            ) : (
              <ul className="space-y-3">
                {apps.map((app) => {
                  const keys = app.keys || [];
                  const activeKeyCount = keys.filter((k) => !k.revoked_at).length;
                  const keysOpen = keysOpenIds.has(app.id);
                  return (
                    <li key={app.id} className="rounded-lg border px-4 py-3">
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
                            {` · Key ${activeKeyCount}/${keys.length}`}
                          </p>
                        </div>
                        <div className="flex flex-wrap items-center gap-1">
                          <Button
                            type="button"
                            size="sm"
                            variant="outline"
                            disabled={app.status !== 'active'}
                            onClick={() => openAuthExperts(app)}
                          >
                            <Bot className="mr-1 h-3.5 w-3.5" />
                            授权专家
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
                              暂无 API Key。可点右上角「新建」生成 oxak_。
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
        <Card>
          <CardHeader className="flex flex-row flex-wrap items-start justify-between gap-3 space-y-0">
            <div>
              <CardTitle className="text-base">请求日志</CardTitle>
              <CardDescription>按应用查看对客 Agent Chat 历史</CardDescription>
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
                暂无请求日志。用 API Key 调用 Chat 后将显示于此。
              </div>
            ) : (
              <div className="space-y-3">
                <div className="overflow-hidden rounded-md border">
                  <Table className="table-fixed w-full">
                    <TableHeader>
                      <TableRow>
                        <TableHead className="w-[9.5rem]">时间</TableHead>
                        <TableHead className="w-[7rem]">应用</TableHead>
                        <TableHead className="w-[3.5rem]">方式</TableHead>
                        <TableHead>摘要</TableHead>
                        <TableHead className="w-[4.5rem]">Tokens</TableHead>
                        <TableHead className="w-[4.5rem]">耗时</TableHead>
                      </TableRow>
                    </TableHeader>
                    <TableBody>
                      {logs.map((row) => {
                        const appName =
                          row.app_name ||
                          apps.find((a) => a.id === row.app_id)?.name ||
                          '应用';
                        return (
                          <TableRow
                            key={row.id}
                            className="cursor-pointer"
                            onClick={() => setLogDetail(row)}
                          >
                            <TableCell className="truncate text-xs tabular-nums">
                              {row.created_at}
                            </TableCell>
                            <TableCell className="min-w-0 text-xs">
                              <div className="truncate font-medium" title={appName}>
                                {appName}
                              </div>
                            </TableCell>
                            <TableCell className="truncate text-xs">
                              {formatOpenInvocationVia(row.via)}
                            </TableCell>
                            <TableCell className="min-w-0">
                              <div className="flex min-w-0 items-center gap-1.5">
                                <Badge
                                  variant="secondary"
                                  className={
                                    row.ok
                                      ? 'shrink-0 bg-emerald-500/15 text-emerald-700'
                                      : 'shrink-0'
                                  }
                                >
                                  {row.status}
                                  {row.code ? ` · ${row.code}` : ''}
                                </Badge>
                                <span
                                  className="min-w-0 truncate text-[11px] text-muted-foreground"
                                  title={row.message || undefined}
                                >
                                  {row.message || '—'}
                                </span>
                              </div>
                            </TableCell>
                            <TableCell className="tabular-nums text-xs">
                              {row.total_tokens != null ? row.total_tokens : '—'}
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
                <p className="text-[11px] text-muted-foreground">
                  点击行可查看完整日志详情
                </p>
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
        open={Boolean(logDetail)}
        onOpenChange={(o) => {
          if (!o) setLogDetail(null);
        }}
      >
        <DialogContent className="max-w-lg">
          <DialogHeader>
            <DialogTitle>请求日志详情</DialogTitle>
            <DialogDescription>
              {logDetail?.created_at || '—'}
            </DialogDescription>
          </DialogHeader>
          {logDetail ? (
            <div className="grid gap-3 text-sm">
              <div className="grid grid-cols-[5.5rem_1fr] gap-x-3 gap-y-2">
                <span className="text-muted-foreground">request_id</span>
                <span className="break-all font-mono text-xs">
                  {logDetail.request_id || '—'}
                </span>
                <span className="text-muted-foreground">应用</span>
                <span className="min-w-0 break-words">
                  {logDetail.app_name ||
                    apps.find((a) => a.id === logDetail.app_id)?.name ||
                    '应用'}
                  <span className="ml-1 font-mono text-xs text-muted-foreground">
                    {logDetail.app_code ||
                      apps.find((a) => a.id === logDetail.app_id)?.app_id ||
                      `#${logDetail.app_id}`}
                  </span>
                </span>
                <span className="text-muted-foreground">方式</span>
                <span>{formatOpenInvocationVia(logDetail.via)}</span>
                <span className="text-muted-foreground">Agent</span>
                <span className="break-all font-mono text-xs">
                  {logDetail.channel_code || '—'}
                </span>
                <span className="text-muted-foreground">状态</span>
                <span>
                  <Badge
                    variant="secondary"
                    className={
                      logDetail.ok
                        ? 'bg-emerald-500/15 text-emerald-700'
                        : undefined
                    }
                  >
                    {logDetail.status}
                    {logDetail.code ? ` · ${logDetail.code}` : ''}
                  </Badge>
                </span>
                <span className="text-muted-foreground">Tokens</span>
                <span className="tabular-nums text-xs">
                  {logDetail.total_tokens != null
                    ? `${logDetail.total_tokens}（prompt ${logDetail.prompt_tokens ?? '—'} · completion ${logDetail.completion_tokens ?? '—'}）`
                    : '—'}
                </span>
                <span className="text-muted-foreground">耗时</span>
                <span className="tabular-nums">
                  {logDetail.duration_ms != null
                    ? `${logDetail.duration_ms}ms`
                    : '—'}
                </span>
              </div>
              <div className="space-y-1.5">
                <div className="text-muted-foreground">Message</div>
                <pre className="max-h-56 overflow-y-auto whitespace-pre-wrap break-words rounded-md border bg-muted/30 p-3 text-xs leading-relaxed">
                  {logDetail.message || '—'}
                </pre>
              </div>
            </div>
          ) : null}
          <DialogFooter>
            <Button type="button" variant="outline" onClick={() => setLogDetail(null)}>
              关闭
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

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
                placeholder="例如：联调环境、生产网关"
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
            setEntitledCodes(new Set());
            setEntitling(null);
          }
        }}
      >
        <DialogContent className="flex max-h-[min(90vh,640px)] flex-col gap-0 overflow-hidden p-0 sm:max-w-lg">
          <DialogHeader className="shrink-0 border-b px-6 py-4">
            <DialogTitle>
              授权专家
              {authApp ? ` · ${authApp.name}` : ''}
            </DialogTitle>
          </DialogHeader>
          <div className="min-h-0 flex-1 space-y-3 overflow-y-auto px-6 py-4">
            <p className="text-xs text-muted-foreground">
              仅展示本账号已在「工具 → 专家」开通的 OxAgent。授权后可供 Playground / MCP /
              HTTP 调用。
            </p>
            {userExpertsLoading || entsLoading ? (
              <div className="flex items-center justify-center gap-2 py-10 text-sm text-muted-foreground">
                <Loader2 className="h-4 w-4 animate-spin" />
                加载中…
              </div>
            ) : enabledUserExperts.length === 0 ? (
              <div className="rounded-lg border border-dashed px-4 py-8 text-center text-sm text-muted-foreground">
                尚未开通任何已上架专家。请先到「工具 → 专家」开通。
              </div>
            ) : (
              <ul className="space-y-2">
                {enabledUserExperts.map((item) => {
                  const entitled = entitledCodes.has(item.id);
                  return (
                    <li
                      key={item.id}
                      className="flex flex-wrap items-center justify-between gap-2 rounded-lg border px-3 py-2.5"
                    >
                      <div className="flex min-w-0 flex-1 items-center gap-2.5">
                        <AgentAvatar
                          avatarUrl={item.avatar_url}
                          size="sm"
                          alt={item.name}
                        />
                        <div className="min-w-0 space-y-0.5">
                          <div className="flex flex-wrap items-center gap-1.5">
                            <p className="truncate text-sm font-medium">
                              {item.name}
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
                      </div>
                      {entitled ? (
                        <Button
                          type="button"
                          size="sm"
                          variant="outline"
                          disabled={entitling === item.id}
                          onClick={() => void handleRevokeExpert(item.id)}
                        >
                          {entitling === item.id ? (
                            <Loader2 className="h-4 w-4 animate-spin" />
                          ) : (
                            '取消'
                          )}
                        </Button>
                      ) : (
                        <Button
                          type="button"
                          size="sm"
                          disabled={entitling === item.id}
                          onClick={() => void handleEntitle(item.id)}
                        >
                          {entitling === item.id ? (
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
                placeholder="例如：知识库联调"
                maxLength={128}
              />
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
                placeholder="例如：知识库联调"
                maxLength={128}
              />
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
            明文仅展示一次，关闭后无法再次查看。请立即复制保存（oxak_…）。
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
