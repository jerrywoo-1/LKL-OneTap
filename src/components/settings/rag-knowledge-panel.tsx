'use client';

import { useCallback, useEffect, useState } from 'react';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Textarea } from '@/components/ui/textarea';
import { Badge } from '@/components/ui/badge';
import { Checkbox } from '@/components/ui/checkbox';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from '@/components/ui/alert-dialog';
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui/table';
import {
  Collapsible,
  CollapsibleContent,
  CollapsibleTrigger,
} from '@/components/ui/collapsible';
import {
  BookOpen,
  BadgeCheck,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  Loader2,
  Pencil,
  Plus,
  RefreshCw,
  Trash2,
  Download,
  Link2,
} from 'lucide-react';
import { cn } from '@/lib/utils';
import { parseUrlImportTable, type UrlImportRow } from '@/lib/rag/parse-url-import-table';
import { apiPath } from '@/lib/app-base-path';

const PAGE_SIZE_OPTIONS = [10, 20, 50, 100] as const;

type DocItem = {
  id: number;
  title: string;
  content: string;
  source_type: 'manual' | 'api_config' | 'url';
  source_ref: string | null;
  is_enabled: boolean;
  keywords: string;
  has_embedding: boolean;
  updated_at?: string;
};

type ApiCandidate = {
  api_id: string;
  name: string;
  path: string;
  imported: boolean;
  documentId: number | null;
};

type ApiOverlap = {
  api_id: string;
  name: string;
  path: string;
  score: number;
  alreadyInRag: boolean;
  ragDocumentId: number | null;
  reasons: string[];
};

type BatchRowState = UrlImportRow & {
  status: 'pending' | 'running' | 'ok' | 'failed' | 'skipped';
  message?: string;
};

