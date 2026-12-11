'use client';

import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type CSSProperties,
  type ReactNode,
} from 'react';
import {
  Download,
  Loader2,
  Package,
  Play,
  Save,
  Sparkles,
  Trash2,
} from 'lucide-react';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Textarea } from '@/components/ui/textarea';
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
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui/table';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import {
  Breadcrumb,
  BreadcrumbItem,
  BreadcrumbLink,
  BreadcrumbList,
  BreadcrumbPage,
  BreadcrumbSeparator,
} from '@/components/ui/breadcrumb';
import { SkillLogo } from '@/components/chat/skill-logo';
import { SkillCategoryField } from '@/components/settings/skill-category-field';
import { IsvProviderField } from '@/components/settings/isv-provider-field';
import { ConnectorMultiSelect } from '@/components/settings/connector-multi-select';
import { SkillPackageBrowser } from '@/components/settings/skill-package-browser';
import {
  resolveSkillAgentPolicy,
  resolveSkillConnectorPolicy,
  resolveSkillConnectors,
  type SkillDefinition,
  type SkillToolDefinition,
} from '@/lib/skills/skill-definition';
import {
  SKILL_SEED_CATEGORIES,
  normalizeSkillCategory,
} from '@/lib/skills/skill-category';
import type { SkillPackageFileNode } from '@/lib/skills/skill-package-storage';
import { fetchProviderLogoUrl } from '@/lib/isv/reuse-provider-logo';
import { cn } from '@/lib/utils';
import { apiPath } from '@/lib/app-base-path';

const PARAM_TYPES = [
  { value: 'fixed', label: '固定值' },
  { value: 'debug', label: '默认调试参数' },
  { value: 'generate', label: '自动生成' },
  { value: 'context', label: '会话上下文' },
  { value: 'omit', label: '不传' },
] as const;

function formatParamValue(
  src: SkillToolDefinition['params'][string]
): string {
  if (src.type === 'fixed') return String(src.value ?? '—');
  if (src.type === 'context') return `context.${src.contextKey || '…'}`;
  if (src.type === 'generate') return `generate:${src.generate || '—'}`;
  if (src.type === 'debug') return '调试凭证/默认参数';
  if (src.type === 'omit') return '不传';
  return '—';
}

function ReadOnlyField({
  label,
  value,
  mono,
}: {
  label: string;
  value: ReactNode;
  mono?: boolean;
}) {
  return (
    <div className="space-y-1">
      <p className="text-[11px] text-muted-foreground">{label}</p>
      <div
        className={cn(
          'rounded-md border bg-muted/40 px-2.5 py-1.5 text-xs text-foreground',
          mono && 'font-mono break-all'
        )}
      >
        {value || '—'}
      </div>
    </div>
  );
}

const VIEWPORT_BOTTOM_GAP_PX = 24;
const MOBILE_BOTTOM_NAV_PX = 56;
const SCROLL_PANEL_MIN_HEIGHT_PX = 240;

/** 从卡片顶部到视口底部（含安全距）的可用高度 */
function useFillViewportHeight(active: boolean) {
  const ref = useRef<HTMLDivElement>(null);
  const [height, setHeight] = useState<number | null>(null);

  useLayoutEffect(() => {
    if (!active) {
      setHeight(null);
      return;
    }
    const measure = () => {
      const el = ref.current;
      if (!el) return;
      const top = el.getBoundingClientRect().top;
      const visibleTop = Math.max(0, top);
      const mobileNav = window.matchMedia('(max-width: 1023px)').matches
        ? MOBILE_BOTTOM_NAV_PX
        : 0;
      const available =
        window.innerHeight -
        visibleTop -
        VIEWPORT_BOTTOM_GAP_PX -
        mobileNav;
      setHeight(Math.max(SCROLL_PANEL_MIN_HEIGHT_PX, Math.floor(available)));
    };
    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(document.documentElement);
    window.addEventListener('resize', measure);
    return () => {
      ro.disconnect();
      window.removeEventListener('resize', measure);
    };
  }, [active]);

  const style: CSSProperties | undefined =
    height != null
      ? { height }
      : { minHeight: SCROLL_PANEL_MIN_HEIGHT_PX };

  return { ref, style };
}

function ScrollFillPanel({
  active,
  title,
  description,
  children,
}: {
  active: boolean;
  title: string;
  description: ReactNode;
  children: ReactNode;
}) {
  const { ref, style } = useFillViewportHeight(active);

  return (
    <div ref={ref} style={style} className="flex flex-col">
      <Card className="flex h-full min-h-0 flex-1 flex-col gap-0 overflow-hidden py-0 shadow-sm">
        <CardHeader className="shrink-0 px-4 pb-3 pt-4">
          <CardTitle className="text-sm">{title}</CardTitle>
          <CardDescription>{description}</CardDescription>
        </CardHeader>
        <CardContent className="flex min-h-0 flex-1 flex-col overflow-hidden px-4 pb-4 pt-0">
          {children}
        </CardContent>
      </Card>
    </div>
  );
}

type Props = {
  skillId: string;
  onBack: () => void;
};

