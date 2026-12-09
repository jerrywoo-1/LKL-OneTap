'use client';

import { useCallback, useEffect, useMemo, useState } from 'react';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Label } from '@/components/ui/label';
import { Switch } from '@/components/ui/switch';
import { Textarea } from '@/components/ui/textarea';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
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
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui/table';
import { ChevronDown, Info, Loader2, Play, Copy, RefreshCw } from 'lucide-react';
import { toast } from 'sonner';
import { cn } from '@/lib/utils';
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from '@/components/ui/tooltip';
import { apiPath, browserPublicSiteBase } from '@/lib/app-base-path';
import { OpenApiEndpointBanner } from '@/components/platform/open-api-endpoint-banner';

type CatalogTool = {
  id: string;
  label: string;
  api_id: string;
  side_effect: string;
  triggers: string[];
};

type CatalogItem = {
  id: string;
  displayName: string;
  description: string;
  tools: CatalogTool[];
  max_amount_fen: number;
  help_suggestions: string[];
};

type AppKey = {
  id: number;
  key_prefix: string;
  name: string;
  revoked_at: string | null;
};

type SkillAppRow = {
  id: number;
  name: string;
  status: 'active' | 'disabled';
  keys: AppKey[];
};

type Props = {
  onGotoApps?: () => void;
  onGotoMcp?: () => void;
};

async function copyText(text: string) {
  try {
    await navigator.clipboard.writeText(text);
    toast.success('已复制');
  } catch {
    window.prompt('复制以下内容', text);
  }
}

function newSessionId() {
  if (typeof crypto !== 'undefined' && crypto.randomUUID) {
    return `sess_${crypto.randomUUID().replace(/-/g, '').slice(0, 24)}`;
  }
  return `sess_${Date.now().toString(16)}`;
}

const RESPONSE_FIELDS: Array<{ field: string; desc: string }> = [
  { field: 'success', desc: '平台侧是否受理成功（业务码另见 code）' },
  { field: 'request_id', desc: '本次请求 ID' },
  { field: 'session_id', desc: '会话 ID，多轮请原样带回' },
  { field: 'status', desc: 'ok / dry_run / needs_confirm / error' },
  { field: 'message', desc: '说明文案；待确认时可回复「确认」' },
  { field: 'data', desc: '业务摘要（如单号、收银台链接）' },
  { field: 'request_params', desc: '平台组参结果（调试用）' },
  { field: 'context', desc: '服务端也会写入会话，一般无需客户自管' },
];

/** 入参标签：对齐调试中心请求参数名（蓝/绿胶囊 + 字段名 + 说明 tooltip） */
function ParamFieldLabel({
  title,
  name,
  htmlFor,
  optional,
}: {
  title: string;
  name: string;
  htmlFor?: string;
  optional?: boolean;
}) {
  const pill = (
    <span
      className={cn(
        'inline-flex items-center gap-1 rounded px-1.5 py-0.5 font-mono text-xs font-medium',
        optional
          ? 'bg-emerald-100 text-emerald-700 dark:bg-emerald-900/30 dark:text-emerald-400'
          : 'bg-blue-100 text-blue-700 dark:bg-blue-900/30 dark:text-blue-400'
      )}
    >
      {name}
      <Info className="h-3 w-3 flex-shrink-0 opacity-50" />
    </span>
  );

  return (
    <Label htmlFor={htmlFor} className="flex flex-wrap items-center gap-1.5 font-normal">
      <Tooltip>
        <TooltipTrigger asChild>
          <button type="button" className="inline-flex cursor-help border-0 bg-transparent p-0">
            {pill}
          </button>
        </TooltipTrigger>
        <TooltipContent
          side="top"
          className="max-w-[280px] bg-gray-900 text-xs text-white dark:bg-gray-100 dark:text-gray-900"
        >
          <p>{title}</p>
        </TooltipContent>
      </Tooltip>
      {!optional ? <span className="text-xs text-red-500">*</span> : null}
    </Label>
  );
}

