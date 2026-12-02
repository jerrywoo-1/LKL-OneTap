'use client';

import { useCallback, useEffect, useMemo, useState } from 'react';
import { Copy, KeyRound, Loader2, Server } from 'lucide-react';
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
import { Label } from '@/components/ui/label';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import {
  buildMcpClientConfig,
  mcpServersForKind,
} from '@/lib/open-api/mcp-servers';
import { AI_KIND_META, type AiCapabilityKind } from '@/lib/platform-ai-nav';
import { apiPath } from '@/lib/app-base-path';

type AppKey = {
  id: number;
  key_prefix: string;
  name: string;
  revoked_at: string | null;
};

type AppRow = {
  id: number;
  app_id: string;
  name: string;
  status: 'active' | 'disabled';
  keys: AppKey[];
};

type EntitlementItem = {
  id: string;
  label: string;
};

type PlatformMcpServersPanelProps = {
  kind: AiCapabilityKind;
  onGotoKeys?: () => void;
};

async function copyText(text: string) {
  try {
    await navigator.clipboard.writeText(text);
    toast.success('已复制');
  } catch {
    window.prompt('复制以下内容', text);
  }
}

function activeKeyPrefix(app: AppRow | null | undefined): string | null {
  if (!app) return null;
  const key = app.keys?.find((k) => !k.revoked_at);
  return key?.key_prefix || null;
}

