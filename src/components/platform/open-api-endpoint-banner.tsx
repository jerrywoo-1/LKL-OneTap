'use client';

import { useEffect, useMemo, useState } from 'react';
import { Check, Copy } from 'lucide-react';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import { APP_BASE_PATH, publicSiteBase } from '@/lib/app-base-path';
import { cn } from '@/lib/utils';

type OpenApiEndpointBannerProps = {
  /** 相对站点根的路径，如 /api/v1/agents/chat（仅作派生说明） */
  path: string;
  method?: string;
  /** 补充说明 */
  hint?: string;
  /** 根地址标题 */
  baseTitle?: string;
  className?: string;
};

async function copyText(text: string) {
  try {
    await navigator.clipboard.writeText(text);
    toast.success('已复制');
    return true;
  } catch {
    window.prompt('复制以下内容', text);
    return false;
  }
}

/**
 * Playground / 开放文档：主推对接根地址；完整 HTTP 路径仅作派生说明。
 */
export function OpenApiEndpointBanner({
  path,
  method = 'POST',
  hint,
  baseTitle = '对接根地址',
  className,
}: OpenApiEndpointBannerProps) {
  const [copied, setCopied] = useState<'url' | 'base' | null>(null);
  // 避免 SSR / 首屏 hydration 与真实 Origin 不一致
  const [siteBase, setSiteBase] = useState(() =>
    APP_BASE_PATH ? `https://<host>${APP_BASE_PATH}` : 'https://<host>'
  );
  useEffect(() => {
    setSiteBase(publicSiteBase(window.location.origin));
  }, []);

  const relativePath = path.startsWith('/') ? path : `/${path}`;
  const requestUrl = useMemo(
    () => `${siteBase.replace(/\/$/, '')}${relativePath}`,
    [siteBase, relativePath]
  );

  const markCopied = (kind: 'url' | 'base') => {
    setCopied(kind);
    window.setTimeout(() => setCopied(null), 1800);
  };

  return (
    <div
      className={cn(
        'rounded-lg border border-primary/25 bg-primary/5 px-3 py-3 dark:bg-primary/10',
        className
      )}
    >
      <div className="mb-1.5 flex flex-wrap items-center justify-between gap-2">
        <div className="min-w-0 space-y-0.5">
          <p className="text-xs font-medium text-foreground">{baseTitle}</p>
          <p className="text-[11px] text-muted-foreground">
            填到渠道「OneTap API 根地址」或环境变量 OX_AGENT_BASE_URL；不要带后面的
            API 路径。
          </p>
        </div>
        <Button
          type="button"
          size="sm"
          variant="secondary"
          className="h-7 shrink-0"
          onClick={() => {
            void copyText(siteBase).then((ok) => {
              if (ok) markCopied('base');
            });
          }}
        >
          {copied === 'base' ? (
            <Check className="mr-1 h-3.5 w-3.5 text-emerald-600" />
          ) : (
            <Copy className="mr-1 h-3.5 w-3.5" />
          )}
          {copied === 'base' ? '已复制' : '复制根地址'}
        </Button>
      </div>
      <code className="block break-all rounded-md border border-border/60 bg-background/80 px-2.5 py-2 font-mono text-[12px] leading-relaxed text-foreground">
        {siteBase}
      </code>

      <div className="mt-3 rounded-md border border-dashed border-border/70 bg-background/40 px-2.5 py-2">
        <div className="mb-1 flex flex-wrap items-center justify-between gap-2">
          <div className="flex min-w-0 items-center gap-1.5 text-[11px] text-muted-foreground">
            <span className="shrink-0 rounded bg-muted px-1 py-0.5 font-mono text-[10px] font-medium text-foreground/80">
              {method}
            </span>
            <span>HTTP 直连完整路径（根地址 + 固定后缀，一般不必单独配置）</span>
          </div>
          <Button
            type="button"
            size="sm"
            variant="ghost"
            className="h-6 shrink-0 px-1.5 text-[11px]"
            onClick={() => {
              void copyText(requestUrl).then((ok) => {
                if (ok) markCopied('url');
              });
            }}
          >
            {copied === 'url' ? (
              <Check className="mr-0.5 h-3 w-3 text-emerald-600" />
            ) : (
              <Copy className="mr-0.5 h-3 w-3" />
            )}
            {copied === 'url' ? '已复制' : '复制完整路径'}
          </Button>
        </div>
        <code className="block break-all font-mono text-[11px] leading-relaxed text-muted-foreground">
          {requestUrl}
        </code>
        <p className="mt-1 text-[10px] text-muted-foreground/90">
          后缀固定为{' '}
          <code className="rounded bg-muted px-1 py-0.5">{relativePath}</code>
        </p>
      </div>

      {hint ? <p className="mt-2 text-[11px] text-muted-foreground">{hint}</p> : null}
    </div>
  );
}