export function RagKnowledgePanel() {
  const [items, setItems] = useState<DocItem[]>([]);
  const [total, setTotal] = useState(0);
  const [q, setQ] = useState('');
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(20);
  const [loading, setLoading] = useState(true);
  const [message, setMessage] = useState<{ type: 'success' | 'error'; text: string } | null>(
    null
  );

  const [embKey, setEmbKey] = useState('');
  const [embBase, setEmbBase] = useState('');
  const [embModel, setEmbModel] = useState('');
  const [embDimensions, setEmbDimensions] = useState('');
  const [topK, setTopK] = useState('6');
  const [queryRewriteEnabled, setQueryRewriteEnabled] = useState(true);
  const [rerankEnabled, setRerankEnabled] = useState(true);
  const [exactFloor, setExactFloor] = useState('8');
  const [candidateMultiplier, setCandidateMultiplier] = useState('3');
  const [historyTurns, setHistoryTurns] = useState('10');
  const [historyIsolation, setHistoryIsolation] = useState<'strict' | 'balanced' | 'off'>(
    'balanced'
  );
  const [enableGuideSummarize, setEnableGuideSummarize] = useState(true);
  const [enableScenarioLocked, setEnableScenarioLocked] = useState(true);
  const [embSaving, setEmbSaving] = useState(false);
  const [showEmbKey, setShowEmbKey] = useState(false);
  const [embOpen, setEmbOpen] = useState(false);

  const [formOpen, setFormOpen] = useState(false);
  const [editing, setEditing] = useState<DocItem | null>(null);
  const [title, setTitle] = useState('');
  const [content, setContent] = useState('');
  const [enabled, setEnabled] = useState(true);
  const [saving, setSaving] = useState(false);

  const [importOpen, setImportOpen] = useState(false);
  const [candidates, setCandidates] = useState<ApiCandidate[]>([]);
  const [selectedApis, setSelectedApis] = useState<Set<string>>(new Set());
  const [importing, setImporting] = useState(false);
  const [reembedding, setReembedding] = useState(false);

  const [urlOpen, setUrlOpen] = useState(false);
  const [urlMode, setUrlMode] = useState<'single' | 'batch'>('single');
  const [urlInput, setUrlInput] = useState('');
  const [urlParsed, setUrlParsed] = useState('');
  const [urlTitle, setUrlTitle] = useState('');
  const [urlContent, setUrlContent] = useState('');
  const [urlFetching, setUrlFetching] = useState(false);
  const [urlImporting, setUrlImporting] = useState(false);

  const [batchText, setBatchText] = useState('');
  const [batchRows, setBatchRows] = useState<BatchRowState[]>([]);
  const [batchForce, setBatchForce] = useState(false);
  const [batchProgress, setBatchProgress] = useState('');
  const [batchBanner, setBatchBanner] = useState<string | null>(null);

  const [deleteTarget, setDeleteTarget] = useState<DocItem | null>(null);
  const [deleting, setDeleting] = useState(false);

  const [overlapOpen, setOverlapOpen] = useState(false);
  const [overlapMatch, setOverlapMatch] = useState<ApiOverlap | null>(null);
  const [overlapContext, setOverlapContext] = useState<'create' | 'url' | null>(null);

  const loadSettings = useCallback(async () => {
    try {
      const res = await fetch(apiPath('/api/rag/settings'));
      const data = await res.json();
      if (data.success && data.data) {
        setEmbKey(String(data.data.embedding_api_key || ''));
        setEmbBase(String(data.data.embedding_base_url || ''));
        setEmbModel(String(data.data.embedding_model || ''));
        setEmbDimensions(
          data.data.embedding_dimensions != null && data.data.embedding_dimensions !== ''
            ? String(data.data.embedding_dimensions)
            : ''
        );
        setTopK(String(data.data.top_k ?? 6));
        setQueryRewriteEnabled(data.data.query_rewrite_enabled !== false);
        setRerankEnabled(data.data.rerank_enabled !== false);
        setExactFloor(String(data.data.exact_floor ?? 8));
        setCandidateMultiplier(String(data.data.candidate_multiplier ?? 3));
        setHistoryTurns(String(data.data.history_turns ?? 10));
        const iso = String(data.data.history_isolation || 'balanced');
        setHistoryIsolation(
          iso === 'strict' || iso === 'off' || iso === 'balanced' ? iso : 'balanced'
        );
        setEnableGuideSummarize(data.data.enable_guide_summarize !== false);
        setEnableScenarioLocked(data.data.enable_scenario_locked !== false);
      }
    } catch {
      /* ignore */
    }
  }, []);

  const totalPages = Math.max(1, Math.ceil(total / pageSize) || 1);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const params = new URLSearchParams({
        limit: String(pageSize),
        offset: String((page - 1) * pageSize),
      });
      if (q.trim()) params.set('q', q.trim());
      const res = await fetch(apiPath(`/api/rag/documents?${params}`));
      const data = await res.json();
      if (data.success) {
        setItems(data.data.items || []);
        setTotal(data.data.total || 0);
      } else {
        setMessage({ type: 'error', text: data.message || '加载失败' });
      }
    } catch {
      setMessage({ type: 'error', text: '加载知识库失败' });
    } finally {
      setLoading(false);
    }
  }, [q, page, pageSize]);

  useEffect(() => {
    void load();
  }, [load]);

  useEffect(() => {
    void loadSettings();
  }, [loadSettings]);

  useEffect(() => {
    if (page > totalPages) setPage(totalPages);
  }, [page, totalPages]);

  const saveEmbeddingSettings = async (alsoTest: boolean) => {
    setEmbSaving(true);
    setMessage(null);
    try {
      const topKNum = Number(topK);
      const exactFloorNum = Number(exactFloor);
      const candidateMultNum = Number(candidateMultiplier);
      const historyTurnsNum = Number(historyTurns);
      const dimTrim = embDimensions.trim();
      const dimNum = dimTrim === '' ? null : Number(dimTrim);
      const res = await fetch(apiPath('/api/rag/settings'), {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          embedding_api_key: embKey,
          embedding_base_url: embBase,
          embedding_model: embModel,
          embedding_dimensions:
            dimNum != null && Number.isFinite(dimNum) && dimNum > 0
              ? Math.floor(dimNum)
              : null,
          top_k: Number.isFinite(topKNum) ? topKNum : 6,
          query_rewrite_enabled: queryRewriteEnabled,
          rerank_enabled: rerankEnabled,
          exact_floor: Number.isFinite(exactFloorNum) ? exactFloorNum : 8,
          candidate_multiplier: Number.isFinite(candidateMultNum) ? candidateMultNum : 3,
          history_turns: Number.isFinite(historyTurnsNum) ? historyTurnsNum : 10,
          history_isolation: historyIsolation,
          enable_guide_summarize: enableGuideSummarize,
          enable_scenario_locked: enableScenarioLocked,
          test: alsoTest,
        }),
      });
      const data = await res.json();
      if (data.success) {
        setMessage({ type: 'success', text: data.message || '已保存' });
        if (data.data?.embedding_api_key) setEmbKey(String(data.data.embedding_api_key));
      } else {
        setMessage({ type: 'error', text: data.message || '保存失败' });
      }
    } catch {
      setMessage({ type: 'error', text: '保存向量配置失败' });
    } finally {
      setEmbSaving(false);
    }
  };

  const openCreate = () => {
    setEditing(null);
    setTitle('');
    setContent('');
    setEnabled(true);
    setFormOpen(true);
  };

  const openEdit = (doc: DocItem) => {
    setEditing(doc);
    setTitle(doc.title);
    setContent(doc.content);
    setEnabled(doc.is_enabled);
    setFormOpen(true);
  };

  const saveDoc = async (force = false) => {
    if (!title.trim() || !content.trim()) {
      setMessage({ type: 'error', text: '标题和内容不能为空' });
      return;
    }
    setSaving(true);
    setMessage(null);
    try {
      if (editing) {
        const res = await fetch(apiPath(`/api/rag/documents/${editing.id}`), {
          method: 'PUT',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            title: title.trim(),
            content: content.trim(),
            is_enabled: enabled,
            embed: true,
          }),
        });
        const data = await res.json();
        if (!data.success) {
          setMessage({ type: 'error', text: data.message || '保存失败' });
          return;
        }
        setMessage({ type: 'success', text: '已更新' });
      } else {
        const res = await fetch(apiPath('/api/rag/documents'), {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            title: title.trim(),
            content: content.trim(),
            is_enabled: enabled,
            embed: true,
            force,
          }),
        });
        const data = await res.json();
        if (!data.success) {
          if (res.status === 409 && data.code === 'API_ARCHIVE_OVERLAP' && data.data?.overlap) {
            setOverlapMatch(data.data.overlap as ApiOverlap);
            setOverlapContext('create');
            setOverlapOpen(true);
            return;
          }
          setMessage({ type: 'error', text: data.message || '创建失败' });
          return;
        }
        setMessage({ type: 'success', text: '已创建' });
      }
      setOverlapOpen(false);
      setFormOpen(false);
      await load();
    } catch {
      setMessage({ type: 'error', text: '保存失败' });
    } finally {
      setSaving(false);
    }
  };

  const confirmDeleteDoc = async () => {
    if (!deleteTarget) return;
    setDeleting(true);
    setMessage(null);
    try {
      const res = await fetch(apiPath(`/api/rag/documents/${deleteTarget.id}`), { method: 'DELETE' });
      const data = await res.json();
      if (data.success) {
        setMessage({ type: 'success', text: '已删除' });
        setDeleteTarget(null);
        await load();
      } else {
        setMessage({ type: 'error', text: data.message || '删除失败' });
      }
    } catch {
      setMessage({ type: 'error', text: '删除失败' });
    } finally {
      setDeleting(false);
    }
  };

  const openUrlImport = () => {
    setUrlOpen(true);
    setUrlMode('single');
    setUrlInput('');
    setUrlParsed('');
    setUrlTitle('');
    setUrlContent('');
    setBatchText('');
    setBatchRows([]);
    setBatchForce(false);
    setBatchProgress('');
    setBatchBanner(null);
    setMessage(null);
  };

  const previewBatch = () => {
    const { rows, skipped } = parseUrlImportTable(batchText);
    setBatchRows(
      rows.map((r) => ({
        ...r,
        status: 'pending' as const,
      }))
    );
    if (rows.length === 0) {
      const tip =
        skipped.length > 0
          ? `未解析到有效行（跳过 ${skipped.length} 行）。请确认每行含名称与 http(s) 链接。`
          : '请粘贴「名称 + 链接」表格内容';
      setBatchBanner(tip);
      setMessage({ type: 'error', text: tip });
      return;
    }
    const tip = `已识别 ${rows.length} 条${
      skipped.length ? `，跳过 ${skipped.length} 行（表头/无效/重复）` : ''
    }`;
    setBatchBanner(tip);
    setMessage({ type: 'success', text: tip });
  };

  const importBatch = async () => {
    let rows = batchRows.filter((r) => r.url);
    if (rows.length === 0) {
      const parsed = parseUrlImportTable(batchText);
      rows = parsed.rows.map((r) => ({ ...r, status: 'pending' as const }));
      if (rows.length === 0) {
        setMessage({ type: 'error', text: '请先粘贴并预览有效行' });
        return;
      }
    }
    if (rows.length > 100) {
      setMessage({ type: 'error', text: '单次最多 100 条，请分批导入' });
      return;
    }

    setUrlImporting(true);
    setMessage(null);
    setBatchBanner('正在逐条抓取导入…');
    const working: BatchRowState[] = rows.map((r) => ({
      ...r,
      status: 'pending',
      message: undefined,
    }));
    setBatchRows([...working]);

    let ok = 0;
    let failed = 0;
    let skipped = 0;

    for (let i = 0; i < working.length; i++) {
      working[i] = { ...working[i], status: 'running', message: '抓取中…' };
      setBatchRows([...working]);
      setBatchProgress(`${i + 1}/${working.length}`);
      setBatchBanner(`正在导入 ${i + 1}/${working.length}：${working[i].title || working[i].url}`);

      try {
        const res = await fetch(apiPath('/api/rag/documents'), {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            op: 'import_url',
            url: working[i].url,
            title: working[i].title || undefined,
            embed: true,
            force: batchForce,
          }),
        });
        const data = await res.json();
        if (res.status === 409 && data.code === 'API_ARCHIVE_OVERLAP') {
          skipped += 1;
          const name = data.data?.overlap?.name || 'API 档案';
          working[i] = {
            ...working[i],
            status: 'skipped',
            message: `与「${name}」重合，已跳过`,
          };
        } else if (!data.success) {
          failed += 1;
          working[i] = {
            ...working[i],
            status: 'failed',
            message: data.message || '导入失败',
          };
        } else {
          ok += 1;
          working[i] = {
            ...working[i],
            status: 'ok',
            message: data.message || '已写入',
          };
        }
      } catch {
        failed += 1;
        working[i] = {
          ...working[i],
          status: 'failed',
          message: '网络错误',
        };
      }
      setBatchRows([...working]);
    }

    setBatchProgress('');
    setUrlImporting(false);
    const summary = `批量导入结束：成功 ${ok}，跳过 ${skipped}，失败 ${failed}`;
    setBatchBanner(summary);
    setMessage({
      type: failed > 0 && ok === 0 ? 'error' : 'success',
      text: summary,
    });
    if (ok > 0) await load();
  };

  const parseUrl = async () => {
    if (!urlInput.trim()) {
      setMessage({ type: 'error', text: '请填写链接' });
      return;
    }
    setUrlFetching(true);
    setMessage(null);
    try {
      const res = await fetch(apiPath('/api/rag/fetch-url'), {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ url: urlInput.trim() }),
      });
      const data = await res.json();
      if (!data.success) {
        setMessage({ type: 'error', text: data.message || '解析失败' });
        return;
      }
      setUrlParsed(String(data.data.url || urlInput.trim()));
      setUrlTitle(String(data.data.title || ''));
      setUrlContent(String(data.data.content || ''));
      setMessage({ type: 'success', text: data.message || '已解析' });
    } catch {
      setMessage({ type: 'error', text: '解析链接失败' });
    } finally {
      setUrlFetching(false);
    }
  };

  const importUrl = async (force = false) => {
    if (!urlParsed && !urlInput.trim()) {
      setMessage({ type: 'error', text: '请先解析链接' });
      return;
    }
    if (!urlTitle.trim() || !urlContent.trim()) {
      setMessage({ type: 'error', text: '标题和正文不能为空，请先解析或手工填写' });
      return;
    }
    setUrlImporting(true);
    setMessage(null);
    try {
      const res = await fetch(apiPath('/api/rag/documents'), {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          op: 'import_url',
          url: urlParsed || urlInput.trim(),
          title: urlTitle.trim(),
          content: urlContent.trim(),
          embed: true,
          force,
        }),
      });
      const data = await res.json();
      if (!data.success) {
        if (res.status === 409 && data.code === 'API_ARCHIVE_OVERLAP' && data.data?.overlap) {
          setOverlapMatch(data.data.overlap as ApiOverlap);
          setOverlapContext('url');
          setOverlapOpen(true);
          return;
        }
        setMessage({ type: 'error', text: data.message || '导入失败' });
        return;
      }
      setMessage({ type: 'success', text: data.message || '导入完成' });
      setOverlapOpen(false);
      setUrlOpen(false);
      await load();
    } catch {
      setMessage({ type: 'error', text: '导入失败' });
    } finally {
      setUrlImporting(false);
    }
  };

  const sourceLabel = (t: DocItem['source_type']) => {
    if (t === 'api_config') return 'API档案';
    if (t === 'url') return '链接';
    return '手工';
  };

  const sourceRefLabel = (doc: DocItem) => {
    if (doc.source_type === 'url') {
      const m = doc.content.match(/^来源:\s*(\S+)/);
      if (m?.[1]) {
        try {
          const u = new URL(m[1]);
          return u.hostname + (u.pathname.length > 24 ? u.pathname.slice(0, 24) + '…' : u.pathname);
        } catch {
          return m[1].slice(0, 40);
        }
      }
      return doc.source_ref;
    }
    return doc.source_ref;
  };

  const openImport = async (preselectApiId?: string) => {
    setImportOpen(true);
    setMessage(null);
    try {
      const res = await fetch(apiPath('/api/rag/documents?api_candidates=1'));
      const data = await res.json();
      if (data.success) {
        const list = (data.data || []) as ApiCandidate[];
        setCandidates(list);
        if (preselectApiId && list.some((c) => c.api_id === preselectApiId)) {
          setSelectedApis(new Set([preselectApiId]));
        } else {
          setSelectedApis(new Set(list.filter((c) => !c.imported).map((c) => c.api_id)));
        }
      }
    } catch {
      setMessage({ type: 'error', text: '加载 API 列表失败' });
    }
  };

  const confirmOverlapForce = () => {
    if (overlapContext === 'url') {
      void importUrl(true);
    } else {
      void saveDoc(true);
    }
  };

  const openSyncInstead = () => {
    const apiId = overlapMatch?.api_id;
    setOverlapOpen(false);
    setFormOpen(false);
    setUrlOpen(false);
    void openImport(apiId);
  };

  const runImport = async (all = false) => {
    setImporting(true);
    setMessage(null);
    try {
      const res = await fetch(apiPath('/api/rag/documents'), {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          op: 'import_apis',
          api_ids: all ? undefined : [...selectedApis],
          embed: true,
        }),
      });
      const data = await res.json();
      if (data.success) {
        setMessage({ type: 'success', text: data.message || '导入完成' });
        setImportOpen(false);
        await load();
      } else {
        setMessage({ type: 'error', text: data.message || '导入失败' });
      }
    } catch {
      setMessage({ type: 'error', text: '导入失败' });
    } finally {
      setImporting(false);
    }
  };

  const reembedAll = async () => {
    setReembedding(true);
    setMessage(null);
    try {
      const res = await fetch(apiPath('/api/rag/documents'), {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ op: 'reembed', force: true }),
      });
      const data = await res.json();
      if (data.success) {
        setMessage({ type: 'success', text: data.message || '向量已刷新' });
        await load();
      } else {
        setMessage({ type: 'error', text: data.message || '刷新失败' });
      }
    } catch {
      setMessage({ type: 'error', text: '刷新向量失败' });
    } finally {
      setReembedding(false);
    }
  };

  const embSummary = embModel.trim()
    ? [
        embModel.trim(),
        embDimensions.trim() ? `${embDimensions.trim()} 维` : null,
        `Top-K ${topK || '6'}`,
        embKey.trim() ? '已配置 Key' : '未配 Key',
      ]
        .filter(Boolean)
        .join(' · ')
    : '未配置向量模型（仍可关键词检索）';

  return (
    <>
      <Collapsible open={embOpen} onOpenChange={setEmbOpen}>
        <Card className="gap-0 py-0 shadow-none hover:shadow-none">
          <CollapsibleTrigger asChild>
            <button
              type="button"
              className="flex w-full items-center gap-2 rounded-2xl px-5 py-2.5 text-left hover:bg-muted/40 transition-colors"
            >
              <div className="min-w-0 flex-1 flex items-baseline gap-2">
                <CardTitle className="text-sm font-medium shrink-0 leading-none">
                  向量与检索配置
                </CardTitle>
                <span className="text-xs text-muted-foreground truncate leading-none">
                  {embSummary}
                </span>
              </div>
              <ChevronDown
                className={cn(
                  'h-3.5 w-3.5 shrink-0 text-muted-foreground transition-transform',
                  embOpen && 'rotate-180'
                )}
              />
            </button>
          </CollapsibleTrigger>
          <CollapsibleContent>
            <CardContent className="space-y-3 border-t px-4 py-3">
              <p className="text-xs text-muted-foreground leading-relaxed">
                仅 OxAgent 使用。与会话模型分开；需 OpenAI 兼容 /v1/embeddings。阿里云百炼示例：
                <code className="mx-1 text-[11px]">
                  https://dashscope.aliyuncs.com/compatible-mode/v1
                </code>
                + <code className="text-[11px]">text-embedding-v4</code>。
              </p>
              <div className="grid gap-3 sm:grid-cols-2">
                <div className="space-y-2 sm:col-span-2">
                  <Label>向量 API Key</Label>
                  <div className="flex gap-2">
                    <Input
                      type={showEmbKey ? 'text' : 'password'}
                      value={embKey}
                      onChange={(e) => setEmbKey(e.target.value)}
                      placeholder="百炼 sk-… / OpenAI sk-…"
                      autoComplete="off"
                    />
                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      onClick={() => setShowEmbKey((v) => !v)}
                    >
                      {showEmbKey ? '隐藏' : '显示'}
                    </Button>
                  </div>
                  <p className="text-xs text-muted-foreground">
                    仅用于把知识正文转成向量；与 OxAgent 对话 API Key 分开配置。
                  </p>
                </div>
                <div className="space-y-2 sm:col-span-2">
                  <Label>向量 API 地址</Label>
                  <Input
                    value={embBase}
                    onChange={(e) => setEmbBase(e.target.value)}
                    placeholder="https://dashscope.aliyuncs.com/compatible-mode/v1"
                    className="font-mono text-sm"
                  />
                  <p className="text-xs text-muted-foreground">
                    OpenAI 兼容根路径（建议含 /v1），用于调用 /embeddings。
                  </p>
                </div>
                <div className="space-y-2">
                  <Label>向量模型</Label>
                  <Input
                    value={embModel}
                    onChange={(e) => setEmbModel(e.target.value)}
                    placeholder="text-embedding-v4"
                  />
                  <p className="text-xs text-muted-foreground">
                    决定语义相似度怎么计算；换模型后需「刷新向量」。
                  </p>
                </div>
                <div className="space-y-2">
                  <Label>向量维度（可选）</Label>
                  <Input
                    type="number"
                    value={embDimensions}
                    onChange={(e) => setEmbDimensions(e.target.value)}
                    placeholder="1024（留空用默认）"
                  />
                  <p className="text-xs text-muted-foreground">
                    向量长度。数值越大通常表达越细，但存储与检索更重；百炼 v3/v4
                    等支持自定义。修改后请「刷新向量」，否则新旧维度不一致会检索异常。
                  </p>
                </div>
                <div className="space-y-2">
                  <Label>检索条数 Top-K</Label>
                  <Input
                    type="number"
                    value={topK}
                    onChange={(e) => setTopK(e.target.value)}
                    placeholder="6"
                  />
                  <p className="text-xs text-muted-foreground">
                    最终送给回答的知识条数上限。偏大易串题，偏小易漏检；一般 4～8。
                  </p>
                </div>
                <div className="space-y-2">
                  <Label>精确保底条数</Label>
                  <Input
                    type="number"
                    value={exactFloor}
                    onChange={(e) => setExactFloor(e.target.value)}
                    placeholder="8"
                  />
                  <p className="text-xs text-muted-foreground">
                    路径/API ID 等锚点命中至少保留这么多，避免被语义重排挤掉。漏检多可调高；串题多可与 Top-K 一起调低。
                  </p>
                </div>
                <div className="space-y-2">
                  <Label>语义候选倍数</Label>
                  <Input
                    type="number"
                    value={candidateMultiplier}
                    onChange={(e) => setCandidateMultiplier(e.target.value)}
                    placeholder="3"
                  />
                  <p className="text-xs text-muted-foreground">
                    语义召回候选 ≈ Top-K × 倍数（上限 20），再重排截断。倍数大覆盖更广但更易噪声。
                  </p>
                </div>
                <div className="space-y-2">
                  <Label>多轮历史条数</Label>
                  <Input
                    type="number"
                    value={historyTurns}
                    onChange={(e) => setHistoryTurns(e.target.value)}
                    placeholder="10"
                  />
                  <p className="text-xs text-muted-foreground">
                    开启记忆模式时，最多带入最近 N 条对话。过大易串话题，过小追问会断。
                  </p>
                </div>
                <div className="space-y-2">
                  <Label>历史隔离</Label>
                  <select
                    className="flex h-9 w-full rounded-md border border-input bg-transparent px-3 text-sm"
                    value={historyIsolation}
                    onChange={(e) =>
                      setHistoryIsolation(e.target.value as 'strict' | 'balanced' | 'off')
                    }
                  >
                    <option value="balanced">均衡（默认：独立新问题不带历史）</option>
                    <option value="strict">严格（非短追问一律不带历史）</option>
                    <option value="off">关闭（始终带历史，易串题）</option>
                  </select>
                  <p className="text-xs text-muted-foreground">
                    控制「新问题是否丢弃上一题上下文」。串题多选严格；追问弱可选关闭。
                  </p>
                </div>
                <div className="space-y-2 sm:col-span-2">
                  <Label>检索增强</Label>
                  <div className="flex flex-col gap-2 text-sm">
                    <label className="flex items-start gap-2 cursor-pointer">
                      <Checkbox
                        className="mt-0.5"
                        checked={queryRewriteEnabled}
                        onCheckedChange={(v) => setQueryRewriteEnabled(v === true)}
                      />
                      <span className="font-normal">
                        查询改写
                        <span className="block text-xs text-muted-foreground mt-0.5">
                          检索前把口语收成检索句并尽量保留路径/API 锚点。口语问法多建议开；要「原句硬搜」可关。
                        </span>
                      </span>
                    </label>
                    <label className="flex items-start gap-2 cursor-pointer">
                      <Checkbox
                        className="mt-0.5"
                        checked={rerankEnabled}
                        onCheckedChange={(v) => setRerankEnabled(v === true)}
                      />
                      <span className="font-normal">
                        结果重排
                        <span className="block text-xs text-muted-foreground mt-0.5">
                          召回后再按相关性排序。一般建议开；若重排把正确条目挤掉可临时关闭排查。
                        </span>
                      </span>
                    </label>
                    <p className="text-xs text-muted-foreground pl-6">
                      改写/重排走对话模型，失败自动回退；会略增延迟。
                    </p>
                  </div>
                </div>
                <div className="space-y-2 sm:col-span-2">
                  <Label>回答模式开关</Label>
                  <div className="flex flex-col gap-2 text-sm">
                    <label className="flex items-start gap-2 cursor-pointer">
                      <Checkbox
                        className="mt-0.5"
                        checked={enableGuideSummarize}
                        onCheckedChange={(v) => setEnableGuideSummarize(v === true)}
                      />
                      <span className="font-normal">
                        手册提炼（guide_summarize）
                        <span className="block text-xs text-muted-foreground mt-0.5">
                          SDK/手册类问题用模型精简提炼。关则更多走通用模型综合。
                        </span>
                      </span>
                    </label>
                    <label className="flex items-start gap-2 cursor-pointer">
                      <Checkbox
                        className="mt-0.5"
                        checked={enableScenarioLocked}
                        onCheckedChange={(v) => setEnableScenarioLocked(v === true)}
                      />
                      <span className="font-normal">
                        方案附录（scenario_locked）
                        <span className="block text-xs text-muted-foreground mt-0.5">
                          对接/方案题：模型写叙事 + 锁定接口附录。关则此类问题改走模型综合。
                        </span>
                      </span>
                    </label>
                    <p className="text-xs text-muted-foreground pl-6">
                      「事实锁定」始终开启（参数/路径类不改写原文），不在此关闭。
                    </p>
                  </div>
                </div>
              </div>
              <div className="flex flex-wrap gap-2">
                <Button
                  size="sm"
                  disabled={embSaving}
                  onClick={() => void saveEmbeddingSettings(false)}
                >
                  {embSaving ? <Loader2 className="h-4 w-4 mr-1 animate-spin" /> : null}
                  保存配置
                </Button>
                <Button
                  size="sm"
                  variant="outline"
                  disabled={embSaving}
                  onClick={() => void saveEmbeddingSettings(true)}
                >
                  保存并测试
                </Button>
              </div>
            </CardContent>
          </CollapsibleContent>
        </Card>
      </Collapsible>

      <Card>
        <CardHeader>
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div className="flex items-center gap-2 min-w-0">
              <BookOpen className="h-5 w-5 text-primary shrink-0" />
              <div>
                <CardTitle>知识条目</CardTitle>
              </div>
            </div>
            <div className="flex flex-wrap gap-2">
              <Button size="sm" variant="outline" onClick={() => void openImport()}>
                <Download className="h-4 w-4 mr-1" />
                同步 API 档案
              </Button>
              <Button size="sm" variant="outline" onClick={openUrlImport}>
                <Link2 className="h-4 w-4 mr-1" />
                从链接导入
              </Button>
              <Button size="sm" variant="outline" disabled={reembedding} onClick={() => void reembedAll()}>
                <RefreshCw className={`h-4 w-4 mr-1 ${reembedding ? 'animate-spin' : ''}`} />
                刷新向量
              </Button>
              <Button size="sm" onClick={openCreate}>
                <Plus className="h-4 w-4 mr-1" />
                新建条目
              </Button>
            </div>
          </div>
        </CardHeader>
        <CardContent className="space-y-4">
          <div className="flex flex-col gap-2 sm:flex-row sm:flex-wrap sm:items-center">
            <Input
              value={q}
              onChange={(e) => setQ(e.target.value)}
              placeholder="搜索标题 / 内容 / API ID"
              className="sm:max-w-sm"
              onKeyDown={(e) => {
                if (e.key === 'Enter') {
                  if (page !== 1) setPage(1);
                  else void load();
                }
              }}
            />
            <Button
              size="sm"
              variant="secondary"
              disabled={loading}
              onClick={() => {
                if (page !== 1) setPage(1);
                else void load();
              }}
            >
              查询
            </Button>
            <div className="flex items-center gap-2 sm:ml-auto">
              <Label htmlFor="rag-page-size" className="text-xs text-muted-foreground whitespace-nowrap">
                每页
              </Label>
              <select
                id="rag-page-size"
                className="h-8 rounded-md border border-input bg-transparent px-2 text-sm"
                value={pageSize}
                onChange={(e) => {
                  setPageSize(Number(e.target.value));
                  setPage(1);
                }}
              >
                {PAGE_SIZE_OPTIONS.map((n) => (
                  <option key={n} value={n}>
                    {n} 条
                  </option>
                ))}
              </select>
            </div>
          </div>

          {message && (
            <p
              className={
                message.type === 'success' ? 'text-sm text-green-600' : 'text-sm text-destructive'
              }
            >
              {message.text}
            </p>
          )}

          {loading ? (
            <p className="text-sm text-muted-foreground py-8 text-center">加载中…</p>
          ) : items.length === 0 ? (
            <p className="text-sm text-muted-foreground py-8 text-center border border-dashed rounded-lg">
              暂无知识条目。可「新建条目」「从链接导入」或「同步 API 档案」。
            </p>
          ) : (
            <div className="overflow-x-auto rounded-md border">
              <Table className="min-w-[720px]">
                <TableHeader>
                  <TableRow>
                    <TableHead className="min-w-[180px]">标题</TableHead>
                    <TableHead className="w-[88px]">来源</TableHead>
                    <TableHead className="min-w-[120px]">标识</TableHead>
                    <TableHead className="w-[72px]">状态</TableHead>
                    <TableHead className="w-[56px]">向量</TableHead>
                    <TableHead className="min-w-[200px]">摘要</TableHead>
                    <TableHead className="sticky right-0 z-10 w-[100px] bg-card shadow-[-6px_0_10px_-6px_rgba(0,0,0,0.12)]">
                      操作
                    </TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {items.map((doc) => (
                    <TableRow key={doc.id} className={!doc.is_enabled ? 'opacity-60' : undefined}>
                      <TableCell className="font-medium max-w-[240px]">
                        <span className="line-clamp-2" title={doc.title}>
                          {doc.title}
                        </span>
                      </TableCell>
                      <TableCell>
                        <Badge variant="outline" className="font-normal">
                          {sourceLabel(doc.source_type)}
                        </Badge>
                      </TableCell>
                      <TableCell className="max-w-[160px]">
                        {sourceRefLabel(doc) ? (
                          <span
                            className="block truncate font-mono text-[11px] text-muted-foreground"
                            title={sourceRefLabel(doc) || undefined}
                          >
                            {sourceRefLabel(doc)}
                          </span>
                        ) : (
                          <span className="text-muted-foreground">—</span>
                        )}
                      </TableCell>
                      <TableCell>
                        {doc.is_enabled ? (
                          <span className="text-xs text-muted-foreground">启用</span>
                        ) : (
                          <Badge variant="destructive" className="font-normal">
                            禁用
                          </Badge>
                        )}
                      </TableCell>
                      <TableCell>
                        {doc.has_embedding ? (
                          <BadgeCheck
                            className="w-5 h-5 text-green-600"
                            aria-label="已向量化"
                          />
                        ) : (
                          <span className="text-muted-foreground text-sm" aria-label="无向量">
                            否
                          </span>
                        )}
                      </TableCell>
                      <TableCell className="max-w-[260px]">
                        <span
                          className="block truncate text-xs text-muted-foreground"
                          title={doc.content.slice(0, 300)}
                        >
                          {doc.content.replace(/\s+/g, ' ').slice(0, 80)}
                          {doc.content.length > 80 ? '…' : ''}
                        </span>
                      </TableCell>
                      <TableCell className="sticky right-0 z-10 bg-card shadow-[-6px_0_10px_-6px_rgba(0,0,0,0.12)]">
                        <div className="flex flex-nowrap items-center gap-1">
                          <Button
                            size="sm"
                            variant="ghost"
                            className="h-8 px-2"
                            onClick={() => openEdit(doc)}
                          >
                            <Pencil className="h-3.5 w-3.5" />
                          </Button>
                          <Button
                            size="sm"
                            variant="ghost"
                            className="h-8 px-2 text-destructive hover:text-destructive"
                            onClick={() => setDeleteTarget(doc)}
                          >
                            <Trash2 className="h-3.5 w-3.5" />
                          </Button>
                        </div>
                      </TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </div>
          )}

          {total > 0 && (
            <div className="flex flex-wrap items-center justify-between gap-2 text-sm pt-1">
              <span className="text-muted-foreground">
                共 {total} 条，每页 {pageSize} 条
              </span>
              <div className="flex items-center gap-2">
                <Button
                  size="sm"
                  variant="outline"
                  disabled={page <= 1 || loading}
                  onClick={() => setPage((p) => Math.max(1, p - 1))}
                >
                  <ChevronLeft className="mr-1 h-4 w-4" />
                  上一页
                </Button>
                <span className="px-1 text-muted-foreground tabular-nums">
                  第 {page} / {totalPages} 页
                </span>
                <Button
                  size="sm"
                  variant="outline"
                  disabled={page >= totalPages || loading}
                  onClick={() => setPage((p) => Math.min(totalPages, p + 1))}
                >
                  下一页
                  <ChevronRight className="ml-1 h-4 w-4" />
                </Button>
              </div>
            </div>
          )}
        </CardContent>
      </Card>

      <Dialog open={formOpen} onOpenChange={setFormOpen}>
        <DialogContent className="sm:max-w-3xl md:max-w-4xl max-h-[90vh] overflow-y-auto">
          <DialogHeader>
            <DialogTitle>{editing ? '编辑知识条目' : '新建知识条目'}</DialogTitle>
            <DialogDescription>
              {editing?.source_type === 'api_config'
                ? '该条目来自 API 档案，可改写正文；再次「同步 API 档案」同 api_id 会覆盖内容。'
                : editing?.source_type === 'url'
                  ? '该条目来自在线链接；再次「从链接导入」同一 URL 会替换全部片段。'
                  : '手工维护的知识将参与 OxAgent 检索。若内容与 API 档案重合，会提示改走同步，避免重复。'}
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-3 py-1">
            <div className="space-y-2">
              <Label>标题</Label>
              <Input value={title} onChange={(e) => setTitle(e.target.value)} />
            </div>
            <div className="space-y-2">
              <Label>正文</Label>
              <Textarea
                value={content}
                onChange={(e) => setContent(e.target.value)}
                rows={20}
                className="min-h-[420px] font-mono text-sm"
              />
            </div>
            <div className="flex items-center gap-2">
              <Checkbox
                id="rag-doc-enabled"
                checked={enabled}
                onCheckedChange={(v) => setEnabled(v === true)}
              />
              <Label htmlFor="rag-doc-enabled" className="font-normal cursor-pointer">
                启用（参与检索）
              </Label>
            </div>
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setFormOpen(false)} disabled={saving}>
              取消
            </Button>
            <Button onClick={() => void saveDoc()} disabled={saving}>
              {saving ? <Loader2 className="h-4 w-4 mr-1 animate-spin" /> : null}
              保存
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <Dialog open={importOpen} onOpenChange={setImportOpen}>
        <DialogContent className="sm:max-w-lg max-h-[90vh] overflow-y-auto">
          <DialogHeader>
            <DialogTitle>同步 API 档案到知识库</DialogTitle>
            <DialogDescription>
              从开发者平台 Archives Open API（ark_）拉取已发布档案并投影为知识条目（每个
              api_id 一条）。再次同步按 content_hash 幂等覆盖；全量同步会清理远端已下架条目。需配置向量模型才会生成向量。
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-2 max-h-[50vh] overflow-y-auto pr-1">
            {candidates.length === 0 ? (
              <p className="text-sm text-muted-foreground">暂无可用 API 档案</p>
            ) : (
              candidates.map((c) => (
                <label
                  key={c.api_id}
                  className="flex items-start gap-2 rounded border p-2 text-sm cursor-pointer hover:bg-muted/40"
                >
                  <Checkbox
                    checked={selectedApis.has(c.api_id)}
                    onCheckedChange={(v) => {
                      setSelectedApis((prev) => {
                        const next = new Set(prev);
                        if (v === true) next.add(c.api_id);
                        else next.delete(c.api_id);
                        return next;
                      });
                    }}
                  />
                  <span className="min-w-0">
                    <span className="font-medium">{c.name}</span>
                    <span className="ml-2 font-mono text-[10px] text-muted-foreground">
                      {c.api_id}
                    </span>
                    {c.imported && (
                      <Badge variant="secondary" className="ml-2 text-[10px]">
                        已导入
                      </Badge>
                    )}
                    <div className="text-xs text-muted-foreground truncate">{c.path}</div>
                  </span>
                </label>
              ))
            )}
          </div>
          <DialogFooter className="flex-col sm:flex-row gap-2">
            <Button
              variant="outline"
              disabled={importing}
              onClick={() => void runImport(true)}
            >
              同步全部
            </Button>
            <Button
              disabled={importing || selectedApis.size === 0}
              onClick={() => void runImport(false)}
            >
              {importing ? <Loader2 className="h-4 w-4 mr-1 animate-spin" /> : null}
              同步所选（{selectedApis.size}）
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <Dialog open={urlOpen} onOpenChange={setUrlOpen}>
        <DialogContent className="sm:max-w-3xl md:max-w-4xl max-h-[90vh] overflow-y-auto">
          <DialogHeader>
            <DialogTitle>从链接导入</DialogTitle>
            <DialogDescription>
              抓取公开网页正文并写入知识库。拉卡拉开放平台文档会走官网内容接口解析。一篇链接一条知识。批量模式适合从表格粘贴「文档名称 + 链接」。
            </DialogDescription>
          </DialogHeader>

          <div className="flex gap-2 border-b pb-2">
            <Button
              type="button"
              size="sm"
              variant={urlMode === 'single' ? 'default' : 'outline'}
              disabled={urlImporting}
              onClick={() => setUrlMode('single')}
            >
              单条
            </Button>
            <Button
              type="button"
              size="sm"
              variant={urlMode === 'batch' ? 'default' : 'outline'}
              disabled={urlImporting}
              onClick={() => setUrlMode('batch')}
            >
              批量
            </Button>
          </div>

          {urlMode === 'single' ? (
            <div className="space-y-3 py-1">
              <div className="space-y-2">
                <Label>页面链接</Label>
                <div className="flex gap-2">
                  <Input
                    value={urlInput}
                    onChange={(e) => setUrlInput(e.target.value)}
                    placeholder="https://..."
                    className="font-mono text-sm"
                  />
                  <Button
                    type="button"
                    variant="secondary"
                    disabled={urlFetching}
                    onClick={() => void parseUrl()}
                  >
                    {urlFetching ? <Loader2 className="h-4 w-4 animate-spin" /> : '解析'}
                  </Button>
                </div>
              </div>
              {urlParsed && (
                <p className="text-xs text-muted-foreground break-all">
                  最终地址：{urlParsed}
                  {urlContent.trim()
                    ? ` · 约 ${urlContent.trim().length} 字 · 保存为 1 条`
                    : ''}
                </p>
              )}
              <div className="space-y-2">
                <Label>标题</Label>
                <Input value={urlTitle} onChange={(e) => setUrlTitle(e.target.value)} />
              </div>
              <div className="space-y-2">
                <Label>正文（可编辑后再入库）</Label>
                <Textarea
                  value={urlContent}
                  onChange={(e) => setUrlContent(e.target.value)}
                  rows={18}
                  className="min-h-[360px] font-mono text-sm"
                  placeholder="点击「解析」后自动填充"
                />
              </div>
            </div>
          ) : (
            <div className="space-y-3 py-1">
              <div className="space-y-2">
                <Label>粘贴表格（每行：名称 + 链接）</Label>
                <Textarea
                  value={batchText}
                  onChange={(e) => setBatchText(e.target.value)}
                  rows={10}
                  className="min-h-[200px] font-mono text-sm"
                  placeholder={
                    '聚合收银台-订单创建\thttps://o.lakala.com/open/document/1200\n退款查询,https://o.lakala.com/open/document/1201'
                  }
                  disabled={urlImporting}
                />
                <p className="text-xs text-muted-foreground">
                  支持从 Excel / 飞书表格复制：制表符、逗号或「名称 + 空格 + 链接」均可。拉卡拉旧版
                  <code className="mx-1">#/home/document/detail?id=</code>
                  链接会按文档 id 去重，不会误收成同一域名。单次最多 100 条。
                </p>
              </div>
              <div className="flex flex-wrap items-center gap-3">
                <Button
                  type="button"
                  variant="secondary"
                  size="sm"
                  disabled={urlImporting || !batchText.trim()}
                  onClick={previewBatch}
                >
                  预览解析
                </Button>
                <label className="flex items-center gap-2 text-sm cursor-pointer">
                  <Checkbox
                    checked={batchForce}
                    onCheckedChange={(v) => setBatchForce(v === true)}
                    disabled={urlImporting}
                  />
                  <span className="font-normal">与 API 档案重合时仍强制导入</span>
                </label>
                {batchProgress ? (
                  <span className="text-xs text-muted-foreground tabular-nums">
                    进度 {batchProgress}
                  </span>
                ) : null}
              </div>
              {batchBanner ? (
                <p className="text-sm rounded-md border border-border bg-muted/40 px-3 py-2 text-foreground">
                  {batchBanner}
                </p>
              ) : null}
              {batchRows.length > 0 ? (
                <div className="max-h-[40vh] overflow-y-auto rounded border">
                  <Table>
                    <TableHeader>
                      <TableRow>
                        <TableHead className="w-12">#</TableHead>
                        <TableHead>名称</TableHead>
                        <TableHead>链接</TableHead>
                        <TableHead className="w-28">状态</TableHead>
                      </TableRow>
                    </TableHeader>
                    <TableBody>
                      {batchRows.map((r) => (
                        <TableRow key={`${r.line}-${r.url}`}>
                          <TableCell className="text-muted-foreground">{r.line}</TableCell>
                          <TableCell className="text-sm">
                            {r.title || <span className="text-muted-foreground">（抓取后补全）</span>}
                          </TableCell>
                          <TableCell className="font-mono text-xs break-all max-w-[280px]">
                            {r.url}
                          </TableCell>
                          <TableCell>
                            <Badge
                              variant={
                                r.status === 'ok'
                                  ? 'default'
                                  : r.status === 'failed'
                                    ? 'destructive'
                                    : 'secondary'
                              }
                              className="font-normal"
                            >
                              {r.status === 'pending'
                                ? '待导入'
                                : r.status === 'running'
                                  ? '进行中'
                                  : r.status === 'ok'
                                    ? '成功'
                                    : r.status === 'skipped'
                                      ? '跳过'
                                      : '失败'}
                            </Badge>
                            {r.message ? (
                              <p className="text-[11px] text-muted-foreground mt-1 leading-snug">
                                {r.message}
                              </p>
                            ) : null}
                          </TableCell>
                        </TableRow>
                      ))}
                    </TableBody>
                  </Table>
                </div>
              ) : null}
            </div>
          )}

          <DialogFooter>
            <Button variant="outline" onClick={() => setUrlOpen(false)} disabled={urlImporting}>
              取消
            </Button>
            {urlMode === 'single' ? (
              <Button onClick={() => void importUrl()} disabled={urlImporting || !urlContent.trim()}>
                {urlImporting ? <Loader2 className="h-4 w-4 mr-1 animate-spin" /> : null}
                写入知识库
              </Button>
            ) : (
              <Button
                onClick={() => void importBatch()}
                disabled={urlImporting || (!batchText.trim() && batchRows.length === 0)}
              >
                {urlImporting ? <Loader2 className="h-4 w-4 mr-1 animate-spin" /> : null}
                开始批量导入
                {batchRows.length > 0 ? `（${batchRows.length}）` : ''}
              </Button>
            )}
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <Dialog open={overlapOpen} onOpenChange={setOverlapOpen}>
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle>疑似与 API 档案重复</DialogTitle>
            <DialogDescription>
              {overlapMatch
                ? `检测到与「${overlapMatch.name}」（${overlapMatch.api_id}）高度重合。`
                : '检测到与现有 API 档案重合。'}
            </DialogDescription>
          </DialogHeader>
          {overlapMatch && (
            <div className="space-y-2 text-sm">
              {overlapMatch.path ? (
                <p className="font-mono text-xs text-muted-foreground break-all">{overlapMatch.path}</p>
              ) : null}
              <ul className="list-disc pl-5 space-y-1 text-muted-foreground">
                {overlapMatch.reasons.map((r) => (
                  <li key={r}>{r}</li>
                ))}
              </ul>
              <p>
                {overlapMatch.alreadyInRag
                  ? `知识库已有档案投影${
                      overlapMatch.ragDocumentId != null ? `（#${overlapMatch.ragDocumentId}）` : ''
                    }，建议编辑已有条目或重新同步，勿再手工新建。`
                  : '建议走「同步 API 档案」生成知识，避免两套内容漂移。'}
              </p>
            </div>
          )}
          <DialogFooter className="flex-col sm:flex-row gap-2">
            <Button variant="outline" onClick={() => setOverlapOpen(false)}>
              返回修改
            </Button>
            {!overlapMatch?.alreadyInRag ? (
              <Button variant="secondary" onClick={openSyncInstead}>
                去同步档案
              </Button>
            ) : null}
            <Button
              variant="destructive"
              disabled={saving || urlImporting}
              onClick={confirmOverlapForce}
            >
              {saving || urlImporting ? (
                <Loader2 className="h-4 w-4 mr-1 animate-spin" />
              ) : null}
              仍要新建
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <AlertDialog
        open={Boolean(deleteTarget)}
        onOpenChange={(open) => {
          if (!open && !deleting) setDeleteTarget(null);
        }}
      >
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>确认删除知识条目？</AlertDialogTitle>
            <AlertDialogDescription>
              {deleteTarget
                ? `将永久删除「${deleteTarget.title}」，此操作不可恢复。`
                : '将永久删除该条目，此操作不可恢复。'}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel disabled={deleting}>取消</AlertDialogCancel>
            <AlertDialogAction
              disabled={deleting}
              className="bg-destructive text-destructive-foreground hover:bg-destructive/90"
              onClick={(e) => {
                e.preventDefault();
                void confirmDeleteDoc();
              }}
            >
              {deleting ? <Loader2 className="h-4 w-4 mr-1 animate-spin" /> : null}
              确认删除
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </>
  );
}
