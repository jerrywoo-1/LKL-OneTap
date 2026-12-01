'use client';

import { useEffect, useState } from 'react';
import { ExternalLink, FileText, Loader2, X } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { ScrollArea } from '@/components/ui/scroll-area';
import { AiMessageMarkdown } from '@/components/chat/ai-message-markdown';
import type { ChatPreviewItem } from '@/lib/chat-preview-types';
import { cn } from '@/lib/utils';
import { apiPath } from '@/lib/app-base-path';

type ChatPreviewPaneProps = {
  item: ChatPreviewItem;
  onClose: () => void;
  className?: string;
};

function MarkdownRemotePreview({ url }: { url: string }) {
  const [content, setContent] = useState('');
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    setError(null);
    fetch(url, { credentials: 'include' })
      .then(async (res) => {
        if (!res.ok) throw new Error(`加载失败 (${res.status})`);
        const text = await res.text();
        if (!cancelled) setContent(text);
      })
      .catch((e) => {
        if (!cancelled) {
          setError(e instanceof Error ? e.message : '加载失败');
        }
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [url]);

  if (loading) {
    return (
      <div className="flex flex-1 items-center justify-center gap-2 text-sm text-muted-foreground">
        <Loader2 className="h-4 w-4 animate-spin" />
        加载 Markdown…
      </div>
    );
  }
  if (error) {
    return <p className="p-4 text-sm text-destructive">{error}</p>;
  }
  return (
    <ScrollArea className="h-full flex-1">
      <div className="p-4">
        <AiMessageMarkdown content={content} />
      </div>
    </ScrollArea>
  );
}

function LakalaDocPreview({
  contentId,
  sourceUrl,
  onTitleLoaded,
}: {
  contentId: string;
  sourceUrl: string;
  onTitleLoaded?: (title: string) => void;
}) {
  const [html, setHtml] = useState('');
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    setError(null);
    fetch(apiPath(`/api/chat-preview/lakala-doc?contentId=${encodeURIComponent(contentId)}`), {
      credentials: 'include',
    })
      .then(async (res) => {
        const json = await res.json();
        if (!json.success) {
          throw new Error(json.message || '加载失败');
        }
        if (cancelled) return;
        const docTitle = String(json.data?.title || `拉卡拉文档 ${contentId}`);
        onTitleLoaded?.(docTitle);
        setHtml(String(json.data?.html || ''));
      })
      .catch((e) => {
        if (!cancelled) {
          setError(e instanceof Error ? e.message : '加载失败');
        }
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [contentId, onTitleLoaded]);

  if (loading) {
    return (
      <div className="flex flex-1 items-center justify-center gap-2 text-sm text-muted-foreground">
        <Loader2 className="h-4 w-4 animate-spin" />
        加载拉卡拉文档…
      </div>
    );
  }
  if (error) {
    return (
      <div className="flex flex-1 flex-col items-center justify-center gap-3 p-6 text-center">
        <p className="text-sm text-destructive">{error}</p>
        <Button asChild variant="outline" size="sm">
          <a href={sourceUrl} target="_blank" rel="noopener noreferrer">
            在开放平台打开
          </a>
        </Button>
      </div>
    );
  }

  return (
    <ScrollArea className="h-full min-h-0 flex-1 overflow-hidden">
      <article
        className="prose prose-sm dark:prose-invert max-w-none overflow-x-auto break-words p-4 [&_table]:block [&_table]:max-w-full [&_table]:overflow-x-auto [&_td]:align-top [&_th]:align-top"
        dangerouslySetInnerHTML={{ __html: html }}
      />
    </ScrollArea>
  );
}

function SkillPackageHtmlPreview({ url, title }: { url: string; title: string }) {
  const [ready, setReady] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    setReady(false);
    setError(null);
    fetch(url, { credentials: 'include' })
      .then(async (res) => {
        const contentType = res.headers.get('content-type') || '';
        const text = await res.text();
        if (!res.ok) {
          let msg = `加载失败 (${res.status})`;
          try {
            const json = JSON.parse(text) as { message?: string };
            if (json.message) msg = json.message;
          } catch {
            /* 非 JSON */
          }
          throw new Error(msg);
        }
        if (!contentType.includes('text/html')) {
          try {
            const json = JSON.parse(text) as { message?: string };
            throw new Error(json.message || 'HTML 资源不存在');
          } catch (e) {
            if (e instanceof SyntaxError) {
              throw new Error('返回内容不是 HTML');
            }
            throw e;
          }
        }
        if (!cancelled) setReady(true);
      })
      .catch((e) => {
        if (!cancelled) {
          setError(e instanceof Error ? e.message : '加载失败');
        }
      });
    return () => {
      cancelled = true;
    };
  }, [url]);

  if (error) {
    return <p className="p-4 text-sm text-destructive">{error}</p>;
  }
  if (!ready) {
    return (
      <div className="flex flex-1 items-center justify-center gap-2 text-sm text-muted-foreground">
        <Loader2 className="h-4 w-4 animate-spin" />
        加载 Skill 体验页…
      </div>
    );
  }

  return (
    <iframe
      title={title}
      src={url}
      className="h-full w-full flex-1 border-0 bg-background"
      sandbox="allow-same-origin allow-scripts allow-forms allow-popups"
    />
  );
}

