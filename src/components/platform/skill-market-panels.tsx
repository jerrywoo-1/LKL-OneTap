'use client';

import { useCallback, useEffect, useMemo, useState } from 'react';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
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
  Sheet,
  SheetContent,
  SheetDescription,
  SheetFooter,
  SheetHeader,
  SheetTitle,
} from '@/components/ui/sheet';
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui/table';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { Loader2 } from 'lucide-react';
import { toast } from 'sonner';
import { SkillLogo } from '@/components/chat/skill-logo';
import { apiPath } from '@/lib/app-base-path';

type CatalogTool = {
  id: string;
  label: string;
  api_id: string;
  side_effect: string;
  require_confirm?: boolean;
  triggers?: string[];
  invoke_fields?: Array<{
    name: string;
    label: string;
    recommended: boolean;
    hint?: string;
  }>;
};

type CatalogItem = {
  id: string;
  displayName: string;
  description: string;
  category: string;
  provider?: string;
  /** 依赖连接器 id */
  connectors?: string[];
  /** 交付形态短标签 */
  deliveryHint?: string | null;
  logo?: string;
  kind: 'template' | 'assembled' | 'artifact';
  toolCount: number;
  tools: CatalogTool[];
  published_at?: string;
  max_amount_fen: number;
  help_suggestions?: string[];
};

type SkillAppRow = {
  id: number;
  name: string;
  status: 'active' | 'disabled';
};

type EntitlementRow = {
  app_id: number;
  skill_id: string;
  app_name?: string;
  created_at: string;
};

type Props = {
  onGotoApps?: () => void;
  onGotoPlayground?: () => void;
};

