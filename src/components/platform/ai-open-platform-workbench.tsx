'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { usePathname } from 'next/navigation';
import {
  Activity,
  BookOpen,
  Bot,
  Boxes,
  Building2,
  Cable,
  ClipboardCheck,
  Cpu,
  FileText,
  Loader2,
  Menu,
  MessageSquare,
  Settings2,
  MousePointerClick,
  Sparkles,
  SlidersHorizontal,
  X,
  type LucideIcon,
} from 'lucide-react';
import { Button } from '@/components/ui/button';
import { ThemeToggle } from '@/components/theme-toggle';
import { UserMenu } from '@/components/auth/user-menu';
import { LoginDialog } from '@/components/auth/login-dialog';
import { PlatformAiSidebar } from '@/components/platform/platform-ai-sidebar';
import { PlatformOpenApiPanel } from '@/components/platform/platform-open-api-panel';
import { OneTapChat } from '@/components/platform/onetap-chat';
import { CredentialsWorkspace } from '@/components/platform/credentials-workspace';
import {
  ConnectorsWorkspace,
} from '@/components/platform/connectors-workspace';
import { ExpertsWorkspace } from '@/components/platform/experts-workspace';
import { SkillsWorkspace } from '@/components/platform/skills-workspace';
import { ToolsSidebar } from '@/components/platform/tools-sidebar';
import {
  SelfAgentConsole,
  SELF_AGENT_SECTIONS,
  isSelfAgentSection,
  buildAiAdminHref,
  AI_ADMIN_DEFAULT_SECTION,
  isBareAiAdminPath,
  buildAiAdminSkillHref,
  adminSectionFromPath,
  parseAdminSkillIdFromPath,
  type SelfAgentSection,
} from '@/components/settings/self-agent-console';
import {
  DEFAULT_AI_CAPABILITY_KIND,
  DEFAULT_AI_SECTION,
  type AiCapabilityKind,
  type AiSectionKey,
} from '@/lib/platform-ai-nav';
import { parsePlatformUrl, buildAiWorkbenchPath } from '@/lib/platform-deep-link';
import { type AiPlatformRuntimePublic } from '@/lib/ai-platform-runtime';
import { useAuth } from '@/contexts/auth-context';
import { cn } from '@/lib/utils';
import { type CredentialSectionKey } from '@/lib/credentials/types';
import { apiPath, stripAppBasePath, withAppBasePath } from '@/lib/app-base-path';
import { type ConnectorId } from '@/lib/connectors/types';
import {
  buildToolHref,
  isCanonicalToolPath,
  parseToolPath,
  type ToolLocation,
  type ToolSection,
} from '@/lib/tools-nav';

type PrimaryRail = 'onetap' | 'tools' | 'open' | 'admin';

function isAdminPath(pathname: string): boolean {
  const parts = pathname.split('/').filter(Boolean);
  return parts[0] === 'ai' && parts[1] === 'admin';
}

function isOneTapPath(pathname: string): boolean {
  const parts = pathname.split('/').filter(Boolean);
  // /ai 与 /ai/onetap 均进入 OneTap（默认作业入口）
  if (parts[0] !== 'ai') return false;
  if (!parts[1] || parts[1] === 'onetap') return true;
  return false;
}

function buildAdminHref(section: SelfAgentSection): string {
  return buildAiAdminHref(section);
}

function railButtonClass(active: boolean) {
  return cn(
    'w-full py-2.5 rounded-xl flex flex-col items-center justify-center gap-1 transition-all duration-200',
    active
      ? 'bg-primary text-white shadow-md shadow-primary/25'
      : 'text-muted-foreground hover:bg-accent hover:text-accent-foreground'
  );
}

const ADMIN_SECTION_ICONS: Record<SelfAgentSection, LucideIcon> = {
  agent: MessageSquare,
  model: Cpu,
  knowledge: BookOpen,
  skill: Sparkles,
  experience: SlidersHorizontal,
  connector: Cable,
  isv: Building2,
  quality: ClipboardCheck,
  health: Activity,
  pipeline: FileText,
};