/** 开放接入 → MCP Servers：关联应用后生成配置，并展示开通范围 */
export function PlatformMcpServersPanel({
  kind,
  onGotoKeys,
}: PlatformMcpServersPanelProps) {
  const kindMeta = AI_KIND_META[kind];
  const servers = useMemo(() => mcpServersForKind(kind), [kind]);
  const origin =
    typeof window !== 'undefined' ? window.location.origin : 'https://your-host';

  const [appsLoading, setAppsLoading] = useState(false);
  const [apps, setApps] = useState<AppRow[]>([]);
  const [appId, setAppId] = useState('');
  const [entsLoading, setEntsLoading] = useState(false);
  const [entitlements, setEntitlements] = useState<EntitlementItem[]>([]);

  const activeApps = useMemo(
    () => apps.filter((a) => a.status === 'active'),
    [apps]
  );
  const selectedApp = useMemo(
    () => activeApps.find((a) => String(a.id) === appId) || null,
    [activeApps, appId]
  );
  const keyHint = activeKeyPrefix(selectedApp);
  const bearerHint = keyHint
    ? `${keyHint}…`
    : `${kindMeta.keyPrefix}你的密钥`;

  const loadApps = useCallback(async () => {
    setAppsLoading(true);
    try {
      const url = kind === 'agent' ? '/api/agent-apps' : '/api/skill-apps';
      const res = await fetch(apiPath(url), { credentials: 'include' });
      const data = await res.json();
      if (!data.success) {
        toast.error(data.message || '加载应用失败');
        return;
      }
      const list = (Array.isArray(data.data) ? data.data : []) as AppRow[];
      setApps(list);
      const actives = list.filter((a) => a.status === 'active');
      setAppId((prev) => {
        if (prev && actives.some((a) => String(a.id) === prev)) return prev;
        return actives[0] ? String(actives[0].id) : '';
      });
    } catch {
      toast.error('加载应用失败');
    } finally {
      setAppsLoading(false);
    }
  }, [kind]);

  const loadEntitlements = useCallback(
    async (selectedAppId: string) => {
      if (!selectedAppId) {
        setEntitlements([]);
        return;
      }
      setEntsLoading(true);
      try {
        if (kind === 'agent') {
          const [entsRes, catalogRes] = await Promise.all([
            fetch(
              `/api/agent-entitlements?appId=${encodeURIComponent(selectedAppId)}`,
              { credentials: 'include' }
            ),
            fetch(apiPath('/api/agent-entitlements'), { credentials: 'include' }),
          ]);
          const entsData = await entsRes.json();
          const catalogData = await catalogRes.json();
          if (!entsData.success) {
            toast.error(entsData.message || '加载开通列表失败');
            setEntitlements([]);
            return;
          }
          const nameByCode = new Map<string, string>();
          if (catalogData.success && Array.isArray(catalogData.data)) {
            for (const item of catalogData.data as Array<{
              id?: string;
              name?: string;
            }>) {
              if (item.id) nameByCode.set(item.id, item.name || item.id);
            }
          }
          const items = (
            Array.isArray(entsData.data) ? entsData.data : []
          ) as Array<{ channel_code: string; status?: string }>;
          setEntitlements(
            items
              .filter((e) => e.status !== 'disabled')
              .map((e) => ({
                id: e.channel_code,
                label: nameByCode.get(e.channel_code) || e.channel_code,
              }))
          );
        } else {
          const res = await fetch(
            apiPath(
              `/api/skill-entitlements?appId=${encodeURIComponent(selectedAppId)}`
            ),
            { credentials: 'include' }
          );
          const data = await res.json();
          if (!data.success) {
            toast.error(data.message || '加载开通列表失败');
            setEntitlements([]);
            return;
          }
          const items = (Array.isArray(data.data) ? data.data : []) as Array<{
            skill_id: string;
            status?: string;
          }>;
          setEntitlements(
            items
              .filter((e) => e.status !== 'disabled')
              .map((e) => ({
                id: e.skill_id,
                label: e.skill_id,
              }))
          );
        }
      } catch {
        toast.error('加载开通列表失败');
        setEntitlements([]);
      } finally {
        setEntsLoading(false);
      }
    },
    [kind]
  );

  useEffect(() => {
    void loadApps();
  }, [loadApps]);

  useEffect(() => {
    void loadEntitlements(appId);
  }, [appId, loadEntitlements]);

  return (
    <div className="space-y-4">
      <Card>
        <CardHeader>
          <CardTitle className="text-base">关联应用</CardTitle>
          <CardDescription>
            MCP 与 HTTP 共用「APP & Keys」。选择应用后，下方配置会带上该应用的 Key
            前缀，并展示当前 MCP 实际可用的{' '}
            {kind === 'agent' ? 'OxAgent' : 'Skill'} 范围。
          </CardDescription>
        </CardHeader>
        <CardContent className="space-y-4">
          {appsLoading ? (
            <div className="flex items-center gap-2 text-sm text-muted-foreground">
              <Loader2 className="h-4 w-4 animate-spin" />
              加载应用…
            </div>
          ) : activeApps.length === 0 ? (
            <div className="rounded-lg border border-dashed px-4 py-6 text-center text-sm text-muted-foreground">
              还没有可用应用。
              {onGotoKeys ? (
                <Button
                  type="button"
                  variant="link"
                  className="h-auto px-1"
                  onClick={onGotoKeys}
                >
                  去创建 APP & Keys
                </Button>
              ) : null}
            </div>
          ) : (
            <div className="grid gap-4 sm:grid-cols-2">
              <div className="space-y-1.5">
                <Label>应用</Label>
                <Select value={appId || undefined} onValueChange={setAppId}>
                  <SelectTrigger>
                    <SelectValue placeholder="选择应用" />
                  </SelectTrigger>
                  <SelectContent>
                    {activeApps.map((a) => {
                      const prefix = activeKeyPrefix(a) || '无 Key';
                      return (
                        <SelectItem key={a.id} value={String(a.id)}>
                          {a.name}（{a.app_id} · {prefix}…）
                        </SelectItem>
                      );
                    })}
                  </SelectContent>
                </Select>
              </div>
              <div className="space-y-1.5">
                <Label>鉴权提示</Label>
                <div className="rounded-md border bg-muted/40 px-3 py-2 text-xs font-mono">
                  Bearer {bearerHint}
                </div>
                <p className="text-[11px] text-muted-foreground">
                  完整密钥仅在创建时展示一次；此处只回填前缀占位。
                </p>
              </div>
            </div>
          )}

          {selectedApp ? (
            <div className="space-y-2">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <p className="text-xs font-medium text-muted-foreground">
                  该应用已开通（MCP 可用范围）
                </p>
                {onGotoKeys ? (
                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    className="h-8"
                    onClick={onGotoKeys}
                  >
                    <KeyRound className="mr-1 h-3.5 w-3.5" />
                    管理 APP & Keys
                  </Button>
                ) : null}
              </div>
              {entsLoading ? (
                <div className="flex items-center gap-2 text-xs text-muted-foreground">
                  <Loader2 className="h-3.5 w-3.5 animate-spin" />
                  加载开通列表…
                </div>
              ) : entitlements.length === 0 ? (
                <div className="rounded-md border border-dashed px-3 py-4 text-xs text-muted-foreground">
                  尚未开通任何{kind === 'agent' ? '专家' : '技能'}。请先在「工具」里开通，否则 MCP 无法调用。
                </div>
              ) : (
                <div className="flex flex-wrap gap-1.5">
                  {entitlements.map((e) => (
                    <Badge key={e.id} variant="secondary" className="font-mono text-[11px]">
                      {e.label}
                      {e.label !== e.id ? (
                        <span className="ml-1 text-muted-foreground">({e.id})</span>
                      ) : null}
                    </Badge>
                  ))}
                </div>
              )}
            </div>
          ) : null}
        </CardContent>
      </Card>

      {servers.map((server) => {
        const configJson = buildMcpClientConfig(server, origin, {
          bearerHint,
        });
        const endpoint = `${origin.replace(/\/$/, '')}${server.path}`;
        return (
          <Card key={server.id}>
            <CardHeader className="flex flex-row flex-wrap items-start justify-between gap-3 space-y-0">
              <div className="min-w-0 space-y-1">
                <CardTitle className="flex items-center gap-2 text-base">
                  <Server className="h-4 w-4 text-primary shrink-0" />
                  {server.name}
                </CardTitle>
                <CardDescription>
                  {server.description}
                  {selectedApp
                    ? ` · 当前关联「${selectedApp.name}」`
                    : ' · 未关联应用（通用配置）'}
                </CardDescription>
              </div>
              <Badge variant="secondary" className="shrink-0">
                Streamable HTTP
              </Badge>
            </CardHeader>
            <CardContent className="space-y-4">
              <div className="grid gap-2 text-sm sm:grid-cols-[5.5rem_1fr]">
                <span className="text-muted-foreground">端点</span>
                <code className="break-all rounded bg-muted px-2 py-1 text-xs">
                  {endpoint}
                </code>
                <span className="text-muted-foreground">鉴权</span>
                <span className="text-xs">
                  Header{' '}
                  <code className="rounded bg-muted px-1">
                    Authorization: Bearer {bearerHint}
                  </code>
                </span>
                <span className="text-muted-foreground">主推工具</span>
                <code className="rounded bg-muted px-1 text-xs w-fit">
                  {server.primaryTool}
                </code>
              </div>

              <div className="space-y-2">
                <p className="text-xs font-medium text-muted-foreground">工具清单</p>
                <ul className="space-y-1.5 rounded-md border px-3 py-2">
                  {server.tools.map((t) => (
                    <li
                      key={t.name}
                      className="flex flex-wrap items-baseline gap-x-2 gap-y-0.5 text-xs"
                    >
                      <code className="font-mono">{t.name}</code>
                      <span className="text-muted-foreground">{t.summary}</span>
                    </li>
                  ))}
                </ul>
              </div>

              <div className="space-y-2">
                <div className="flex items-center justify-between gap-2">
                  <p className="text-xs font-medium text-muted-foreground">
                    Cursor MCP 配置
                  </p>
                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    className="h-8"
                    onClick={() => void copyText(configJson)}
                  >
                    <Copy className="mr-1 h-3.5 w-3.5" />
                    复制
                  </Button>
                </div>
                <pre className="max-h-56 overflow-auto rounded-md bg-muted px-3 py-2 text-[11px] leading-relaxed">
                  {configJson}
                </pre>
                <p className="text-[11px] text-muted-foreground">
                  {keyHint
                    ? `已填入应用 Key 前缀 ${keyHint}…，请替换为完整密钥后使用。`
                    : '请将 Authorization 中的占位符换成完整密钥。'}{' '}
                  优先使用 {server.primaryTool}。
                </p>
              </div>
            </CardContent>
          </Card>
        );
      })}
    </div>
  );
}
