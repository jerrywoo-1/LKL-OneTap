'use client';

import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  ChevronRight,
  File,
  FileText,
  Folder,
  Loader2,
} from 'lucide-react';
import { cn } from '@/lib/utils';
import type { SkillPackageFileNode } from '@/lib/skills/skill-package-storage';
import { apiPath } from '@/lib/app-base-path';

export type SkillPackagePreviewData = {
  path: string;
  size: number;
  previewable: boolean;
  truncated?: boolean;
  mime?: string;
  content?: string;
  message?: string;
};

type Props = {
  files: SkillPackageFileNode[];
  mode: 'stored' | 'upload';
  skillId?: string;
  uploadFile?: File | null;
  className?: string;
  emptyMessage?: string;
};

function formatBytes(n?: number): string {
  if (n == null || !Number.isFinite(n)) return '';
  if (n < 1024) return `${n} B`;
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(1)} KB`;
  return `${(n / (1024 * 1024)).toFixed(2)} MB`;
}

function flattenFiles(nodes: SkillPackageFileNode[]): SkillPackageFileNode[] {
  const out: SkillPackageFileNode[] = [];
  const walk = (list: SkillPackageFileNode[]) => {
    for (const n of list) {
      if (n.type === 'file') out.push(n);
      if (n.children?.length) walk(n.children);
    }
  };
  walk(nodes);
  return out;
}

function TreeRow({
  node,
  depth,
  selectedPath,
  onSelect,
}: {
  node: SkillPackageFileNode;
  depth: number;
  selectedPath: string | null;
  onSelect: (path: string) => void;
}) {
  const isDir = node.type === 'dir';
  const active = !isDir && selectedPath === node.path;
  return (
    <>
      <button
        type="button"
        disabled={isDir}
        onClick={() => !isDir && onSelect(node.path)}
        className={cn(
          'flex w-full items-center gap-1.5 rounded-md px-2 py-1 text-left text-xs transition-colors',
          isDir
            ? 'cursor-default text-muted-foreground'
            : 'hover:bg-muted/80',
          active && 'bg-primary/10 text-primary'
        )}
        style={{ paddingLeft: `${8 + depth * 12}px` }}
      >
        {isDir ? (
          <Folder className="h-3.5 w-3.5 shrink-0 opacity-70" />
        ) : (
          <File className="h-3.5 w-3.5 shrink-0 opacity-70" />
        )}
        <span className="min-w-0 flex-1 truncate">{node.name}</span>
        {!isDir && node.size != null ? (
          <span className="shrink-0 tabular-nums text-[10px] text-muted-foreground">
            {formatBytes(node.size)}
          </span>
        ) : null}
        {!isDir ? (
          <ChevronRight className="h-3 w-3 shrink-0 opacity-40" />
        ) : null}
      </button>
      {node.children?.map((child) => (
        <TreeRow
          key={child.path}
          node={child}
          depth={depth + 1}
          selectedPath={selectedPath}
          onSelect={onSelect}
        />
      ))}
    </>
  );
}

export function SkillPackageBrowser({
  files,
  mode,
  skillId,
  uploadFile,
  className,
  emptyMessage = '暂无包内文件',
}: Props) {
  const [selectedPath, setSelectedPath] = useState<string | null>(null);
  const [preview, setPreview] = useState<SkillPackagePreviewData | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const fileCount = useMemo(() => flattenFiles(files).length, [files]);

  const loadPreview = useCallback(
    async (path: string) => {
      setLoading(true);
      setError(null);
      setPreview(null);
      try {
        if (mode === 'stored') {
          if (!skillId) throw new Error('缺少 skillId');
          const res = await fetch(
            apiPath(
              `/api/skills/${encodeURIComponent(skillId)}/package/file?path=${encodeURIComponent(path)}`
            ),
            { credentials: 'include' }
          );
          const data = await res.json();
          if (!data.success) {
            throw new Error(data.message || '预览失败');
          }
          setPreview(data.data as SkillPackagePreviewData);
        } else {
          if (!uploadFile) throw new Error('缺少上传文件');
          const form = new FormData();
          form.set('file', uploadFile);
          form.set('path', path);
          const res = await fetch(apiPath('/api/skills/import/file'), {
            method: 'POST',
            credentials: 'include',
            body: form,
          });
          const data = await res.json();
          if (!data.success) {
            throw new Error(data.message || '预览失败');
          }
          setPreview(data.data as SkillPackagePreviewData);
        }
      } catch (e) {
        setError(e instanceof Error ? e.message : '预览失败');
      } finally {
        setLoading(false);
      }
    },
    [mode, skillId, uploadFile]
  );

  useEffect(() => {
    if (selectedPath) void loadPreview(selectedPath);
  }, [selectedPath, loadPreview]);

  useEffect(() => {
    setSelectedPath(null);
    setPreview(null);
    setError(null);
  }, [files, uploadFile, skillId]);

  if (!files.length) {
    return (
      <p className={cn('text-xs text-muted-foreground py-6 text-center', className)}>
        {emptyMessage}
      </p>
    );
  }

  return (
    <div
      className={cn(
        'grid h-full min-h-[280px] gap-0 overflow-hidden rounded-md border bg-muted/20 md:grid-cols-[minmax(0,38%)_minmax(0,1fr)]',
        className
      )}
    >
      <div className="flex min-h-0 flex-col border-b md:border-b-0 md:border-r bg-card/50">
        <div className="shrink-0 border-b px-3 py-2 text-xs text-muted-foreground">
          共 {fileCount} 个文件
        </div>
        <div className="min-h-0 flex-1 overflow-y-auto p-1">
          {files.map((node) => (
            <TreeRow
              key={node.path}
              node={node}
              depth={0}
              selectedPath={selectedPath}
              onSelect={setSelectedPath}
            />
          ))}
        </div>
      </div>
      <div className="flex min-h-0 flex-col bg-card/30">
        <div className="flex shrink-0 items-center gap-2 border-b px-3 py-2 text-xs">
          <FileText className="h-3.5 w-3.5 text-muted-foreground" />
          <span className="truncate font-mono text-muted-foreground">
            {selectedPath || '选择左侧文件预览'}
          </span>
        </div>
        <div className="min-h-0 flex-1 overflow-y-auto p-3">
          {!selectedPath ? (
            <p className="text-xs text-muted-foreground">点击文件查看内容</p>
          ) : loading ? (
            <div className="flex items-center gap-2 text-xs text-muted-foreground">
              <Loader2 className="h-4 w-4 animate-spin" />
              加载中…
            </div>
          ) : error ? (
            <p className="text-xs text-destructive">{error}</p>
          ) : preview ? (
            preview.previewable && preview.content != null ? (
              <div className="space-y-2">
                <div className="flex flex-wrap gap-2 text-[10px] text-muted-foreground">
                  <span>{formatBytes(preview.size)}</span>
                  {preview.mime ? <span>{preview.mime}</span> : null}
                  {preview.truncated ? (
                    <span className="text-amber-600">已截断</span>
                  ) : null}
                </div>
                <pre className="whitespace-pre-wrap break-all rounded-md border bg-muted/50 p-3 text-xs leading-relaxed">
                  {preview.content}
                </pre>
              </div>
            ) : (
              <p className="text-xs text-muted-foreground">
                {preview.message || '该文件不支持文本预览'}
                {preview.size ? `（${formatBytes(preview.size)}）` : ''}
              </p>
            )
          ) : null}
        </div>
      </div>
    </div>
  );
}