export function SkillDetailPanel({ skillId, onBack }: Props) {
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [logoUploading, setLogoUploading] = useState(false);
  const [def, setDef] = useState<SkillDefinition | null>(null);
  const [packageFiles, setPackageFiles] = useState<SkillPackageFileNode[]>([]);
  const [hasPackage, setHasPackage] = useState(false);
  const [tab, setTab] = useState('overview');
  const [taxonomyOrder, setTaxonomyOrder] = useState<string[]>([]);
  const [taxonomyReady, setTaxonomyReady] = useState(false);
  const [tryOpen, setTryOpen] = useState(false);
  const [tryToolId, setTryToolId] = useState('');
  const [tryOverrides, setTryOverrides] = useState('{}');
  const [tryRunning, setTryRunning] = useState(false);
  const [tryResult, setTryResult] = useState('');
  const [deleteOpen, setDeleteOpen] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [downloadingPackage, setDownloadingPackage] = useState(false);
  /** 连接器门闩：必须全部 / 任选其一（扁平 connectors 由二者并集自动生成） */
  const [requireAllSelected, setRequireAllSelected] = useState<string[]>([]);
  const [requireAnySelected, setRequireAnySelected] = useState<string[]>([]);

  const categoryOptions = useMemo(() => {
    if (taxonomyReady) {
      return [...taxonomyOrder];
    }
    const set = new Set<string>();
    for (const label of SKILL_SEED_CATEGORIES) {
      if (label.trim()) set.add(label.trim());
    }
    return [...set].sort((a, b) => a.localeCompare(b, 'zh-CN'));
  }, [taxonomyOrder, taxonomyReady]);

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
      /* 下拉仍可用种子推导 */
    }
  }, []);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const [skillRes, pkgRes] = await Promise.all([
        fetch(apiPath('/api/skills?manage=1'), { credentials: 'include' }),
        fetch(apiPath(`/api/skills/${encodeURIComponent(skillId)}/package`), {
          credentials: 'include',
        }),
      ]);
      const skillData = await skillRes.json();
      const row = (
        (skillData.data?.skills || []) as Array<{ id: string; definition: SkillDefinition }>
      ).find((s) => s.id === skillId);
      if (!row?.definition) {
        toast.error('Skills 不存在');
        setDef(null);
        return;
      }
      const loaded = JSON.parse(
        JSON.stringify(row.definition)
      ) as SkillDefinition;
      setDef(loaded);
      const policy = resolveSkillConnectorPolicy(loaded);
      if (policy?.require_all?.length || policy?.require_any?.length) {
        setRequireAllSelected(policy.require_all || []);
        setRequireAnySelected(policy.require_any || []);
      } else {
        // 无策略时：扁平列表视为「全部必须」（历史 AND）
        setRequireAllSelected(resolveSkillConnectors(loaded));
        setRequireAnySelected([]);
      }

      const pkgData = await pkgRes.json();
      if (pkgData.success && pkgData.data) {
        setHasPackage(Boolean(pkgData.data.has_package));
        setPackageFiles((pkgData.data.files || []) as SkillPackageFileNode[]);
      } else {
        setHasPackage(false);
        setPackageFiles([]);
      }
    } catch {
      toast.error('加载失败');
    } finally {
      setLoading(false);
    }
  }, [skillId]);

  useEffect(() => {
    void load();
    void loadTaxonomy();
  }, [load, loadTaxonomy]);

  useEffect(() => {
    if (tab !== 'definition') return;
    if (!def) return;
    const packageSkill =
      def.source === 'imported_package' || hasPackage;
    if (packageSkill || def.tools.length === 0) {
      setTab(hasPackage || def.source === 'imported_package' ? 'package' : 'overview');
    }
  }, [tab, def, hasPackage]);

  const uploadLogo = async (file: File) => {
    if (!def) return;
    setLogoUploading(true);
    try {
      const form = new FormData();
      form.set('skillId', def.id);
      form.set('file', file);
      const res = await fetch(apiPath('/api/skills/logo'), {
        method: 'POST',
        credentials: 'include',
        body: form,
      });
      const data = await res.json();
      if (!data.success) {
        toast.error(data.message || 'Logo 上传失败');
        return;
      }
      setDef({ ...def, logo: String(data.data?.logo || '') });
      toast.success('Logo 已上传');
    } catch {
      toast.error('Logo 上传失败');
    } finally {
      setLogoUploading(false);
    }
  };

  const reuseProviderLogo = async () => {
    if (!def) return;
    setLogoUploading(true);
    try {
      const result = await fetchProviderLogoUrl(def.provider);
      if ('error' in result) {
        toast.error(result.error);
        return;
      }
      setDef({ ...def, logo: result.logoUrl });
      toast.success('已复用供应商 Logo，请保存');
    } finally {
      setLogoUploading(false);
    }
  };

  const openTry = () => {
    if (!def) return;
    setTryToolId(def.tools[0]?.id || '');
    setTryOverrides('{}');
    setTryResult('');
    setTryOpen(true);
  };

  const downloadPackage = async () => {
    if (!def || !hasPackage || downloadingPackage) return;
    setDownloadingPackage(true);
    try {
      const res = await fetch(
        apiPath(
          `/api/skills/${encodeURIComponent(def.id)}/package?download=1`
        ),
        { credentials: 'include' }
      );
      if (!res.ok) {
        let msg = '下载失败';
        try {
          const data = (await res.json()) as { message?: string };
          if (data.message) msg = data.message;
        } catch {
          /* ignore */
        }
        toast.error(msg);
        return;
      }
      const blob = await res.blob();
      const cd = res.headers.get('Content-Disposition') || '';
      const matched = /filename="([^"]+)"/i.exec(cd);
      const filename =
        matched?.[1] ||
        `${def.id}${def.version ? `-${def.version}` : ''}.zip`;
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = filename;
      document.body.appendChild(a);
      a.click();
      a.remove();
      URL.revokeObjectURL(url);
      toast.success('已开始下载源包');
    } catch {
      toast.error('下载失败');
    } finally {
      setDownloadingPackage(false);
    }
  };

  const runTry = async () => {
    if (!def) return;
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
          skillId: def.id,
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
    } catch {
      toast.error('试跑失败');
    } finally {
      setTryRunning(false);
    }
  };

  const confirmDelete = async () => {
    if (!def) return;
    setDeleting(true);
    try {
      const res = await fetch(apiPath('/api/skills'), {
        method: 'POST',
        credentials: 'include',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'delete', skillId: def.id }),
      });
      const data = await res.json();
      if (!data.success) {
        toast.error(data.message || '移除失败');
        return;
      }
      toast.success(data.message || '已移除');
      setDeleteOpen(false);
      onBack();
    } catch {
      toast.error('移除失败');
    } finally {
      setDeleting(false);
    }
  };

  const applyConnectorSelection = (
    base: SkillDefinition
  ): SkillDefinition => {
    const require_all = requireAllSelected
      .map((x) => x.trim().toLowerCase())
      .filter(Boolean);
    const require_any = requireAnySelected
      .map((x) => x.trim().toLowerCase())
      .filter(Boolean);
    const connectors = [
      ...new Set([...require_all, ...require_any]),
    ];
    const connector_policy =
      require_all.length || require_any.length
        ? {
            ...(require_all.length ? { require_all } : {}),
            ...(require_any.length ? { require_any } : {}),
          }
        : undefined;
    return {
      ...base,
      connectors: connectors.length ? connectors : undefined,
      connector_policy,
      connectors_override: true,
    };
  };

  const save = async () => {
    if (!def) return;
    setSaving(true);
    try {
      const baselinePolicy = resolveSkillConnectorPolicy(def);
      const baselineAll =
        baselinePolicy?.require_all?.length || baselinePolicy?.require_any?.length
          ? baselinePolicy?.require_all || []
          : resolveSkillConnectors(def);
      const baselineAny = baselinePolicy?.require_any || [];
      const sameList = (a: string[], b: string[]) =>
        JSON.stringify(a) === JSON.stringify(b);
      const draftsDirty =
        !sameList(requireAllSelected, baselineAll) ||
        !sameList(requireAnySelected, baselineAny);
      const nextDef =
        def.connectors_override || draftsDirty
          ? applyConnectorSelection(def)
          : def;
      setDef(nextDef);
      const res = await fetch(apiPath('/api/skills'), {
        method: 'PATCH',
        credentials: 'include',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          skillId: nextDef.id,
          displayName: nextDef.displayName,
          description: nextDef.description,
          category: nextDef.category?.trim() ? nextDef.category : null,
          provider: nextDef.provider?.trim() ? nextDef.provider : null,
          logo: nextDef.logo || '',
          enabled: nextDef.enabled,
          published: nextDef.published,
          help_suggestions: nextDef.help_suggestions,
          // 标准包：指引 / tools 以包为准，运营台不写回
          ...(hasPackage || nextDef.source === 'imported_package'
            ? {}
            : {
                instructions: nextDef.instructions || '',
                tools: nextDef.tools,
              }),
          agent: resolveSkillAgentPolicy(nextDef),
          credentials_source: nextDef.credentials_source || null,
          ...(nextDef.connectors_override
            ? {
                connectors: nextDef.connectors || [],
                connector_policy: nextDef.connector_policy || null,
                connectors_override: true,
              }
            : {}),
        }),
      });
      const data = await res.json();
      if (!data.success) {
        toast.error(data.message || '保存失败');
        return;
      }
      toast.success('已保存');
      await load();
    } catch {
      toast.error('保存失败');
    } finally {
      setSaving(false);
    }
  };

  if (loading) {
    return (
      <div className="flex items-center gap-2 py-16 text-sm text-muted-foreground">
        <Loader2 className="h-4 w-4 animate-spin" />
        加载 Skills…
      </div>
    );
  }

  if (!def) {
    return (
      <div className="space-y-4 py-8">
        <Breadcrumb>
          <BreadcrumbList>
            <BreadcrumbItem>
              <BreadcrumbLink asChild>
                <button
                  type="button"
                  className="cursor-pointer"
                  onClick={onBack}
                >
                  Skills
                </button>
              </BreadcrumbLink>
            </BreadcrumbItem>
            <BreadcrumbSeparator />
            <BreadcrumbItem>
              <BreadcrumbPage>{skillId}</BreadcrumbPage>
            </BreadcrumbItem>
          </BreadcrumbList>
        </Breadcrumb>
        <p className="text-sm text-muted-foreground">未找到该 Skills</p>
      </div>
    );
  }

  const isGuidance = def.tools.length === 0;
  const isImported = def.source === 'imported_package';
  const isPackageSkill = isImported || hasPackage;
  /** 仅遗留无包组装保留「定义」可编辑；标准包工具改 skill.yaml */
  const showDefinitionTab = !isGuidance && !isPackageSkill;
  /** 统一可移除（含系统预置 artifact）；写墓碑后不会自动种回 */
  const canDelete = true;
  /** 仅拉卡拉编排包可单工具冒烟；指导/MCP 类走对话验证 */
  const canTry =
    def.tools.length > 0 &&
    resolveSkillConnectors(def).includes('lakala-open');

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0 flex-1 space-y-3">
          <Breadcrumb>
            <BreadcrumbList>
              <BreadcrumbItem>
                <BreadcrumbLink asChild>
                  <button
                    type="button"
                    className="cursor-pointer"
                    onClick={onBack}
                  >
                    Skills
                  </button>
                </BreadcrumbLink>
              </BreadcrumbItem>
              <BreadcrumbSeparator />
              <BreadcrumbItem>
                <BreadcrumbPage className="max-w-[min(100%,28rem)] truncate font-medium">
                  {def.displayName}
                </BreadcrumbPage>
              </BreadcrumbItem>
            </BreadcrumbList>
          </Breadcrumb>
          <div className="flex min-w-0 items-start gap-3">
            <SkillLogo
              logo={def.logo}
              displayName={def.displayName}
              id={def.id}
              sizeClassName="h-11 w-11 shrink-0"
            />
            <div className="min-w-0">
              <p className="font-mono text-xs text-muted-foreground truncate">
                {def.id}
              </p>
              <div className="mt-1 flex flex-wrap gap-1.5">
                {isPackageSkill ? (
                  <Badge variant="outline" className="font-normal text-[10px]">
                    标准包
                  </Badge>
                ) : null}
                {isGuidance ? (
                  <Badge variant="secondary" className="font-normal text-[10px]">
                    指导类
                  </Badge>
                ) : (
                  <Badge variant="secondary" className="font-normal text-[10px]">
                    {def.tools.length} 个工具
                  </Badge>
                )}
                {def.version ? (
                  <Badge
                    variant="outline"
                    className="font-normal text-[10px] font-mono"
                  >
                    v{def.version}
                  </Badge>
                ) : null}
              </div>
            </div>
          </div>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {hasPackage ? (
            <Button
              type="button"
              size="sm"
              variant="outline"
              disabled={saving || deleting || downloadingPackage}
              onClick={() => void downloadPackage()}
              title="下载已落盘标准包 zip，便于测环境导出后到生产覆盖上传"
            >
              {downloadingPackage ? (
                <Loader2 className="mr-1.5 h-3.5 w-3.5 animate-spin" />
              ) : (
                <Download className="mr-1.5 h-3.5 w-3.5" />
              )}
              下载源包
            </Button>
          ) : null}
          {canTry ? (
            <Button
              type="button"
              size="sm"
              variant="outline"
              disabled={saving || deleting}
              onClick={openTry}
            >
              <Play className="mr-1.5 h-3.5 w-3.5" />
              试跑
            </Button>
          ) : null}
          {canDelete ? (
            <Button
              type="button"
              size="sm"
              variant="outline"
              className="text-destructive hover:text-destructive"
              disabled={saving || deleting}
              onClick={() => setDeleteOpen(true)}
            >
              <Trash2 className="mr-1.5 h-3.5 w-3.5" />
              移除
            </Button>
          ) : null}
          <Button type="button" size="sm" disabled={saving} onClick={() => void save()}>
            {saving ? (
              <Loader2 className="h-4 w-4 animate-spin" />
            ) : (
              <>
                <Save className="mr-1.5 h-3.5 w-3.5" />
                保存
              </>
            )}
          </Button>
        </div>
      </div>

      <Tabs value={tab} onValueChange={setTab}>
        <TabsList>
          <TabsTrigger value="overview">概览</TabsTrigger>
          {showDefinitionTab ? (
            <TabsTrigger value="definition">定义</TabsTrigger>
          ) : null}
          <TabsTrigger value="instructions">指引</TabsTrigger>
          <TabsTrigger value="package" className="gap-1">
            <Package className="h-3.5 w-3.5" />
            包内容
          </TabsTrigger>
        </TabsList>

        <TabsContent value="overview" className="space-y-4 mt-4">
          {(() => {
            const sourceLabel =
              def.source === 'imported_package'
                ? '标准包导入'
                : def.source === 'builtin_template'
                  ? '内置'
                  : def.source === 'platform_assembled'
                    ? '平台组装'
                    : def.source || '—';
            const kindLabel =
              def.kind === 'artifact'
                ? '产物型'
                : def.kind === 'template'
                  ? '模板'
                  : isGuidance
                    ? '指导 / MCP'
                    : '编排';

            return (
              <>
                {isPackageSkill && !isGuidance ? (
                  <p className="rounded-md border border-dashed bg-muted/40 px-3 py-2 text-xs text-muted-foreground leading-relaxed">
                    工具与参数以包内{' '}
                    <code className="rounded bg-muted px-1">skill.yaml</code>{' '}
                    为准，请改包后重新同步/上传，勿在运营台改工具表。详见「包内容」。
                  </p>
                ) : null}
                <Card>
                  <CardHeader className="pb-3">
                    <CardTitle className="text-sm">运营配置</CardTitle>
                    <CardDescription>
                      {isPackageSkill
                        ? '上架与对客展示。工具、连接器与剧本以标准包为准，详见「指引 / 包内容」。'
                        : '上架与对客展示。遗留组装 Skill 可在「定义」调整工具触发词与参数来源。'}
                    </CardDescription>
                  </CardHeader>
                  <CardContent className="space-y-6">
                    <section className="space-y-3">
                      <p className="text-[11px] font-medium text-muted-foreground">
                        可见性
                      </p>
                      <div className="flex flex-wrap gap-6">
                        <div className="flex items-center gap-2">
                          <Switch
                            id="detail-enabled"
                            checked={def.enabled}
                            onCheckedChange={(v) =>
                              setDef({ ...def, enabled: v })
                            }
                          />
                          <Label htmlFor="detail-enabled">对话可选</Label>
                        </div>
                        <div className="flex items-center gap-2">
                          <Switch
                            id="detail-published"
                            checked={def.published}
                            onCheckedChange={(v) =>
                              setDef({ ...def, published: v })
                            }
                          />
                          <Label htmlFor="detail-published">对客上架</Label>
                        </div>
                      </div>
                    </section>

                    <section className="space-y-3 border-t pt-5">
                      <p className="text-[11px] font-medium text-muted-foreground">
                        展示信息
                      </p>
                      <div className="grid gap-4 md:grid-cols-2">
                        <div className="space-y-1.5">
                          <Label>显示名称</Label>
                          <Input
                            value={def.displayName}
                            onChange={(e) =>
                              setDef({ ...def, displayName: e.target.value })
                            }
                          />
                        </div>
                        <div className="space-y-1.5">
                          <Label htmlFor="detail-skill-provider">提供商</Label>
                          <IsvProviderField
                            id="detail-skill-provider"
                            value={def.provider || ''}
                            onChange={(provider) =>
                              setDef({ ...def, provider })
                            }
                          />
                        </div>
                        <div className="space-y-1.5 md:col-span-2">
                          <Label htmlFor="detail-skill-category">
                            工具页分类
                          </Label>
                          <p className="text-[11px] text-muted-foreground mb-1.5">
                            「工具 → 技能」按分类浏览；空则仅出现在「全部」。新增分类请到技能列表的「分类管理」。
                          </p>
                          <SkillCategoryField
                            id="detail-skill-category"
                            value={def.category || ''}
                            options={categoryOptions}
                            onChange={(next) => {
                              setDef({
                                ...def,
                                category: normalizeSkillCategory(next) || '',
                              });
                            }}
                          />
                        </div>
                      </div>
                      <div className="space-y-1.5">
                        <Label>说明</Label>
                        <Textarea
                          value={def.description}
                          onChange={(e) =>
                            setDef({ ...def, description: e.target.value })
                          }
                          rows={3}
                        />
                      </div>
                      <div className="space-y-1.5">
                        <Label>快捷建议</Label>
                        <p className="text-[11px] text-muted-foreground">
                          每行一条，展示在对话入口
                        </p>
                        <Textarea
                          value={def.help_suggestions.join('\n')}
                          onChange={(e) =>
                            setDef({
                              ...def,
                              help_suggestions: e.target.value
                                .split('\n')
                                .map((s) => s.trim())
                                .filter(Boolean),
                            })
                          }
                          rows={3}
                        />
                      </div>
                      <div className="space-y-2">
                        <Label>Logo</Label>
                        <p className="text-[11px] text-muted-foreground">
                          市场卡片展示；未配置时用名称首字。支持 PNG / JPG / WebP /
                          SVG，原稿不超过 5MB，上传后自动压缩。
                        </p>
                        <div className="flex flex-wrap gap-2">
                          <Button
                            type="button"
                            size="sm"
                            variant="outline"
                            disabled={logoUploading}
                            onClick={() => {
                              const input = document.createElement('input');
                              input.type = 'file';
                              input.accept =
                                'image/png,image/jpeg,image/webp,image/svg+xml';
                              input.onchange = () => {
                                const file = input.files?.[0];
                                if (file) void uploadLogo(file);
                              };
                              input.click();
                            }}
                          >
                            {logoUploading ? (
                              <Loader2 className="mr-1 h-3.5 w-3.5 animate-spin" />
                            ) : null}
                            上传图片
                          </Button>
                          <Button
                            type="button"
                            size="sm"
                            variant="outline"
                            disabled={logoUploading || !def.provider?.trim()}
                            onClick={() => void reuseProviderLogo()}
                          >
                            复用供应商 Logo
                          </Button>
                          {def.logo ? (
                            <Button
                              type="button"
                              size="sm"
                              variant="ghost"
                              onClick={() => setDef({ ...def, logo: '' })}
                            >
                              清除
                            </Button>
                          ) : null}
                        </div>
                        <Input
                          value={def.logo || ''}
                          onChange={(e) =>
                            setDef({ ...def, logo: e.target.value })
                          }
                          placeholder="或粘贴 https://… / /uploads/skills/…"
                          className="font-mono text-xs"
                        />
                      </div>
                    </section>

                    {!isGuidance ? (
                      <section className="space-y-3 border-t pt-5">
                        <p className="text-[11px] font-medium text-muted-foreground">
                          编排策略
                        </p>
                        {(() => {
                          const policy = resolveSkillAgentPolicy(def);
                          const setAgent = (patch: Partial<typeof policy>) =>
                            setDef({
                              ...def,
                              agent: { ...policy, ...patch },
                            });
                          return (
                            <div className="flex flex-col gap-4">
                              <div className="flex items-start justify-between gap-4">
                                <div className="min-w-0 space-y-0.5">
                                  <Label htmlFor="agent-prefer-llm">
                                    优先模型规划
                                  </Label>
                                  <p className="text-[11px] text-muted-foreground">
                                    意图与工具规划优先走 pipeline 模型
                                  </p>
                                </div>
                                <Switch
                                  id="agent-prefer-llm"
                                  checked={policy.prefer_llm_plan}
                                  onCheckedChange={(v) =>
                                    setAgent({ prefer_llm_plan: v })
                                  }
                                />
                              </div>
                              <div className="flex items-start justify-between gap-4">
                                <div className="min-w-0 space-y-0.5">
                                  <Label htmlFor="agent-replan">
                                    每轮可重规划
                                  </Label>
                                  <p className="text-[11px] text-muted-foreground">
                                    非确认/取消时打断旧任务并重规划
                                  </p>
                                </div>
                                <Switch
                                  id="agent-replan"
                                  checked={policy.replan_every_turn}
                                  onCheckedChange={(v) =>
                                    setAgent({ replan_every_turn: v })
                                  }
                                />
                              </div>
                              <div className="flex items-start justify-between gap-4">
                                <div className="min-w-0 space-y-0.5">
                                  <Label htmlFor="agent-fallback">
                                    允许启发式降级
                                  </Label>
                                  <p className="text-[11px] text-muted-foreground">
                                    模型失败或无凭证时回退触发词启发式
                                  </p>
                                </div>
                                <Switch
                                  id="agent-fallback"
                                  checked={policy.allow_heuristic_fallback}
                                  onCheckedChange={(v) =>
                                    setAgent({
                                      allow_heuristic_fallback: v,
                                    })
                                  }
                                />
                              </div>
                            </div>
                          );
                        })()}
                      </section>
                    ) : null}
                  </CardContent>
                </Card>

                <Card>
                  <CardHeader className="pb-3">
                    <CardTitle className="text-sm">关联信息</CardTitle>
                    <CardDescription>
                      连接器绑定可由运营配置（第三方包常缺声明）；工具列表仍以包为准。
                    </CardDescription>
                  </CardHeader>
                  <CardContent className="space-y-5">
                    <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
                      <ReadOnlyField label="类型" value={kindLabel} />
                      <ReadOnlyField label="来源" value={sourceLabel} />
                      <ReadOnlyField
                        label="版本"
                        value={def.version || '—'}
                        mono
                      />
                      <ReadOnlyField
                        label="包落盘"
                        value={hasPackage ? '已同步' : '未落盘'}
                      />
                    </div>

                    {def.package_hash ? (
                      <ReadOnlyField
                        label="package_hash"
                        value={def.package_hash}
                        mono
                      />
                    ) : null}

                    {!isGuidance ? (
                      <section className="space-y-2 border-t pt-4">
                        <p className="text-[11px] font-medium text-muted-foreground">
                          出站凭证来源
                        </p>
                        <p className="text-[11px] text-muted-foreground">
                          决定编排出站用「用户连接器凭证组合」还是「运营台体验参数」。对账等真实调用请选用户凭证。
                        </p>
                        <Select
                          value={
                            def.credentials_source === 'experience'
                              ? 'experience'
                              : 'user_default'
                          }
                          disabled={saving}
                          onValueChange={(v) => {
                            setDef({
                              ...def,
                              credentials_source:
                                v === 'experience'
                                  ? 'experience'
                                  : 'user_default',
                            });
                          }}
                        >
                          <SelectTrigger className="max-w-md">
                            <SelectValue placeholder="选择凭证来源" />
                          </SelectTrigger>
                          <SelectContent>
                            <SelectItem value="user_default">
                              用户凭证组合（连接器）
                            </SelectItem>
                            <SelectItem value="experience">
                              平台体验参数（试跑）
                            </SelectItem>
                          </SelectContent>
                        </Select>
                      </section>
                    ) : null}

                    <section className="space-y-3 border-t pt-4">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <div className="flex items-center gap-2">
                          <p className="text-[11px] font-medium text-muted-foreground">
                            连接器绑定
                          </p>
                          <Badge
                            variant={
                              def.connectors_override ? 'default' : 'outline'
                            }
                            className="font-normal text-[10px]"
                          >
                            {def.connectors_override ? '运营覆盖' : '包/指引声明'}
                          </Badge>
                        </div>
                        {def.connectors_override ? (
                          <Button
                            type="button"
                            size="sm"
                            variant="ghost"
                            className="h-7 text-xs"
                            disabled={saving}
                            onClick={() => {
                              setDef({
                                ...def,
                                connectors_override: false,
                              });
                              void (async () => {
                                setSaving(true);
                                try {
                                  const res = await fetch(
                                    apiPath('/api/skills'),
                                    {
                                      method: 'PATCH',
                                      credentials: 'include',
                                      headers: {
                                        'Content-Type': 'application/json',
                                      },
                                      body: JSON.stringify({
                                        skillId: def.id,
                                        connectors_override: false,
                                      }),
                                    }
                                  );
                                  const data = await res.json();
                                  if (!data.success) {
                                    toast.error(
                                      data.message || '恢复失败'
                                    );
                                    return;
                                  }
                                  toast.success('已恢复包/指引声明');
                                  await load();
                                } catch {
                                  toast.error('恢复失败');
                                } finally {
                                  setSaving(false);
                                }
                              })();
                            }}
                          >
                            恢复包声明
                          </Button>
                        ) : null}
                      </div>
                      <p className="text-[11px] text-muted-foreground">
                        出站条件 =「必须全部就绪」都通 +「任选其一」里至少一个通。只填左边即全部
                        AND；只填右边即 OR。
                      </p>
                      <div className="grid gap-3 sm:grid-cols-2">
                        <div className="space-y-1.5">
                          <Label htmlFor="detail-require-all">
                            必须全部就绪
                          </Label>
                          <ConnectorMultiSelect
                            id="detail-require-all"
                            value={requireAllSelected}
                            disabled={saving}
                            placeholder="例如 TextIn"
                            onChange={(next) => {
                              setRequireAllSelected(next);
                              if (!def.connectors_override) {
                                setDef({ ...def, connectors_override: true });
                              }
                            }}
                          />
                        </div>
                        <div className="space-y-1.5">
                          <Label htmlFor="detail-require-any">任选其一</Label>
                          <ConnectorMultiSelect
                            id="detail-require-any"
                            value={requireAnySelected}
                            disabled={saving}
                            placeholder="例如 水滴 / 天眼查 / 企查查"
                            onChange={(next) => {
                              setRequireAnySelected(next);
                              if (!def.connectors_override) {
                                setDef({ ...def, connectors_override: true });
                              }
                            }}
                          />
                        </div>
                      </div>
                    </section>

                    {!isGuidance ? (
                      <section className="space-y-2 border-t pt-4">
                        <p className="text-[11px] font-medium text-muted-foreground">
                          工具（{def.tools.length}）
                        </p>
                        <ul className="space-y-1">
                          {def.tools.map((t) => (
                            <li
                              key={t.id}
                              className="flex flex-wrap items-center gap-2 text-xs"
                            >
                              <span className="font-mono">{t.id}</span>
                              <span className="text-muted-foreground">
                                {t.label}
                              </span>
                            </li>
                          ))}
                        </ul>
                      </section>
                    ) : null}

                    {isGuidance ? (
                      <section className="space-y-2 border-t pt-4">
                        <p className="text-[11px] font-medium text-muted-foreground">
                          知识策略
                        </p>
                        <div className="grid gap-3 sm:grid-cols-2">
                          <ReadOnlyField
                            label="rag_mode"
                            value={def.rag_mode || 'on_demand（默认）'}
                            mono
                          />
                          <ReadOnlyField
                            label="knowledge_domains"
                            value={
                              def.knowledge_domains?.length
                                ? def.knowledge_domains.join(', ')
                                : '未指定（用 Agent 全局）'
                            }
                            mono
                          />
                        </div>
                      </section>
                    ) : null}

                    {def.composes && def.composes.length > 0 ? (
                      <section className="space-y-2 border-t pt-4">
                        <p className="text-[11px] font-medium text-muted-foreground">
                          组合引用
                        </p>
                        <p className="text-[11px] text-muted-foreground">
                          话术命中时 handoff 到目标 Skill（不合并对方工具）
                        </p>
                        <div className="space-y-2">
                          {def.composes.map((c) => (
                            <div
                              key={`${c.skill_id}-${c.when || 'x'}`}
                              className="rounded-md border px-3 py-2 text-xs space-y-1"
                            >
                              <div className="font-mono text-[11px]">
                                {c.skill_id}
                              </div>
                              <div className="text-muted-foreground">
                                when={c.when || '—'}
                                {c.pass_context?.length
                                  ? ` · 传 ${c.pass_context.join(', ')}`
                                  : ''}
                              </div>
                            </div>
                          ))}
                        </div>
                      </section>
                    ) : null}
                  </CardContent>
                </Card>
              </>
            );
          })()}
        </TabsContent>

        {showDefinitionTab ? (
          <TabsContent value="definition" className="space-y-3 mt-4">
            <p className="text-xs text-muted-foreground leading-relaxed">
              遗留组装 Skill：可编辑显示名、写操作确认、触发词、参数来源。只读：api
              绑定、执行器、副作用、capture / omit。标准包请改 skill.yaml。
            </p>
            {def.tools.map((tool, ti) => (
              <Card key={tool.id} className="overflow-hidden">
                <CardHeader className="py-3">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <CardTitle className="flex flex-wrap items-center gap-2 text-sm">
                      <Sparkles className="h-3.5 w-3.5" />
                      {tool.label}
                      <span className="font-mono text-xs font-normal text-muted-foreground">
                        {tool.id}
                      </span>
                      <Badge
                        variant="outline"
                        className="font-normal text-[10px]"
                      >
                        {tool.side_effect === 'write' ? '写' : '读'}
                      </Badge>
                      {tool.executor === 'file_loader' ? (
                        <Badge
                          variant="secondary"
                          className="font-normal text-[10px]"
                        >
                          file_loader
                        </Badge>
                      ) : (
                        <Badge
                          variant="secondary"
                          className="font-normal text-[10px]"
                        >
                          {tool.executor || 'platform_debug'}
                        </Badge>
                      )}
                    </CardTitle>
                    <div className="flex items-center gap-2">
                      <Label className="text-xs">写操作需确认</Label>
                      <Switch
                        checked={tool.require_confirm}
                        onCheckedChange={(checked) => {
                          const tools = [...def.tools];
                          tools[ti] = { ...tool, require_confirm: checked };
                          setDef({ ...def, tools });
                        }}
                      />
                    </div>
                  </div>
                </CardHeader>
                <CardContent className="space-y-3 pb-3">
                  <div className="grid gap-3 sm:grid-cols-2">
                    <div className="space-y-1.5">
                      <Label className="text-xs">显示名</Label>
                      <Input
                        className="h-8"
                        value={tool.label}
                        onChange={(e) => {
                          const tools = [...def.tools];
                          tools[ti] = { ...tool, label: e.target.value };
                          setDef({ ...def, tools });
                        }}
                      />
                    </div>
                    <div className="space-y-1.5">
                      <Label className="text-xs">降级触发词（逗号分隔）</Label>
                      <Input
                        className="h-8 text-xs"
                        value={(tool.triggers || []).join(',')}
                        onChange={(e) => {
                          const tools = [...def.tools];
                          tools[ti] = {
                            ...tool,
                            triggers: e.target.value
                              .split(/[,，]/)
                              .map((s) => s.trim())
                              .filter(Boolean),
                          };
                          setDef({ ...def, tools });
                        }}
                      />
                    </div>
                  </div>

                  <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
                    <ReadOnlyField
                      label="api_id（只读）"
                      value={tool.api_id}
                      mono
                    />
                    <ReadOnlyField
                      label="api_path（只读）"
                      value={tool.api_path || '—'}
                      mono
                    />
                    <ReadOnlyField
                      label="executor（只读）"
                      value={tool.executor || 'platform_debug'}
                      mono
                    />
                    <ReadOnlyField
                      label="side_effect（只读）"
                      value={tool.side_effect}
                      mono
                    />
                  </div>
                  <div className="grid gap-3 sm:grid-cols-2">
                    <ReadOnlyField
                      label="capture → 会话上下文（只读）"
                      value={
                        tool.capture?.length ? tool.capture.join(', ') : '无'
                      }
                      mono
                    />
                    <ReadOnlyField
                      label="omit_fields（只读）"
                      value={
                        tool.omit_fields?.length
                          ? tool.omit_fields.join(', ')
                          : '无'
                      }
                      mono
                    />
                  </div>

                  <div className="overflow-x-auto rounded-md border">
                    <Table className="min-w-[36rem]">
                      <TableHeader>
                        <TableRow>
                          <TableHead className="text-xs">参数</TableHead>
                          <TableHead className="text-xs">来源（可改）</TableHead>
                          <TableHead className="text-xs">
                            值 / 键（只读）
                          </TableHead>
                        </TableRow>
                      </TableHeader>
                      <TableBody>
                        {Object.entries(tool.params).map(([pname, src]) => (
                          <TableRow key={pname}>
                            <TableCell className="font-mono text-xs">
                              {pname}
                            </TableCell>
                            <TableCell>
                              <Select
                                value={src.type}
                                onValueChange={(v) => {
                                  const tools = [
                                    ...def.tools,
                                  ] as SkillToolDefinition[];
                                  const params = { ...tool.params };
                                  params[pname] = {
                                    ...src,
                                    type: v as typeof src.type,
                                  };
                                  tools[ti] = { ...tool, params };
                                  setDef({ ...def, tools });
                                }}
                              >
                                <SelectTrigger className="h-7 text-xs">
                                  <SelectValue />
                                </SelectTrigger>
                                <SelectContent>
                                  {PARAM_TYPES.map((p) => (
                                    <SelectItem key={p.value} value={p.value}>
                                      {p.label}
                                    </SelectItem>
                                  ))}
                                </SelectContent>
                              </Select>
                            </TableCell>
                            <TableCell className="font-mono text-xs text-muted-foreground">
                              {formatParamValue(src)}
                              {src.asArray ? ' · asArray' : ''}
                            </TableCell>
                          </TableRow>
                        ))}
                        {Object.keys(tool.params).length === 0 ? (
                          <TableRow>
                            <TableCell
                              colSpan={3}
                              className="text-xs text-muted-foreground"
                            >
                              无参数声明
                            </TableCell>
                          </TableRow>
                        ) : null}
                      </TableBody>
                    </Table>
                  </div>
                </CardContent>
              </Card>
            ))}
          </TabsContent>
        ) : null}

        <TabsContent value="instructions" className="mt-4">
          <ScrollFillPanel
            active={tab === 'instructions'}
            title="指引正文"
            description={
              isPackageSkill
                ? '标准包以 SKILL.md 为准；此处只读展示。更新请改包内文件后重新上传或等待仓库包同步。'
                : '无标准包时可由运营维护指引正文；有包后请改为包内 SKILL.md。'
            }
          >
            <Textarea
              value={def.instructions || ''}
              readOnly={isPackageSkill}
              onChange={(e) =>
                isPackageSkill
                  ? undefined
                  : setDef({ ...def, instructions: e.target.value })
              }
              className="min-h-0 flex-1 resize-none overflow-y-auto border-0 bg-muted/40 font-mono text-xs leading-relaxed shadow-none focus-visible:ring-1"
              placeholder="SKILL.md 正文或运营说明…"
            />
          </ScrollFillPanel>
        </TabsContent>

        <TabsContent value="package" className="mt-4">
          <ScrollFillPanel
            active={tab === 'package'}
            title="包内容"
            description={
              !hasPackage
                ? '尚未落盘标准包 zip。请在 Skills 列表「上传包」，或确保仓库 skills/{id} 已同步。'
                : '只读审计：skill.yaml（工具）/ SKILL.md（剧本）。可用右上角「下载源包」导出 zip 到其他环境覆盖上传。'
            }
          >
            {!hasPackage ? (
              <p className="text-xs text-muted-foreground">
                请上传标准包 zip（skill.yaml + connectors，可选 SKILL.md）。工具与连接器以包为准。
              </p>
            ) : (
              <SkillPackageBrowser
                files={packageFiles}
                mode="stored"
                skillId={def.id}
                className="min-h-0 flex-1"
              />
            )}
          </ScrollFillPanel>
        </TabsContent>
      </Tabs>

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
                  {def.tools.map((t) => (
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
            <Button
              onClick={() => void runTry()}
              disabled={tryRunning || !tryToolId}
            >
              {tryRunning ? (
                <Loader2 className="h-4 w-4 animate-spin" />
              ) : (
                <>
                  <Play className="mr-1 h-3.5 w-3.5" />
                  执行
                </>
              )}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <AlertDialog
        open={deleteOpen}
        onOpenChange={(open) => {
          if (!open && !deleting) setDeleteOpen(false);
        }}
      >
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>确认移除 Skills？</AlertDialogTitle>
            <AlertDialogDescription>
              将移除 Skills「{def.displayName}」（{def.id}）。移除后不会自动种回；系统预置可在列表「从预置恢复」。仅临时隐藏请改用停用/下架。
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel disabled={deleting}>取消</AlertDialogCancel>
            <AlertDialogAction
              disabled={deleting}
              className="bg-destructive text-destructive-foreground hover:bg-destructive/90"
              onClick={(e) => {
                e.preventDefault();
                void confirmDelete();
              }}
            >
              {deleting ? (
                <Loader2 className="mr-1 h-4 w-4 animate-spin" />
              ) : null}
              确认移除
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
}
