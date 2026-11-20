'use client';

import { useCallback, useEffect, useState } from 'react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Badge } from '@/components/ui/badge';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Label } from '@/components/ui/label';
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui/table';
import {
  Dialog,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { Checkbox } from '@/components/ui/checkbox';
import { RagTracePanel } from '@/components/rag-trace-panel';
import type { RagTrace } from '@/lib/coze-stream-status';
import { ACTIVITY_TYPE_BADGE_BASE_CLASS } from '@/lib/activity-type-styles';
import { getAgentTagColorClass } from '@/lib/agent-tag-colors';
import { cn } from '@/lib/utils';
import { ClipboardCheck, Eye, Loader2, RefreshCw } from 'lucide-react';
import { apiPath } from '@/lib/app-base-path';

type TurnListItem = {
  id: number;
  question_preview: string;
  answer_preview: string;
  answer_mode: string | null;
  qc_status: 'pending' | 'reviewed';
  qc_score: number | null;
  created_at: string;
  ai_channel_code: string | null;
};

type TurnDetail = {
  turn: TurnListItem & {
    session_id: string;
    retrieval_query: string | null;
    trace: RagTrace | null;
    qc_labels: string[];
    qc_note: string | null;
    reviewed_by: string | null;
    reviewed_at: string | null;
  };
  question: string;
  answer: string;
  labelOptions: string[];
};

const SCORE_OPTIONS = [1, 2, 3, 4, 5];
const PAGE_SIZE_OPTIONS = [20, 50, 100] as const;

export function AgentQualityPanel() {
  const [status, setStatus] = useState<'all' | 'pending' | 'reviewed'>('all');
  const [q, setQ] = useState('');
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState<number>(20);
  const [loading, setLoading] = useState(true);
  const [items, setItems] = useState<TurnListItem[]>([]);
  const [total, setTotal] = useState(0);
  const [error, setError] = useState<string | null>(null);

  const [detailOpen, setDetailOpen] = useState(false);
  const [detailLoading, setDetailLoading] = useState(false);
  const [detail, setDetail] = useState<TurnDetail | null>(null);
  const [score, setScore] = useState<number | null>(null);
  const [labels, setLabels] = useState<string[]>([]);
  const [note, setNote] = useState('');
  const [saving, setSaving] = useState(false);
  const [delivery, setDelivery] = useState<{
    delivered: number;
    running: number;
    needsHuman: number;
    failed: number;
    blocked: number;
  } | null>(null);

  const loadList = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const params = new URLSearchParams({
        status,
        limit: String(pageSize),
        offset: String((page - 1) * pageSize),
      });
      if (q.trim()) params.set('q', q.trim());
      const res = await fetch(apiPath(`/api/ox-agent/quality?${params}`));
      const data = await res.json();
      if (!data.success) {
        setError(data.message || '加载失败');
        setItems([]);
        setTotal(0);
        return;
      }
      setItems(data.data.items || []);
      setTotal(data.data.total || 0);
      const runs = await fetch(apiPath('/api/ox-agent/runs'));
      const runsData = await runs.json();
      if (runsData.success) setDelivery(runsData.data.delivery);
    } catch {
      setError('加载质量列表失败');
    } finally {
      setLoading(false);
    }
  }, [status, q, page, pageSize]);

  useEffect(() => {
    void loadList();
  }, [loadList]);

  const totalPages = Math.max(1, Math.ceil(total / pageSize));

  const openDetail = async (id: number) => {
    setDetailOpen(true);
    setDetailLoading(true);
    setDetail(null);
    try {
      const res = await fetch(apiPath(`/api/ox-agent/quality/${id}`));
      const data = await res.json();
      if (!data.success) {
        setError(data.message || '加载详情失败');
        setDetailOpen(false);
        return;
      }
      const d = data.data as TurnDetail;
      setDetail(d);
      setScore(d.turn.qc_score);
      setLabels(d.turn.qc_labels || []);
      setNote(d.turn.qc_note || '');
    } catch {
      setError('加载详情失败');
      setDetailOpen(false);
    } finally {
      setDetailLoading(false);
    }
  };

  const saveReview = async () => {
    if (!detail) return;
    setSaving(true);
    try {
      const res = await fetch(apiPath(`/api/ox-agent/quality/${detail.turn.id}`), {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          qc_status: 'reviewed',
          qc_score: score,
          qc_labels: labels,
          qc_note: note.trim() || null,
        }),
      });
      const data = await res.json();
      if (!data.success) {
        setError(data.message || '保存失败');
        return;
      }
      setDetailOpen(false);
      await loadList();
    } catch {
      setError('保存质检失败');
    } finally {
      setSaving(false);
    }
  };

  const toggleLabel = (label: string) => {
    setLabels((prev) =>
      prev.includes(label) ? prev.filter((x) => x !== label) : [...prev, label]
    );
  };

  const runSearch = () => {
    if (page !== 1) setPage(1);
    else void loadList();
  };

  return (
    <>
      <Card>
        <CardHeader>
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div className="flex items-center gap-2 min-w-0">
              <ClipboardCheck className="h-5 w-5 text-primary shrink-0" />
              <div>
                <CardTitle>OxAgent 质量回合</CardTitle>
              </div>
            </div>
            <Button size="sm" variant="outline" onClick={() => void loadList()} disabled={loading}>
              <RefreshCw className={`h-4 w-4 mr-1 ${loading ? 'animate-spin' : ''}`} />
              刷新
            </Button>
          </div>
        </CardHeader>
        <CardContent className="space-y-4">
          {delivery ? (
            <p className="text-sm text-muted-foreground">
              任务交付：{delivery.delivered} 成功 · {delivery.running + delivery.blocked} 未完成 ·{' '}
              {delivery.needsHuman} 待确认 · {delivery.failed} 失败
            </p>
          ) : null}
          <div className="flex flex-col gap-2 sm:flex-row sm:flex-wrap sm:items-center">
            <select
              className="h-9 rounded-md border border-input bg-transparent px-2 text-sm"
              value={status}
              onChange={(e) => {
                setStatus(e.target.value as typeof status);
                setPage(1);
              }}
            >
              <option value="all">全部</option>
              <option value="pending">待质检</option>
              <option value="reviewed">已质检</option>
            </select>
            <Input
              value={q}
              onChange={(e) => setQ(e.target.value)}
              placeholder="搜索问句 / 回复 / 检索句"
              className="sm:max-w-sm"
              onKeyDown={(e) => {
                if (e.key === 'Enter') runSearch();
              }}
            />
            <Button size="sm" variant="secondary" disabled={loading} onClick={runSearch}>
              查询
            </Button>
            <div className="flex items-center gap-2 sm:ml-auto">
              <Label htmlFor="ox-qc-page-size" className="text-xs text-muted-foreground whitespace-nowrap">
                每页
              </Label>
              <select
                id="ox-qc-page-size"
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

          {error && <p className="text-sm text-destructive">{error}</p>}

          {loading ? (
            <p className="text-sm text-muted-foreground py-8 text-center">加载中…</p>
          ) : items.length === 0 ? (
            <p className="text-sm text-muted-foreground py-8 text-center border border-dashed rounded-lg">
              暂无回合。用户通过 OxAgent 对话并成功落库后会出现在此。
            </p>
          ) : (
            <>
              <div className="overflow-x-auto rounded-md border">
                <Table className="min-w-[880px]">
                  <TableHeader>
                    <TableRow>
                      <TableHead className="w-[72px]">状态</TableHead>
                      <TableHead className="min-w-[200px]">问题</TableHead>
                      <TableHead className="min-w-[180px]">回复摘要</TableHead>
                      <TableHead className="w-[100px]">回答模式</TableHead>
                      <TableHead className="w-[56px]">评分</TableHead>
                      <TableHead className="w-[140px]">时间</TableHead>
                      <TableHead className="sticky right-0 z-10 w-[88px] bg-card shadow-[-6px_0_10px_-6px_rgba(0,0,0,0.12)]">
                        操作
                      </TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {items.map((item) => (
                      <TableRow key={item.id}>
                        <TableCell>
                          <Badge
                            variant="outline"
                            className={cn(
                              ACTIVITY_TYPE_BADGE_BASE_CLASS,
                              'rounded-full border font-normal',
                              item.qc_status === 'pending'
                                ? getAgentTagColorClass('qc_pending', 'amber')
                                : getAgentTagColorClass('qc_reviewed', 'emerald')
                            )}
                          >
                            {item.qc_status === 'pending' ? '待质检' : '已质检'}
                          </Badge>
                        </TableCell>
                        <TableCell className="max-w-[260px]">
                          <span className="line-clamp-2 text-sm" title={item.question_preview}>
                            {item.question_preview || '—'}
                          </span>
                        </TableCell>
                        <TableCell className="max-w-[240px]">
                          <span
                            className="block truncate text-xs text-muted-foreground"
                            title={item.answer_preview}
                          >
                            {item.answer_preview || '—'}
                          </span>
                        </TableCell>
                        <TableCell>
                          {item.answer_mode ? (
                            <span className="font-mono text-[11px] text-muted-foreground">
                              {item.answer_mode}
                            </span>
                          ) : (
                            <span className="text-muted-foreground">—</span>
                          )}
                        </TableCell>
                        <TableCell>
                          {item.qc_score != null ? (
                            <span className="text-sm">{item.qc_score}</span>
                          ) : (
                            <span className="text-muted-foreground">—</span>
                          )}
                        </TableCell>
                        <TableCell className="text-xs text-muted-foreground whitespace-nowrap">
                          {item.created_at}
                        </TableCell>
                        <TableCell className="sticky right-0 z-10 bg-card shadow-[-6px_0_10px_-6px_rgba(0,0,0,0.12)]">
                          <Button
                            size="sm"
                            variant="ghost"
                            className="h-8 px-2"
                            onClick={() => void openDetail(item.id)}
                            title="质检"
                          >
                            <Eye className="h-3.5 w-3.5" />
                          </Button>
                        </TableCell>
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
              </div>

              <div className="flex flex-wrap items-center justify-between gap-2 text-sm text-muted-foreground">
                <span>
                  共 {total} 条 · 第 {page}/{totalPages} 页
                </span>
                <div className="flex gap-2">
                  <Button
                    size="sm"
                    variant="outline"
                    disabled={page <= 1 || loading}
                    onClick={() => setPage((p) => Math.max(1, p - 1))}
                  >
                    上一页
                  </Button>
                  <Button
                    size="sm"
                    variant="outline"
                    disabled={page >= totalPages || loading}
                    onClick={() => setPage((p) => Math.min(totalPages, p + 1))}
                  >
                    下一页
                  </Button>
                </div>
              </div>
            </>
          )}
        </CardContent>
      </Card>

      <Dialog open={detailOpen} onOpenChange={setDetailOpen}>
        <DialogContent className="w-[min(96vw,72rem)] max-w-[72rem] max-h-[92vh] overflow-y-auto sm:max-w-[72rem]">
          <DialogHeader>
            <DialogTitle>回合质检</DialogTitle>
          </DialogHeader>
          {detailLoading || !detail ? (
            <div className="flex justify-center py-10">
              <Loader2 className="h-5 w-5 animate-spin" />
            </div>
          ) : (
            <div className="space-y-4 text-sm">
              <div className="grid gap-4 lg:grid-cols-2">
                <div className="min-w-0">
                  <p className="text-xs text-muted-foreground mb-1">问题</p>
                  <div className="rounded-md border px-3 py-2 whitespace-pre-wrap max-h-[40vh] overflow-y-auto">
                    {detail.question}
                  </div>
                </div>
                <div className="min-w-0">
                  <p className="text-xs text-muted-foreground mb-1">回复</p>
                  <div className="rounded-md border px-3 py-2 whitespace-pre-wrap max-h-[40vh] overflow-y-auto">
                    {detail.answer}
                  </div>
                </div>
              </div>
              {detail.turn.trace && (
                <RagTracePanel trace={detail.turn.trace} defaultOpen />
              )}
              <div className="space-y-3 border-t pt-3">
                <div>
                  <Label className="text-xs">评分（1–5）</Label>
                  <div className="flex gap-2 mt-1.5">
                    {SCORE_OPTIONS.map((s) => (
                      <Button
                        key={s}
                        type="button"
                        size="sm"
                        variant={score === s ? 'default' : 'outline'}
                        onClick={() => setScore(s)}
                      >
                        {s}
                      </Button>
                    ))}
                  </div>
                </div>
                <div>
                  <Label className="text-xs">问题标签</Label>
                  <div className="flex flex-wrap gap-3 mt-1.5">
                    {(detail.labelOptions || []).map((label) => (
                      <label key={label} className="flex items-center gap-1.5 text-xs cursor-pointer">
                        <Checkbox
                          checked={labels.includes(label)}
                          onCheckedChange={() => toggleLabel(label)}
                        />
                        {label}
                      </label>
                    ))}
                  </div>
                </div>
                <div>
                  <Label className="text-xs">备注</Label>
                  <Input
                    className="mt-1.5"
                    value={note}
                    onChange={(e) => setNote(e.target.value)}
                    placeholder="可选：如何改进知识/策略"
                  />
                </div>
              </div>
            </div>
          )}
          <DialogFooter>
            <Button variant="outline" onClick={() => setDetailOpen(false)}>
              关闭
            </Button>
            <Button onClick={() => void saveReview()} disabled={saving || !detail}>
              {saving ? <Loader2 className="h-4 w-4 animate-spin mr-1" /> : null}
              保存质检
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  );
}