/** 先探测可达性，避免 404 在 iframe 里显示成空白页 */
function HtmlLinkPreview({ url, title }: { url: string; title: string }) {
  const [ready, setReady] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    setReady(false);
    setError(null);
    fetch(url, { method: 'HEAD', credentials: 'include' })
      .then((res) => {
        if (cancelled) return;
        if (!res.ok) {
          setError(
            res.status === 404
              ? '报告文件不存在或尚未真正生成，请重新点击「生成 HTML 报告」'
              : `加载失败 (${res.status})`
          );
          return;
        }
        setReady(true);
      })
      .catch(() => {
        // 部分环境不支持 HEAD，退回 GET 只看状态码
        if (cancelled) return;
        fetch(url, { method: 'GET', credentials: 'include' })
          .then((res) => {
            if (cancelled) return;
            if (!res.ok) {
              setError(
                res.status === 404
                  ? '报告文件不存在或尚未真正生成，请重新点击「生成 HTML 报告」'
                  : `加载失败 (${res.status})`
              );
              return;
            }
            setReady(true);
          })
          .catch(() => {
            if (!cancelled) setError('无法加载报告，请检查网络后重试');
          });
      });
    return () => {
      cancelled = true;
    };
  }, [url]);

  if (error) {
    return (
      <div className="flex flex-1 flex-col items-center justify-center gap-2 p-6 text-center">
        <p className="text-sm text-destructive">{error}</p>
        <p className="max-w-sm text-xs text-muted-foreground">
          真实报告路径形如 /uploads/reports/时间戳_文件名.html；模型编造的链接无法打开。
        </p>
      </div>
    );
  }
  if (!ready) {
    return (
      <div className="flex flex-1 items-center justify-center gap-2 text-sm text-muted-foreground">
        <Loader2 className="h-4 w-4 animate-spin" />
        加载报告…
      </div>
    );
  }

  return (
    <iframe
      title={title}
      src={url}
      className="h-full w-full flex-1 border-0 bg-background"
      sandbox="allow-same-origin allow-scripts allow-forms allow-popups"
    />
  );
}

