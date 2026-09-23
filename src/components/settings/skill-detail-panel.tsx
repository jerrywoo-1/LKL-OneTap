'use client';

import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type CSSProperties,
  type ReactNode,
} from 'react';
import {
  Loader2,
  Package,
  Save,
  Sparkles,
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
import { SkillPackageBrowser } from '@/components/settings/skill-package-browser';
import {
  resolveSkillAgentPolicy,
  type SkillDefinition,
  type SkillToolDefinition,
} from '@/lib/skills/skill-definition';
import type { SkillPackageFileNode } from '@/lib/skills/skill-package-storage';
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
      setDef(JSON.parse(JSON.stringify(row.definition)) as SkillDefinition);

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
  }, [load]);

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

  const save = async () => {
    if (!def) return;
    setSaving(true);
    try {
      const res = await fetch(apiPath('/api/skills'), {
        method: 'PATCH',
        credentials: 'include',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          skillId: def.id,
          displayName: def.displayName,
          description: def.description,
          logo: def.logo || '',
          max_amount_fen: def.max_amount_fen,
          enabled: def.enabled,
          published: def.published,
          help_suggestions: def.help_suggestions,
          instructions: def.instructions || '',
          tools: def.tools,
          agent: resolveSkillAgentPolicy(def),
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
                {isImported ? (
                  <Badge variant="outline" className="font-normal text-[10px]">
                    三方包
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

      <Tabs value={tab} onValueChange={setTab}>
        <TabsList>
          <TabsTrigger value="overview">概览</TabsTrigger>
          {!isGuidance ? <TabsTrigger value="definition">定义</TabsTrigger> : null}
          <TabsTrigger value="instructions">指引</TabsTrigger>
          {isImported || hasPackage ? (
            <TabsTrigger value="package" className="gap-1">
              <Package className="h-3.5 w-3.5" />
              包内容
            </TabsTrigger>
          ) : null}
        </TabsList>

        <TabsContent value="overview" className="space-y-4 mt-4">
          <Card>
            <CardHeader className="pb-3">
              <CardTitle className="text-sm">运营开关</CardTitle>
            </CardHeader>
            <CardContent className="flex flex-wrap gap-6">
              <div className="flex items-center gap-2">
                <Switch
                  id="detail-enabled"
                  checked={def.enabled}
                  onCheckedChange={(v) => setDef({ ...def, enabled: v })}
                />
                <Label htmlFor="detail-enabled">对话可选</Label>
              </div>
              <div className="flex items-center gap-2">
                <Switch
                  id="detail-published"
                  checked={def.published}
                  onCheckedChange={(v) => setDef({ ...def, published: v })}
                />
                <Label htmlFor="detail-published">对客上架</Label>
              </div>
            </CardContent>
          </Card>

          {!isGuidance ? (
            <Card>
              <CardHeader className="pb-3">
                <CardTitle className="text-sm">编排策略</CardTitle>
              </CardHeader>
              <CardContent className="space-y-4">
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
                          <Label htmlFor="agent-prefer-llm">优先模型规划</Label>
                          <p className="text-[11px] text-muted-foreground">
                            prefer_llm_plan：意图分类与工具规划优先走 pipeline 模型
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
                          <Label htmlFor="agent-replan">每轮可重规划</Label>
                          <p className="text-[11px] text-muted-foreground">
                            replan_every_turn：非确认/取消时打断旧 job 并重规划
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
                          <Label htmlFor="agent-fallback">允许启发式降级</Label>
                          <p className="text-[11px] text-muted-foreground">
                            allow_heuristic_fallback：模型失败或无凭证时回退触发词启发式
                          </p>
                        </div>
                        <Switch
                          id="agent-fallback"
                          checked={policy.allow_heuristic_fallback}
                          onCheckedChange={(v) =>
                            setAgent({ allow_heuristic_fallback: v })
                          }
                        />
                      </div>
                    </div>
                  );
                })()}
              </CardContent>
            </Card>
          ) : null}

          {def.composes && def.composes.length > 0 ? (
            <Card>
              <CardHeader className="pb-3">
                <CardTitle className="text-sm">组合引用</CardTitle>
                <CardDescription>
                  话术命中时 handoff 到目标 Skill（不合并对方工具）
                </CardDescription>
              </CardHeader>
              <CardContent className="space-y-2">
                {def.composes.map((c) => (
                  <div
                    key={`${c.skill_id}-${c.when || 'x'}`}
                    className="rounded-md border px-3 py-2 text-xs space-y-1"
                  >
                    <div className="font-mono text-[11px]">{c.skill_id}</div>
                    <div className="text-muted-foreground">
                      when={c.when || '—'}
                      {c.pass_context?.length
                        ? ` · 传 ${c.pass_context.join(', ')}`
                        : ''}
                    </div>
                  </div>
                ))}
              </CardContent>
            </Card>
          ) : null}

          {isGuidance ? (
            <Card>
              <CardHeader className="pb-3">
                <CardTitle className="text-sm">指导类策略</CardTitle>
              </CardHeader>
              <CardContent className="grid gap-3 sm:grid-cols-2">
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
              </CardContent>
            </Card>
          ) : null}

          <Card>
            <CardHeader className="pb-3">
              <CardTitle className="text-sm">基本信息</CardTitle>
            </CardHeader>
            <CardContent className="grid gap-4 md:grid-cols-2">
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
                <Label>金额上限（分）</Label>
                <Input
                  type="number"
                  value={def.max_amount_fen}
                  onChange={(e) =>
                    setDef({
                      ...def,
                      max_amount_fen: Number(e.target.value) || 1,
                    })
                  }
                />
              </div>
            </CardContent>
          </Card>

          <Card>
            <CardHeader className="pb-3">
              <CardTitle className="text-sm">Logo</CardTitle>
            </CardHeader>
            <CardContent className="space-y-2">
              <p className="text-[11px] text-muted-foreground">
                用于 Skills 市场卡片；未配置时显示名称首字。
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
                onChange={(e) => setDef({ ...def, logo: e.target.value })}
                placeholder="或粘贴 https://… / /uploads/skills/…"
                className="font-mono text-xs"
              />
            </CardContent>
          </Card>

          <Card>
            <CardHeader className="pb-3">
              <CardTitle className="text-sm">说明</CardTitle>
            </CardHeader>
            <CardContent>
              <Textarea
                value={def.description}
                onChange={(e) =>
                  setDef({ ...def, description: e.target.value })
                }
                rows={3}
              />
            </CardContent>
          </Card>

          <Card>
            <CardHeader className="pb-3">
              <CardTitle className="text-sm">快捷建议</CardTitle>
            </CardHeader>
            <CardContent className="space-y-1.5">
              <p className="text-[11px] text-muted-foreground">每行一条</p>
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
                rows={4}
              />
            </CardContent>
          </Card>

          {def.package_hash ? (
            <Card>
              <CardHeader className="pb-3">
                <CardTitle className="text-sm">包信息</CardTitle>
              </CardHeader>
              <CardContent>
                <p className="text-xs text-muted-foreground font-mono break-all">
                  hash：{def.package_hash}
                </p>
              </CardContent>
            </Card>
          ) : null}
        </TabsContent>

        {!isGuidance ? (
          <TabsContent value="definition" className="space-y-3 mt-4">
            <p className="text-xs text-muted-foreground leading-relaxed">
              可编辑：显示名、写操作确认、触发词、参数来源类型。只读：api 绑定、执行器、副作用、capture /
              omit。
            </p>
            {def.tools.map((tool, ti) => (
              <Card key={tool.id} className="overflow-hidden">
                <CardHeader className="py-3">
                  <div className="flex flex-wrap items-center gap-2 justify-between">
                    <CardTitle className="text-sm flex flex-wrap items-center gap-2">
                      <Sparkles className="h-3.5 w-3.5" />
                      {tool.label}
                      <span className="font-mono text-xs text-muted-foreground font-normal">
                        {tool.id}
                      </span>
                      <Badge variant="outline" className="font-normal text-[10px]">
                        {tool.side_effect === 'write' ? '写' : '读'}
                      </Badge>
                      {tool.executor === 'file_loader' ? (
                        <Badge variant="secondary" className="font-normal text-[10px]">
                          file_loader
                        </Badge>
                      ) : (
                        <Badge variant="secondary" className="font-normal text-[10px]">
                          platform_debug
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
                    <ReadOnlyField label="api_id（只读）" value={tool.api_id} mono />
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
                          <TableHead className="text-xs">值 / 键（只读）</TableHead>
                        </TableRow>
                      </TableHeader>
                      <TableBody>
                        {Object.entries(tool.params).map(([pname, src]) => (
                          <TableRow key={pname}>
                            <TableCell className="font-mono text-xs">{pname}</TableCell>
                            <TableCell>
                              <Select
                                value={src.type}
                                onValueChange={(v) => {
                                  const tools = [...def.tools] as SkillToolDefinition[];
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
            description="指导类 Skills 会将此正文注入对话；编排类也可作补充说明。"
          >
            <Textarea
              value={def.instructions || ''}
              onChange={(e) => setDef({ ...def, instructions: e.target.value })}
              className="min-h-0 flex-1 resize-none overflow-y-auto border-0 bg-muted/40 font-mono text-xs leading-relaxed shadow-none focus-visible:ring-1"
              placeholder="SKILL.md 正文或运营说明…"
            />
          </ScrollFillPanel>
        </TabsContent>

        {isImported || hasPackage ? (
          <TabsContent value="package" className="mt-4">
            <ScrollFillPanel
              active={tab === 'package'}
              title="包内容"
              description={
                !hasPackage
                  ? '该 Skills 为三方包导入，但未找到落盘 zip（可能为早期导入）。请重新上传包以启用包浏览。'
                  : '只读审计视图；包内脚本与证书不会被执行。'
              }
            >
              {!hasPackage ? (
                <p className="text-xs text-muted-foreground">
                  在 Skills 列表中重新「上传包」后，可在此浏览 zip 内文件。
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
        ) : null}
      </Tabs>
    </div>
  );
}
