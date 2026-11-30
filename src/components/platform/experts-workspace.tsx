'use client';

import { useCallback, useEffect, useState } from 'react';
import { ArrowLeft, Loader2 } from 'lucide-react';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { AgentAvatar } from '@/components/chat/agent-avatar';
import { StatusDotBadge } from '@/components/platform/status-dot-badge';
import { apiPath } from '@/lib/app-base-path';
import type { UserExpertAccount } from '@/lib/agents/user-enable-store';
import { cn } from '@/lib/utils';

export function ExpertsWorkspace() {
  const [accounts, setAccounts] = useState<UserExpertAccount[]>([]);
  const [loading, setLoading] = useState(true);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [enabling, setEnabling] = useState(false);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const response = await fetch(apiPath('/api/experts/user-accounts'), {
        credentials: 'include',
      });
      const json = (await response.json()) as {
        success?: boolean;
        message?: string;
        data?: UserExpertAccount[];
      };
      if (!response.ok || !json.success) {
        throw new Error(json.message || '加载失败');
      }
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
      const response = await fetch(apiPath(`/api/experts/${selectedId}/enable`), {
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
      const response = await fetch(apiPath(`/api/experts/${selectedId}/enable`), {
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
        加载专家…
      </div>
    );
  }

  if (!selectedId) {
    return (
      <div className="mx-auto flex max-w-5xl flex-col gap-4">
        <div>
          <h1 className="text-lg font-semibold">专家</h1>
          <p className="mt-1 text-sm text-muted-foreground">
            为当前登录账号开通后，作业台可选用该专家。对外对接时再到「开放」里授权给应用。
          </p>
        </div>
        {accounts.length === 0 ? (
          <p className="rounded-lg border border-dashed px-4 py-10 text-center text-sm text-muted-foreground">
            暂无已上架的专家。请联系运营启用 openai_rag 类型 Agent。
          </p>
        ) : (
          <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-3">
            {accounts.map((item) => (
              <button
                key={item.id}
                type="button"
                onClick={() => setSelectedId(item.id)}
                className={cn(
                  'flex h-full flex-col rounded-xl border border-border bg-card p-4 text-left shadow-sm transition-colors',
                  'hover:border-primary/40 hover:bg-muted/40'
                )}
              >
                <div className="flex items-start justify-between gap-3">
                  <div className="flex min-w-0 items-start gap-3">
                    <AgentAvatar avatarUrl={item.avatar_url} size="md" alt="" />
                    <div className="min-w-0">
                      <span className="flex flex-wrap items-center gap-1.5 text-base font-semibold">
                        <span className="truncate">{item.name}</span>
                        {item.is_default ? (
                          <span className="text-[10px] font-normal text-muted-foreground">
                            默认
                          </span>
                        ) : null}
                      </span>
                      <span className="mt-1 line-clamp-2 text-xs leading-relaxed text-muted-foreground">
                        {item.description?.trim() || '暂无简介'}
                      </span>
                    </div>
                  </div>
                  <StatusDotBadge
                    label={item.enabled ? '已启用' : '未启用'}
                    tone={item.enabled ? 'ready' : 'idle'}
                  />
                </div>
              </button>
            ))}
          </div>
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
            全部专家
          </Button>
          <div className="flex items-start gap-3">
            <AgentAvatar
              avatarUrl={current?.avatar_url}
              size="lg"
              alt={current?.name || selectedId}
            />
            <div className="min-w-0">
              <h1 className="text-lg font-semibold">{current?.name || selectedId}</h1>
              <p className="mt-1 text-sm text-muted-foreground">{current?.description}</p>
            </div>
          </div>
        </div>
        <StatusDotBadge
          label={current?.enabled ? '已启用' : '未启用'}
          tone={current?.enabled ? 'ready' : 'idle'}
        />
      </div>

      <Card>
        <CardHeader>
          <CardTitle className="text-base">
            {current?.enabled ? '管理开通' : '开通专家'}
          </CardTitle>
          <CardDescription>
            开通后，当前账号在作业台可选用该专家。开放平台调用仍需在「开放 → APP &amp; Keys」授权给应用。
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
    </div>
  );
}