function SpreadsheetPreview({ url, title }: { url: string; title: string }) {
  const [rows, setRows] = useState<string[][]>([]);
  const [sheetName, setSheetName] = useState('');
  const [truncated, setTruncated] = useState(false);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    setError(null);
    const qs = new URLSearchParams({
      url: url.startsWith('/') ? url : `/${url}`,
      title,
    });
    fetch(apiPath(`/api/chat-preview/spreadsheet?${qs.toString()}`), {
      credentials: 'include',
    })
      .then(async (res) => {
        const json = await res.json();
        if (!json.success) {
          throw new Error(json.message || '加载失败');
        }
        if (cancelled) return;
        setRows(Array.isArray(json.data?.rows) ? json.data.rows : []);
        setSheetName(String(json.data?.sheetName || ''));
        setTruncated(Boolean(json.data?.truncated));
      })
      .catch((e) => {
        if (!cancelled) {
          setError(e instanceof Error ? e.message : '加载失败');
        }
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [url, title]);

  if (loading) {
    return (
      <div className="flex flex-1 items-center justify-center gap-2 text-sm text-muted-foreground">
        <Loader2 className="h-4 w-4 animate-spin" />
        解析对账表格…
      </div>
    );
  }
  if (error) {
    return (
      <div className="flex flex-1 flex-col items-center justify-center gap-3 p-6 text-center">
        <p className="text-sm text-destructive">{error}</p>
        <Button asChild variant="outline" size="sm">
          <a href={url} target="_blank" rel="noopener noreferrer" download>
            下载原文件
          </a>
        </Button>
      </div>
    );
  }
  if (!rows.length) {
    return (
      <div className="flex flex-1 flex-col items-center justify-center gap-3 p-6 text-center">
        <p className="text-sm text-muted-foreground">表格为空或无法解析内容</p>
        <Button asChild variant="outline" size="sm">
          <a href={url} target="_blank" rel="noopener noreferrer" download>
            下载原文件
          </a>
        </Button>
      </div>
    );
  }

  const header = rows[0] || [];
  const body = rows.slice(1);

  return (
    <div className="flex h-full min-h-0 flex-1 flex-col">
      <div className="flex items-center justify-between gap-2 border-b border-border/60 px-3 py-2 text-xs text-muted-foreground">
        <span>
          {sheetName ? `工作表：${sheetName}` : '对账明细'}
          {truncated ? ' · 已截断预览' : ''}
        </span>
        <Button asChild variant="ghost" size="sm" className="h-7 text-xs">
          <a href={url} target="_blank" rel="noopener noreferrer" download>
            下载
          </a>
        </Button>
      </div>
      <ScrollArea className="h-full min-h-0 flex-1">
        <div className="overflow-x-auto p-3">
          <table className="w-max min-w-full border-collapse text-left text-xs">
            <thead>
              <tr className="border-b border-border bg-muted/40">
                {header.map((cell, i) => (
                  <th
                    key={`h-${i}`}
                    className="whitespace-nowrap px-2 py-1.5 font-medium text-foreground"
                  >
                    {cell || `列${i + 1}`}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {body.map((row, ri) => (
                <tr
                  key={`r-${ri}`}
                  className="border-b border-border/50 odd:bg-background even:bg-muted/20"
                >
                  {header.map((_, ci) => (
                    <td
                      key={`c-${ri}-${ci}`}
                      className="max-w-[14rem] truncate whitespace-nowrap px-2 py-1 text-foreground/90"
                      title={row[ci] || ''}
                    >
                      {row[ci] ?? ''}
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </ScrollArea>
    </div>
  );
}

function PreviewBody({
  item,
  onLakalaTitleLoaded,
}: {
  item: ChatPreviewItem;
  onLakalaTitleLoaded?: (title: string) => void;
}) {
  if (item.type === 'spreadsheet') {
    return <SpreadsheetPreview url={item.url} title={item.title} />;
  }

  if (item.type === 'unsupported') {
    return (
      <div className="flex flex-1 flex-col items-center justify-center gap-3 p-6 text-center">
        <FileText className="h-10 w-10 text-muted-foreground" />
        <p className="text-sm text-muted-foreground">
          Word / 旧版 Excel(.xls) 预览将在后续版本支持。
        </p>
        <Button asChild variant="outline" size="sm">
          <a href={item.url} target="_blank" rel="noopener noreferrer">
            下载或新窗口打开
          </a>
        </Button>
      </div>
    );
  }

  if (item.type === 'markdown-inline' && item.markdown) {
    return (
      <ScrollArea className="h-full flex-1">
        <div className="p-4">
          <AiMessageMarkdown content={item.markdown} />
        </div>
      </ScrollArea>
    );
  }

  if (item.type === 'lakala-doc' && item.contentId) {
    return (
      <LakalaDocPreview
        contentId={item.contentId}
        sourceUrl={item.url}
        onTitleLoaded={onLakalaTitleLoaded}
      />
    );
  }

  if (item.type === 'markdown') {
    return <MarkdownRemotePreview url={item.url} />;
  }

  if (item.type === 'skill-package') {
    return <SkillPackageHtmlPreview url={item.url} title={item.title} />;
  }

  if (item.type === 'link') {
    return <HtmlLinkPreview url={item.url} title={item.title} />;
  }

  if (item.type === 'pdf') {
    return (
      <iframe
        title={item.title}
        src={item.url}
        className="h-full w-full flex-1 border-0 bg-muted/20"
      />
    );
  }

  return <HtmlLinkPreview url={item.url} title={item.title} />;
}

export function ChatPreviewPane({ item, onClose, className }: ChatPreviewPaneProps) {
  const [headerTitle, setHeaderTitle] = useState(item.title);

  useEffect(() => {
    setHeaderTitle(item.title);
  }, [item.id, item.title]);

  return (
    <div
      className={cn(
        'flex h-full min-h-0 flex-col bg-card',
        className
      )}
    >
      <div className="flex h-12 shrink-0 items-center gap-2 border-b border-border px-3">
        <FileText className="h-4 w-4 shrink-0 text-primary" />
        <span className="min-w-0 flex-1 truncate text-sm font-medium">{headerTitle}</span>
        {item.url ? (
          <Button asChild variant="ghost" size="icon" className="h-8 w-8 shrink-0">
            <a
              href={item.url}
              target="_blank"
              rel="noopener noreferrer"
              title="新窗口打开"
            >
              <ExternalLink className="h-4 w-4" />
            </a>
          </Button>
        ) : null}
        <Button
          type="button"
          variant="ghost"
          size="icon"
          className="h-8 w-8 shrink-0"
          onClick={onClose}
          title="关闭预览"
        >
          <X className="h-4 w-4" />
        </Button>
      </div>
      <div className="flex min-h-0 flex-1 flex-col overflow-hidden overscroll-contain">
        <PreviewBody item={item} onLakalaTitleLoaded={setHeaderTitle} />
      </div>
    </div>
  );
}
