'use client';

import { useEffect, useState } from 'react';
import {
  Bot,
  Calendar,
  CheckCircle,
  ChevronDown,
  Code,
  LayoutGrid,
  Save,
  Settings2,
  Users,
  XCircle,
  type LucideIcon,
} from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Checkbox } from '@/components/ui/checkbox';
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from '@/components/ui/popover';
import { Switch } from '@/components/ui/switch';
import { UserManagementPanel } from '@/components/auth/user-management-panel';
import { SelfAgentConsole } from '@/components/settings/self-agent-console';
import { DebugConfigPanel } from '@/components/settings/debug-config-panel';
import { UsageRecordsPanel } from '@/components/settings/usage-records-panel';
import {
  MAIN_MENU_HINTS,
  MAIN_MENU_KEYS,
  MAIN_MENU_LABELS,
  MENU_ASSIGNABLE_ROLES,
  countEnabledMenus,
  defaultMenuConfig,
  mergeMenuConfig,
  type MainMenuKey,
  type PlatformMenuConfig,
} from '@/lib/platform-menu';
import { ROLE_LABELS, type UserRole } from '@/types/auth';
import { useAuth } from '@/contexts/auth-context';
import { cn } from '@/lib/utils';

import {
  SETTINGS_SECTION_KEYS,
  isSettingsSectionKey,
  normalizeSettingsSection,
  type SettingsSectionKey,
} from '@/lib/platform-settings-nav';
import { apiPath } from '@/lib/app-base-path';

export {
  SETTINGS_SECTION_KEYS,
  isSettingsSectionKey,
  normalizeSettingsSection,
  type SettingsSectionKey,
};

export const SETTINGS_SECTIONS: Array<{
  key: SettingsSectionKey;
  label: string;
  description: string;
  icon: LucideIcon;
}> = [
  {
    key: 'usage-records',
    label: '使用记录',
    description: '调试 · AI · 工具',
    icon: Calendar,
  },
  {
    key: 'user-management',
    label: '平台用户管理',
    description: '账号与角色',
    icon: Users,
  },
  {
    key: 'menu-config',
    label: '功能菜单配置',
    description: '一级菜单可见性',
    icon: LayoutGrid,
  },
  {
    key: 'self-agent',
    label: 'Agent 渠道',
    description: '助手渠道绑定',
    icon: Bot,
  },
  {
    key: 'debug-config',
    label: '调试参数',
    description: '签名与调试环境',
    icon: Code,
  },
];

type PlatformSettingsWorkspaceProps = {
  section: SettingsSectionKey;
  onSectionChange: (section: SettingsSectionKey) => void;
  mobileMenuOpen?: boolean;
};

