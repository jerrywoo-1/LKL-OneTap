'use client';

import { useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
import { usePathname, useSearchParams } from 'next/navigation';
import {
  ArrowLeft,
  Activity,
  BookOpen,
  Bot,
  ClipboardCheck,
  Cpu,
  FileText,
  KeyRound,
  Layers,
  Loader2,
  Menu,
  MessageSquare,
  Network,
  Settings2,
  Sparkles,
  SlidersHorizontal,
  Store,
  Code2,
  X,
  type LucideIcon,
} from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Separator } from '@/components/ui/separator';
import { ThemeToggle } from '@/components/theme-toggle';
import { UserMenu } from '@/components/auth/user-menu';
import { LoginDialog } from '@/components/auth/login-dialog';
import { PlatformAiSidebar } from '@/components/platform/platform-ai-sidebar';
import { PlatformOpenApiPanel } from '@/components/platform/platform-open-api-panel';
import { LabaoChat } from '@/components/platform/labao-chat';
import { CredentialsWorkspace } from '@/components/platform/credentials-workspace';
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
import {
  CREDENTIAL_SECTIONS,
  buildCredentialsHref,
  credentialSectionFromPath,
  isCredentialsPath,
  type CredentialSectionKey,
} from '@/lib/credentials/types';
import { apiPath, stripAppBasePath, withAppBasePath } from '@/lib/app-base-path';

type PrimaryRail = 'labao' | 'open' | 'credentials' | 'admin';

function isAdminPath(pathname: string): boolean {
  const parts = pathname.split('/').filter(Boolean);
  return parts[0] === 'ai' && parts[1] === 'admin';
}

