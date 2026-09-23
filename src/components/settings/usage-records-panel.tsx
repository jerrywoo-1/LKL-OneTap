'use client';

import { useState, useEffect, useMemo, useCallback } from 'react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Tabs, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { Badge } from '@/components/ui/badge';
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from '@/components/ui/card';
import { ActivityTypeBadge } from '@/components/activity-type-badge';
import { cn } from '@/lib/utils';
import {
  Tooltip,
  TooltipContent,
  TooltipProvider,
  TooltipTrigger,
} from '@/components/ui/tooltip';
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui/table';
import { Download, Search, Loader2, Calendar, ChevronLeft, ChevronRight } from 'lucide-react';
import {
  type ActivityLogPresented,
  type ActivityLogView,
  resolveActivityLogView,
  getKeywordPlaceholder,
  getActivityLogSummary,
  getSignToolVerifyMode,
  getMeaningfulClientIp,
  formatConsultationContentForDisplay,
} from '@/lib/activity-log-view';
import { apiPath } from '@/lib/app-base-path';

type ActivityLog = ActivityLogPresented;

interface ActivityLogsResponse {
  success: boolean;
  message?: string;
  data?: {
    list: ActivityLog[];
    total: number;
    page: number;
    pageSize: number;
    totalPages: number;
  };
}

function formatDate(dateStr: string) {
  const date = new Date(dateStr);
  return date.toLocaleString('zh-CN', {
    timeZone: 'Asia/Shanghai',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
  });
}

function getResultBadge(result: string | null) {
  if (!result) return <span className="text-xs text-muted-foreground">-</span>;
  if (result === 'success') {
    return (
      <Badge variant="outline" className="text-green-600 border-green-600">
        成功
      </Badge>
    );
  }
  return <Badge variant="destructive">失败</Badge>;
}

function TruncText({
  text,
  maxLength = 50,
  className = 'text-xs',
}: {
  text: string | null | undefined;
  maxLength?: number;
  className?: string;
}) {
  if (!text) return <span className="text-xs text-muted-foreground">-</span>;
  const truncated = text.length > maxLength;
  const display = truncated ? `${text.substring(0, maxLength)}...` : text;
  if (!truncated) {
    return <span className={cn(className, 'break-words')}>{display}</span>;
  }
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <span className={cn(className, 'block max-w-full truncate cursor-default')}>{display}</span>
      </TooltipTrigger>
      <TooltipContent className="max-w-[400px] whitespace-pre-wrap break-words">
        <p className="text-xs">{text}</p>
      </TooltipContent>
    </Tooltip>
  );
}

/** 表格内多行文本：line-clamp 防止撑破列宽 */
function TableClampText({
  text,
  lines = 2,
  className = 'text-xs',
}: {
  text: string | null | undefined;
  lines?: 1 | 2 | 3;
  className?: string;
}) {
  const display = text?.trim();
  if (!display) return <span className="text-xs text-muted-foreground">-</span>;
  const lineClamp =
    lines === 1 ? 'line-clamp-1' : lines === 3 ? 'line-clamp-3' : 'line-clamp-2';
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <div
          className={cn(
            className,
            lineClamp,
            'min-w-0 break-all overflow-hidden cursor-default'
          )}
        >
          {display}
        </div>
      </TooltipTrigger>
      {display.length > 24 ? (
        <TooltipContent className="max-w-[400px] whitespace-pre-wrap break-words">
          <p className="text-xs">{display}</p>
        </TooltipContent>
      ) : null}
    </Tooltip>
  );
}

function EnvCell({ log }: { log: ActivityLog }) {
  const meaningfulIp = getMeaningfulClientIp(log.user_ip);
  const hasTooltip = !!meaningfulIp || !!log.user_agent;

  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <div className="flex items-center gap-1 min-w-0 cursor-default">
          <span className="text-xs truncate">{log.client_env_summary || '-'}</span>
          {log.is_wechat ? (
            <Badge variant="secondary" className="text-[10px] px-1 py-0 shrink-0">
              微信
            </Badge>
          ) : null}
        </div>
      </TooltipTrigger>
      {hasTooltip ? (
        <TooltipContent className="max-w-[420px] space-y-2">
          {meaningfulIp ? (
            <div>
              <p className="text-xs text-muted-foreground mb-1">访问 IP</p>
              <p className="text-xs font-mono break-all">{meaningfulIp}</p>
            </div>
          ) : null}
          {log.user_agent ? (
            <div>
              <p className="text-xs text-muted-foreground mb-1">原始 User-Agent</p>
              <p className="text-xs break-all">{log.user_agent}</p>
            </div>
          ) : null}
        </TooltipContent>
      ) : null}
    </Tooltip>
  );
}