/** 外层「设置」二级侧栏 + 主内容（嵌入开发者工作台壳） */
export function PlatformSettingsWorkspace({
  section,
  onSectionChange,
  mobileMenuOpen = false,
}: PlatformSettingsWorkspaceProps) {
  const { user } = useAuth();
  const isAdmin = user?.role === 'admin';

  const [menuConfig, setMenuConfig] =
    useState<PlatformMenuConfig>(defaultMenuConfig);
  const [needsInit, setNeedsInit] = useState(false);
  const [initializing, setInitializing] = useState(false);
  const [saving, setSaving] = useState<string | null>(null);
  const [message, setMessage] = useState<{
    type: 'success' | 'error';
    text: string;
  } | null>(null);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const [menuRes, aiRes] = await Promise.all([
          fetch(apiPath('/api/platform-menu-config')),
          fetch(apiPath('/api/ai-channel')),
        ]);
        const menuData = await menuRes.json();
        const aiData = await aiRes.json();
        if (cancelled) return;
        if (menuData.success) {
          setMenuConfig(mergeMenuConfig(menuData.menus ?? menuData.visibility));
        }
        if (aiData.success) {
          setNeedsInit(Boolean(aiData.needsInit));
        }
      } catch {
        if (!cancelled) {
          setMessage({ type: 'error', text: '加载设置失败' });
        }
      } finally {
        if (!cancelled) setLoading(false);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, []);

  const initConfigTable = async () => {
    setInitializing(true);
    setMessage(null);
    try {
      const res = await fetch(apiPath('/api/ai-channel'), { method: 'PUT' });
      const data = await res.json();
      if (data.success) {
        setMessage({ type: 'success', text: '配置表初始化成功' });
        setNeedsInit(false);
      } else {
        setMessage({ type: 'error', text: data.message || '初始化失败' });
      }
    } catch {
      setMessage({ type: 'error', text: '初始化配置表失败' });
    } finally {
      setInitializing(false);
    }
  };

  const toggleMenuVisibility = (key: MainMenuKey, checked: boolean) => {
    setMenuConfig((prev) => {
      const next = {
        ...prev,
        [key]: { ...prev[key], visible: checked },
      };
      if (countEnabledMenus(next) < 1) {
        setMessage({ type: 'error', text: '至少需要保留一个开启的一级菜单' });
        return prev;
      }
      return next;
    });
  };

  const toggleMenuRole = (key: MainMenuKey, role: UserRole, checked: boolean) => {
    setMenuConfig((prev) => {
      const item = prev[key];
      const current = item.allowed_roles?.length
        ? [...item.allowed_roles]
        : [...MENU_ASSIGNABLE_ROLES];
      const nextRoles = checked
        ? current.includes(role)
          ? current
          : [...current, role]
        : current.filter((r) => r !== role);
      if (nextRoles.length === 0) {
        setMessage({
          type: 'error',
          text: '开启状态下请至少保留一个可见角色，或关闭该菜单',
        });
        return prev;
      }
      return {
        ...prev,
        [key]: {
          ...item,
          allowed_roles:
            nextRoles.length >= MENU_ASSIGNABLE_ROLES.length ? null : nextRoles,
        },
      };
    });
  };

  const savePlatformMenu = async () => {
    setSaving('platform-menu');
    setMessage(null);
    try {
      const response = await fetch(apiPath('/api/platform-menu-config'), {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ menus: menuConfig }),
      });
      const data = await response.json();
      if (data.success) {
        setMessage({
          type: 'success',
          text: '功能菜单配置已保存，首页侧边栏将立即生效',
        });
        if (data.menus) {
          setMenuConfig(mergeMenuConfig(data.menus));
        }
      } else {
        setMessage({ type: 'error', text: data.message || '保存失败' });
      }
    } catch {
      setMessage({ type: 'error', text: '保存菜单配置失败' });
    } finally {
      setSaving(null);
    }
  };

  if (!isAdmin) {
    return (
      <div className="flex min-h-0 flex-1 items-center justify-center p-8">
        <Card className="w-full max-w-md">
          <CardContent className="space-y-2 pt-6 text-center">
            <p className="font-medium">访问受限</p>
            <p className="text-sm text-muted-foreground">
              系统设置仅管理员可访问
            </p>
          </CardContent>
        </Card>
      </div>
    );
  }

  return (
    <div className="flex min-h-0 flex-1 pb-14 lg:pb-0">
      <aside
        className={cn(
          'fixed inset-y-0 left-0 top-16 z-30 flex w-[min(100vw,18rem)] shrink-0 flex-col border-r border-border bg-card transition-transform duration-200 lg:static lg:left-20 lg:w-72 lg:translate-x-0',
          mobileMenuOpen ? 'translate-x-0' : '-translate-x-full lg:translate-x-0'
        )}
      >
        <div className="flex h-14 shrink-0 items-center border-b border-border px-4">
          <div className="min-w-0">
            <h2 className="flex items-center gap-2 text-sm font-semibold text-foreground">
              <Settings2 className="h-4 w-4 shrink-0 text-primary" />
              系统设置
            </h2>
            <p className="truncate text-xs text-muted-foreground">
              记录 · 用户 · 菜单 · 渠道 · 调试
            </p>
          </div>
        </div>
        <nav
          className="flex-1 space-y-1 overflow-y-auto bg-muted/30 p-3"
          aria-label="系统设置目录"
        >
          {SETTINGS_SECTIONS.map((item) => {
            const active = section === item.key;
            const Icon = item.icon;
            return (
              <button
                key={item.key}
                type="button"
                onClick={() => onSectionChange(item.key)}
                className={cn(
                  'flex w-full items-center gap-2 rounded-lg px-2.5 py-2 text-left text-sm transition-colors',
                  active
                    ? 'bg-primary/15'
                    : 'hover:bg-muted/50'
                )}
              >
                <Icon
                  className={cn(
                    'h-4 w-4 shrink-0',
                    active ? 'text-primary' : 'text-muted-foreground'
                  )}
                />
                <span className="min-w-0">
                  <span
                    className={cn(
                      'block font-medium leading-tight',
                      active ? 'text-primary' : 'text-foreground'
                    )}
                  >
                    {item.label}
                  </span>
                  <span
                    className={cn(
                      'mt-0.5 block text-[10px] font-normal leading-tight',
                      active ? 'text-primary/65' : 'text-muted-foreground'
                    )}
                  >
                    {item.description}
                  </span>
                </span>
              </button>
            );
          })}
        </nav>
      </aside>

      <div className="min-h-0 min-w-0 flex-1 overflow-y-auto bg-background p-4 sm:p-6">
        {message ? (
          <div
            className={cn(
              'mb-4 flex items-start gap-3 rounded-lg border p-3',
              message.type === 'success'
                ? 'border-green-200 bg-green-50 dark:border-green-800 dark:bg-green-950'
                : 'border-red-200 bg-red-50 dark:border-red-800 dark:bg-red-950'
            )}
          >
            {message.type === 'success' ? (
              <CheckCircle className="mt-0.5 h-4 w-4 shrink-0 text-green-600" />
            ) : (
              <XCircle className="mt-0.5 h-4 w-4 shrink-0 text-red-600" />
            )}
            <p
              className={cn(
                'text-sm',
                message.type === 'success'
                  ? 'text-green-700 dark:text-green-300'
                  : 'text-red-700 dark:text-red-300'
              )}
            >
              {message.text}
            </p>
          </div>
        ) : null}

        {loading ? (
          <p className="py-12 text-center text-sm text-muted-foreground">
            加载设置中…
          </p>
        ) : null}

        {!loading && section === 'user-management' ? (
          <UserManagementPanel active embedded />
        ) : null}

        {!loading && section === 'menu-config' ? (
          <Card>
            <CardHeader>
              <div className="flex items-center gap-2">
                <LayoutGrid className="h-5 w-5 text-emerald-600 dark:text-emerald-400" />
                <CardTitle>一级菜单可见性</CardTitle>
              </div>
              <CardDescription>
                开关控制是否启用；启用后可限制可见角色。「AI服务」同时控制侧栏入口与顶栏「OneTap」；
                「设置」为本页入口。
              </CardDescription>
            </CardHeader>
            <CardContent className="space-y-4">
              <div className="divide-y divide-border overflow-hidden rounded-lg border">
                {MAIN_MENU_KEYS.map((key) => {
                  const item = menuConfig[key];
                  const roles = item.allowed_roles;
                  const allRoles = !roles || roles.length === 0;
                  const roleSummary = allRoles
                    ? '全员'
                    : roles!.map((r) => ROLE_LABELS[r]).join('、');
                  return (
                    <div
                      key={key}
                      className="flex flex-wrap items-center gap-x-3 gap-y-2 px-4 py-3 sm:flex-nowrap"
                    >
                      <div className="min-w-0 flex-1 basis-[10rem]">
                        <p className="font-medium">{MAIN_MENU_LABELS[key]}</p>
                        <p className="truncate text-xs text-muted-foreground">
                          {MAIN_MENU_HINTS[key]}
                        </p>
                      </div>
                      {item.visible ? (
                        <Popover>
                          <PopoverTrigger asChild>
                            <Button
                              type="button"
                              variant="outline"
                              size="sm"
                              className={cn(
                                'h-8 max-w-[14rem] shrink-0 justify-between gap-1.5 font-normal',
                                !allRoles &&
                                  'border-amber-300/80 text-amber-900 dark:border-amber-700 dark:text-amber-200'
                              )}
                            >
                              <span className="truncate text-xs">
                                {allRoles ? '全员可见' : roleSummary}
                              </span>
                              <ChevronDown className="h-3.5 w-3.5 shrink-0 opacity-60" />
                            </Button>
                          </PopoverTrigger>
                          <PopoverContent align="end" className="w-56 p-3">
                            <p className="mb-2 text-xs font-medium">
                              谁可以看到「{MAIN_MENU_LABELS[key]}」
                            </p>
                            <div className="space-y-2">
                              {MENU_ASSIGNABLE_ROLES.map((role) => {
                                const checked =
                                  allRoles || Boolean(roles?.includes(role));
                                return (
                                  <label
                                    key={role}
                                    className="flex cursor-pointer items-center gap-2 text-sm"
                                  >
                                    <Checkbox
                                      checked={checked}
                                      onCheckedChange={(v) =>
                                        toggleMenuRole(key, role, v === true)
                                      }
                                    />
                                    {ROLE_LABELS[role]}
                                  </label>
                                );
                              })}
                            </div>
                          </PopoverContent>
                        </Popover>
                      ) : (
                        <span className="shrink-0 px-1 text-xs text-muted-foreground">
                          已关闭
                        </span>
                      )}
                      <Switch
                        checked={item.visible}
                        onCheckedChange={(v) => toggleMenuVisibility(key, v)}
                        aria-label={`开启 ${MAIN_MENU_LABELS[key]}`}
                        className="shrink-0"
                      />
                    </div>
                  );
                })}
              </div>
              <Button
                onClick={() => void savePlatformMenu()}
                disabled={saving === 'platform-menu'}
              >
                {saving === 'platform-menu' ? (
                  <div className="h-4 w-4 animate-spin rounded-full border-b-2 border-white" />
                ) : (
                  <>
                    <Save className="mr-1 h-4 w-4" />
                    保存菜单配置
                  </>
                )}
              </Button>
            </CardContent>
          </Card>
        ) : null}

        {!loading && section === 'self-agent' ? (
          <SelfAgentConsole
            activeSection="agent"
            onNavigate={() => undefined}
            surface="settings"
            needsInit={needsInit}
            initializing={initializing}
            onInit={() => void initConfigTable()}
          />
        ) : null}

        {!loading && section === 'debug-config' ? <DebugConfigPanel /> : null}

        {!loading && section === 'usage-records' ? <UsageRecordsPanel /> : null}
      </div>
    </div>
  );
}
