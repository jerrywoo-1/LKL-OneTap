'use client';

import { useCallback, useEffect, useState } from 'react';
import { Button } from '@/components/ui/button';
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from '@/components/ui/card';
import { AiMessageMarkdown } from '@/components/chat/ai-message-markdown';
import {
  FileText,
  Loader2,
  RefreshCw,
  Activity,
  ClipboardCheck,
} from 'lucide-react';
import { apiPath } from '@/lib/app-base-path';

type Props = {
  onGoHealth?: () => void;
  onGoQuality?: () => void;
};

export function AgentPipelineDocPanel({ onGoHealth, onGoQuality }: Props) {
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [markdown, setMarkdown] = useState('');
  const [pathLabel, setPathLabel] = useState('docs/oxagent-pipeline.md');
  const [hint, setHint] = useState('');

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await fetch(apiPath('/api/ox-agent/pipeline-doc'), { credentials: 'include' });
      const data = await res.json();
      if (!data.success) {
        setError(data.message || '加载失败');
        setMarkdown('');
        return;
      }
      setMarkdown(String(data.data?.markdown || ''));
      setPathLabel(String(data.data?.path || 'docs/oxagent-pipeline.md'));
      setHint(String(data.data?.updatedHint || ''));
    } catch {
      setError('加载检索原理文档失败');
      setMarkdown('');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-start justify-end gap-3">
        <div className="flex flex-wrap gap-2 shrink-0">
          {onGoHealth ? (
            <Button type="button" size="sm" variant="secondary" onClick={onGoHealth}>
              <Activity className="h-3.5 w-3.5 mr-1.5" />
              去调试检索
            </Button>
          ) : null}
          {onGoQuality ? (
            <Button type="button" size="sm" variant="outline" onClick={onGoQuality}>
              <ClipboardCheck className="h-3.5 w-3.5 mr-1.5" />
              质量管控
            </Button>
          ) : null}
          <Button type="button" size="sm" variant="outline" onClick={() => void load()}>
            <RefreshCw className="h-3.5 w-3.5 mr-1.5" />
            刷新
          </Button>
        </div>
      </div>

      <Card>
        <CardHeader className="pb-2">
          <CardTitle className="text-base flex items-center gap-2">
            <FileText className="h-4 w-4 text-primary" />
            OxAgent 检索原理说明
          </CardTitle>
          <CardDescription>
            <span className="font-mono text-xs">{pathLabel}</span>
            {hint ? <span className="ml-2">{hint}</span> : null}
          </CardDescription>
        </CardHeader>
        <CardContent>
          {loading ? (
            <div className="flex items-center gap-2 text-sm text-muted-foreground py-10">
              <Loader2 className="h-4 w-4 animate-spin" />
              加载文档…
            </div>
          ) : error ? (
            <p className="text-sm text-destructive py-6">{error}</p>
          ) : (
            <div className="rounded-md border bg-muted/20 p-4 sm:p-6 max-h-[min(70vh,720px)] overflow-y-auto">
              <AiMessageMarkdown content={markdown} className="text-sm" />
            </div>
          )}
        </CardContent>
      </Card>
    </div>
  );
}