export function SkillMarketPanels({ onGotoApps, onGotoPlayground }: Props) {
  const [tab, setTab] = useState<'market' | 'mine'>('market');
  const [loading, setLoading] = useState(true);
  const [catalog, setCatalog] = useState<CatalogItem[]>([]);
  const [apps, setApps] = useState<SkillAppRow[]>([]);
  const [ents, setEnts] = useState<EntitlementRow[]>([]);
  const [filterAppId, setFilterAppId] = useState<string>('all');

  const [enableOpen, setEnableOpen] = useState(false);
  const [enableSkillId, setEnableSkillId] = useState('');
  const [enableAppId, setEnableAppId] = useState('');
  const [busy, setBusy] = useState(false);
  const [detailSkillId, setDetailSkillId] = useState<string | null>(null);

  const activeApps = useMemo(
    () => apps.filter((a) => a.status === 'active'),
    [apps]
  );

  const catalogMap = useMemo(() => {
    const m = new Map<string, CatalogItem>();
    for (const c of catalog) m.set(c.id, c);
    return m;
  }, [catalog]);

  const detailSkill = detailSkillId ? catalogMap.get(detailSkillId) || null : null;

  const enabledSkillIdsForFilter = useMemo(() => {
    const set = new Set<string>();
    for (const e of ents) {
      if (filterAppId === 'all' || String(e.app_id) === filterAppId) {
        set.add(e.skill_id);
      }
    }
    return set;
  }, [ents, filterAppId]);

  const mineRows = useMemo(
    () => ents.filter((e) => filterAppId === 'all' || String(e.app_id) === filterAppId),
    [ents, filterAppId]
  );

  const loadAll = useCallback(async () => {
    setLoading(true);
    try {
      const [cRes, aRes, eRes] = await Promise.all([
        fetch(apiPath('/api/skills?catalog=1'), { credentials: 'include' }),
        fetch(apiPath('/api/skill-apps'), { credentials: 'include' }),
        fetch(apiPath('/api/skill-entitlements'), { credentials: 'include' }),
      ]);
      const cData = await cRes.json();
      const aData = await aRes.json();
      const eData = await eRes.json();
      setCatalog(cData.success && Array.isArray(cData.data) ? cData.data : []);
      setApps(aData.success && Array.isArray(aData.data) ? aData.data : []);
      setEnts(eData.success && Array.isArray(eData.data) ? eData.data : []);
    } catch {
      toast.error('加载失败');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadAll();
  }, [loadAll]);

  const openEnable = (skillId: string) => {
    if (activeApps.length === 0) {
      toast.error('请先在「APP & Keys」创建应用');
      onGotoApps?.();
      return;
    }
    setEnableSkillId(skillId);
    setEnableAppId(String(activeApps[0].id));
    setEnableOpen(true);
  };

  const confirmEnable = async () => {
    if (!enableAppId || !enableSkillId) return;
    setBusy(true);
    try {
      const res = await fetch(apiPath('/api/skill-entitlements'), {
        method: 'POST',
        credentials: 'include',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          app_id: Number(enableAppId),
          skill_id: enableSkillId,
        }),
      });
      const data = await res.json();
      if (!data.success) {
        toast.error(data.message || '授权失败');
        return;
      }
      toast.success('已授权给应用，可在 Playground / MCP 中调用');
      setEnableOpen(false);
      setDetailSkillId(null);
      setTab('mine');
      await loadAll();
    } catch {
      toast.error('授权失败');
    } finally {
      setBusy(false);
    }
  };

  const disable = async (appId: number, skillId: string) => {
    if (!confirm('确认关闭该应用对此 Skill 的调用权限？')) return;
    setBusy(true);
    try {
      const res = await fetch(
        apiPath(
          `/api/skill-entitlements?appId=${appId}&skillId=${encodeURIComponent(skillId)}`
        ),
        { method: 'DELETE', credentials: 'include' }
      );
      const data = await res.json();
      if (!data.success) {
        toast.error(data.message || '关闭失败');
        return;
      }
      toast.success('已关闭');
      await loadAll();
    } catch {
      toast.error('关闭失败');
    } finally {
      setBusy(false);
    }
  };

  const isEnabledOnAnyApp = (skillId: string) =>
    ents.some((e) => e.skill_id === skillId);

  if (loading) {
    return (
      <div className="flex items-center justify-center gap-2 py-16 text-sm text-muted-foreground">
        <Loader2 className="h-4 w-4 animate-spin" />
        加载中…
      </div>
    );
  }

  return (
    <>
      <Tabs
        value={tab}
        onValueChange={(v) => setTab(v === 'mine' ? 'mine' : 'market')}
        className="space-y-4"
      >
        <TabsList>
          <TabsTrigger value="market">Skill 市场</TabsTrigger>
          <TabsTrigger value="mine">我的 Skills</TabsTrigger>
        </TabsList>

        <TabsContent value="market" className="mt-0">
          {catalog.length === 0 ? (
            <div className="rounded-lg border border-dashed px-4 py-10 text-center text-sm text-muted-foreground">
              暂无已上架 Skill。请管理员在「系统设置 → AI Agent → Skill」打开「对客上架」。
            </div>
          ) : (
            <ul className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3">
              {catalog.map((item) => {
                const enabled = isEnabledOnAnyApp(item.id);
                return (
                  <li
                    key={item.id}
                    className="flex flex-col rounded-lg border bg-card p-4 shadow-sm"
                  >
                    <div className="min-w-0 flex-1 space-y-2">
                      <div className="flex items-start gap-3">
                        <SkillLogo
                          logo={item.logo}
                          displayName={item.displayName}
                          id={item.id}
                          sizeClassName="h-11 w-11"
                        />
                        <div className="min-w-0 flex-1 space-y-1.5">
                          <div className="flex flex-wrap items-center gap-1.5">
                            <p className="text-sm font-medium leading-snug">
                              {item.displayName}
                            </p>
                            <Badge variant="outline" className="font-normal text-[10px]">
                              {item.kind === 'artifact'
                                ? '产物'
                                : item.kind === 'assembled'
                                  ? '标准包'
                                  : '模板'}
                            </Badge>
                            {enabled ? (
                              <Badge className="font-normal text-[10px] bg-emerald-500/15 text-emerald-700 hover:bg-emerald-500/15">
                                已开通
                              </Badge>
                            ) : null}
                          </div>
                          {item.description ? (
                            <p className="line-clamp-3 text-xs text-muted-foreground">
                              {item.description}
                            </p>
                          ) : (
                            <p className="text-xs text-muted-foreground/70">暂无描述</p>
                          )}
                          <p className="text-[11px] text-muted-foreground">
                            {[
                              item.provider?.trim() || null,
                              item.category || null,
                              item.deliveryHint || null,
                              item.connectors?.length
                                ? `连接器 ${item.connectors.join('/')}`
                                : null,
                              item.toolCount > 0
                                ? `${item.toolCount} 工具`
                                : null,
                            ]
                              .filter(Boolean)
                              .join(' · ')}
                          </p>
                        </div>
                      </div>
                    </div>
                    <div className="mt-4 grid grid-cols-2 gap-2">
                      <Button
                        type="button"
                        size="sm"
                        variant="outline"
                        onClick={() => setDetailSkillId(item.id)}
                      >
                        详情
                      </Button>
                      <Button
                        type="button"
                        size="sm"
                        variant={enabled ? 'outline' : 'default'}
                        disabled={busy}
                        onClick={() => openEnable(item.id)}
                      >
                        {enabled ? '授权到其他应用' : '授权给应用'}
                      </Button>
                    </div>
                  </li>
                );
              })}
            </ul>
          )}
        </TabsContent>

        <TabsContent value="mine" className="mt-0">
          <Card>
            <CardHeader className="flex flex-row flex-wrap items-start justify-between gap-3 space-y-0">
              <div>
                <CardTitle className="text-base">我的 Skills</CardTitle>
                <CardDescription>
                  已授权给应用的 Skill 才可 Open API / MCP 调用。请先在「工具 → 技能」开通账号，再到此授权给应用。
                </CardDescription>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <Select value={filterAppId} onValueChange={setFilterAppId}>
                  <SelectTrigger className="h-8 w-[11rem] text-xs">
                    <SelectValue placeholder="全部应用" />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="all">全部应用</SelectItem>
                    {activeApps.map((a) => (
                      <SelectItem key={a.id} value={String(a.id)}>
                        {a.name}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
                {onGotoPlayground ? (
                  <Button type="button" size="sm" variant="outline" onClick={onGotoPlayground}>
                    去 Playground
                  </Button>
                ) : null}
              </div>
            </CardHeader>
            <CardContent>
              {mineRows.length === 0 ? (
                <div className="rounded-lg border border-dashed px-4 py-10 text-center text-sm text-muted-foreground">
                  {enabledSkillIdsForFilter.size === 0
                    ? '尚未授权任何 Skill 给应用。'
                    : '当前筛选下无授权记录。'}
                </div>
              ) : (
                <ul className="space-y-3">
                  {mineRows.map((e) => {
                    const skill = catalogMap.get(e.skill_id);
                    return (
                      <li
                        key={`${e.app_id}-${e.skill_id}`}
                        className="rounded-lg border px-4 py-3 flex flex-wrap items-start justify-between gap-2"
                      >
                        <div className="min-w-0 flex items-start gap-2.5">
                          <SkillLogo
                            logo={skill?.logo}
                            displayName={skill?.displayName || e.skill_id}
                            id={e.skill_id}
                            sizeClassName="h-9 w-9"
                          />
                          <div className="min-w-0 space-y-1">
                          <p className="text-sm font-medium">
                            {skill?.displayName || e.skill_id}
                          </p>
                          <p className="font-mono text-[10px] text-muted-foreground">
                            {e.skill_id} · 应用 {e.app_name || `#${e.app_id}`} · 授权于{' '}
                            {e.created_at}
                          </p>
                          </div>
                        </div>
                        <div className="flex shrink-0 gap-1">
                          {skill ? (
                            <Button
                              type="button"
                              size="sm"
                              variant="ghost"
                              onClick={() => setDetailSkillId(e.skill_id)}
                            >
                              详情
                            </Button>
                          ) : null}
                          <Button
                            type="button"
                            size="sm"
                            variant="ghost"
                            className="text-destructive"
                            disabled={busy}
                            onClick={() => void disable(e.app_id, e.skill_id)}
                          >
                            关闭
                          </Button>
                        </div>
                      </li>
                    );
                  })}
                </ul>
              )}
            </CardContent>
          </Card>
        </TabsContent>
      </Tabs>

      <Sheet
        open={Boolean(detailSkill)}
        onOpenChange={(o) => {
          if (!o) setDetailSkillId(null);
        }}
      >
        <SheetContent
          side="right"
          className="flex w-full flex-col gap-0 p-0 sm:max-w-xl"
        >
          {detailSkill ? (
            <>
              <SheetHeader className="shrink-0 border-b px-5 py-4 text-left">
                <div className="flex items-start gap-3 pr-6">
                  <SkillLogo
                    logo={detailSkill.logo}
                    displayName={detailSkill.displayName}
                    id={detailSkill.id}
                    sizeClassName="h-12 w-12 text-base"
                  />
                  <div className="min-w-0 space-y-1">
                    <div className="flex flex-wrap items-center gap-1.5">
                      <SheetTitle className="text-base">
                        {detailSkill.displayName}
                      </SheetTitle>
                      <Badge variant="outline" className="font-normal text-[10px]">
                        {detailSkill.kind === 'artifact'
                          ? '产物'
                          : detailSkill.kind === 'assembled'
                            ? '标准包'
                            : '模板'}
                      </Badge>
                      {isEnabledOnAnyApp(detailSkill.id) ? (
                        <Badge className="font-normal text-[10px] bg-emerald-500/15 text-emerald-700 hover:bg-emerald-500/15">
                          已开通
                        </Badge>
                      ) : null}
                    </div>
                    <SheetDescription className="font-mono text-[11px]">
                      {[
                        detailSkill.id,
                        detailSkill.provider?.trim() || null,
                        detailSkill.category || null,
                      ]
                        .filter(Boolean)
                        .join(' · ')}
                    </SheetDescription>
                    {detailSkill.connectors?.length ? (
                      <p className="text-[11px] text-muted-foreground">
                        依赖连接器 ·{' '}
                        <span className="font-mono">
                          {detailSkill.connectors.join(', ')}
                        </span>
                      </p>
                    ) : null}
                  </div>
                </div>
              </SheetHeader>

              <div className="min-h-0 flex-1 space-y-5 overflow-y-auto px-5 py-4">
                <section className="space-y-1.5">
                  <h3 className="text-xs font-semibold text-foreground">能做什么</h3>
                  <p className="text-sm leading-relaxed text-muted-foreground whitespace-pre-wrap">
                    {detailSkill.description || '暂无描述'}
                  </p>
                </section>

                {(detailSkill.help_suggestions?.length || 0) > 0 ? (
                  <section className="space-y-2">
                    <h3 className="text-xs font-semibold text-foreground">
                      推荐话术
                    </h3>
                    <ul className="space-y-1.5">
                      {detailSkill.help_suggestions!.map((s) => (
                        <li
                          key={s}
                          className="rounded-md border bg-muted/30 px-3 py-2 text-xs text-foreground"
                        >
                          「{s}」
                        </li>
                      ))}
                    </ul>
                  </section>
                ) : null}

                <section className="space-y-2">
                  <h3 className="text-xs font-semibold text-foreground">运行约束</h3>
                  <ul className="space-y-1.5 text-xs text-muted-foreground">
                    <li>
                      金额上限{' '}
                      <span className="font-medium text-foreground">
                        {detailSkill.max_amount_fen} 分
                      </span>
                      （{(detailSkill.max_amount_fen / 100).toFixed(2)} 元）
                    </li>
                    <li>凭证与商户参数复用应用绑定的调试配置（测试环境）</li>
                    <li>
                      写操作
                      {detailSkill.tools.some((t) => t.require_confirm)
                        ? '（关单 / 退款等）需二次确认'
                        : '按工具定义执行；查询类可直接调用'}
                    </li>
                    <li>
                      授权给应用后可通过 HTTP Chat / MCP（
                      <code className="rounded bg-muted px-1">skill_chat</code>
                      ）自然语言调用
                    </li>
                  </ul>
                </section>

                <section className="space-y-2">
                  <h3 className="text-xs font-semibold text-foreground">
                    业务工具
                  </h3>
                  {detailSkill.tools.length === 0 ? (
                    <p className="text-xs text-muted-foreground">
                      暂无固定工具
                      {detailSkill.connectors?.length
                        ? `（经连接器 ${detailSkill.connectors.join('/')} 动态调用）`
                        : '（指导类）'}
                    </p>
                  ) : (
                    <div className="overflow-hidden rounded-md border">
                      <Table>
                        <TableHeader>
                          <TableRow>
                            <TableHead>工具</TableHead>
                            <TableHead className="w-[4.5rem]">类型</TableHead>
                          </TableRow>
                        </TableHeader>
                        <TableBody>
                          {detailSkill.tools.map((t) => (
                            <TableRow key={t.id}>
                              <TableCell className="align-top text-xs">
                                <div className="font-medium">{t.label}</div>
                                <div className="font-mono text-[10px] text-muted-foreground">
                                  {t.id}
                                  {t.api_id && t.api_id !== t.id ? (
                                    <span className="text-muted-foreground/70">
                                      {' '}
                                      · {t.api_id}
                                    </span>
                                  ) : null}
                                </div>
                                {t.triggers && t.triggers.length > 0 ? (
                                  <div className="mt-1 flex flex-wrap gap-1">
                                    {t.triggers.slice(0, 4).map((tr) => (
                                      <Badge
                                        key={tr}
                                        variant="secondary"
                                        className="font-normal text-[10px]"
                                      >
                                        {tr}
                                      </Badge>
                                    ))}
                                  </div>
                                ) : null}
                              </TableCell>
                              <TableCell className="align-top text-xs">
                                {t.side_effect === 'write' ? '写' : '读'}
                                {t.require_confirm ? ' · 确认' : ''}
                              </TableCell>
                            </TableRow>
                          ))}
                        </TableBody>
                      </Table>
                    </div>
                  )}
                  <p className="text-[11px] text-muted-foreground">
                    出站经声明的连接器；过渡期逻辑 tool 键仅作排障参考，不以 API
                    清单为主展示。
                  </p>
                </section>

                <section className="space-y-2">
                  <h3 className="text-xs font-semibold text-foreground">
                    典型调用路径
                  </h3>
                  <ol className="list-decimal space-y-1 pl-4 text-xs text-muted-foreground">
                    <li>在「APP & Keys」创建应用并生成密钥</li>
                    <li>在「工具 → 技能」开通账号，再授权到该应用</li>
                    <li>
                      HTTP：
                      <code className="rounded bg-muted px-1">POST /api/v1/skills/chat</code>
                      ；或 MCP：
                      <code className="rounded bg-muted px-1">skill_chat</code>
                    </li>
                    <li>多轮带回 session_id；写操作按提示回复「确认」</li>
                  </ol>
                </section>
              </div>

              <SheetFooter className="shrink-0 border-t px-5 py-3 sm:flex-row sm:justify-end">
                <Button
                  type="button"
                  variant="outline"
                  onClick={() => setDetailSkillId(null)}
                >
                  关闭
                </Button>
                <Button
                  type="button"
                  disabled={busy}
                  onClick={() => openEnable(detailSkill.id)}
                >
                  {isEnabledOnAnyApp(detailSkill.id)
                    ? '授权到其他应用'
                    : '授权给应用'}
                </Button>
              </SheetFooter>
            </>
          ) : null}
        </SheetContent>
      </Sheet>

      <Dialog open={enableOpen} onOpenChange={setEnableOpen}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>授权 Skill 给应用</DialogTitle>
          </DialogHeader>
          <div className="space-y-3 py-2">
            <p className="text-sm text-muted-foreground font-mono">{enableSkillId}</p>
            <div className="space-y-1.5">
              <Label>授权到应用</Label>
              <Select value={enableAppId} onValueChange={setEnableAppId}>
                <SelectTrigger>
                  <SelectValue />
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
          </div>
          <DialogFooter>
            <Button type="button" variant="outline" onClick={() => setEnableOpen(false)}>
              取消
            </Button>
            <Button type="button" disabled={busy} onClick={() => void confirmEnable()}>
              {busy ? <Loader2 className="h-4 w-4 animate-spin" /> : '确认授权'}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  );
}
