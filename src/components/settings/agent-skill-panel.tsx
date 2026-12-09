'use client';

import { Fragment, useCallback, useEffect, useMemo, useState } from 'react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Switch } from '@/components/ui/switch';
import { Badge } from '@/components/ui/badge';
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
  ChevronDown,
  Loader2,
  RefreshCw,
  Search,
  Sparkles,
  Tags,
  SlidersHorizontal,
  Settings2,
  History,
  Upload,
} from 'lucide-react';
import { toast } from 'sonner';
import { SkillLogo } from '@/components/chat/skill-logo';
import { SkillCategoryField } from '@/components/settings/skill-category-field';
import { IsvProviderField } from '@/components/settings/isv-provider-field';
import { SkillPackageBrowser } from '@/components/settings/skill-package-browser';
import { TaxonomyCategoryManageDialog } from '@/components/settings/taxonomy-category-manage-dialog';
import type { SkillPackageFileNode } from '@/lib/skills/skill-package-storage';
import {
  SKILL_SEED_CATEGORIES,
  normalizeSkillCategory,
} from '@/lib/skills/skill-category';
import { apiPath, withAppBasePath } from '@/lib/app-base-path';

type SkillAdminRow = {
  id: string;
  displayName: string;
  description: string;
  category: string;
  provider?: string;
  kind: 'template' | 'assembled' | 'artifact';
  source?: 'builtin_template' | 'platform_assembled' | 'imported_package';
  version?: string | null;
  package_hash?: string | null;
  has_package?: boolean;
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


type AgentSkillPanelProps = {
  onOpenSkillDetail?: (skillId: string) => void;
};

const SKILL_FILTER_ALL = '__all__';
const SKILL_FILTER_UNCATEGORIZED = '__uncategorized__';
const SKILL_LIST_PAGE_SIZE_DEFAULT = 20;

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
  const [listQuery, setListQuery] = useState('');
  const [listCategory, setListCategory] = useState(SKILL_FILTER_ALL);
  const [listStatus, setListStatus] = useState<
    'all' | 'enabled' | 'published' | 'disabled' | 'unpublished'
  >('all');
  const [listPage, setListPage] = useState(1);
  const [listPageSize, setListPageSize] = useState(SKILL_LIST_PAGE_SIZE_DEFAULT);

  const [categoryManageOpen, setCategoryManageOpen] = useState(false);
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
  const [taxonomyOrder, setTaxonomyOrder] = useState<string[]>([]);
  const [taxonomyReady, setTaxonomyReady] = useState(false);

  const usageCounts = useMemo(() => {
    const counts: Record<string, number> = {};
    for (const skill of skills) {
      const label = normalizeSkillCategory(skill.category);
      if (!label) continue;
      counts[label] = (counts[label] || 0) + 1;
    }
    return counts;
  }, [skills]);

  /** 目录加载后只信 taxonomy；避免已删除的种子分类又混进下拉 */
  const categoryOptions = useMemo(() => {
    if (taxonomyReady) {
      return [...taxonomyOrder];
    }
    const set = new Set<string>();
    for (const label of SKILL_SEED_CATEGORIES) {
      if (label.trim()) set.add(label.trim());
    }
    for (const skill of skills) {
      const label = normalizeSkillCategory(skill.category);
      if (label) set.add(label);
    }
    return [...set].sort((a, b) => a.localeCompare(b, 'zh-CN'));
  }, [skills, taxonomyOrder, taxonomyReady]);

  const filteredSkills = useMemo(() => {
    const q = listQuery.trim().toLowerCase();
    return skills.filter((skill) => {
      if (listStatus === 'enabled' && !skill.config.enabled) return false;
      if (listStatus === 'disabled' && skill.config.enabled) return false;
      if (listStatus === 'published' && !skill.config.published) return false;
      if (listStatus === 'unpublished' && skill.config.published) return false;
      const cat = normalizeSkillCategory(skill.category) || '';
      if (listCategory === SKILL_FILTER_UNCATEGORIZED) {
        if (cat) return false;
      } else if (listCategory !== SKILL_FILTER_ALL && cat !== listCategory) {
        return false;
      }
      if (!q) return true;
      const hay =
        `${skill.displayName} ${skill.id} ${skill.description || ''} ${skill.provider || ''}`.toLowerCase();
      return hay.includes(q);
    });
  }, [skills, listQuery, listCategory, listStatus]);

  const listTotalPages = Math.max(
    1,
    Math.ceil(filteredSkills.length / listPageSize)
  );
  const pagedSkills = useMemo(() => {
    const page = Math.min(listPage, listTotalPages);
    const start = (page - 1) * listPageSize;
    return filteredSkills.slice(start, start + listPageSize);
  }, [filteredSkills, listPage, listPageSize, listTotalPages]);

  useEffect(() => {
    setListPage(1);
  }, [listQuery, listCategory, listStatus, listPageSize]);

  useEffect(() => {
    if (listPage > listTotalPages) setListPage(listTotalPages);
  }, [listPage, listTotalPages]);

  const loadTaxonomy = useCallback(async () => {
    try {
      const response = await fetch(apiPath('/api/admin/skills/categories'), {
        credentials: 'include',
      });
      const json = (await response.json()) as {
        success?: boolean;
        data?: { categories?: Array<{ name: string }> };
      };
      if (!response.ok || !json.success) return;
      setTaxonomyOrder(
        (json.data?.categories || []).map((row) => row.name).filter(Boolean)
      );
      setTaxonomyReady(true);
    } catch {
      /* 下拉仍可用种子 / 列表推导 */
    }
  }, []);

  const [quickConfigId, setQuickConfigId] = useState<string | null>(null);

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
    void loadTaxonomy();
  }, [load, loadTaxonomy]);

  useEffect(() => {
    if (mainTab === 'invocations') {
      void loadInvocations();
    }
  }, [mainTab, loadInvocations]);

  const invTotalPages = Math.max(1, Math.ceil(invTotal / invPageSize));

  const invocationSummary = useMemo(() => {
    const scoped =
      invSkillFilter === 'all'
        ? skills
        : skills.filter((s) => s.id === invSkillFilter);
    let total = 0;
    let success = 0;
    let fail = 0;
    let delivered = 0;
    let unfinished = 0;
    let deliveryFailed = 0;
    let hasDelivery = false;
    for (const skill of scoped) {
      total += skill.stats.total || 0;
      success += skill.stats.success || 0;
      fail += skill.stats.fail || 0;
      if (skill.stats.delivery) {
        hasDelivery = true;
        delivered += skill.stats.delivery.delivered || 0;
        unfinished +=
          (skill.stats.delivery.running || 0) +
          (skill.stats.delivery.blocked || 0) +
          (skill.stats.delivery.needsHuman || 0);
        deliveryFailed += skill.stats.delivery.failed || 0;
      }
    }
    return {
      total,
      success,
      fail,
      delivered,
      unfinished,
      deliveryFailed,
      hasDelivery,
    };
  }, [skills, invSkillFilter]);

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



  const openSkillDetail = (row: SkillAdminRow) => {
    if (onOpenSkillDetail) {
      onOpenSkillDetail(row.id);
      return;
    }
    window.location.assign(
      withAppBasePath(`/ai/admin/skill/${encodeURIComponent(row.id)}`)
    );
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
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  onClick={() => setCategoryManageOpen(true)}
                >
                  <Tags className="h-3.5 w-3.5 mr-1.5" />
                  分类管理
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
                统一标准包规范：工具与剧本在 skill.yaml / SKILL.md；连接器声明
                connectors。拉卡拉等仅为连接器之一。「对话可选 / 对客上架」见快捷配置。
              </CardDescription>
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
                    <SelectItem value={SKILL_FILTER_ALL}>全部分类</SelectItem>
                    <SelectItem value={SKILL_FILTER_UNCATEGORIZED}>
                      无分类
                    </SelectItem>
                    {categoryOptions.map((label) => (
                      <SelectItem key={label} value={label}>
                        {label}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
                <Select
                  value={listStatus}
                  onValueChange={(v) =>
                    setListStatus(
                      v as
                        | 'all'
                        | 'enabled'
                        | 'published'
                        | 'disabled'
                        | 'unpublished'
                    )
                  }
                >
                  <SelectTrigger className="h-8 w-[9rem] text-xs">
                    <SelectValue placeholder="状态" />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="all">全部状态</SelectItem>
                    <SelectItem value="enabled">对话可选</SelectItem>
                    <SelectItem value="disabled">未对话可选</SelectItem>
                    <SelectItem value="published">对客上架</SelectItem>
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

              {skills.length === 0 ? (
                <p className="text-sm text-muted-foreground py-8 text-center border border-dashed rounded-lg">
                  暂无 Skills，请「上传包」导入标准 Skill（含 skill.yaml + connectors）
                </p>
              ) : filteredSkills.length === 0 ? (
                <p className="rounded-lg border border-dashed py-8 text-center text-sm text-muted-foreground">
                  无匹配 Skills，请调整搜索或筛选条件。
                </p>
              ) : (
                <>
                <div className="overflow-x-auto rounded-lg border bg-card">
                  <Table className="table-fixed w-full">
                    <TableHeader>
                      <TableRow>
                        <TableHead className="w-[42%]">Skills</TableHead>
                        <TableHead className="w-[100px]">分类</TableHead>
                        <TableHead className="w-[100px]">提供商</TableHead>
                        <TableHead className="w-[110px]">类型</TableHead>
                        <TableHead className="w-[120px] text-right">操作</TableHead>
                      </TableRow>
                    </TableHeader>
                    <TableBody>
                      {pagedSkills.map((skill) => {
                        const busy = savingId === skill.id;
                        const quickOpen = quickConfigId === skill.id;
                        return (
                          <Fragment key={skill.id}>
                            <TableRow>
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
                                        {skill.config.enabled
                                          ? '对话可选'
                                          : '对话关闭'}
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
                              <TableCell className="align-top">
                                <span className="text-xs text-muted-foreground">
                                  {normalizeSkillCategory(skill.category) || '—'}
                                </span>
                              </TableCell>
                              <TableCell className="align-top">
                                <span className="text-xs text-muted-foreground">
                                  {skill.provider?.trim() ||
                                    skill.definition?.provider?.trim() ||
                                    '—'}
                                </span>
                              </TableCell>
                              <TableCell>
                                <div className="flex flex-col gap-1">
                                  <Badge
                                    variant="outline"
                                    className="font-normal w-fit"
                                  >
                                    {skill.kind === 'artifact'
                                      ? '产物型'
                                      : skill.kind === 'template'
                                        ? '内置模板'
                                        : skill.source === 'imported_package' ||
                                            skill.has_package
                                          ? '标准包'
                                          : '编排'}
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
                              <TableCell className="text-right">
                                <div className="inline-flex flex-nowrap items-center justify-end gap-0.5">
                                  <Tooltip>
                                    <TooltipTrigger asChild>
                                      <Button
                                        type="button"
                                        size="icon"
                                        variant={quickOpen ? 'secondary' : 'ghost'}
                                        className="h-8 w-8"
                                        onClick={() =>
                                          setQuickConfigId(
                                            quickOpen ? null : skill.id
                                          )
                                        }
                                        aria-label="快捷配置"
                                        aria-expanded={quickOpen}
                                      >
                                        <SlidersHorizontal className="h-3.5 w-3.5" />
                                      </Button>
                                    </TooltipTrigger>
                                    <TooltipContent side="top">
                                      快捷配置
                                    </TooltipContent>
                                  </Tooltip>
                                  <Tooltip>
                                    <TooltipTrigger asChild>
                                      <Button
                                        type="button"
                                        size="icon"
                                        variant="ghost"
                                        className="h-8 w-8"
                                        onClick={() => openSkillDetail(skill)}
                                        aria-label={
                                          skill.source === 'imported_package' ||
                                          skill.has_package
                                            ? '查看详情'
                                            : '打开详情'
                                        }
                                      >
                                        <Settings2 className="h-3.5 w-3.5" />
                                      </Button>
                                    </TooltipTrigger>
                                    <TooltipContent side="top">
                                      {skill.source === 'imported_package' ||
                                      skill.has_package
                                        ? '查看详情'
                                        : '打开详情'}
                                    </TooltipContent>
                                  </Tooltip>
                                </div>
                              </TableCell>
                            </TableRow>
                            {quickOpen ? (
                              <TableRow className="bg-muted/30 hover:bg-muted/30">
                                <TableCell colSpan={5} className="p-3">
                                  <div className="flex flex-wrap items-end gap-4">
                                    <div className="flex items-center gap-2">
                                      <Switch
                                        id={`skill-en-${skill.id}`}
                                        checked={skill.config.enabled}
                                        disabled={busy}
                                        onCheckedChange={(checked) =>
                                          void patchSkill(
                                            skill.id,
                                            { enabled: checked },
                                            checked
                                              ? '已设为对话可选'
                                              : '已关闭对话可选'
                                          )
                                        }
                                      />
                                      <Label
                                        htmlFor={`skill-en-${skill.id}`}
                                        className="text-sm font-normal"
                                      >
                                        对话可选
                                      </Label>
                                    </div>
                                    <div className="flex items-center gap-2">
                                      <Switch
                                        id={`skill-pub-${skill.id}`}
                                        checked={Boolean(skill.config.published)}
                                        disabled={busy}
                                        onCheckedChange={(checked) =>
                                          void patchSkill(
                                            skill.id,
                                            { published: checked },
                                            checked
                                              ? '已上架到 AI服务'
                                              : '已从 AI服务 下架'
                                          )
                                        }
                                      />
                                      <Label
                                        htmlFor={`skill-pub-${skill.id}`}
                                        className="text-sm font-normal"
                                      >
                                        对客上架
                                      </Label>
                                    </div>
                                    <div className="min-w-[200px] flex-1 space-y-1.5 sm:max-w-xs">
                                      <Label
                                        htmlFor={`skill-cat-${skill.id}`}
                                        className="text-xs text-muted-foreground"
                                      >
                                        工具页分类
                                      </Label>
                                      <SkillCategoryField
                                        id={`skill-cat-${skill.id}`}
                                        value={skill.category || ''}
                                        options={categoryOptions}
                                        disabled={busy}
                                        onChange={(next) => {
                                          void patchSkill(
                                            skill.id,
                                            {
                                              category: next.trim() || null,
                                            },
                                            '分类已更新'
                                          );
                                        }}
                                      />
                                    </div>
                                    <Button
                                      type="button"
                                      size="sm"
                                      variant="ghost"
                                      className="ml-auto"
                                      onClick={() => setQuickConfigId(null)}
                                    >
                                      <ChevronDown className="mr-1 h-3.5 w-3.5 rotate-180" />
                                      收起
                                    </Button>
                                  </div>
                                </TableCell>
                              </TableRow>
                            ) : null}
                          </Fragment>
                        );
                      })}
                    </TableBody>
                  </Table>
                </div>
                <div className="flex flex-wrap items-center justify-between gap-2 pt-1 text-xs text-muted-foreground">
                  <span>
                    共 {filteredSkills.length} 条
                    {filteredSkills.length !== skills.length
                      ? `（全量 ${skills.length}）`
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
                </>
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
                  <CardDescription>
                    调用与交付汇总、历史明细；支持按 Skills 筛选与分页
                  </CardDescription>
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
              <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-4">
                <div className="rounded-lg border bg-muted/30 px-3 py-2.5">
                  <p className="text-[11px] text-muted-foreground">调用总计</p>
                  <p className="mt-0.5 text-lg font-semibold tabular-nums">
                    {invocationSummary.total}
                  </p>
                </div>
                <div className="rounded-lg border bg-muted/30 px-3 py-2.5">
                  <p className="text-[11px] text-muted-foreground">成功 / 失败</p>
                  <p className="mt-0.5 text-lg font-semibold tabular-nums">
                    <span className="text-emerald-600 dark:text-emerald-400">
                      {invocationSummary.success}
                    </span>
                    <span className="mx-1 text-muted-foreground/60">/</span>
                    <span className="text-amber-700 dark:text-amber-300">
                      {invocationSummary.fail}
                    </span>
                  </p>
                </div>
                <div className="rounded-lg border bg-muted/30 px-3 py-2.5">
                  <p className="text-[11px] text-muted-foreground">交付成功</p>
                  <p className="mt-0.5 text-lg font-semibold tabular-nums">
                    {invocationSummary.hasDelivery
                      ? invocationSummary.delivered
                      : '—'}
                  </p>
                </div>
                <div className="rounded-lg border bg-muted/30 px-3 py-2.5">
                  <p className="text-[11px] text-muted-foreground">交付未完成 / 失败</p>
                  <p className="mt-0.5 text-lg font-semibold tabular-nums">
                    {invocationSummary.hasDelivery ? (
                      <>
                        {invocationSummary.unfinished}
                        <span className="mx-1 text-muted-foreground/60">/</span>
                        {invocationSummary.deliveryFailed}
                      </>
                    ) : (
                      '—'
                    )}
                  </p>
                </div>
              </div>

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
                  <div className="overflow-x-auto rounded-lg border bg-card">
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

      <TaxonomyCategoryManageDialog
        open={categoryManageOpen}
        onOpenChange={setCategoryManageOpen}
        kind="skill"
        usageCounts={usageCounts}
        onChanged={async () => {
          await load();
          await loadTaxonomy();
        }}
      />

      <Dialog
        open={importOpen}
        onOpenChange={(open) => {
          if (!importBusy) setImportOpen(open);
        }}
      >
        <DialogContent className="max-w-4xl max-h-[90vh] overflow-y-auto">
          <DialogHeader>
            <DialogTitle>上传标准 Skills 包</DialogTitle>
          </DialogHeader>
          <div className="space-y-4 text-sm">
            <p className="text-xs text-muted-foreground">
              全平台统一标准包：① 编排类（
              <code className="rounded bg-muted px-1">skill.yaml</code> +{' '}
              <code className="rounded bg-muted px-1">connectors</code> + tools）；②
              指导类（仅{' '}
              <code className="rounded bg-muted px-1">SKILL.md</code>
              ，可绑 MCP 连接器）。拉卡拉等通道只作为连接器，勿再勾选 API 组装。导入后默认未启用、未上架。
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

    </div>
  );
}
