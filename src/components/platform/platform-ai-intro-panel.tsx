'use client';

import { ArrowRight, Bot, ExternalLink, KeyRound, Server, Sparkles } from 'lucide-react';
import { Button } from '@/components/ui/button';
import {
  type AiPlatformRuntimePublic,
  isAiMenuExternal,
  resolveAiEntryHref,
} from '@/lib/ai-platform-runtime';

type PlatformAiIntroPanelProps = {
  runtime: AiPlatformRuntimePublic | null;
};

const HIGHLIGHTS = [
  {
    icon: Sparkles,
    title: 'Skills 市场',
    desc: '自然语言组参，发起开放平台请求',
  },
  {
    icon: Bot,
    title: 'OxAgents',
    desc: '知识库问答（SSE），供助手与开放调用',
  },
  {
    icon: KeyRound,
    title: 'APP & Keys',
    desc: '统一应用；Skill / 专家共用一套应用入口',
  },
  {
    icon: Server,
    title: 'MCP Servers',
    desc: '端点、工具列表与客户端配置',
  },
] as const;

/**
 * 开发者平台「AI服务」：仅说明与引流，真实能力在独立 /ai 工作台。
 */
export function PlatformAiIntroPanel({ runtime }: PlatformAiIntroPanelProps) {
  const href = runtime ? resolveAiEntryHref(runtime) : '/ai';
  const external = runtime ? isAiMenuExternal(runtime) : false;
  const sameOriginPreview = !runtime?.publicOrigin;

  const openWorkbench = () => {
    if (external || runtime?.publicOrigin) {
      window.open(href, '_blank', 'noopener,noreferrer');
      return;
    }
    window.location.assign(href);
  };

  return (
    <div className="mx-auto w-full max-w-3xl space-y-8 px-1 py-2">
      <div className="space-y-3">
        <p className="text-xs font-medium uppercase tracking-wide text-muted-foreground">
          OneTap
        </p>
        <h1 className="text-2xl font-semibold tracking-tight text-foreground">
          OneTap
        </h1>
        <p className="text-sm leading-relaxed text-muted-foreground">
          OneTap 提供 Agent / Skill / 知识与作业台。从本页进入工作台。
        </p>
      </div>

      <div className="flex flex-wrap items-center gap-3">
        <Button type="button" size="lg" className="gap-2" onClick={openWorkbench}>
          进入 OneTap
          {external || runtime?.publicOrigin ? (
            <ExternalLink className="h-4 w-4" />
          ) : (
            <ArrowRight className="h-4 w-4" />
          )}
        </Button>
        <p className="text-xs text-muted-foreground">
          {sameOriginPreview && !external
            ? '将打开同站独立工作台（预演独立域名）'
            : `跳转：${href}`}
        </p>
      </div>

      <ul className="grid gap-3 sm:grid-cols-2">
        {HIGHLIGHTS.map((item) => {
          const Icon = item.icon;
          return (
            <li
              key={item.title}
              className="rounded-lg border border-border bg-card px-4 py-3"
            >
              <div className="flex items-start gap-3">
                <Icon className="mt-0.5 h-4 w-4 shrink-0 text-primary" />
                <div className="min-w-0 space-y-0.5">
                  <p className="text-sm font-medium text-foreground">{item.title}</p>
                  <p className="text-xs text-muted-foreground leading-snug">
                    {item.desc}
                  </p>
                </div>
              </div>
            </li>
          );
        })}
      </ul>

      <div className="rounded-lg border border-dashed bg-muted/30 px-4 py-3 text-xs text-muted-foreground space-y-1">
        <p className="font-medium text-foreground">能力边界</p>
        <p>
          AI 编排、Skill、知识库与对客 Keys/MCP 都在 OneTap 工作台。
        </p>
      </div>
    </div>
  );
}
