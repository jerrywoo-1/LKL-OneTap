'use client';

import { useCallback, useEffect, useState } from 'react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Badge } from '@/components/ui/badge';
import {
  AlertTriangle,
  CheckCircle2,
  FileText,
  Loader2,
  RefreshCw,
  Search,
} from 'lucide-react';
import { apiPath } from '@/lib/app-base-path';

type HealthAlert = {
  level: 'error' | 'warn' | 'info';
  code: string;
  message: string;
};

type HealthData = {
  knowledge: {
    total: number;
    enabled: number;
    enabledWithoutEmbedding: number;
    urlSourceCount: number;
    latestUpdatedAt: string | null;
    samplesWithoutEmbedding: Array<{ id: number; title: string; source_type: string }>;
  };
  agent: {
    channel_code: string;
    channel_name: string;
    is_enabled: boolean;
    is_default: boolean;
    chatConfigured: boolean;
  } | null;
  embedding: {
    model: string | null;
    base_url: string | null;
    top_k: number;
    query_rewrite_enabled: boolean;
    rerank_enabled: boolean;
    configured: boolean;
  };
  alerts: HealthAlert[];
};

type DebugResult = {
  empty: boolean;
  emptyMessage?: string;
  retrievalQuery: string;
  queryRewritten: boolean;
  followupResolved: boolean;
  anchors: string[];
  steps: string[];
  exactHitCount: number;
  semanticOnlyCount: number;
  semanticMode: string;
  embeddingError?: string | null;
  knowledgePoolSize?: number;
  reranked: boolean;
  answerMode: { mode: string; label: string };
  citations: Array<{
    apiId: string;
    title: string;
    score: number;
    documentId?: number;
    sourceType?: string;
  }>;
  exactHits: Array<{ apiId: string; title: string; score: number }>;
  semanticHits: Array<{ apiId: string; title: string; score: number }>;
};

type PlannerHealth = {
  configured: boolean;
  model: string | null;
  baseUrl: string | null;
  liveOk: boolean | null;
  latencyMs: number | null;
  sample: string | null;
  error: string | null;
};

type Props = {
  onGoKnowledge?: () => void;
  onGoAgent?: () => void;
  onGoQuality?: () => void;
  onGoPipeline?: () => void;
};