export function SkillOpenPlayground({ onGotoApps, onGotoMcp }: Props) {
  const [tab, setTab] = useState('config');
  const [appsLoading, setAppsLoading] = useState(true);
  const [catalogLoading, setCatalogLoading] = useState(true);
  const [apps, setApps] = useState<SkillAppRow[]>([]);
  const [catalog, setCatalog] = useState<CatalogItem[]>([]);
  const [entitledIds, setEntitledIds] = useState<string[]>([]);

  const [appId, setAppId] = useState('');
  const [skillId, setSkillId] = useState('');
  const [sessionId, setSessionId] = useState(() => newSessionId());
  const [message, setMessage] = useState('帮我下一笔 1 分的收银台测试单');
  const [dryRun, setDryRun] = useState(true);
  const [advancedOpen, setAdvancedOpen] = useState(false);

  const [running, setRunning] = useState(false);
  const [lastSentMessage, setLastSentMessage] = useState('');
  const [resultJson, setResultJson] = useState('');
  const [lastStatus, setLastStatus] = useState<string | null>(null);
  const [lastSummary, setLastSummary] = useState<string | null>(null);
  const [needsConfirm, setNeedsConfirm] = useState(false);
  const [pendingConfirmToken, setPendingConfirmToken] = useState('');

  const activeApps = useMemo(
    () => apps.filter((a) => a.status === 'active'),
    [apps]
  );
  const selectedApp = useMemo(
    () => activeApps.find((a) => String(a.id) === appId) || null,
    [activeApps, appId]
  );
  const playableCatalog = useMemo(() => {
    const set = new Set(entitledIds);
    return catalog.filter((s) => set.has(s.id));
  }, [catalog, entitledIds]);
  const selectedSkill = useMemo(
    () => playableCatalog.find((s) => s.id === skillId) || null,
    [playableCatalog, skillId]
  );
  const activeKeyPrefix = useMemo(() => {
    const keys = (selectedApp?.keys || []).filter((k) => !k.revoked_at);
    return keys[0]?.key_prefix || null;
  }, [selectedApp]);

  const loadApps = useCallback(async () => {
    setAppsLoading(true);
    try {
      const res = await fetch(apiPath('/api/skill-apps'), { credentials: 'include' });
      const data = await res.json();
      if (!data.success) {
        toast.error(data.message || '加载应用失败');
        setApps([]);
        return;
      }
      const list = (Array.isArray(data.data) ? data.data : []) as SkillAppRow[];
      setApps(list);
      const first = list.find((a) => a.status === 'active');
      setAppId((prev) => {
        if (prev && list.some((a) => String(a.id) === prev && a.status === 'active')) {
          return prev;
        }
        return first ? String(first.id) : '';
      });
    } catch {
      toast.error('加载应用失败');
    } finally {
      setAppsLoading(false);
    }
  }, []);

  const loadCatalog = useCallback(async () => {
    setCatalogLoading(true);
    try {
      const res = await fetch(apiPath('/api/skills?catalog=1'), { credentials: 'include' });
      const data = await res.json();
      if (!data.success) {
        setCatalog([]);
        return;
      }
      setCatalog((Array.isArray(data.data) ? data.data : []) as CatalogItem[]);
    } catch {
      setCatalog([]);
    } finally {
      setCatalogLoading(false);
    }
  }, []);

  const loadEntitlements = useCallback(async (selectedAppId: string) => {
    if (!selectedAppId) {
      setEntitledIds([]);
      return;
    }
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
      setEntitledIds(data.data.map((e: { skill_id: string }) => String(e.skill_id)));
    } catch {
      setEntitledIds([]);
    }
  }, []);

  useEffect(() => {
    void loadApps();
    void loadCatalog();
  }, [loadApps, loadCatalog]);

  useEffect(() => {
    void loadEntitlements(appId);
  }, [appId, loadEntitlements]);

  useEffect(() => {
    if (!playableCatalog.length) {
      setSkillId('');
      return;
    }
    setSkillId((prev) => {
      if (prev && playableCatalog.some((s) => s.id === prev)) return prev;
      return playableCatalog.length === 1 ? playableCatalog[0].id : prev || '';
    });
  }, [playableCatalog]);

  const origin = browserPublicSiteBase();

  const curlSample = useMemo(() => {
    const keyHint = activeKeyPrefix ? `${activeKeyPrefix}…` : 'oxsk_xxx';
    const body: Record<string, unknown> = {
      message: message.trim() || '帮我下一笔测试单',
      session_id: sessionId,
    };
    if (skillId) body.skill_id = skillId;
    body.dry_run = dryRun;
    return `curl -s -X POST '${origin}/api/v1/skills/chat' \\
  -H 'Authorization: Bearer ${keyHint}' \\
  -H 'Content-Type: application/json' \\
  -d '${JSON.stringify(body, null, 2).replace(/'/g, "'\\''")}'`;
  }, [origin, message, sessionId, skillId, dryRun, activeKeyPrefix]);

  const runChat = async (overrideMessage?: string) => {
    if (!appId) {
      toast.error('请先选择应用');
      return;
    }
    const msg = (overrideMessage ?? message).trim();
    if (!msg) {
      toast.error('请填写要说的话');
      return;
    }

    setRunning(true);
    setLastSentMessage(msg);
    setLastSummary(null);
    try {
      const res = await fetch(apiPath(`/api/skill-apps/${appId}/chat`), {
        method: 'POST',
        credentials: 'include',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          message: msg,
          session_id: sessionId,
          skill_id: skillId || undefined,
          dry_run: dryRun,
          confirm_token:
            msg === '确认' || /^确认/.test(msg)
              ? pendingConfirmToken || undefined
              : undefined,
        }),
      });
      const data = await res.json();
      setResultJson(JSON.stringify(data, null, 2));
      setLastStatus(typeof data.status === 'string' ? data.status : null);
      setLastSummary(
        typeof data.message === 'string' && data.message
          ? data.message
          : data.success
            ? '已完成'
            : '调用失败'
      );
      if (typeof data.session_id === 'string' && data.session_id) {
        setSessionId(data.session_id);
      }
      const pending = data.status === 'needs_confirm';
      setNeedsConfirm(pending);
      if (pending && data.pending?.confirm_token) {
        setPendingConfirmToken(String(data.pending.confirm_token));
      }
      if (data.success && data.status === 'ok') {
        setPendingConfirmToken('');
        setNeedsConfirm(false);
      }
      // 拿到结果后再跳到运行结果，过程更直观
      setTab('result');
      if (pending) {
        toast.message('需要确认', {
          description: '可点「确认执行」，或把输入改成「确认」再发送',
        });
      } else if (!data.success && data.status === 'error') {
        toast.error(data.message || '调用失败');
      } else {
        toast.success(data.message || '已完成');
      }
    } catch {
      setLastStatus('error');
      setLastSummary('请求失败');
      setResultJson(
        JSON.stringify(
          { success: false, status: 'error', message: '请求失败' },
          null,
          2
        )
      );
      setTab('result');
      toast.error('请求失败');
    } finally {
      setRunning(false);
    }
  };

  const statusBadgeClass = (status: string | null) => {
    if (status === 'ok' || status === 'dry_run') {
      return 'bg-emerald-500/15 text-emerald-700 hover:bg-emerald-500/15';
    }
    if (status === 'needs_confirm') {
      return 'bg-amber-500/15 text-amber-800 hover:bg-amber-500/15';
    }
    if (status === 'error') {
      return 'bg-destructive/15 text-destructive hover:bg-destructive/15';
    }
    return '';
  };

  return (
    <div className="space-y-4">
      <Card>
        <CardHeader className="pb-3">
          <div className="flex flex-wrap items-start justify-between gap-2">
            <div>
              <CardTitle className="text-base">Skill Chat Playground</CardTitle>
              <CardDescription>
                像站内会话一样说话即可。平台自动选工具、组参并记住多轮上下文；写操作回复「确认」即可。
              </CardDescription>
            </div>
            <Button
              type="button"
              size="sm"
              variant="outline"
              onClick={() => {
                void loadApps();
                void loadCatalog();
                void loadEntitlements(appId);
              }}
            >
              <RefreshCw className="mr-1 h-3.5 w-3.5" />
              刷新
            </Button>
          </div>
        </CardHeader>
        <CardContent className="space-y-4">
          <OpenApiEndpointBanner
            path="/api/v1/skills/chat"
            hint="外部用 oxsk_ 调根地址下的固定路径；站内 Playground 走登录态，不暴露明文 Key。"
          />
          <div className="grid gap-4 lg:grid-cols-2">
            <div className="min-w-0">
              <Tabs value={tab} onValueChange={setTab}>
                <TabsList className="mb-3 h-auto flex-wrap justify-start gap-1">
                  <TabsTrigger value="guide">说明</TabsTrigger>
                  <TabsTrigger value="config">对话</TabsTrigger>
                  <TabsTrigger value="response">返参</TabsTrigger>
                  <TabsTrigger value="result" disabled={running && !resultJson}>
                    运行结果
                    {running ? (
                      <Loader2 className="ml-1.5 h-3 w-3 animate-spin" />
                    ) : lastStatus ? (
                      <Badge
                        variant="secondary"
                        className={cn(
                          'ml-1.5 font-normal text-[10px]',
                          statusBadgeClass(lastStatus)
                        )}
                      >
                        {lastStatus}
                      </Badge>
                    ) : null}
                  </TabsTrigger>
                </TabsList>

                {running ? (
                  <div className="mb-3 flex items-center gap-2 rounded-md border border-primary/20 bg-primary/5 px-3 py-2 text-xs text-muted-foreground">
                    <Loader2 className="h-3.5 w-3.5 animate-spin text-primary" />
                    正在调用 Skill…
                    {lastSentMessage ? (
                      <span className="truncate text-foreground/80">
                        「{lastSentMessage}」
                      </span>
                    ) : null}
                  </div>
                ) : null}

                <TabsContent
                  value="guide"
                  className="mt-0 space-y-3 text-sm text-muted-foreground"
                >
                  <ol className="list-decimal space-y-1.5 pl-4">
                    <li>在「APP & Keys」创建应用并开通 Skill。</li>
                    <li>
                      调用固定地址{' '}
                      <code className="rounded bg-muted px-1">POST /api/v1/skills/chat</code>
                      ，主要传 <code className="rounded bg-muted px-1">message</code>。
                    </li>
                    <li>多轮带回同一 <code className="rounded bg-muted px-1">session_id</code>。</li>
                    <li>写操作若需确认，再发一条「确认」即可。</li>
                    <li>
                      若走 MCP，请到侧栏「MCP Servers」查看端点与配置（同一 APP & Keys）。
                      {onGotoMcp ? (
                        <button
                          type="button"
                          className="ml-1 text-primary underline-offset-2 hover:underline"
                          onClick={onGotoMcp}
                        >
                          打开 MCP Servers
                        </button>
                      ) : null}
                    </li>
                  </ol>
                  <p className="text-xs rounded-md border px-3 py-2">
                    高级确定式接口仍可用{' '}
                    <code className="rounded bg-muted px-1">/api/v1/skills/invoke</code>
                    （自行传 tool_id / params）。
                  </p>
                  <div className="rounded-md border p-3 space-y-1 text-xs font-mono">
                    <p>POST {origin}/api/v1/skills/chat</p>
                    <p>GET {origin}/api/v1/skills</p>
                    <p>POST {origin}/api/v1/skills/invoke（高级）</p>
                  </div>
                </TabsContent>

                <TabsContent value="config" className="mt-0 space-y-3">
                  <div className="space-y-1.5">
                    <ParamFieldLabel title="应用" name="api_key" />
                    {appsLoading ? (
                      <p className="text-xs text-muted-foreground flex items-center gap-1">
                        <Loader2 className="h-3.5 w-3.5 animate-spin" /> 加载应用…
                      </p>
                    ) : activeApps.length === 0 ? (
                      <div className="rounded-md border border-dashed px-3 py-4 text-xs text-muted-foreground">
                        暂无可用应用。
                        {onGotoApps ? (
                          <button
                            type="button"
                            className="ml-1 text-primary underline-offset-2 hover:underline"
                            onClick={onGotoApps}
                          >
                            去创建
                          </button>
                        ) : null}
                      </div>
                    ) : (
                      <Select value={appId} onValueChange={setAppId}>
                        <SelectTrigger className="w-full">
                          <SelectValue placeholder="选择应用" />
                        </SelectTrigger>
                        <SelectContent>
                          {activeApps.map((a) => {
                            const prefix =
                              a.keys?.find((k) => !k.revoked_at)?.key_prefix ||
                              '无 Key';
                            return (
                              <SelectItem key={a.id} value={String(a.id)}>
                                {a.name}（{prefix}…）
                              </SelectItem>
                            );
                          })}
                        </SelectContent>
                      </Select>
                    )}
                  </div>

                  <div className="space-y-1.5">
                    <ParamFieldLabel title="Skill" name="skill_id" optional />
                    {catalogLoading ? (
                      <p className="text-xs text-muted-foreground flex items-center gap-1">
                        <Loader2 className="h-3.5 w-3.5 animate-spin" /> 加载…
                      </p>
                    ) : playableCatalog.length === 0 ? (
                      <div className="rounded-md border border-dashed px-3 py-3 text-xs text-muted-foreground space-y-1">
                        <p>
                          当前应用尚未授权任何 Skill。请先在「工具 → 技能」开通，再到「APP & Keys」授权给本应用。
                        </p>
                        {onGotoApps ? (
                          <button
                            type="button"
                            className="text-primary underline-offset-2 hover:underline"
                            onClick={onGotoApps}
                          >
                            去 APP & Keys 授权
                          </button>
                        ) : null}
                      </div>
                    ) : (
                      <Select
                        value={skillId || '__auto__'}
                        onValueChange={(v) => setSkillId(v === '__auto__' ? '' : v)}
                      >
                        <SelectTrigger className="w-full">
                          <SelectValue placeholder="自动选择" />
                        </SelectTrigger>
                        <SelectContent>
                          <SelectItem value="__auto__">自动（按已开通路由）</SelectItem>
                          {playableCatalog.map((s) => (
                            <SelectItem key={s.id} value={s.id}>
                              {s.displayName || s.id}
                            </SelectItem>
                          ))}
                        </SelectContent>
                      </Select>
                    )}
                  </div>

                  <div className="space-y-1.5">
                    <ParamFieldLabel
                      title="对话内容"
                      name="message"
                      htmlFor="pg-message"
                    />
                    <Textarea
                      id="pg-message"
                      value={message}
                      onChange={(e) => setMessage(e.target.value)}
                      placeholder="例如：帮我下一笔 0.55 元的测试单"
                      className="min-h-[100px] text-sm"
                      disabled={running}
                      onKeyDown={(e) => {
                        if ((e.metaKey || e.ctrlKey) && e.key === 'Enter') {
                          e.preventDefault();
                          if (!running && appId && message.trim()) void runChat();
                        }
                      }}
                    />
                    <p className="text-[11px] text-muted-foreground">
                      ⌘/Ctrl + Enter 发送
                    </p>
                    {selectedSkill?.help_suggestions?.length ? (
                      <div className="flex flex-wrap gap-1">
                        {selectedSkill.help_suggestions.slice(0, 4).map((s) => (
                          <button
                            key={s}
                            type="button"
                            className="rounded-md border px-2 py-0.5 text-[11px] text-muted-foreground hover:bg-muted"
                            onClick={() => setMessage(s)}
                          >
                            {s}
                          </button>
                        ))}
                      </div>
                    ) : null}
                  </div>

                  <div className="space-y-1.5">
                    <ParamFieldLabel title="试跑" name="dry_run" optional />
                    <div className="flex items-center gap-2">
                      <Switch checked={dryRun} onCheckedChange={setDryRun} />
                      <p className="text-[11px] text-muted-foreground">
                        开启时只组参，不向开放平台发起请求
                      </p>
                    </div>
                  </div>

                  <Collapsible open={advancedOpen} onOpenChange={setAdvancedOpen}>
                    <CollapsibleTrigger asChild>
                      <Button
                        type="button"
                        variant="ghost"
                        size="sm"
                        className="h-8 px-2 text-xs text-muted-foreground"
                      >
                        <ChevronDown
                          className={cn(
                            'mr-1 h-3.5 w-3.5 transition-transform',
                            advancedOpen && 'rotate-180'
                          )}
                        />
                        高级：会话
                      </Button>
                    </CollapsibleTrigger>
                    <CollapsibleContent className="space-y-2 pt-1">
                      <ParamFieldLabel title="会话 ID" name="session_id" />
                      <div className="flex flex-wrap items-center gap-2">
                        <code className="rounded-full bg-muted px-2.5 py-1 font-mono text-[11px] break-all">
                          {sessionId}
                        </code>
                        <Button
                          type="button"
                          size="sm"
                          variant="outline"
                          onClick={() => {
                            setSessionId(newSessionId());
                            setNeedsConfirm(false);
                            setPendingConfirmToken('');
                            setResultJson('');
                            setLastStatus(null);
                            toast.success('已新开会话，上下文已清空');
                          }}
                        >
                          新会话
                        </Button>
                      </div>
                      <p className="text-[11px] text-muted-foreground">
                        多轮自动带回；context 由服务端维护。
                      </p>
                    </CollapsibleContent>
                  </Collapsible>

                  <div className="flex flex-wrap gap-2">
                    <Button
                      type="button"
                      disabled={running || !appId || !message.trim()}
                      onClick={() => void runChat()}
                    >
                      {running ? (
                        <Loader2 className="mr-1 h-4 w-4 animate-spin" />
                      ) : (
                        <Play className="mr-1 h-4 w-4" />
                      )}
                      {running ? '请求中…' : '发送'}
                    </Button>
                    {needsConfirm ? (
                      <Button
                        type="button"
                        variant="outline"
                        disabled={running || !appId}
                        onClick={() => {
                          setMessage('确认');
                          void runChat('确认');
                        }}
                      >
                        {running ? (
                          <Loader2 className="mr-1 h-4 w-4 animate-spin" />
                        ) : null}
                        确认执行
                      </Button>
                    ) : null}
                  </div>
                </TabsContent>

                <TabsContent value="response" className="mt-0">
                  <div className="rounded-md border overflow-x-auto">
                    <Table>
                      <TableHeader>
                        <TableRow>
                          <TableHead className="w-[160px]">字段</TableHead>
                          <TableHead>说明</TableHead>
                        </TableRow>
                      </TableHeader>
                      <TableBody>
                        {RESPONSE_FIELDS.map((row) => (
                          <TableRow key={row.field}>
                            <TableCell className="font-mono text-xs align-top">
                              {row.field}
                            </TableCell>
                            <TableCell className="text-xs text-muted-foreground">
                              {row.desc}
                            </TableCell>
                          </TableRow>
                        ))}
                      </TableBody>
                    </Table>
                  </div>
                </TabsContent>

                <TabsContent value="result" className="mt-0 space-y-3">
                  {running ? (
                    <div className="flex flex-col items-center justify-center gap-2 rounded-md border border-dashed px-4 py-16 text-sm text-muted-foreground">
                      <Loader2 className="h-5 w-5 animate-spin text-primary" />
                      <p>正在获取执行结果…</p>
                      {lastSentMessage ? (
                        <p className="max-w-sm truncate text-xs">
                          请求：{lastSentMessage}
                        </p>
                      ) : null}
                    </div>
                  ) : resultJson ? (
                    <>
                      <div className="rounded-md border px-3 py-2 space-y-1">
                        <div className="flex flex-wrap items-center gap-2">
                          {lastStatus ? (
                            <Badge
                              variant="secondary"
                              className={cn(
                                'font-normal text-[10px]',
                                statusBadgeClass(lastStatus)
                              )}
                            >
                              {lastStatus}
                            </Badge>
                          ) : null}
                          {lastStatus === 'dry_run' ? (
                            <Badge variant="outline" className="font-normal text-[10px]">
                              仅组参，未真实调用
                            </Badge>
                          ) : null}
                        </div>
                        {lastSentMessage ? (
                          <p className="text-xs text-muted-foreground">
                            发送：{lastSentMessage}
                          </p>
                        ) : null}
                        {lastSummary ? (
                          <p className="text-sm">{lastSummary}</p>
                        ) : null}
                        {needsConfirm ? (
                          <Button
                            type="button"
                            size="sm"
                            className="mt-1"
                            disabled={running || !appId}
                            onClick={() => {
                              setMessage('确认');
                              void runChat('确认');
                            }}
                          >
                            确认执行
                          </Button>
                        ) : null}
                      </div>
                      <pre className="max-h-[24rem] overflow-auto rounded-md bg-muted p-3 text-xs leading-relaxed">
                        {resultJson}
                      </pre>
                    </>
                  ) : (
                    <div className="rounded-md border border-dashed px-4 py-12 text-center text-sm text-muted-foreground">
                      发送后结果将显示在这里。
                    </div>
                  )}
                </TabsContent>
              </Tabs>
            </div>

            <div className="min-w-0 space-y-3">
              <div className="flex items-center justify-between gap-2">
                <p className="text-sm font-medium">外部对接示例（Shell）</p>
                <Button
                  type="button"
                  size="sm"
                  variant="ghost"
                  onClick={() => void copyText(curlSample)}
                >
                  <Copy className="mr-1 h-3.5 w-3.5" />
                  复制
                </Button>
              </div>
              <pre className="max-h-64 overflow-auto rounded-md bg-slate-950 p-3 text-[11px] leading-relaxed text-slate-100">
                {curlSample}
              </pre>
              <div className="rounded-md border border-dashed px-3 py-3 text-xs text-muted-foreground">
                MCP 端点、工具清单与客户端配置已迁至「MCP Servers」。
                {onGotoMcp ? (
                  <button
                    type="button"
                    className="ml-1 text-primary underline-offset-2 hover:underline"
                    onClick={onGotoMcp}
                  >
                    前往配置
                  </button>
                ) : null}
              </div>
              <div
                className={cn(
                  'rounded-md border p-3 min-h-[12rem]',
                  !resultJson && !running && 'border-dashed'
                )}
              >
                <div className="mb-2 flex items-center justify-between">
                  <p className="text-xs font-medium text-muted-foreground">
                    返回结果
                  </p>
                  {resultJson && !running ? (
                    <Button
                      type="button"
                      size="sm"
                      variant="ghost"
                      className="h-7"
                      onClick={() => void copyText(resultJson)}
                    >
                      <Copy className="h-3.5 w-3.5" />
                    </Button>
                  ) : null}
                </div>
                {running ? (
                  <div className="flex flex-col items-center justify-center gap-2 py-12 text-xs text-muted-foreground">
                    <Loader2 className="h-4 w-4 animate-spin text-primary" />
                    请求中…
                  </div>
                ) : resultJson ? (
                  <pre className="max-h-80 overflow-auto text-[11px] leading-relaxed">
                    {resultJson}
                  </pre>
                ) : (
                  <p className="py-10 text-center text-xs text-muted-foreground">
                    发送后可在此查看返回。
                  </p>
                )}
              </div>
            </div>
          </div>
        </CardContent>
      </Card>
    </div>
  );
}