function AiAdminSidebar({
  section,
  onNavigate,
}: {
  section: SelfAgentSection;
  onNavigate: (section: SelfAgentSection) => void;
}) {
  const groups = SELF_AGENT_SECTIONS.reduce<
    Array<{
      group: (typeof SELF_AGENT_SECTIONS)[number]['group'];
      groupLabel: string;
      groupHint: string;
      items: Array<(typeof SELF_AGENT_SECTIONS)[number]>;
    }>
  >((acc, item) => {
    const last = acc[acc.length - 1];
    if (last && last.group === item.group) {
      last.items.push(item);
      return acc;
    }
    acc.push({
      group: item.group,
      groupLabel: item.groupLabel,
      groupHint: item.groupHint,
      items: [item],
    });
    return acc;
  }, []);

  return (
    <>
      <div className="flex h-14 shrink-0 items-center border-b border-border bg-card px-4">
        <div className="min-w-0">
          <h2 className="flex items-center gap-2 text-sm font-semibold text-foreground">
            <Settings2 className="h-4 w-4 shrink-0 text-primary" />
            运营设置
          </h2>
          <p className="truncate text-xs text-muted-foreground">
            Agent 配置 · 运维保障
          </p>
        </div>
      </div>
      <div className="flex min-h-0 flex-1 flex-col overflow-y-auto bg-muted/30 p-3">
        <nav className="space-y-4" aria-label="运营设置目录">
          {groups.map((g) => (
            <div key={g.group}>
              <div className="mb-1.5 px-1">
                <h3 className="text-xs font-semibold text-foreground">
                  {g.groupLabel}
                </h3>
                <p className="mt-0.5 text-[10px] leading-snug text-muted-foreground">
                  {g.groupHint}
                </p>
              </div>
              <div className="space-y-1">
                {g.items.map((item) => {
                  const active = section === item.key;
                  const Icon = ADMIN_SECTION_ICONS[item.key];
                  return (
                    <button
                      key={item.key}
                      type="button"
                      onClick={() => onNavigate(item.key)}
                      className={cn(
                        'flex w-full items-center gap-2 rounded-lg px-2.5 py-2 text-left text-sm font-medium transition-colors',
                        active
                          ? 'bg-primary/15 text-primary'
                          : 'text-muted-foreground hover:bg-muted/50 hover:text-foreground'
                      )}
                    >
                      <Icon
                        className={cn(
                          'h-4 w-4 shrink-0',
                          active ? 'text-primary' : 'text-muted-foreground'
                        )}
                      />
                      <span className="leading-tight">{item.label}</span>
                    </button>
                  );
                })}
              </div>
            </div>
          ))}
        </nav>
      </div>
    </>
  );
}

function railFromPath(path: string, _isAdminUser: boolean): PrimaryRail {
  // 运营路径始终落到运营轨，避免鉴权尚未返回时被当成开放/工具并改写 URL
  if (isAdminPath(path)) return 'admin';
  if (parseToolPath(path)) return 'tools';
  if (isOneTapPath(path)) return 'onetap';
  return 'open';
}

/** 模块级缓存：避免二级导航误触发重挂载时再闪全页 Spinner */
let cachedRuntime: AiPlatformRuntimePublic | null | undefined;
let runtimeLoadPromise: Promise<AiPlatformRuntimePublic | null> | null = null;

function loadAiPlatformRuntime(): Promise<AiPlatformRuntimePublic | null> {
  if (cachedRuntime !== undefined) {
    return Promise.resolve(cachedRuntime);
  }
  if (!runtimeLoadPromise) {
    runtimeLoadPromise = (async () => {
      try {
        const res = await fetch(apiPath('/api/ai-platform/runtime'));
        const data = await res.json();
        cachedRuntime =
          data.success && data.data
            ? (data.data as AiPlatformRuntimePublic)
            : null;
      } catch {
        cachedRuntime = null;
      }
      return cachedRuntime ?? null;
    })();
  }
  return runtimeLoadPromise;
}