export function AgentRagHealthPanel({
  onGoKnowledge,
  onGoAgent,
  onGoQuality,
  onGoPipeline,
}: Props) {
  const [loading, setLoading] = useState(true);
  const [health, setHealth] = useState<HealthData | null>(null);
  const [error, setError] = useState<string | null>(null);

  const [question, setQuestion] = useState('');
  const [debugging, setDebugging] = useState(false);
  const [debugError, setDebugError] = useState<string | null>(null);
  const [debugResult, setDebugResult] = useState<DebugResult | null>(null);

  const [planner, setPlanner] = useState<PlannerHealth | null>(null);
  const [plannerLoading, setPlannerLoading] = useState(false);
  const [plannerError, setPlannerError] = useState<string | null>(null);

  const loadPlanner = useCallback(async (live: boolean) => {
    setPlannerLoading(true);
    setPlannerError(null);
    try {
      const res = await fetch(
        `/api/ox-agent/planner-health${live ? '?probe=1' : ''}`
      );
      const json = (await res.json()) as {
        success?: boolean;
        data?: PlannerHealth;
        message?: string;
      };
      if (!res.ok || !json.success || !json.data) {
        throw new Error(json.message || '规划模型检查失败');
      }
      setPlanner(json.data);
    } catch (e) {
      setPlannerError(e instanceof Error ? e.message : '规划模型检查失败');
    } finally {
      setPlannerLoading(false);
    }
  }, []);

  const loadHealth = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await fetch(apiPath('/api/rag/health'));
      const data = await res.json();
      if (!data.success) {
        setError(data.message || '加载失败');
        setHealth(null);
        return;
      }
      setHealth(data.data as HealthData);
    } catch {
      setError('加载健康度失败');
      setHealth(null);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadHealth();
    void loadPlanner(false);
  }, [loadHealth, loadPlanner]);

  const runDebug = async () => {
    const q = question.trim();
    if (!q) {
      setDebugError('请输入问句');
      return;
    }
    setDebugging(true);
    setDebugError(null);
    setDebugResult(null);
    try {
      const res = await fetch(apiPath('/api/rag/retrieve-debug'), {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          question: q,
          channel_code: health?.agent?.channel_code || null,
        }),
      });
      const data = await res.json();
      if (!data.success) {
        setDebugError(data.message || '调试检索失败');
        return;
      }
      setDebugResult(data.data as DebugResult);
    } catch {
      setDebugError('调试检索请求失败');
    } finally {
      setDebugging(false);
    }
  };

  if (loading) {
    return (
      <div className="flex items-center gap-2 text-sm text-slate-500 py-8 justify-center">
        <Loader2 className="h-4 w-4 animate-spin" />
        加载健康度…
      </div>
    );
  }

  if (error || !health) {
    return (
      <Card>
        <CardContent className="pt-6 space-y-3">
          <p className="text-sm text-red-600">{error || '无数据'}</p>
          <Button size="sm" variant="outline" onClick={() => void loadHealth()}>
            <RefreshCw className="h-4 w-4 mr-1" />
            重试
          </Button>
        </CardContent>
      </Card>
    );
  }

  const { knowledge, agent, embedding, alerts } = health;

  return (
    <div className="space-y-6">
      <div className="flex items-center justify-end gap-3">
        <div className="flex flex-wrap gap-2 shrink-0">
          {onGoPipeline ? (
            <Button size="sm" variant="secondary" onClick={onGoPipeline}>
              <FileText className="h-4 w-4 mr-1" />
              检索原理说明
            </Button>
          ) : null}
          <Button size="sm" variant="outline" onClick={() => void loadHealth()}>
            <RefreshCw className="h-4 w-4 mr-1" />
            刷新
          </Button>
        </div>
      </div>

      {alerts.length > 0 && (
        <div className="space-y-2">
          {alerts.map((a) => (
            <div
              key={a.code}
              className={`flex items-start gap-2 rounded-lg border px-3 py-2 text-sm ${
                a.level === 'error'
                  ? 'border-red-200 bg-red-50 text-red-800 dark:border-red-900 dark:bg-red-950/40 dark:text-red-200'
                  : a.level === 'warn'
                    ? 'border-amber-200 bg-amber-50 text-amber-900 dark:border-amber-900 dark:bg-amber-950/40 dark:text-amber-100'
                    : 'border-slate-200 bg-slate-50 text-slate-700 dark:border-slate-700 dark:bg-slate-900'
              }`}
            >
              {a.level === 'error' || a.level === 'warn' ? (
                <AlertTriangle className="h-4 w-4 mt-0.5 shrink-0" />
              ) : (
                <CheckCircle2 className="h-4 w-4 mt-0.5 shrink-0" />
              )}
              <div className="flex-1">
                <p>{a.message}</p>
                {(a.code === 'EMPTY_KNOWLEDGE' || a.code === 'MISSING_EMBEDDING') &&
                  onGoKnowledge && (
                    <Button
                      variant="link"
                      className="h-auto p-0 mt-1 text-sm"
                      onClick={onGoKnowledge}
                    >
                      去知识与检索处理
                    </Button>
                  )}
                {(a.code === 'NO_RAG_AGENT' || a.code === 'INCOMPLETE_CHAT_CONFIG') &&
                  onGoAgent && (
                    <Button
                      variant="link"
                      className="h-auto p-0 mt-1 text-sm"
                      onClick={onGoAgent}
                    >
                      去 Agent 配置
                    </Button>
                  )}
                {a.code === 'INCOMPLETE_EMBEDDING' && onGoKnowledge && (
                  <Button
                    variant="link"
                    className="h-auto p-0 mt-1 text-sm"
                    onClick={onGoKnowledge}
                  >
                    去知识与检索配置向量
                  </Button>
                )}
                {a.code === 'PENDING_QC' && onGoQuality && (
                  <Button
                    variant="link"
                    className="h-auto p-0 mt-1 text-sm"
                    onClick={onGoQuality}
                  >
                    去质量管控
                  </Button>
                )}
              </div>
            </div>
          ))}
        </div>
      )}

      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        <StatCard label="知识总数" value={String(knowledge.total)} />
        <StatCard label="已启用" value={String(knowledge.enabled)} />
        <StatCard
          label="启用但未向量化"
          value={String(knowledge.enabledWithoutEmbedding)}
          warn={knowledge.enabledWithoutEmbedding > 0}
        />
        <StatCard label="链接来源" value={String(knowledge.urlSourceCount)} />
      </div>

      <div className="grid gap-4 md:grid-cols-2">
        <Card>
          <CardHeader className="pb-2">
            <CardTitle className="text-sm">OxAgent</CardTitle>
          </CardHeader>
          <CardContent className="text-sm space-y-1 text-slate-600 dark:text-slate-300">
            {agent ? (
              <>
                <p>
                  {agent.channel_name}{' '}
                  <code className="text-xs">{agent.channel_code}</code>
                </p>
                <p>
                  对话配置：
                  {agent.chatConfigured ? (
                    <Badge variant="secondary" className="ml-1">
                      完整
                    </Badge>
                  ) : (
                    <Badge variant="destructive" className="ml-1">
                      不完整
                    </Badge>
                  )}
                </p>
              </>
            ) : (
              <p className="text-amber-700 dark:text-amber-300">未找到已启用的 OxAgent</p>
            )}
          </CardContent>
        </Card>
        <Card>
          <CardHeader className="pb-2">
            <CardTitle className="text-sm">规划模型（Skill Agent）</CardTitle>
            <CardDescription>
              pipeline_* / 会话模型；供 Memory→规划→执行
            </CardDescription>
          </CardHeader>
          <CardContent className="text-sm space-y-2 text-slate-600 dark:text-slate-300">
            {plannerError ? (
              <p className="text-red-600">{plannerError}</p>
            ) : planner ? (
              <>
                <p>模型：{planner.model || '未配置'}</p>
                <p className="truncate" title={planner.baseUrl || undefined}>
                  地址：{planner.baseUrl || '—'}
                </p>
                <p>
                  配置：
                  {planner.configured ? (
                    <Badge variant="secondary" className="ml-1">
                      齐全
                    </Badge>
                  ) : (
                    <Badge variant="destructive" className="ml-1">
                      缺失
                    </Badge>
                  )}
                  {planner.liveOk === true ? (
                    <Badge variant="secondary" className="ml-1">
                      试调通过 {planner.latencyMs != null ? `${planner.latencyMs}ms` : ''}
                    </Badge>
                  ) : null}
                  {planner.liveOk === false ? (
                    <Badge variant="destructive" className="ml-1">
                      试调失败
                    </Badge>
                  ) : null}
                </p>
                {planner.error ? (
                  <p className="text-xs text-amber-700 dark:text-amber-300">
                    {planner.error}
                  </p>
                ) : null}
                {planner.sample ? (
                  <p className="text-xs font-mono truncate">{planner.sample}</p>
                ) : null}
              </>
            ) : (
              <p className="text-slate-500">加载中…</p>
            )}
            <div className="flex flex-wrap gap-2 pt-1">
              <Button
                size="sm"
                variant="outline"
                disabled={plannerLoading}
                onClick={() => void loadPlanner(false)}
              >
                {plannerLoading ? (
                  <Loader2 className="h-3.5 w-3.5 mr-1 animate-spin" />
                ) : (
                  <RefreshCw className="h-3.5 w-3.5 mr-1" />
                )}
                刷新配置
              </Button>
              <Button
                size="sm"
                variant="secondary"
                disabled={plannerLoading || !planner?.configured}
                onClick={() => void loadPlanner(true)}
              >
                试调 JSON
              </Button>
              {onGoAgent ? (
                <Button size="sm" variant="link" className="h-auto px-0" onClick={onGoAgent}>
                  去配置模型
                </Button>
              ) : null}
            </div>
          </CardContent>
        </Card>
        <Card>
          <CardHeader className="pb-2">
            <CardTitle className="text-sm">向量 / 检索</CardTitle>
          </CardHeader>
          <CardContent className="text-sm space-y-1 text-slate-600 dark:text-slate-300">
            <p>模型：{embedding.model || '未配置'}</p>
            <p>
              Top-K={embedding.top_k} · 改写
              {embedding.query_rewrite_enabled ? '开' : '关'} · 重排
              {embedding.rerank_enabled ? '开' : '关'}
            </p>
            <p>
              状态：
              {embedding.configured ? (
                <Badge variant="secondary" className="ml-1">
                  可用
                </Badge>
              ) : (
                <Badge variant="outline" className="ml-1">
                  未完整
                </Badge>
              )}
            </p>
            {knowledge.latestUpdatedAt && (
              <p className="text-xs text-slate-400">
                知识最近更新：{knowledge.latestUpdatedAt}
              </p>
            )}
          </CardContent>
        </Card>
      </div>

      {knowledge.samplesWithoutEmbedding.length > 0 && (
        <Card>
          <CardHeader className="pb-2">
            <CardTitle className="text-sm">未向量化抽样</CardTitle>
            <CardDescription>建议在「知识与检索」执行「刷新向量」</CardDescription>
          </CardHeader>
          <CardContent>
            <ul className="text-sm space-y-1 text-slate-600 dark:text-slate-300">
              {knowledge.samplesWithoutEmbedding.map((s) => (
                <li key={s.id}>
                  #{s.id} {s.title || '(无标题)'}{' '}
                  <span className="text-xs text-slate-400">{s.source_type}</span>
                </li>
              ))}
            </ul>
          </CardContent>
        </Card>
      )}

      <Card>
        <CardHeader>
          <CardTitle className="text-base flex items-center gap-2">
            <Search className="h-4 w-4" />
            调试检索
          </CardTitle>
          <CardDescription>
            走与对话相同的检索契约（锚点 / 精确 / 语义 / 重排），不调用回答模型。
          </CardDescription>
        </CardHeader>
        <CardContent className="space-y-4">
          <div className="flex flex-col gap-2 sm:flex-row">
            <Input
              value={question}
              onChange={(e) => setQuestion(e.target.value)}
              placeholder="例如：/api/v3/labs/relation/scs/refund 怎么用"
              onKeyDown={(e) => {
                if (e.key === 'Enter') void runDebug();
              }}
            />
            <Button onClick={() => void runDebug()} disabled={debugging}>
              {debugging ? (
                <Loader2 className="h-4 w-4 animate-spin mr-1" />
              ) : (
                <Search className="h-4 w-4 mr-1" />
              )}
              检索
            </Button>
          </div>
          {debugError && <p className="text-sm text-red-600">{debugError}</p>}
          {debugResult && (
            <div className="space-y-3 text-sm">
              {debugResult.empty ? (
                <p className="text-amber-700">{debugResult.emptyMessage}</p>
              ) : (
                <>
                  <div className="flex flex-wrap gap-2">
                    <Badge variant="secondary">
                      模式：{debugResult.answerMode.label}
                    </Badge>
                    <Badge variant="outline">
                      精确 {debugResult.exactHitCount} · 语义补{' '}
                      {debugResult.semanticOnlyCount}
                    </Badge>
                    <Badge variant="outline">
                      {debugResult.semanticMode || '语义'}
                    </Badge>
                    {typeof debugResult.knowledgePoolSize === 'number' ? (
                      <Badge variant="outline">
                        检索池 {debugResult.knowledgePoolSize}
                      </Badge>
                    ) : null}
                    {debugResult.reranked && <Badge variant="outline">已重排</Badge>}
                    {debugResult.queryRewritten && (
                      <Badge variant="outline">已改写</Badge>
                    )}
                  </div>
                  {debugResult.embeddingError ? (
                    <p className="rounded-md border border-amber-300/60 bg-amber-50 px-3 py-2 text-xs text-amber-900 dark:bg-amber-950/40 dark:text-amber-100">
                      向量诊断：{debugResult.embeddingError}
                      <span className="mt-1 block text-muted-foreground">
                        text-embedding-v4 需百炼兼容地址（如
                        dashscope…/compatible-mode/v1），勿沿用对话模型的 DeepSeek
                        等地址；换 Key/维度后请点「刷新向量」。
                      </span>
                    </p>
                  ) : null}
                  <p>
                    <span className="text-slate-500">检索句：</span>
                    {debugResult.retrievalQuery}
                  </p>
                  {debugResult.anchors.length > 0 && (
                    <p>
                      <span className="text-slate-500">锚点：</span>
                      {debugResult.anchors.join(' · ')}
                    </p>
                  )}
                  <div>
                    <p className="text-slate-500 mb-1">步骤</p>
                    <ol className="list-decimal list-inside space-y-0.5 text-slate-700 dark:text-slate-300">
                      {debugResult.steps.map((s, i) => (
                        <li key={`${i}-${s.slice(0, 24)}`}>{s}</li>
                      ))}
                    </ol>
                  </div>
                  <div>
                    <p className="text-slate-500 mb-1">最终命中</p>
                    <ul className="space-y-1">
                      {debugResult.citations.map((c, i) => (
                        <li key={`${c.documentId || c.apiId}-${i}`}>
                          {c.title}{' '}
                          <code className="text-xs">{c.apiId}</code>{' '}
                          <span className="text-xs text-slate-400">{c.score}</span>
                        </li>
                      ))}
                      {debugResult.citations.length === 0 && (
                        <li className="text-slate-400">无命中</li>
                      )}
                    </ul>
                  </div>
                </>
              )}
            </div>
          )}
        </CardContent>
      </Card>
    </div>
  );
}

function StatCard({
  label,
  value,
  warn,
}: {
  label: string;
  value: string;
  warn?: boolean;
}) {
  return (
    <Card className={warn ? 'border-amber-300 dark:border-amber-800' : undefined}>
      <CardContent className="pt-4 pb-3">
        <p className="text-xs text-slate-500">{label}</p>
        <p
          className={`text-2xl font-semibold mt-1 ${
            warn ? 'text-amber-700 dark:text-amber-300' : 'text-slate-900 dark:text-slate-100'
          }`}
        >
          {value}
        </p>
      </CardContent>
    </Card>
  );
}