const USAGE_TABLE_CLASS = 'table-fixed w-full';

function ActivityLogsTable({ view, logs }: { view: ActivityLogView; logs: ActivityLog[] }) {
  if (view === 'api_debug') {
    return (
      <Table className={USAGE_TABLE_CLASS}>
        <TableHeader className="sticky top-0 bg-muted/50 backdrop-blur-sm z-10">
          <TableRow>
            <TableHead className="w-16">ID</TableHead>
            <TableHead className="w-36">操作时间</TableHead>
            <TableHead className="w-20">用户名</TableHead>
            <TableHead className="min-w-[140px]">API 名称</TableHead>
            <TableHead className="w-16">HTTP</TableHead>
            <TableHead className="w-16">耗时</TableHead>
            <TableHead className="w-16">结果</TableHead>
            <TableHead className="min-w-[160px]">错误信息</TableHead>
            <TableHead className="w-40">访问环境</TableHead>
          </TableRow>
        </TableHeader>
        <TableBody>
          {logs.map((log) => (
            <TableRow key={log.id}>
              <TableCell className="font-mono text-xs">{log.id}</TableCell>
              <TableCell className="text-xs whitespace-nowrap">{formatDate(log.created_at)}</TableCell>
              <TableCell className="text-xs">{log.user_name || '-'}</TableCell>
              <TableCell>
                <TruncText text={log.api_name} maxLength={24} />
              </TableCell>
              <TableCell className="text-xs">{log.response_status ?? '-'}</TableCell>
              <TableCell className="text-xs">
                {log.response_time != null ? `${log.response_time}ms` : '-'}
              </TableCell>
              <TableCell>{getResultBadge(log.debug_result)}</TableCell>
              <TableCell className="max-w-0 overflow-hidden whitespace-normal align-top">
                <TableClampText text={log.error_message} lines={2} />
              </TableCell>
              <TableCell className="max-w-[200px]">
                <EnvCell log={log} />
              </TableCell>
            </TableRow>
          ))}
        </TableBody>
      </Table>
    );
  }

  if (view === 'ai_consultation') {
    return (
      <Table className={USAGE_TABLE_CLASS}>
        <TableHeader className="sticky top-0 bg-muted/50 backdrop-blur-sm z-10">
          <TableRow>
            <TableHead className="w-16">ID</TableHead>
            <TableHead className="w-36">操作时间</TableHead>
            <TableHead className="w-20">用户名</TableHead>
            <TableHead className="w-28">Agent</TableHead>
            <TableHead className="min-w-[220px]">咨询内容</TableHead>
            <TableHead className="w-20">响应长度</TableHead>
            <TableHead className="w-16">结果</TableHead>
            <TableHead className="w-20">用户反馈</TableHead>
            <TableHead className="w-28">反馈内容</TableHead>
            <TableHead className="w-40">访问环境</TableHead>
          </TableRow>
        </TableHeader>
        <TableBody>
          {logs.map((log) => (
            <TableRow key={log.id}>
              <TableCell className="font-mono text-xs">{log.id}</TableCell>
              <TableCell className="text-xs whitespace-nowrap">{formatDate(log.created_at)}</TableCell>
              <TableCell className="text-xs">{log.user_name || '-'}</TableCell>
              <TableCell className="text-xs">{log.service_channel || '-'}</TableCell>
              <TableCell className="max-w-0 w-[32%] overflow-hidden whitespace-normal align-top">
                <TableClampText
                  text={formatConsultationContentForDisplay(log.chat_message)}
                  lines={2}
                />
              </TableCell>
              <TableCell className="text-xs">{log.chat_response_length ?? '-'}</TableCell>
              <TableCell>{getResultBadge(log.debug_result)}</TableCell>
              <TableCell className="text-xs">{log.user_feedback || '-'}</TableCell>
              <TableCell className="max-w-0 overflow-hidden whitespace-normal align-top">
                <TableClampText text={log.feedback_content} lines={2} />
              </TableCell>
              <TableCell className="max-w-[200px]">
                <EnvCell log={log} />
              </TableCell>
            </TableRow>
          ))}
        </TableBody>
      </Table>
    );
  }

  if (view === 'sign_tool') {
    return (
      <Table className={USAGE_TABLE_CLASS}>
        <TableHeader className="sticky top-0 bg-muted/50 backdrop-blur-sm z-10">
          <TableRow>
            <TableHead className="w-16">ID</TableHead>
            <TableHead className="w-36">操作时间</TableHead>
            <TableHead className="w-20">用户名</TableHead>
            <TableHead className="w-32">工具</TableHead>
            <TableHead className="w-24">操作</TableHead>
            <TableHead className="w-24">验签模式</TableHead>
            <TableHead className="w-16">结果</TableHead>
            <TableHead className="min-w-[180px]">摘要</TableHead>
            <TableHead className="w-40">访问环境</TableHead>
          </TableRow>
        </TableHeader>
        <TableBody>
          {logs.map((log) => (
            <TableRow key={log.id}>
              <TableCell className="font-mono text-xs">{log.id}</TableCell>
              <TableCell className="text-xs whitespace-nowrap">{formatDate(log.created_at)}</TableCell>
              <TableCell className="text-xs">{log.user_name || '-'}</TableCell>
              <TableCell className="text-xs">{log.api_name || '-'}</TableCell>
              <TableCell className="text-xs">{log.service_channel || '-'}</TableCell>
              <TableCell className="text-xs">{getSignToolVerifyMode(log) || '-'}</TableCell>
              <TableCell>{getResultBadge(log.debug_result)}</TableCell>
              <TableCell className="max-w-0 w-[28%] overflow-hidden whitespace-normal align-top">
                <TableClampText text={log.chat_message} lines={2} />
              </TableCell>
              <TableCell className="max-w-[200px]">
                <EnvCell log={log} />
              </TableCell>
            </TableRow>
          ))}
        </TableBody>
      </Table>
    );
  }

  return (
    <Table className={USAGE_TABLE_CLASS}>
      <TableHeader className="sticky top-0 bg-muted/50 backdrop-blur-sm z-10">
        <TableRow>
          <TableHead className="w-16">ID</TableHead>
          <TableHead className="w-36">操作时间</TableHead>
          <TableHead className="w-28">操作类型</TableHead>
          <TableHead className="w-20">用户名</TableHead>
          <TableHead className="w-[36%]">摘要</TableHead>
          <TableHead className="w-16">结果</TableHead>
          <TableHead className="w-40">访问环境</TableHead>
        </TableRow>
      </TableHeader>
      <TableBody>
        {logs.map((log) => (
          <TableRow key={log.id}>
            <TableCell className="font-mono text-xs">{log.id}</TableCell>
            <TableCell className="text-xs whitespace-nowrap">{formatDate(log.created_at)}</TableCell>
            <TableCell>
              <ActivityTypeBadge activityType={log.activity_type} />
            </TableCell>
            <TableCell className="text-xs">{log.user_name || '-'}</TableCell>
            <TableCell className="max-w-0 overflow-hidden whitespace-normal align-top">
              <TableClampText text={getActivityLogSummary(log)} lines={2} />
            </TableCell>
            <TableCell>{getResultBadge(log.debug_result)}</TableCell>
            <TableCell className="max-w-[200px]">
              <EnvCell log={log} />
            </TableCell>
          </TableRow>
        ))}
      </TableBody>
    </Table>
  );
}