/**
 * 工作台内二级导航只用 History API 改 URL，避免 router.push 触发
 * `[[...slug]]` 软导航整页重挂载（运营二级必闪的根因）。
 */
function writeWorkbenchUrl(href: string, mode: 'push' | 'replace') {
  if (typeof window === 'undefined') return;
  const full = withAppBasePath(href);
  if (window.location.pathname === full) return;
  if (mode === 'replace') {
    window.history.replaceState(window.history.state, '', full);
  } else {
    window.history.pushState(window.history.state, '', full);
  }
}

/**
 * AI 开放平台独立工作台：顶栏 + 左侧窄主菜单 + 二级侧栏，交互对齐开发者平台。
 */
export function AiOpenPlatformWorkbench() {
  const pathname = usePathname() || '/ai';
  const { user } = useAuth();
  const isAdmin = user?.role === 'admin';
  /** 本组件乐观导航后，忽略紧随其后的 pathname 回写，避免重复 setState */
  const ignoreNextPathSyncRef = useRef(false);

  const replaceWorkbenchUrl = useCallback((href: string) => {
    ignoreNextPathSyncRef.current = true;
    writeWorkbenchUrl(href, 'replace');
  }, []);

  const pushWorkbenchUrl = useCallback((href: string) => {
    ignoreNextPathSyncRef.current = true;
    writeWorkbenchUrl(href, 'push');
  }, []);

  const [runtime, setRuntime] = useState<AiPlatformRuntimePublic | null>(
    () => cachedRuntime ?? null
  );
  const [runtimeLoaded, setRuntimeLoaded] = useState(
    () => cachedRuntime !== undefined
  );
  const [aiKind, setAiKind] = useState<AiCapabilityKind>(DEFAULT_AI_CAPABILITY_KIND);
  const [aiSection, setAiSection] = useState<AiSectionKey>(DEFAULT_AI_SECTION);
  const [adminSection, setAdminSection] =
    useState<SelfAgentSection>(() => adminSectionFromPath(pathname));
  const [adminSkillDetailId, setAdminSkillDetailId] = useState<string | null>(
    () => parseAdminSkillIdFromPath(pathname)
  );
  const [credentialSection, setCredentialSection] =
    useState<CredentialSectionKey | null>(
      () => parseToolPath(pathname)?.credentialSection ?? null
    );
  const [toolSection, setToolSection] = useState<ToolSection>(
    () => parseToolPath(pathname)?.section ?? 'experts'
  );
  const [connectorId, setConnectorId] = useState<ConnectorId | null>(
    () => parseToolPath(pathname)?.connectorId ?? null
  );
  const [primaryRail, setPrimaryRail] = useState<PrimaryRail>(() =>
    railFromPath(pathname, false)
  );
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const [loginDialogOpen, setLoginDialogOpen] = useState(false);

  const applyPathToState = useCallback(
    (path: string, search = '') => {
      if (isBareAiAdminPath(path)) {
        const target = buildAiAdminHref(AI_ADMIN_DEFAULT_SECTION);
        replaceWorkbenchUrl(target);
        path = target;
      }
      const rail = railFromPath(path, isAdmin);
      setPrimaryRail(rail);
      if (rail === 'admin') {
        setAdminSection(adminSectionFromPath(path));
        setAdminSkillDetailId(parseAdminSkillIdFromPath(path));
        return;
      }
      const tool = parseToolPath(path);
      if (tool) {
        setPrimaryRail('tools');
        setToolSection(tool.section);
        setConnectorId(tool.connectorId);
        setCredentialSection(tool.credentialSection);
        if (tool.section === 'experts') {
          setAiKind('agent');
          setAiSection('catalog');
        }
        if (tool.section === 'skills') {
          setAiKind('skill');
          setAiSection('catalog');
        }
        if (!isCanonicalToolPath(path)) {
          replaceWorkbenchUrl(buildToolHref(tool));
        }
        return;
      }
      if (rail === 'onetap') return;
      const link = parsePlatformUrl(path, new URLSearchParams(search));
      const section = link.aiSection ?? DEFAULT_AI_SECTION;
      if (section === 'catalog') {
        const moved = {
          section: link.aiKind === 'agent' ? 'experts' : 'skills',
          connectorId: null,
          credentialSection: null,
        } satisfies ToolLocation;
        setPrimaryRail('tools');
        setToolSection(moved.section);
        setConnectorId(moved.connectorId);
        setCredentialSection(null);
        setAiKind(link.aiKind === 'agent' ? 'agent' : 'skill');
        setAiSection('catalog');
        replaceWorkbenchUrl(buildToolHref(moved));
        return;
      }
      setPrimaryRail('open');
      setAiKind(link.aiKind ?? DEFAULT_AI_CAPABILITY_KIND);
      setAiSection(section);
    },
    [isAdmin, replaceWorkbenchUrl]
  );

  useEffect(() => {
    let cancelled = false;
    void loadAiPlatformRuntime().then((data) => {
      if (cancelled) return;
      setRuntime(data);
      setRuntimeLoaded(true);
    });
    return () => {
      cancelled = true;
    };
  }, []);

  // 仅同步「外部」进入的路径（直链 / 浏览器前进后退）。侧栏乐观导航已改本地 state，勿再刷。
  useEffect(() => {
    if (ignoreNextPathSyncRef.current) {
      ignoreNextPathSyncRef.current = false;
      return;
    }
    const search =
      typeof window !== 'undefined'
        ? window.location.search.replace(/^\?/, '')
        : '';
    applyPathToState(pathname, search);
  }, [pathname, applyPathToState]);

  useEffect(() => {
    const onPopState = () => {
      ignoreNextPathSyncRef.current = false;
      applyPathToState(
        stripAppBasePath(window.location.pathname),
        window.location.search.replace(/^\?/, '')
      );
    };
    window.addEventListener('popstate', onPopState);
    return () => window.removeEventListener('popstate', onPopState);
  }, [applyPathToState]);

  const onClientNavigate = useCallback(
    (next: { kind?: AiCapabilityKind; section: AiSectionKey }) => {
      const kind = next.kind ?? aiKind;
      const section = next.section;
      setPrimaryRail('open');
      setAiKind(kind);
      setAiSection(section);
      setMobileMenuOpen(false);
      pushWorkbenchUrl(buildAiWorkbenchPath(kind, section));
    },
    [aiKind, pushWorkbenchUrl]
  );

  const onAdminNavigate = useCallback(
    (section: SelfAgentSection) => {
      setPrimaryRail('admin');
      setAdminSection(section);
      setAdminSkillDetailId(null);
      setMobileMenuOpen(false);
      pushWorkbenchUrl(buildAdminHref(section));
    },
    [pushWorkbenchUrl]
  );

  const onOpenSkillDetail = useCallback(
    (skillId: string) => {
      setPrimaryRail('admin');
      setAdminSection('skill');
      setAdminSkillDetailId(skillId);
      setMobileMenuOpen(false);
      pushWorkbenchUrl(buildAiAdminSkillHref(skillId));
    },
    [pushWorkbenchUrl]
  );

  const onCloseSkillDetail = useCallback(() => {
    setAdminSkillDetailId(null);
    setMobileMenuOpen(false);
    pushWorkbenchUrl(buildAdminHref('skill'));
  }, [pushWorkbenchUrl]);

  const goOpen = () => {
    setPrimaryRail('open');
    setAiKind(DEFAULT_AI_CAPABILITY_KIND);
    setAiSection('apps');
    setMobileMenuOpen(false);
    pushWorkbenchUrl(buildAiWorkbenchPath(DEFAULT_AI_CAPABILITY_KIND, 'apps'));
  };

  const openTool = useCallback(
    (location: {
      section: ToolSection;
      connectorId?: ConnectorId | null;
      credentialSection?: CredentialSectionKey | null;
    }) => {
      const next = {
        section: location.section,
        connectorId:
          location.section === 'connectors' ? location.connectorId ?? null : null,
        credentialSection:
          location.section === 'connectors'
            ? location.credentialSection ?? null
            : null,
      };
      setPrimaryRail('tools');
      setToolSection(next.section);
      setConnectorId(next.connectorId);
      setCredentialSection(next.credentialSection);
      if (next.section === 'experts') {
        setAiKind('agent');
        setAiSection('catalog');
      }
      if (next.section === 'skills') {
        setAiKind('skill');
        setAiSection('catalog');
      }
      setMobileMenuOpen(false);
      pushWorkbenchUrl(buildToolHref(next));
    },
    [pushWorkbenchUrl]
  );

  const goTools = () => openTool({ section: 'experts' });

  const goOneTap = () => {
    setPrimaryRail('onetap');
    setMobileMenuOpen(false);
    pushWorkbenchUrl('/ai/onetap');
  };

  const goAdmin = () => {
    if (!isAdmin) return;
    setPrimaryRail('admin');
    setAdminSection(AI_ADMIN_DEFAULT_SECTION);
    setMobileMenuOpen(false);
    pushWorkbenchUrl(buildAiAdminHref(AI_ADMIN_DEFAULT_SECTION));
  };

  // auth 未返回前不要挡整页；runtime 已缓存时也不要再闪 Spinner
  if (!runtimeLoaded) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-background">
        <Loader2 className="h-8 w-8 animate-spin text-muted-foreground" />
      </div>
    );
  }

  if (runtime && !runtime.featureEnabled) {
    return (
      <div className="flex min-h-screen flex-col items-center justify-center gap-4 bg-background px-4">
        <p className="text-sm text-muted-foreground">OneTap 暂未开放</p>
      </div>
    );
  }

  return (
    <div className="flex h-screen flex-col bg-background">
      <header className="z-50 flex h-16 shrink-0 items-center gap-4 border-b border-border bg-card px-4 shadow-sm">
        <div className="flex min-w-0 items-center gap-2">
          <span className="font-brand inline-flex items-center gap-1.5 text-lg font-semibold tracking-tight text-foreground">
            <MousePointerClick
              className="h-5 w-5 shrink-0 text-primary"
              aria-hidden
            />
            OneTap
            <span className="rounded border border-border/70 bg-muted/60 px-1.5 py-0.5 text-[10px] font-medium leading-none tracking-normal text-muted-foreground">
              内测版V1.0
            </span>
          </span>
          <span
            className="hidden text-[11px] text-muted-foreground/80 sm:inline"
            title="拉卡拉出品"
          >
            · 拉卡拉
          </span>
        </div>
        <div className="flex-1" />
        <div className="flex items-center gap-0.5 lg:hidden">
          <ThemeToggle className="h-9 w-9" />
        </div>
        <UserMenu onOpenLogin={() => setLoginDialogOpen(true)} />
      </header>

      <div className="relative flex min-h-0 flex-1">
        {mobileMenuOpen && primaryRail !== 'onetap' ? (
          <button
            type="button"
            aria-label="关闭菜单"
            className="fixed inset-0 top-16 z-20 bg-black/40 lg:hidden"
            onClick={() => setMobileMenuOpen(false)}
          />
        ) : null}

        {primaryRail !== 'onetap' ? (
          <button
            type="button"
            onClick={() => setMobileMenuOpen((v) => !v)}
            className="fixed left-4 top-[68px] z-50 rounded-lg border bg-background p-2 shadow-sm lg:hidden"
            aria-label={mobileMenuOpen ? '关闭列表' : '打开列表'}
          >
            {mobileMenuOpen ? (
              <X className="h-5 w-5" />
            ) : (
              <Menu className="h-5 w-5" />
            )}
          </button>
        ) : null}

        {/* 一级窄栏：与开发者平台主菜单同交互 */}
        <aside className="top-16 left-0 z-40 hidden w-20 shrink-0 flex-col items-center border-r border-border bg-card py-4 lg:flex lg:static">
          <div className="flex w-full flex-col gap-1.5 px-2">
            <button
              type="button"
              onClick={goOneTap}
              className={railButtonClass(primaryRail === 'onetap')}
            >
              <Bot className="h-5 w-5" />
              <span className="font-brand text-[11px] font-semibold tracking-tight">
                OneTap
              </span>
            </button>
            <button
              type="button"
              onClick={goTools}
              className={railButtonClass(primaryRail === 'tools')}
            >
              <Boxes className="h-5 w-5" />
              <span className="text-[11px] font-medium">工具</span>
            </button>
            <button
              type="button"
              onClick={goOpen}
              className={railButtonClass(primaryRail === 'open')}
            >
              <Sparkles className="h-5 w-5" />
              <span className="text-[11px] font-medium">开放</span>
            </button>
            {isAdmin ? (
              <button
                type="button"
                onClick={goAdmin}
                className={railButtonClass(primaryRail === 'admin')}
              >
                <Settings2 className="h-5 w-5" />
                <span className="text-[11px] font-medium">运营</span>
              </button>
            ) : null}
          </div>
          <div className="flex-1" />
          <div className="flex w-full flex-col items-center gap-1.5 px-1 pb-3">
            <ThemeToggle className="h-12 w-12" />
            <p className="max-w-full px-0.5 text-center text-[9px] leading-tight text-muted-foreground/70">
              by Lakala
            </p>
          </div>
        </aside>

        {/* 二级侧栏：OneTap 无二级栏；开放/运营有 */}
        {primaryRail !== 'onetap' ? (
          <aside
            className={cn(
              'fixed inset-y-0 left-0 top-16 z-30 flex w-[min(100vw,18rem)] shrink-0 flex-col border-r border-border bg-card transition-transform duration-200 lg:static lg:left-20 lg:w-72 lg:translate-x-0',
              mobileMenuOpen ? 'translate-x-0' : '-translate-x-full lg:translate-x-0'
            )}
          >
            {primaryRail === 'admin' ? (
              <AiAdminSidebar
                section={adminSection}
                onNavigate={onAdminNavigate}
              />
            ) : primaryRail === 'tools' ? (
              <ToolsSidebar
                section={toolSection}
                onSection={(section) => openTool({ section })}
              />
            ) : (
              <PlatformAiSidebar
                section={aiSection}
                kind={aiKind}
                onNavigate={onClientNavigate}
              />
            )}
          </aside>
        ) : null}

        <main className="flex min-h-0 flex-1 flex-col bg-background pb-14 lg:pb-0">
          {/* OneTap 会话保持挂载，切一级菜单只隐藏，避免置顶等会话态被卸载丢失 */}
          <div
            className={cn(
              'min-h-0 w-full min-w-0 flex-1 flex-col overflow-hidden',
              primaryRail === 'onetap' ? 'flex' : 'hidden'
            )}
          >
            <OneTapChat />
          </div>
          {primaryRail !== 'onetap' ? (
            <div className="min-h-0 flex-1 overflow-x-hidden overflow-y-auto p-4 sm:p-6">
              {primaryRail === 'admin' ? (
                isAdmin ? (
                  <SelfAgentConsole
                    activeSection={adminSection}
                    onNavigate={onAdminNavigate}
                    skillDetailId={adminSkillDetailId}
                    onOpenSkillDetail={onOpenSkillDetail}
                    onCloseSkillDetail={onCloseSkillDetail}
                    surface="workbench"
                  />
                ) : (
                  <div className="mx-auto max-w-md space-y-3 py-16 text-center">
                    <p className="text-sm text-muted-foreground">
                      运营设置仅管理员可访问
                    </p>
                    <Button type="button" onClick={goOpen}>
                      返回开放接入
                    </Button>
                  </div>
                )
              ) : primaryRail === 'tools' && toolSection === 'connectors' && credentialSection ? (
                <div className="mx-auto flex max-w-5xl flex-col gap-4">
                  <Button
                    type="button"
                    variant="ghost"
                    className="-ml-3 h-8 w-fit px-3"
                    onClick={() =>
                      openTool({
                        section: 'connectors',
                        connectorId: connectorId || 'lakala-open',
                        credentialSection: null,
                      })
                    }
                  >
                    返回连接器
                  </Button>
                  <CredentialsWorkspace section={credentialSection} />
                </div>
              ) : primaryRail === 'tools' && toolSection === 'connectors' ? (
                <ConnectorsWorkspace
                  connectorId={connectorId}
                  onSelect={(id) =>
                    openTool({ section: 'connectors', connectorId: id, credentialSection: null })
                  }
                  onBack={() => openTool({ section: 'connectors' })}
                  onOpenCredential={(section) =>
                    openTool({
                      section: 'connectors',
                      connectorId: connectorId || 'lakala-open',
                      credentialSection: section,
                    })
                  }
                />
              ) : primaryRail === 'tools' && toolSection === 'experts' ? (
                <ExpertsWorkspace />
              ) : primaryRail === 'tools' && toolSection === 'skills' ? (
                <SkillsWorkspace />
              ) : (
                <PlatformOpenApiPanel
                  section={aiSection}
                  kind={aiKind}
                  onSectionChange={(section) => onClientNavigate({ section })}
                  onKindChange={(kind) =>
                    onClientNavigate({ kind, section: aiSection })
                  }
                />
              )}
            </div>
          ) : null}
        </main>
      </div>

      {/* 移动端底栏：对齐开发者平台 */}
      <nav className="fixed inset-x-0 bottom-0 z-50 flex h-14 items-stretch border-t border-border bg-card lg:hidden">
        <button
          type="button"
          onClick={goOneTap}
          className={cn(
            'flex flex-1 flex-col items-center justify-center gap-0.5 text-[10px] font-medium transition-colors',
            primaryRail === 'onetap' ? 'text-primary' : 'text-muted-foreground'
          )}
        >
          <Bot className="h-5 w-5" />
          <span className="font-brand font-semibold tracking-tight">OneTap</span>
        </button>
        <button
          type="button"
          onClick={goTools}
          className={cn(
            'flex flex-1 flex-col items-center justify-center gap-0.5 text-[10px] font-medium transition-colors',
            primaryRail === 'tools' ? 'text-primary' : 'text-muted-foreground'
          )}
        >
          <Boxes className="h-5 w-5" />
          工具
        </button>
        <button
          type="button"
          onClick={goOpen}
          className={cn(
            'flex flex-1 flex-col items-center justify-center gap-0.5 text-[10px] font-medium transition-colors',
            primaryRail === 'open' ? 'text-primary' : 'text-muted-foreground'
          )}
        >
          <Sparkles className="h-5 w-5" />
          开放
        </button>
        {isAdmin ? (
          <button
            type="button"
            onClick={goAdmin}
            className={cn(
              'flex flex-1 flex-col items-center justify-center gap-0.5 text-[10px] font-medium transition-colors',
              primaryRail === 'admin' ? 'text-primary' : 'text-muted-foreground'
            )}
          >
            <Settings2 className="h-5 w-5" />
            运营
          </button>
        ) : null}
      </nav>

      <LoginDialog open={loginDialogOpen} onOpenChange={setLoginDialogOpen} />
    </div>
  );
}