function isLabaoPath(pathname: string): boolean {
  const parts = pathname.split('/').filter(Boolean);
  // /ai 与 /ai/labao 均进入拉宝（默认作业入口）
  if (parts[0] !== 'ai') return false;
  if (!parts[1] || parts[1] === 'labao') return true;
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

const CREDENTIAL_SECTION_ICONS: Record<CredentialSectionKey, LucideIcon> = {
  merchant: Store,
  org: Network,
  developer: Code2,
  profiles: Layers,
};

function CredentialsSidebar({
  section,
  onNavigate,
}: {
  section: CredentialSectionKey;
  onNavigate: (section: CredentialSectionKey) => void;
}) {
  return (
    <>
      <div className="flex h-14 shrink-0 items-center border-b border-border bg-card px-4">
        <div className="min-w-0">
          <h2 className="flex items-center gap-2 text-sm font-semibold text-foreground">
            <KeyRound className="h-4 w-4 shrink-0 text-primary" />
            凭证
          </h2>
          <p className="truncate text-xs text-muted-foreground">
            商户 · 渠道 · 开发参数 · 组合
          </p>
        </div>
      </div>
      <div className="flex min-h-0 flex-1 flex-col overflow-y-auto bg-muted/30 p-3">
        <nav className="space-y-1" aria-label="凭证目录">
          {CREDENTIAL_SECTIONS.map((item) => {
            const active = section === item.key;
            const Icon = CREDENTIAL_SECTION_ICONS[item.key];
            return (
              <button
                key={item.key}
                type="button"
                onClick={() => onNavigate(item.key)}
                className={cn(
                  'flex w-full items-start gap-2.5 rounded-lg px-2.5 py-2 text-left transition-colors',
                  active
                    ? 'bg-primary/15'
                    : 'hover:bg-muted/50'
                )}
              >
                <Icon
                  className={cn(
                    'mt-0.5 h-4 w-4 shrink-0',
                    active ? 'text-primary' : 'text-muted-foreground'
                  )}
                />
                <div className="min-w-0 flex-1">
                  <span
                    className={cn(
                      'block text-sm font-semibold leading-tight',
                      active ? 'text-primary' : 'text-foreground'
                    )}
                  >
                    {item.label}
                  </span>
                  <span className="mt-0.5 block text-[10px] leading-snug text-muted-foreground">
                    {item.description}
                  </span>
                </div>
              </button>
            );
          })}
        </nav>
      </div>
    </>
  );
}

function railFromPath(path: string, isAdminUser: boolean): PrimaryRail {
  if (isAdminPath(path) && isAdminUser) return 'admin';
  if (isCredentialsPath(path)) return 'credentials';
  if (isLabaoPath(path)) return 'labao';
  return 'open';
}

function replaceWorkbenchUrl(href: string) {
  if (typeof window === 'undefined') return;
  const full = withAppBasePath(href);
  if (window.location.pathname !== full) {
    window.history.replaceState(null, '', full);
  }
}

function pushWorkbenchUrl(href: string) {
  if (typeof window === 'undefined') return;
  const full = withAppBasePath(href);
  if (window.location.pathname !== full) {
    window.history.pushState(null, '', full);
  }
}

/**
 * AI 开放平台独立工作台：顶栏 + 左侧窄主菜单 + 二级侧栏，交互对齐开发者平台。
 */
export function AiOpenPlatformWorkbench() {
  const pathname = usePathname() || '/ai';
  const searchParams = useSearchParams();
  const { user, isLoading: authLoading } = useAuth();
  const isAdmin = user?.role === 'admin';

  const [runtime, setRuntime] = useState<AiPlatformRuntimePublic | null>(null);
  const [runtimeLoaded, setRuntimeLoaded] = useState(false);
  const [aiKind, setAiKind] = useState<AiCapabilityKind>(DEFAULT_AI_CAPABILITY_KIND);
  const [aiSection, setAiSection] = useState<AiSectionKey>(DEFAULT_AI_SECTION);
  const [adminSection, setAdminSection] =
    useState<SelfAgentSection>(() => adminSectionFromPath(pathname));
  const [adminSkillDetailId, setAdminSkillDetailId] = useState<string | null>(
    () => parseAdminSkillIdFromPath(pathname)
  );
  const [credentialsSection, setCredentialsSection] =
    useState<CredentialSectionKey>('profiles');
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
      if (rail === 'credentials') {
        setCredentialsSection(credentialSectionFromPath(path));
        return;
      }
      if (rail === 'labao') return;
      const link = parsePlatformUrl(path, new URLSearchParams(search));
      setAiKind(link.aiKind ?? DEFAULT_AI_CAPABILITY_KIND);
      setAiSection(link.aiSection ?? DEFAULT_AI_SECTION);
    },
    [isAdmin]
  );

  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const res = await fetch(apiPath('/api/ai-platform/runtime'));
        const data = await res.json();
        if (!cancelled && data.success && data.data) {
          setRuntime(data.data as AiPlatformRuntimePublic);
        }
      } catch {
        /* ignore */
      } finally {
        if (!cancelled) setRuntimeLoaded(true);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, []);

  // 首屏 / Next 软导航进入：用 usePathname 初始化
  useEffect(() => {
    applyPathToState(pathname, searchParams?.toString() || '');
  }, [pathname, searchParams, applyPathToState]);

  // 浏览器前进/后退（History API 写入的条目）
  useEffect(() => {
    const onPopState = () => {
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
    [aiKind]
  );

  const onAdminNavigate = useCallback((section: SelfAgentSection) => {
    setPrimaryRail('admin');
    setAdminSection(section);
    setAdminSkillDetailId(null);
    setMobileMenuOpen(false);
    pushWorkbenchUrl(buildAdminHref(section));
  }, []);

  const onOpenSkillDetail = useCallback((skillId: string) => {
    setPrimaryRail('admin');
    setAdminSection('skill');
    setAdminSkillDetailId(skillId);
    setMobileMenuOpen(false);
    pushWorkbenchUrl(buildAiAdminSkillHref(skillId));
  }, []);

  const onCloseSkillDetail = useCallback(() => {
    setAdminSkillDetailId(null);
    setMobileMenuOpen(false);
    pushWorkbenchUrl(buildAdminHref('skill'));
  }, []);

  const goOpen = () => {
    setPrimaryRail('open');
    setAiKind(DEFAULT_AI_CAPABILITY_KIND);
    setAiSection(DEFAULT_AI_SECTION);
    setMobileMenuOpen(false);
    pushWorkbenchUrl(buildAiWorkbenchPath(DEFAULT_AI_CAPABILITY_KIND, DEFAULT_AI_SECTION));
  };

  const goLabao = () => {
    setPrimaryRail('labao');
    setMobileMenuOpen(false);
    pushWorkbenchUrl('/ai/labao');
  };

  const goCredentials = () => {
    setPrimaryRail('credentials');
    setCredentialsSection('profiles');
    setMobileMenuOpen(false);
    pushWorkbenchUrl(buildCredentialsHref('profiles'));
  };

  const onCredentialsNavigate = useCallback((section: CredentialSectionKey) => {
    setPrimaryRail('credentials');
    setCredentialsSection(section);
    setMobileMenuOpen(false);
    pushWorkbenchUrl(buildCredentialsHref(section));
  }, []);

  const goAdmin = () => {
    if (!isAdmin) return;
    setPrimaryRail('admin');
    setAdminSection(AI_ADMIN_DEFAULT_SECTION);
    setMobileMenuOpen(false);
    pushWorkbenchUrl(buildAiAdminHref(AI_ADMIN_DEFAULT_SECTION));
  };

  if (!runtimeLoaded || authLoading) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-background">
        <Loader2 className="h-8 w-8 animate-spin text-muted-foreground" />
      </div>
    );
  }

  if (runtime && !runtime.featureEnabled) {
    return (
      <div className="flex min-h-screen flex-col items-center justify-center gap-4 bg-background px-4">
        <p className="text-sm text-muted-foreground">AI 开放平台暂未开放</p>
        <Button asChild variant="outline">
          <Link href="/">返回开发者平台</Link>
        </Button>
      </div>
    );
  }

  return (
    <div className="flex h-screen flex-col bg-background">
      <header className="z-50 flex h-16 shrink-0 items-center gap-4 border-b border-border bg-card px-4 shadow-sm">
        <div className="flex items-center gap-2.5">
          <img
            src={withAppBasePath('/lakala-logo.png')}
            alt="拉卡拉"
            className="h-6 object-contain"
          />
          <Separator orientation="vertical" className="h-4 opacity-30" />
          <span className="hidden text-sm font-semibold text-foreground sm:inline">
            AI开放平台 · 拉宝
          </span>
        </div>
        <div className="flex-1" />
        <div className="flex items-center gap-0.5 lg:hidden">
          <ThemeToggle className="h-9 w-9" />
        </div>
        <Button asChild variant="ghost" size="sm" className="gap-1 shrink-0">
          <Link href="/ai-guide">
            <ArrowLeft className="h-3.5 w-3.5" />
            <span className="hidden sm:inline">开发者平台</span>
          </Link>
        </Button>
        <Separator orientation="vertical" className="h-4 opacity-30" />
        <UserMenu onOpenLogin={() => setLoginDialogOpen(true)} />
      </header>

      <div className="relative flex min-h-0 flex-1">
        {mobileMenuOpen && primaryRail !== 'labao' ? (
          <button
            type="button"
            aria-label="关闭菜单"
            className="fixed inset-0 top-16 z-20 bg-black/40 lg:hidden"
            onClick={() => setMobileMenuOpen(false)}
          />
        ) : null}

        {primaryRail !== 'labao' ? (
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
              onClick={goLabao}
              className={railButtonClass(primaryRail === 'labao')}
            >
              <Bot className="h-5 w-5" />
              <span className="text-[11px] font-medium">拉宝</span>
            </button>
            <button
              type="button"
              onClick={goOpen}
              className={railButtonClass(primaryRail === 'open')}
            >
              <Sparkles className="h-5 w-5" />
              <span className="text-[11px] font-medium">开放</span>
            </button>
            <button
              type="button"
              onClick={goCredentials}
              className={railButtonClass(primaryRail === 'credentials')}
            >
              <KeyRound className="h-5 w-5" />
              <span className="text-[11px] font-medium">凭证</span>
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
          <div className="flex w-full flex-col items-center gap-1 pb-3">
            <ThemeToggle className="h-12 w-12" />
          </div>
        </aside>

        {/* 二级侧栏：拉宝无二级栏；开放/运营有 */}
        {primaryRail !== 'labao' ? (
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
            ) : primaryRail === 'credentials' ? (
              <CredentialsSidebar
                section={credentialsSection}
                onNavigate={onCredentialsNavigate}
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
          {primaryRail === 'labao' ? (
            <div className="min-h-0 flex-1 overflow-hidden">
              <LabaoChat />
            </div>
          ) : (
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
              ) : primaryRail === 'credentials' ? (
                <CredentialsWorkspace section={credentialsSection} />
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
          )}
        </main>
      </div>

      {/* 移动端底栏：对齐开发者平台 */}
      <nav className="fixed inset-x-0 bottom-0 z-50 flex h-14 items-stretch border-t border-border bg-card lg:hidden">
        <button
          type="button"
          onClick={goLabao}
          className={cn(
            'flex flex-1 flex-col items-center justify-center gap-0.5 text-[10px] font-medium transition-colors',
            primaryRail === 'labao' ? 'text-primary' : 'text-muted-foreground'
          )}
        >
          <Bot className="h-5 w-5" />
          拉宝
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
        <button
          type="button"
          onClick={goCredentials}
          className={cn(
            'flex flex-1 flex-col items-center justify-center gap-0.5 text-[10px] font-medium transition-colors',
            primaryRail === 'credentials' ? 'text-primary' : 'text-muted-foreground'
          )}
        >
          <KeyRound className="h-5 w-5" />
          凭证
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
        <Link
          href="/ai-guide"
          className="flex flex-1 flex-col items-center justify-center gap-0.5 text-[10px] font-medium text-muted-foreground transition-colors"
        >
          <ArrowLeft className="h-5 w-5" />
          开发者
        </Link>
      </nav>

      <LoginDialog open={loginDialogOpen} onOpenChange={setLoginDialogOpen} />
    </div>
  );
}