export function UsageRecordsPanel() {
  const [logs, setLogs] = useState<ActivityLog[]>([]);
  const [loading, setLoading] = useState(false);
  const [exporting, setExporting] = useState(false);
  const [page, setPage] = useState(1);
  const [totalPages, setTotalPages] = useState(1);
  const [total, setTotal] = useState(0);

  const defaultDateRange = useMemo(() => {
    const today = new Date();
    const thirtyDaysAgo = new Date(today);
    thirtyDaysAgo.setDate(thirtyDaysAgo.getDate() - 30);

    const formatDateToInput = (date: Date) => {
      const parts = new Intl.DateTimeFormat('en-CA', {
        timeZone: 'Asia/Shanghai',
        year: 'numeric',
        month: '2-digit',
        day: '2-digit',
      }).formatToParts(date);
      const year = parts.find((p) => p.type === 'year')?.value || '1970';
      const month = parts.find((p) => p.type === 'month')?.value || '01';
      const day = parts.find((p) => p.type === 'day')?.value || '01';
      return `${year}-${month}-${day}`;
    };

    return {
      from: formatDateToInput(thirtyDaysAgo),
      to: formatDateToInput(today),
    };
  }, []);

  const [actionType, setActionType] = useState<string>('all');
  const [dateFrom, setDateFrom] = useState<string>('');
  const [dateTo, setDateTo] = useState<string>('');
  const [keyword, setKeyword] = useState<string>('');
  const [fetchError, setFetchError] = useState<string | null>(null);

  const recordsView = resolveActivityLogView(actionType);
  const keywordPlaceholder = getKeywordPlaceholder(recordsView);

  const effectiveDateFrom = dateFrom || defaultDateRange.from;
  const effectiveDateTo = dateTo || defaultDateRange.to;

  const fetchLogs = useCallback(
    async (
      pageNum: number = 1,
      typeOverride?: string,
      filterOverride?: { keyword?: string; dateFrom?: string; dateTo?: string }
    ) => {
      const type = typeOverride ?? actionType;
      const from = filterOverride?.dateFrom ?? effectiveDateFrom;
      const to = filterOverride?.dateTo ?? effectiveDateTo;
      const kw = filterOverride?.keyword !== undefined ? filterOverride.keyword : keyword;
      setLoading(true);
      setFetchError(null);
      try {
        const params = new URLSearchParams({
          page: String(pageNum),
          pageSize: '20',
          date_from: from,
          date_to: to,
        });

        if (type !== 'all') {
          params.append('activity_type', type);
        }
        if (kw) {
          params.append('keyword', kw);
        }

        const response = await fetch(apiPath(`/api/activity-logs?${params.toString()}`), {
          credentials: 'include',
        });
        const result: ActivityLogsResponse = await response.json().catch(() => ({
          success: false,
          message: '响应解析失败',
        }));

        if (!response.ok || !result.success || !result.data) {
          throw new Error(result.message || `获取记录失败 (${response.status})`);
        }

        setLogs(result.data.list || []);
        setTotal(result.data.total);
        setPage(result.data.page);
        setTotalPages(result.data.totalPages);
      } catch (error) {
        const message = error instanceof Error ? error.message : '获取记录失败';
        setFetchError(message);
        console.error('获取使用记录失败:', error);
      } finally {
        setLoading(false);
      }
    },
    [actionType, effectiveDateFrom, effectiveDateTo, keyword]
  );

  const handleExport = async () => {
    setExporting(true);
    try {
      const params = new URLSearchParams({
        date_from: effectiveDateFrom,
        date_to: effectiveDateTo,
      });

      if (actionType !== 'all') {
        params.append('activity_type', actionType);
      }
      if (keyword) {
        params.append('keyword', keyword);
      }

      const response = await fetch(apiPath(`/api/activity-logs/export?${params.toString()}`), {
        credentials: 'include',
      });
      if (!response.ok) throw new Error('导出失败');

      const blob = await response.blob();
      const url = window.URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `使用记录_${new Date().toISOString().split('T')[0]}.csv`;
      document.body.appendChild(a);
      a.click();
      window.URL.revokeObjectURL(url);
      document.body.removeChild(a);
    } catch (error) {
      console.error('导出失败:', error);
      alert('导出失败，请重试');
    } finally {
      setExporting(false);
    }
  };

  const handleSearch = () => {
    void fetchLogs(1);
  };

  const handleTabChange = (value: string) => {
    setActionType(value);
    void fetchLogs(1, value);
  };

  const handleReset = () => {
    setActionType('all');
    setDateFrom('');
    setDateTo('');
    setKeyword('');
    void fetchLogs(1, 'all', {
      keyword: '',
      dateFrom: defaultDateRange.from,
      dateTo: defaultDateRange.to,
    });
  };

  useEffect(() => {
    setActionType('all');
    void fetchLogs(1, 'all');
    // 仅在挂载时拉取，避免 keyword 变更导致 fetchLogs 引用变化而重复请求
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  return (
    <TooltipProvider>
      <Card>
        <CardHeader>
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div className="flex items-center gap-2 min-w-0">
              <Calendar className="h-5 w-5 shrink-0 text-amber-600 dark:text-amber-400" />
              <div>
                <CardTitle>使用记录</CardTitle>
                <CardDescription className="mt-1">
                  按类型与日期查询调试、AI 咨询与开发工具操作；支持导出 CSV
                </CardDescription>
              </div>
            </div>
            <div className="shrink-0 text-sm text-muted-foreground">
              共 {total} 条记录
            </div>
          </div>
        </CardHeader>
        <CardContent className="space-y-4">
          <div className="flex flex-wrap items-end gap-2">
            <div className="space-y-1">
              <label className="text-xs text-muted-foreground">开始日期</label>
              <Input
                type="date"
                value={effectiveDateFrom}
                onChange={(e) => setDateFrom(e.target.value)}
                className="w-36"
              />
            </div>

            <div className="space-y-1">
              <label className="text-xs text-muted-foreground">结束日期</label>
              <Input
                type="date"
                value={effectiveDateTo}
                onChange={(e) => setDateTo(e.target.value)}
                className="w-36"
              />
            </div>

            <div className="space-y-1">
              <label className="text-xs text-muted-foreground">关键词</label>
              <Input
                placeholder={keywordPlaceholder}
                value={keyword}
                onChange={(e) => setKeyword(e.target.value)}
                className="w-52"
              />
            </div>

            <Button size="sm" onClick={handleSearch}>
              <Search className="mr-1 h-4 w-4" />
              查询
            </Button>

            <Button size="sm" variant="outline" onClick={handleReset}>
              重置
            </Button>

            <Button size="sm" variant="outline" onClick={handleExport} disabled={exporting}>
              {exporting ? (
                <Loader2 className="mr-1 h-4 w-4 animate-spin" />
              ) : (
                <Download className="mr-1 h-4 w-4" />
              )}
              导出CSV
            </Button>
          </div>

          <Tabs
            value={actionType}
            onValueChange={handleTabChange}
            className="gap-0"
          >
            <TabsList className="h-10 w-full justify-start gap-1 rounded-lg bg-muted/40 p-1">
              {(
                [
                  { value: 'all', label: '全部' },
                  { value: 'ai_consultation', label: 'AI 咨询' },
                  { value: 'api_debug', label: 'API 调试' },
                  { value: 'sign_tool', label: '开发工具' },
                ] as const
              ).map((tab) => (
                <TabsTrigger
                  key={tab.value}
                  value={tab.value}
                  className={cn(
                    'h-8 flex-none rounded-md px-4 text-sm data-[state=active]:bg-background data-[state=active]:shadow-sm'
                  )}
                >
                  {tab.label}
                </TabsTrigger>
              ))}
            </TabsList>
          </Tabs>

          {fetchError ? (
            <div className="rounded-lg border border-destructive/30 bg-destructive/10 px-4 py-3 text-sm text-destructive">
              {fetchError}
            </div>
          ) : null}

          <div className="flex min-h-[28rem] flex-col overflow-hidden rounded-md border">
            <div className="min-h-0 flex-1 overflow-auto">
              {loading ? (
                <div className="flex h-40 items-center justify-center">
                  <Loader2 className="h-6 w-6 animate-spin text-muted-foreground" />
                </div>
              ) : logs.length === 0 ? (
                <div className="flex h-40 items-center justify-center text-muted-foreground">
                  暂无记录
                </div>
              ) : (
                <ActivityLogsTable view={recordsView} logs={logs} />
              )}
            </div>
          </div>

          {totalPages > 1 ? (
            <div className="flex items-center justify-center gap-2">
              <Button
                size="sm"
                variant="outline"
                disabled={page <= 1 || loading}
                onClick={() => void fetchLogs(page - 1)}
              >
                <ChevronLeft className="mr-1 h-4 w-4" />
                上一页
              </Button>
              <span className="px-4 text-sm text-muted-foreground">
                第 {page} / {totalPages} 页
              </span>
              <Button
                size="sm"
                variant="outline"
                disabled={page >= totalPages || loading}
                onClick={() => void fetchLogs(page + 1)}
              >
                下一页
                <ChevronRight className="ml-1 h-4 w-4" />
              </Button>
            </div>
          ) : null}
        </CardContent>
      </Card>
    </TooltipProvider>
  );
}
