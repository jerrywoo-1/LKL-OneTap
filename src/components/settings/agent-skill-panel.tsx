'use client';

import { useCallback, useEffect, useMemo, useState } from 'react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Switch } from '@/components/ui/switch';
import { Badge } from '@/components/ui/badge';
import { Textarea } from '@/components/ui/textarea';
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from '@/components/ui/card';
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui/table';
import {
  Dialog,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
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
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { Checkbox } from '@/components/ui/checkbox';
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from '@/components/ui/tooltip';
import { cn } from '@/lib/utils';
import type { SkillDefinition } from '@/lib/skills/skill-definition';
import {
  Loader2,
  Plus,
  RefreshCw,
  Sparkles,
  Trash2,
  Play,
  Settings2,
  History,
  Upload,
} from 'lucide-react';
import { toast } from 'sonner';
import { SkillLogo } from '@/components/chat/skill-logo';
import { SkillPackageBrowser } from '@/components/settings/skill-package-browser';
import type { SkillPackageFileNode } from '@/lib/skills/skill-package-storage';
import { apiPath, withAppBasePath } from '@/lib/app-base-path';

type SkillAdminRow = {
  id: string;
  displayName: string;
  description: string;
  category: string;
  kind: 'template' | 'assembled' | 'artifact';
  source?: 'builtin_template' | 'platform_assembled' | 'imported_package';
  version?: string | null;
  package_hash?: string | null;
  config: {
    enabled: boolean;
    published: boolean;
    published_at: string | null;
    env: 'test';
    max_amount_fen: number;
    require_confirm_close: boolean;
    require_confirm_refund: boolean;
  };
  tools: Array<{
    name: string;
    api_id: string;
    id?: string;
    require_confirm?: boolean;
    side_effect?: string;
  }>;
  definition: SkillDefinition;
  stats: {
    total: number;
    success: number;
    fail: number;
    delivery?: {
      delivered: number;
      running: number;
      needsHuman: number;
      failed: number;
      blocked: number;
    };
  };
};

type InvocationRow = {
  id: number;
  skill_id: string;
  tool_name: string;
  api_id: string;
  ok: boolean;
  code: string | null;
  created_at: string;
};

type ApiDocLite = {
  apiId: string;
  name: string;
  path: string;
  category: string;
  publishStatus?: string;
};

type AgentSkillPanelProps = {
  onOpenSkillDetail?: (skillId: string) => void;
};

export function AgentSkillPanel({ onOpenSkillDetail }: AgentSkillPanelProps = {}) {
  const [loading, setLoading] = useState(true);
  const [savingId, setSavingId] = useState<string | null>(null);
  const [skills, setSkills] = useState<SkillAdminRow[]>([]);
  const [recent, setRecent] = useState<InvocationRow[]>([]);
  const [invPage, setInvPage] = useState(1);
  const [invPageSize, setInvPageSize] = useState(20);
  const [invTotal, setInvTotal] = useState(0);
  const [invSkillFilter, setInvSkillFilter] = useState<string>('all');
  const [invLoading, setInvLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [mainTab, setMainTab] = useState<'list' | 'invocations'>('list');

  const [createOpen, setCreateOpen] = useState(false);
  const [importOpen, setImportOpen] = useState(false);
  const [importFile, setImportFile] = useState<File | null>(null);
  const [importPreview, setImportPreview] = useState<{
    ok: boolean;
    exists: boolean;
    issues: Array<{ level: string; code: string; message: string }>;
    definition?: {
      id: string;
      displayName: string;
      version?: string;
      tools: Array<{ id: string; api_id: string; label: string }>;
    };
    package_hash?: string;
    files?: SkillPackageFileNode[];
  } | null>(null);
  const [importBusy, setImportBusy] = useState(false);
  const [createId, setCreateId] = useState('');
  const [createName, setCreateName] = useState('');
  const [createDesc, setCreateDesc] = useState('');
  const [apiDocs, setApiDocs] = useState<ApiDocLite[]>([]);
  const [selectedApiIds, setSelectedApiIds] = useState<string[]>([]);
  const [apiLoading, setApiLoading] = useState(false);
  const [creating, setCreating] = useState(false);

  const [tryOpen, setTryOpen] = useState(false);
  const [trySkillId, setTrySkillId] = useState('');
  const [tryToolId, setTryToolId] = useState('');
  const [deleteTarget, setDeleteTarget] = useState<SkillAdminRow | null>(null);
  const [deleting, setDeleting] = useState(false);
  const [tryOverrides, setTryOverrides] = useState('{}');
  const [tryRunning, setTryRunning] = useState(false);
  const [tryResult, setTryResult] = useState<string>('');

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await fetch(apiPath('/api/skills?manage=1'), { credentials: 'include' });
      const data = await res.json();
      if (!data.success) {
        setError(data.message || '加载失败');
        setSkills([]);
        return;
      }
      setSkills((data.data?.skills || []) as SkillAdminRow[]);
    } catch {
      setError('加载 Skills 管理数据失败');
    } finally {
      setLoading(false);
    }
  }, []);

  const loadInvocations = useCallback(
    async (opts?: { page?: number }) => {
      const page = opts?.page ?? invPage;
      setInvLoading(true);
      try {
        const params = new URLSearchParams({
          manage: '1',
          section: 'invocations',
          page: String(page),
          pageSize: String(invPageSize),
        });
        if (invSkillFilter && invSkillFilter !== 'all') {
          params.set('skillId', invSkillFilter);
        }
        const res = await fetch(apiPath(`/api/skills?${params}`), { credentials: 'include' });
        const data = await res.json();
        if (!data.success) {
          toast.error(data.message || '加载调用记录失败');
          setRecent([]);
          setInvTotal(0);
          return;
        }
        setRecent((data.data?.items || data.data?.recent || []) as InvocationRow[]);
        setInvTotal(Number(data.data?.total) || 0);
        if (typeof data.data?.page === 'number') {
          setInvPage(data.data.page);
        }
      } catch {
        toast.error('加载调用记录失败');
      } finally {
        setInvLoading(false);
      }
    },
    [invPage, invPageSize, invSkillFilter]
  );

  useEffect(() => {
    void load();
  }, [load]);

  useEffect(() => {
    if (mainTab === 'invocations') {
      void loadInvocations();
    }
  }, [mainTab, loadInvocations]);

  const invTotalPages = Math.max(1, Math.ceil(invTotal / invPageSize));

  const loadApis = useCallback(async () => {
    setApiLoading(true);
    try {
      const res = await fetch(apiPath('/api/api-config'), { credentials: 'include' });
      const data = await res.json();
      const docs = (data?.data?.documents || []) as Array<{
        apiId?: string;
        id?: string;
        name: string;
        path: string;
        category: string;
        publishStatus?: string;
      }>;
      setApiDocs(
        docs
          .filter((d) => (d.publishStatus || 'published') === 'published')
          .map((d) => ({
            apiId: d.apiId || d.id || '',
            name: d.name,
            path: d.path,
            category: d.category,
            publishStatus: d.publishStatus,
          }))
          .filter((d) => d.apiId)
      );
    } catch {
      toast.error('加载 API 列表失败');
    } finally {
      setApiLoading(false);
    }
  }, []);

  const patchSkill = async (
    skillId: string,
    patch: Record<string, unknown>,
    successMsg?: string
  ) => {
    setSavingId(skillId);
    try {
      const res = await fetch(apiPath('/api/skills'), {
        method: 'PATCH',
        credentials: 'include',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ skillId, ...patch }),
      });
      const data = await res.json();
      if (!data.success) {
        toast.error(data.message || '保存失败');
        return;
      }
      toast.success(successMsg || '已保存');
      await load();
    } catch {
      toast.error('保存失败');
    } finally {
      setSavingId(null);
    }
  };

  const openCreate = () => {
    setCreateId('');
    setCreateName('');
    setCreateDesc('');
    setSelectedApiIds([]);
    setCreateOpen(true);
    void loadApis();
  };

  const submitCreate = async () => {
    if (!createId.trim() || !createName.trim()) {
      toast.error('请填写 Skills id 与名称');
      return;
    }
    setCreating(true);
    try {
      const res = await fetch(apiPath('/api/skills'), {
        method: 'POST',
        credentials: 'include',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          action: 'create',
          id: createId.trim(),
          displayName: createName.trim(),
          description: createDesc.trim(),
          apiIds: selectedApiIds,
          enabled: false,
        }),
      });
      const data = await res.json();
      if (!data.success) {
        toast.error(data.message || '创建失败');
        return;
      }
      toast.success('已创建 Skills（默认停用，请编辑参数后启用）');
      setCreateOpen(false);
      await load();
    } catch {
      toast.error('创建失败');
    } finally {
      setCreating(false);
    }
  };

  const openSkillDetail = (row: SkillAdminRow) => {
    if (onOpenSkillDetail) {
      onOpenSkillDetail(row.id);
      return;
    }
    window.location.assign(
      withAppBasePath(`/ai/admin/skill/${encodeURIComponent(row.id)}`)
    );
  };

  const requestDeleteSkill = (skill: SkillAdminRow) => {
    setDeleteTarget(skill);
  };

  const confirmDeleteSkill = async () => {
    if (!deleteTarget) return;
    setDeleting(true);
    try {
      const res = await fetch(apiPath('/api/skills'), {
        method: 'POST',
        credentials: 'include',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'delete', skillId: deleteTarget.id }),
      });
      const data = await res.json();
      if (!data.success) {
        toast.error(data.message || '删除失败');
        return;
      }
      toast.success('已删除');
      setDeleteTarget(null);
      await load();
    } catch {
      toast.error('删除失败');
    } finally {
      setDeleting(false);
    }
  };

  const openImport = () => {
    setImportFile(null);
    setImportPreview(null);
    setImportOpen(true);
  };

  const runImportPreview = async (file: File) => {
    setImportFile(file);
    setImportBusy(true);
    setImportPreview(null);
    try {
      const form = new FormData();
      form.set('file', file);
      form.set('dryRun', '1');
      const res = await fetch(apiPath('/api/skills/import'), {
        method: 'POST',
        credentials: 'include',
        body: form,
      });
      const data = await res.json();
      if (!data.data) {
        toast.error(data.message || '预览失败');
        return;
      }
      setImportPreview(data.data);
      if (!data.data.ok) {
        toast.message('校验未通过，请查看问题列表');
      }
    } catch {
      toast.error('预览失败');
    } finally {
      setImportBusy(false);
    }
  };

  const commitImport = async () => {
    if (!importFile || !importPreview?.ok) return;
    setImportBusy(true);
    try {
      const form = new FormData();
      form.set('file', importFile);
      const res = await fetch(apiPath('/api/skills/import'), {
        method: 'POST',
        credentials: 'include',
        body: form,
      });
      const data = await res.json();
      if (!data.success) {
        toast.error(data.message || '导入失败');
        if (data.data) setImportPreview(data.data);
        return;
      }
      toast.success(data.message || '导入成功');
      setImportOpen(false);
      await load();
      if (data.data?.definition?.id && onOpenSkillDetail) {
        onOpenSkillDetail(data.data.definition.id);
      }
    } catch {
      toast.error('导入失败');
    } finally {
      setImportBusy(false);
    }
  };

  const openTry = (row: SkillAdminRow, toolId?: string) => {
    setTrySkillId(row.id);
    setTryToolId(toolId || row.definition.tools[0]?.id || '');
    setTryOverrides('{}');
    setTryResult('');
    setTryOpen(true);
  };

  const runTry = async () => {
    setTryRunning(true);
    setTryResult('');
    try {
      let overrides: Record<string, unknown> = {};
      try {
        overrides = JSON.parse(tryOverrides || '{}') as Record<string, unknown>;
      } catch {
        toast.error('覆盖参数 JSON 无效');
        setTryRunning(false);
        return;
      }
      const res = await fetch(apiPath('/api/skills'), {
        method: 'POST',
        credentials: 'include',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          action: 'try',
          skillId: trySkillId,
          toolId: tryToolId,
          overrides,
        }),
      });
      const data = await res.json();
      if (!data.success) {
        toast.error(data.message || '试跑失败');
        setTryResult(JSON.stringify(data, null, 2));
        return;
      }
      setTryResult(JSON.stringify(data.data, null, 2));
      toast.success(data.data?.ok ? '试跑成功' : '试跑完成（业务失败）');
      await load();
      if (mainTab === 'invocations') {
        void loadInvocations({ page: 1 });
      }
    } catch {
      toast.error('试跑失败');
    } finally {
      setTryRunning(false);
    }
  };

  const tryTools = useMemo(() => {
    const row = skills.find((s) => s.id === trySkillId);
    return row?.definition.tools || [];
  }, [skills, trySkillId]);

  if (loading) {
    return (
      <div className="flex items-center gap-2 text-sm text-muted-foreground py-8">
        <Loader2 className="h-4 w-4 animate-spin" />
        加载 Skills…
      </div>
    );
  }

  return (
    <div className="space-y-4">
      {error ? (
        <Card className="border-destructive/40">
          <CardContent className="pt-6 text-sm text-destructive">{error}</CardContent>
        </Card>
      ) : null}

      <Tabs
        value={mainTab}
        onValueChange={(v) => setMainTab(v as 'list' | 'invocations')}
        className="gap-3"
      >
        <div className="flex flex-wrap items-center justify-between gap-3">
          <TabsList>
            <TabsTrigger value="list" className="gap-1.5">
              <Sparkles className="h-3.5 w-3.5" />
              Skills 列表
            </TabsTrigger>
            <TabsTrigger value="invocations" className="gap-1.5">
              <History className="h-3.5 w-3.5" />
              调用记录
            </TabsTrigger>
          </TabsList>
          <div className="flex flex-wrap gap-2 shrink-0">
            {mainTab === 'list' ? (
              <>
                <Button type="button" size="sm" onClick={openCreate}>
                  <Plus className="h-3.5 w-3.5 mr-1.5" />
                  组装 Skills
                </Button>
                <Button type="button" size="sm" variant="secondary" onClick={openImport}>
                  <Upload className="h-3.5 w-3.5 mr-1.5" />
                  上传包
                </Button>
              </>
            ) : null}
            <Button
              type="button"
              variant="outline"
              size="sm"
              disabled={mainTab === 'list' ? loading : invLoading}
              onClick={() =>
                void (mainTab === 'list' ? load() : loadInvocations())
              }
            >
              {mainTab === 'list' && loading ? (
                <Loader2 className="h-3.5 w-3.5 mr-1.5 animate-spin" />
              ) : mainTab === 'invocations' && invLoading ? (
                <Loader2 className="h-3.5 w-3.5 mr-1.5 animate-spin" />
              ) : (
                <RefreshCw className="h-3.5 w-3.5 mr-1.5" />
              )}
              刷新
            </Button>
          </div>
        </div>

        <TabsContent value="list" className="mt-0">
          <Card>
            <CardHeader className="pb-2">
              <CardTitle className="text-base">Skills 列表</CardTitle>
              <CardDescription>
                「对话可选」控制站内对话；「对客上架」控制前台 Skills 目录
              </CardDescription>
            </CardHeader>
            <CardContent>
              {skills.length === 0 ? (
                <p className="text-sm text-muted-foreground py-8 text-center border border-dashed rounded-lg">
                  暂无 Skills，可「组装 Skills」或「上传包」导入三方包
                </p>
              ) : (
                <div className="rounded-md border overflow-x-auto">
                  <Table className="table-fixed w-full">
                    <TableHeader>
                      <TableRow>
                        <TableHead className="w-[40%]">Skills</TableHead>
                        <TableHead className="w-[100px]">类型</TableHead>
                        <TableHead className="w-[72px]">API 数</TableHead>
                        <TableHead className="w-[72px]">上限(分)</TableHead>
                        <TableHead className="w-[160px]">调用 / 交付</TableHead>
                        <TableHead className="w-[88px]">对话可选</TableHead>
                        <TableHead className="w-[88px]">对客上架</TableHead>
                        <TableHead className="w-[120px] text-right">操作</TableHead>
                      </TableRow>
                    </TableHeader>
                    <TableBody>
                      {skills.map((skill) => {
                        const busy = savingId === skill.id;
                        const apiCount = skill.tools.length;
                        return (
                          <TableRow key={skill.id}>
                            <TableCell className="max-w-0 align-top">
                              <div className="min-w-0 flex items-start gap-2.5">
                                <SkillLogo
                                  logo={skill.definition?.logo}
                                  displayName={skill.displayName}
                                  id={skill.id}
                                  sizeClassName="h-9 w-9 shrink-0"
                                />
                                <div className="min-w-0 flex-1 overflow-hidden space-y-0.5">
                                <div className="font-medium text-sm flex flex-wrap items-center gap-1.5">
                                  <span className="truncate max-w-full">
                                    {skill.displayName}
                                  </span>
                                  <Badge
                                    variant="secondary"
                                    className={cn(
                                      'font-normal shrink-0',
                                      skill.config.enabled
                                        ? 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-300'
                                        : 'bg-slate-500/15 text-slate-600'
                                    )}
                                  >
                                    {skill.config.enabled ? '对话可选' : '对话关闭'}
                                  </Badge>
                                  {skill.config.published ? (
                                    <Badge
                                      variant="secondary"
                                      className="font-normal shrink-0 bg-sky-500/15 text-sky-700 dark:text-sky-300"
                                    >
                                      已上架
                                    </Badge>
                                  ) : null}
                                </div>
                                <p className="text-xs text-muted-foreground font-mono truncate">
                                  {skill.id}
                                </p>
                                {skill.description ? (
                                  <p
                                    className="text-xs text-muted-foreground truncate"
                                    title={skill.description}
                                  >
                                    {skill.description}
                                  </p>
                                ) : null}
                                </div>
                              </div>
                            </TableCell>
                            <TableCell>
                              <div className="flex flex-col gap-1">
                                <Badge variant="outline" className="font-normal w-fit">
                                  {skill.kind === 'artifact'
                                    ? '产物型'
                                    : skill.kind === 'template'
                                      ? '内置模板'
                                      : skill.source === 'imported_package'
                                        ? '三方包'
                                        : '组装'}
                                </Badge>
                                {(skill.tools?.length ?? 0) === 0 ? (
                                  <Badge
                                    variant="secondary"
                                    className="font-normal w-fit text-[10px]"
                                  >
                                    指导类
                                  </Badge>
                                ) : null}
                                {skill.version ? (
                                  <span className="text-[10px] text-muted-foreground font-mono">
                                    v{skill.version}
                                  </span>
                                ) : (
                                  <span className="text-[10px] text-muted-foreground">
                                    仅测试环境
                                  </span>
                                )}
                              </div>
                            </TableCell>
                            <TableCell className="tabular-nums text-sm">
                              {apiCount}
                            </TableCell>
                            <TableCell className="tabular-nums text-sm">
                              {skill.config.max_amount_fen}
                            </TableCell>
                            <TableCell className="text-xs text-muted-foreground">
                              <div>
                                <span className="tabular-nums">{skill.stats.total}</span>
                                <span className="mx-1 text-border">·</span>
                                <span className="text-emerald-600 dark:text-emerald-400 tabular-nums">
                                  {skill.stats.success}
                                </span>
                                <span className="mx-1 text-border">/</span>
                                <span className="text-amber-700 dark:text-amber-300 tabular-nums">
                                  {skill.stats.fail}
                                </span>
                              </div>
                              {skill.stats.delivery ? (
                                <div className="mt-1 tabular-nums">
                                  交付 {skill.stats.delivery.delivered} 成功
                                  <span className="mx-1 text-border">·</span>
                                  {skill.stats.delivery.running + skill.stats.delivery.blocked} 未完成
                                  <span className="mx-1 text-border">·</span>
                                  {skill.stats.delivery.failed} 失败
                                </div>
                              ) : null}
                            </TableCell>
                            <TableCell>
                              <Switch
                                id={`skill-en-${skill.id}`}
                                checked={skill.config.enabled}
                                disabled={busy}
                                onCheckedChange={(checked) =>
                                  void patchSkill(
                                    skill.id,
                                    { enabled: checked },
                                    checked ? '已设为对话可选' : '已关闭对话可选'
                                  )
                                }
                              />
                            </TableCell>
                            <TableCell>
                              <Switch
                                id={`skill-pub-${skill.id}`}
                                checked={Boolean(skill.config.published)}
                                disabled={busy}
                                onCheckedChange={(checked) =>
                                  void patchSkill(
                                    skill.id,
                                    { published: checked },
                                    checked ? '已上架到 AI服务' : '已从 AI服务 下架'
                                  )
                                }
                              />
                            </TableCell>
                            <TableCell className="text-right">
                              <div className="inline-flex flex-nowrap items-center justify-end gap-0.5">
                                <Tooltip>
                                  <TooltipTrigger asChild>
                                    <Button
                                      type="button"
                                      size="icon"
                                      variant="ghost"
                                      className="h-8 w-8"
                                      onClick={() => openSkillDetail(skill)}
                                      aria-label="编辑"
                                    >
                                      <Settings2 className="h-3.5 w-3.5" />
                                    </Button>
                                  </TooltipTrigger>
                                  <TooltipContent side="top">编辑定义</TooltipContent>
                                </Tooltip>
                                <Tooltip>
                                  <TooltipTrigger asChild>
                                    <Button
                                      type="button"
                                      size="icon"
                                      variant="ghost"
                                      className="h-8 w-8"
                                      disabled={!apiCount}
                                      onClick={() => openTry(skill)}
                                      aria-label="试跑"
                                    >
                                      <Play className="h-3.5 w-3.5" />
                                    </Button>
                                  </TooltipTrigger>
                                  <TooltipContent side="top">试跑</TooltipContent>
                                </Tooltip>
                                {skill.kind === 'assembled' ? (
                                  <Tooltip>
                                    <TooltipTrigger asChild>
                                      <Button
                                        type="button"
                                        size="icon"
                                        variant="ghost"
                                        className="h-8 w-8 text-destructive hover:text-destructive"
                                        onClick={() => requestDeleteSkill(skill)}
                                        aria-label="删除"
                                        disabled={deleting}
                                      >
                                        <Trash2 className="h-3.5 w-3.5" />
                                      </Button>
                                    </TooltipTrigger>
                                    <TooltipContent side="top">删除</TooltipContent>
                                  </Tooltip>
                                ) : null}
                              </div>
                            </TableCell>
                          </TableRow>
                        );
                      })}
                    </TableBody>
                  </Table>
                </div>
              )}
            </CardContent>
          </Card>
        </TabsContent>

        <TabsContent value="invocations" className="mt-0">
          <Card>
            <CardHeader className="pb-2">
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div>
                  <CardTitle className="text-base">调用记录</CardTitle>
                  <CardDescription>Skills 调用历史，支持分页与按 Skills 筛选</CardDescription>
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  <Select
                    value={invSkillFilter}
                    onValueChange={(v) => {
                      setInvSkillFilter(v);
                      setInvPage(1);
                    }}
                  >
                    <SelectTrigger className="h-8 w-[11rem] text-xs">
                      <SelectValue placeholder="全部 Skills" />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value="all">全部 Skills</SelectItem>
                      {skills.map((s) => (
                        <SelectItem key={s.id} value={s.id}>
                          {s.displayName}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                  <div className="flex items-center gap-1.5">
                    <Label
                      htmlFor="skill-inv-page-size"
                      className="text-xs text-muted-foreground whitespace-nowrap"
                    >
                      每页
                    </Label>
                    <Select
                      value={String(invPageSize)}
                      onValueChange={(v) => {
                        setInvPageSize(Number(v) || 20);
                        setInvPage(1);
                      }}
                    >
                      <SelectTrigger id="skill-inv-page-size" className="h-8 w-[4.5rem] text-xs">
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
              </div>
            </CardHeader>
            <CardContent className="space-y-3">
              {invLoading && recent.length === 0 ? (
                <div className="flex items-center justify-center py-10 text-muted-foreground">
                  <Loader2 className="h-5 w-5 animate-spin" />
                </div>
              ) : recent.length === 0 ? (
                <p className="text-sm text-muted-foreground py-8 text-center border border-dashed rounded-lg">
                  暂无调用记录
                </p>
              ) : (
                <>
                  <div className="rounded-md border overflow-x-auto">
                    <Table>
                      <TableHeader>
                        <TableRow>
                          <TableHead className="w-[160px]">时间</TableHead>
                          <TableHead>Skills</TableHead>
                          <TableHead>工具</TableHead>
                          <TableHead>api_id</TableHead>
                          <TableHead className="w-[80px]">结果</TableHead>
                          <TableHead className="w-[90px]">code</TableHead>
                        </TableRow>
                      </TableHeader>
                      <TableBody>
                        {recent.map((row) => (
                          <TableRow key={row.id}>
                            <TableCell className="text-xs tabular-nums whitespace-nowrap">
                              {row.created_at}
                            </TableCell>
                            <TableCell className="text-xs">{row.skill_id}</TableCell>
                            <TableCell className="text-xs">{row.tool_name}</TableCell>
                            <TableCell className="text-xs font-mono">{row.api_id}</TableCell>
                            <TableCell>
                              <Badge
                                variant="secondary"
                                className={cn(
                                  'font-normal',
                                  row.ok
                                    ? 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-300'
                                    : 'bg-amber-500/15 text-amber-800 dark:text-amber-200'
                                )}
                              >
                                {row.ok ? '成功' : '失败'}
                              </Badge>
                            </TableCell>
                            <TableCell className="text-xs font-mono">
                              {row.code || '—'}
                            </TableCell>
                          </TableRow>
                        ))}
                      </TableBody>
                    </Table>
                  </div>
                  <div className="flex flex-wrap items-center justify-between gap-2 text-sm text-muted-foreground">
                    <span>
                      共 {invTotal} 条 · 第 {invPage}/{invTotalPages} 页
                    </span>
                    <div className="flex gap-2">
                      <Button
                        size="sm"
                        variant="outline"
                        disabled={invPage <= 1 || invLoading}
                        onClick={() => setInvPage((p) => Math.max(1, p - 1))}
                      >
                        上一页
                      </Button>
                      <Button
                        size="sm"
                        variant="outline"
                        disabled={invPage >= invTotalPages || invLoading}
                        onClick={() =>
                          setInvPage((p) => Math.min(invTotalPages, p + 1))
                        }
                      >
                        下一页
                      </Button>
                    </div>
                  </div>
                </>
              )}
            </CardContent>
          </Card>
        </TabsContent>
      </Tabs>

      {/* 创建 */}
      <Dialog open={createOpen} onOpenChange={setCreateOpen}>
        <DialogContent className="flex max-h-[90vh] w-[calc(100%-2rem)] max-w-[calc(100%-2rem)] flex-col gap-4 overflow-hidden sm:!max-w-4xl lg:!max-w-5xl">
          <DialogHeader className="shrink-0">
            <DialogTitle>从已上架 API 组装 Skills</DialogTitle>
          </DialogHeader>
          <div className="min-h-0 flex-1 space-y-4 overflow-y-auto pr-1">
            <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
              <div className="space-y-1.5 min-w-0">
                <Label>Skills id</Label>
                <Input
                  className="font-mono text-sm"
                  placeholder="my-refund-demo"
                  value={createId}
                  onChange={(e) => setCreateId(e.target.value)}
                />
              </div>
              <div className="space-y-1.5 min-w-0">
                <Label>显示名称</Label>
                <Input
                  placeholder="退款体验"
                  value={createName}
                  onChange={(e) => setCreateName(e.target.value)}
                />
              </div>
              <div className="space-y-1.5 min-w-0 sm:col-span-2 lg:col-span-1">
                <Label>说明</Label>
                <Input
                  value={createDesc}
                  onChange={(e) => setCreateDesc(e.target.value)}
                  placeholder="可选"
                />
              </div>
            </div>
            <div className="space-y-2">
              <div className="flex items-center justify-between gap-2">
                <Label>选择已上架 API</Label>
                {apiLoading ? (
                  <Loader2 className="h-3.5 w-3.5 animate-spin" />
                ) : (
                  <span className="text-xs text-muted-foreground shrink-0">
                    已选 {selectedApiIds.length}
                  </span>
                )}
              </div>
              <div className="max-h-[min(28rem,50vh)] overflow-auto rounded-md border">
                <div className="sticky top-0 z-10 hidden grid-cols-[auto_minmax(8rem,1.2fr)_minmax(7rem,0.8fr)_minmax(10rem,1.4fr)] gap-3 border-b bg-muted/80 px-3 py-1.5 text-xs text-muted-foreground backdrop-blur-sm md:grid">
                  <span className="w-4" />
                  <span>名称</span>
                  <span>API ID</span>
                  <span>路径</span>
                </div>
                <div className="divide-y">
                  {apiDocs.map((api) => {
                    const checked = selectedApiIds.includes(api.apiId);
                    return (
                      <label
                        key={api.apiId}
                        className="flex cursor-pointer items-start gap-2 px-3 py-2.5 text-sm hover:bg-muted/40 md:grid md:grid-cols-[auto_minmax(8rem,1.2fr)_minmax(7rem,0.8fr)_minmax(10rem,1.4fr)] md:items-center md:gap-3"
                      >
                        <Checkbox
                          className="mt-0.5 md:mt-0"
                          checked={checked}
                          onCheckedChange={(v) => {
                            setSelectedApiIds((prev) =>
                              v
                                ? [...prev, api.apiId]
                                : prev.filter((x) => x !== api.apiId)
                            );
                          }}
                        />
                        <span className="min-w-0 flex-1 space-y-0.5 md:contents">
                          <span className="block min-w-0 font-medium leading-snug">
                            {api.name}
                          </span>
                          <span className="block min-w-0 font-mono text-xs text-muted-foreground break-all md:truncate">
                            {api.apiId}
                          </span>
                          <span className="block min-w-0 font-mono text-xs text-muted-foreground break-all md:truncate">
                            {api.path || '—'}
                          </span>
                        </span>
                      </label>
                    );
                  })}
                  {!apiDocs.length && !apiLoading ? (
                    <p className="p-3 text-sm text-muted-foreground">
                      暂无已发布 API
                    </p>
                  ) : null}
                </div>
              </div>
            </div>
          </div>
          <DialogFooter className="shrink-0">
            <Button variant="outline" onClick={() => setCreateOpen(false)}>
              取消
            </Button>
            <Button onClick={() => void submitCreate()} disabled={creating}>
              {creating ? <Loader2 className="h-4 w-4 animate-spin" /> : '创建'}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* 试跑 */}
      <Dialog open={tryOpen} onOpenChange={setTryOpen}>
        <DialogContent className="flex max-h-[min(90vh,720px)] w-[calc(100%-2rem)] max-w-[calc(100%-2rem)] flex-col gap-0 overflow-hidden p-0 sm:!max-w-2xl">
          <DialogHeader className="shrink-0 border-b px-6 py-4 pr-12">
            <DialogTitle>试跑工具</DialogTitle>
          </DialogHeader>
          <div className="min-h-0 flex-1 space-y-3 overflow-y-auto px-6 py-4">
            <div className="space-y-1.5">
              <Label>工具</Label>
              <Select value={tryToolId} onValueChange={setTryToolId}>
                <SelectTrigger className="w-full">
                  <SelectValue placeholder="选择工具" />
                </SelectTrigger>
                <SelectContent position="popper" className="z-[60]">
                  {tryTools.map((t) => (
                    <SelectItem key={t.id} value={t.id}>
                      {t.label} ({t.api_id})
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
            <div className="space-y-1.5">
              <Label>覆盖参数 JSON（可选）</Label>
              <Textarea
                className="min-h-[88px] resize-y font-mono text-xs"
                rows={4}
                value={tryOverrides}
                onChange={(e) => setTryOverrides(e.target.value)}
              />
            </div>
            {tryResult ? (
              <div className="space-y-1.5">
                <Label>执行结果</Label>
                <pre className="max-h-[min(40vh,320px)] overflow-auto rounded-md border bg-muted/60 p-3 text-xs leading-relaxed break-all whitespace-pre-wrap [overflow-wrap:anywhere]">
                  {tryResult}
                </pre>
              </div>
            ) : null}
          </div>
          <DialogFooter className="shrink-0 border-t px-6 py-4 sm:justify-end">
            <Button variant="outline" onClick={() => setTryOpen(false)}>
              关闭
            </Button>
            <Button onClick={() => void runTry()} disabled={tryRunning || !tryToolId}>
              {tryRunning ? (
                <Loader2 className="h-4 w-4 animate-spin" />
              ) : (
                <>
                  <Play className="h-3.5 w-3.5 mr-1" />
                  执行
                </>
              )}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <Dialog
        open={importOpen}
        onOpenChange={(open) => {
          if (!importBusy) setImportOpen(open);
        }}
      >
        <DialogContent className="max-w-4xl max-h-[90vh] overflow-y-auto">
          <DialogHeader>
            <DialogTitle>上传三方 Skills 包</DialogTitle>
          </DialogHeader>
          <div className="space-y-4 text-sm">
            <p className="text-xs text-muted-foreground">
              支持两类 zip：① 编排类（
              <code className="rounded bg-muted px-1">skill.yaml</code> + API
              tools）；② 指导类（仅{' '}
              <code className="rounded bg-muted px-1">SKILL.md</code>
              ，兼容 agentskills.io，无 API 配置）。导入后默认未启用、未上架；指导类对话可用，不支持
              Invoke。
            </p>
            <div className="space-y-2">
              <Label htmlFor="skill-package-file">选择 .zip</Label>
              <Input
                id="skill-package-file"
                type="file"
                accept=".zip,application/zip"
                disabled={importBusy}
                onChange={(e) => {
                  const f = e.target.files?.[0];
                  if (f) void runImportPreview(f);
                }}
              />
              {importFile ? (
                <p className="text-xs text-muted-foreground truncate">
                  已选：{importFile.name}
                </p>
              ) : null}
            </div>
            {importBusy ? (
              <div className="flex items-center gap-2 text-muted-foreground">
                <Loader2 className="h-4 w-4 animate-spin" />
                处理中…
              </div>
            ) : null}
            {importPreview ? (
              <div className="space-y-2 rounded-lg border p-3">
                <div className="flex flex-wrap items-center gap-2">
                  <Badge
                    variant={importPreview.ok ? 'secondary' : 'destructive'}
                    className="font-normal"
                  >
                    {importPreview.ok ? '校验通过' : '校验失败'}
                  </Badge>
                  {importPreview.exists ? (
                    <Badge variant="outline" className="font-normal">
                      将覆盖已有 id
                    </Badge>
                  ) : null}
                </div>
                {importPreview.definition ? (
                  <div className="space-y-1 text-xs">
                    <p>
                      <span className="text-muted-foreground">名称：</span>
                      {importPreview.definition.displayName}
                    </p>
                    <p className="font-mono">
                      <span className="text-muted-foreground font-sans">ID：</span>
                      {importPreview.definition.id}
                    </p>
                    {importPreview.definition.version ? (
                      <p className="font-mono">
                        <span className="text-muted-foreground font-sans">版本：</span>
                        {importPreview.definition.version}
                      </p>
                    ) : null}
                    <p>
                      <span className="text-muted-foreground">类型：</span>
                      {(importPreview.definition.tools?.length ?? 0) === 0
                        ? '指导类（无 API）'
                        : '编排类'}
                    </p>
                    <p>
                      <span className="text-muted-foreground">工具：</span>
                      {importPreview.definition.tools?.length ?? 0} 个
                    </p>
                    {importPreview.package_hash ? (
                      <p className="font-mono truncate text-muted-foreground">
                        hash {importPreview.package_hash.slice(0, 16)}…
                      </p>
                    ) : null}
                  </div>
                ) : null}
                {importPreview.issues?.length ? (
                  <ul className="max-h-40 space-y-1 overflow-y-auto text-xs">
                    {importPreview.issues.map((issue, idx) => (
                      <li
                        key={`${issue.code}-${idx}`}
                        className={
                          issue.level === 'error'
                            ? 'text-destructive'
                            : 'text-amber-700 dark:text-amber-300'
                        }
                      >
                        [{issue.level}] {issue.message}
                      </li>
                    ))}
                  </ul>
                ) : null}
                {importPreview.files?.length ? (
                  <div className="space-y-2 pt-2">
                    <p className="text-xs font-medium">包内文件</p>
                    <SkillPackageBrowser
                      files={importPreview.files}
                      mode="upload"
                      uploadFile={importFile}
                    />
                  </div>
                ) : null}
              </div>
            ) : null}
          </div>
          <DialogFooter>
            <Button
              type="button"
              variant="outline"
              disabled={importBusy}
              onClick={() => setImportOpen(false)}
            >
              取消
            </Button>
            <Button
              type="button"
              disabled={importBusy || !importPreview?.ok}
              onClick={() => void commitImport()}
            >
              {importBusy ? (
                <Loader2 className="h-4 w-4 animate-spin" />
              ) : importPreview?.exists ? (
                '确认覆盖导入'
              ) : (
                '确认导入'
              )}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <AlertDialog
        open={Boolean(deleteTarget)}
        onOpenChange={(open) => {
          if (!open && !deleting) setDeleteTarget(null);
        }}
      >
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>确认删除 Skills？</AlertDialogTitle>
            <AlertDialogDescription>
              {deleteTarget
                ? `将永久删除 Skills「${deleteTarget.displayName}」（${deleteTarget.id}），此操作不可恢复。`
                : '将永久删除该 Skills，此操作不可恢复。'}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel disabled={deleting}>取消</AlertDialogCancel>
            <AlertDialogAction
              disabled={deleting}
              className="bg-destructive text-destructive-foreground hover:bg-destructive/90"
              onClick={(e) => {
                e.preventDefault();
                void confirmDeleteSkill();
              }}
            >
              {deleting ? <Loader2 className="mr-1 h-4 w-4 animate-spin" /> : null}
              确认删除
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
}
