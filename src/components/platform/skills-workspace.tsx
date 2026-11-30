'use client';

import { useCallback, useEffect, useMemo, useState } from 'react';
import { ArrowLeft, Loader2 } from 'lucide-react';
import { toast } from 'sonner';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { SkillLogo } from '@/components/chat/skill-logo';
import { apiPath } from '@/lib/app-base-path';
import { normalizeSkillCategory } from '@/lib/skills/skill-category';
import type { UserSkillAccount } from '@/lib/skills/user-enable-store';
import { cn } from '@/lib/utils';

const ALL_TAB = '__all__';

function kindLabel(kind: UserSkillAccount['kind']): string {
  if (kind === 'assembled') return '标准包';
  if (kind === 'artifact') return '产物';
  return '模板';
}

function skillCategoryLabel(item: UserSkillAccount): string {
  return normalizeSkillCategory(item.category) || '';
}

export function SkillsWorkspace() {
  const [accounts, setAccounts] = useState<UserSkillAccount[]>([]);
  const [loading, setLoading] = useState(true);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [enabling, setEnabling] = useState(false);
  const [categoryTab, setCategoryTab] = useState(ALL_TAB);
  const [categoryOrder, setCategoryOrder] = useState<string[]>([]);

  const categoryTabs = useMemo(() => {
    const counts = new Map<string, number>();
    for (const item of accounts) {
      const label = skillCategoryLabel(item);
      if (!label) continue;
      counts.set(label, (counts.get(label) || 0) + 1);
    }
    const labels = [...counts.keys()];
    const order = new Map(categoryOrder.map((name, index) => [name, index]));
    labels.sort((a, b) => {
      const ao = order.has(a) ? (order.get(a) as number) : Number.MAX_SAFE_INTEGER;
      const bo = order.has(b) ? (order.get(b) as number) : Number.MAX_SAFE_INTEGER;
      if (ao !== bo) return ao - bo;
      return a.localeCompare(b, 'zh-CN');
    });
    return labels.map((label) => ({
      label,
      count: counts.get(label) || 0,
    }));
  }, [accounts, categoryOrder]);

  const visibleAccounts = useMemo(() => {
    if (categoryTab === ALL_TAB) return accounts;
    return accounts.filter((item) => skillCategoryLabel(item) === categoryTab);
  }, [accounts, categoryTab]);

  useEffect(() => {
    if (categoryTab === ALL_TAB) return;
    if (!categoryTabs.some((tab) => tab.label === categoryTab)) {
      setCategoryTab(ALL_TAB);
    }
  }, [categoryTab, categoryTabs]);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const response = await fetch(apiPath('/api/skills/user-accounts'), {
        credentials: 'include',
      });
      const json = (await response.json()) as {
        success?: boolean;
        message?: string;
        data?: UserSkillAccount[];
        categoryOrder?: string[];
      };
      if (!response.ok || !json.success) {
        throw new Error(json.message || '加载失败');
      }
      setCategoryOrder(
        Array.isArray(json.categoryOrder) ? json.categoryOrder : []
      );
      setAccounts(json.data || []);
    } catch (error) {
      toast.error(error instanceof Error ? error.message : '加载失败');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const current = accounts.find((item) => item.id === selectedId);

  async function enable() {
    if (!selectedId) return;
    setEnabling(true);
    try {
      const response = await fetch(apiPath(`/api/skills/${selectedId}/enable`), {
        method: 'POST',
        credentials: 'include',
      });
      const json = (await response.json()) as { success?: boolean; message?: string };
      if (!response.ok || !json.success) throw new Error(json.message || '开通失败');
      toast.success('已开通');
      await load();
    } catch (error) {
      toast.error(error instanceof Error ? error.message : '开通失败');
    } finally {
      setEnabling(false);
    }
  }

  async function disable() {
    if (!selectedId) return;
    setEnabling(true);
    try {
      const response = await fetch(apiPath(`/api/skills/${selectedId}/enable`), {
        method: 'DELETE',
        credentials: 'include',
      });
      const json = (await response.json()) as { success?: boolean; message?: string };
      if (!response.ok || !json.success) throw new Error(json.message || '取消失败');
      toast.success('已取消开通');
      await load();
    } catch (error) {
      toast.error(error instanceof Error ? error.message : '取消失败');
    } finally {
      setEnabling(false);
    }
  }

  if (loading && accounts.length === 0) {
    return (
      <div className="flex h-40 items-center justify-center text-muted-foreground">
        <Loader2 className="mr-2 h-4 w-4 animate-spin" />
        加载技能…
      </div>
    );
  }

  if (!selectedId) {
    return (
      <div className="mx-auto flex max-w-5xl flex-col gap-4">
        <div>
          <h1 className="text-lg font-semibold">技能</h1>
          <p className="mt-1 text-sm text-muted-foreground">
            为当前登录账号开通后，作业台任务才可使用。对外对接时再到「开放」里授权给应用。
          </p>
        </div>
        {accounts.length === 0 ? (
          <p className="rounded-lg border border-dashed px-4 py-10 text-center text-sm text-muted-foreground">
            暂无已上架的技能。请联系运营在管理台发布。
          </p>
        ) : (
          <>
            <div
              className="flex flex-wrap items-center gap-x-4 gap-y-2 text-sm"
              role="tablist"
              aria-label="技能分类"
            >
              <button
                type="button"
                role="tab"
                aria-selected={categoryTab === ALL_TAB}
                onClick={() => setCategoryTab(ALL_TAB)}
                className={cn(
                  'transition-colors',
                  categoryTab === ALL_TAB
                    ? 'font-medium text-foreground underline underline-offset-4'
                    : 'text-muted-foreground hover:text-foreground'
                )}
              >
                全部 {accounts.length}
              </button>
              {categoryTabs.map((tab) => {
                const active = categoryTab === tab.label;
                return (
                  <button
                    key={tab.label}
                    type="button"
                    role="tab"
                    aria-selected={active}
                    onClick={() => setCategoryTab(tab.label)}
                    className={cn(
                      'transition-colors',
                      active
                        ? 'font-medium text-foreground underline underline-offset-4'
                        : 'text-muted-foreground hover:text-foreground'
                    )}
                  >
                    {tab.label} {tab.count}
                  </button>
                );
              })}
            </div>
            {visibleAccounts.length === 0 ? (
              <p className="rounded-lg border border-dashed px-4 py-10 text-center text-sm text-muted-foreground">
                该分类下暂无技能。
              </p>
            ) : (
              <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-3">
                {visibleAccounts.map((item) => {
                  const category = skillCategoryLabel(item);
                  return (
                    <button
                      key={item.id}
                      type="button"
                      onClick={() => setSelectedId(item.id)}
                      className={cn(
                        'flex h-full flex-col rounded-xl border border-border bg-card p-4 text-left shadow-sm transition-colors',
                        'hover:border-primary/40 hover:bg-muted/40'
                      )}
                    >
                      <div className="flex min-w-0 items-start gap-3">
                        <SkillLogo
                          logo={item.logo}
                          displayName={item.displayName}
                          id={item.id}
                          sizeClassName="h-10 w-10"
                        />
                        <div className="min-w-0 flex-1">
                          <div className="flex items-start justify-between gap-2">
                            <span className="min-w-0 text-base font-semibold leading-snug">
                              {item.displayName}
                            </span>
                            <Badge
                              variant={item.enabled ? 'secondary' : 'outline'}
                              className={cn(
                                'shrink-0',
                                item.enabled
                                  ? 'border-transparent bg-emerald-500/15 text-emerald-700 hover:bg-emerald-500/15 dark:text-emerald-400'
                                  : undefined
                              )}
                            >
                              {item.enabled ? '已开通' : '未开通'}
                            </Badge>
                          </div>
                          <span className="mt-1 block text-xs text-muted-foreground">
                            {[
                              item.provider?.trim() || null,
                              category || null,
                              kindLabel(item.kind),
                              `${item.toolCount} 个工具`,
                            ]
                              .filter(Boolean)
                              .join(' · ')}
                          </span>
                          <p className="mt-2 line-clamp-2 text-[11px] leading-snug text-muted-foreground">
                            {item.description || '暂无说明'}
                          </p>
                        </div>
                      </div>
                    </button>
                  );
                })}
              </div>
            )}
          </>
        )}
      </div>
    );
  }

  return (
    <div className="mx-auto flex max-w-3xl flex-col gap-4">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <Button
            type="button"
            variant="ghost"
            className="-ml-3 mb-1 h-8 px-3"
            onClick={() => setSelectedId(null)}
          >
            <ArrowLeft className="mr-1 h-4 w-4" />
            全部技能
          </Button>
          <div className="flex items-start gap-3">
            <SkillLogo
              logo={current?.logo}
              displayName={current?.displayName || selectedId}
              id={current?.id || selectedId}
              sizeClassName="h-12 w-12"
            />
            <div className="min-w-0">
              <h1 className="text-lg font-semibold">
                {current?.displayName || selectedId}
              </h1>
              {current &&
              (current.provider?.trim() || skillCategoryLabel(current)) ? (
                <p className="mt-1 text-xs text-muted-foreground">
                  {[
                    current.provider?.trim() || null,
                    skillCategoryLabel(current) || null,
                  ]
                    .filter(Boolean)
                    .join(' · ')}
                </p>
              ) : null}
              <p className="mt-1 text-sm text-muted-foreground">
                {current?.description}
              </p>
            </div>
          </div>
        </div>
        <Badge
          variant={current?.enabled ? 'secondary' : 'outline'}
          className={
            current?.enabled
              ? 'border-transparent bg-emerald-500/15 text-emerald-700 hover:bg-emerald-500/15 dark:text-emerald-400'
              : undefined
          }
        >
          {current?.enabled ? '已开通' : '未开通'}
        </Badge>
      </div>

      <Card>
        <CardHeader>
          <CardTitle className="text-base">
            {current?.enabled ? '管理开通' : '开通技能'}
          </CardTitle>
          <CardDescription>
            开通后，当前账号在作业台可选用该技能。开放平台调用仍需在「开放 → APP &amp; Keys」授权给应用。
          </CardDescription>
        </CardHeader>
        <CardContent className="flex flex-wrap gap-2">
          {!current?.enabled ? (
            <Button type="button" disabled={enabling} onClick={() => void enable()}>
              {enabling ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : null}
              开通
            </Button>
          ) : (
            <Button
              type="button"
              variant="outline"
              disabled={enabling}
              onClick={() => void disable()}
            >
              {enabling ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : null}
              取消开通
            </Button>
          )}
        </CardContent>
      </Card>

      {(current?.helpSuggestions?.length || 0) > 0 ? (
        <Card>
          <CardHeader>
            <CardTitle className="text-base">可试试</CardTitle>
          </CardHeader>
          <CardContent>
            <ul className="space-y-1 text-sm text-muted-foreground">
              {current?.helpSuggestions.map((tip) => (
                <li key={tip}>· {tip}</li>
              ))}
            </ul>
          </CardContent>
        </Card>
      ) : null}
    </div>
  );
}
