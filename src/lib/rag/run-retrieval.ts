/**
 * OxAgent 检索管线（只检索、不生成）
 * 与 streamRagAnswer 共用，供管理侧 retrieve-debug / 对内 facade 调用。
 */
import { createEmbeddings } from '@/lib/rag/openai-compatible';
import {
  buildScenarioLockedAppendix,
  isGuideDocQuery,
  isScenarioOrIntegrationQuery,
  isSdkOrClientGuideQuery,
  pickGuideHitsForSummarize,
  tryComposeStructuredAnswer,
} from '@/lib/rag/compose-answer';
import { resolveRagQuery, needsFollowupResolution, type HistoryItem } from '@/lib/rag/resolve-followup';
import { rankDocumentsWithVirtualSections } from '@/lib/rag/retrieve';
import { detectProductHint } from '@/lib/rag/product-aliases';
import { rewriteRetrievalQuery } from '@/lib/rag/query-rewrite';
import { rerankHits } from '@/lib/rag/rerank';
import {
  ensureExactHitsRetained,
  exactRecallByAnchors,
  exactRecallByTitle,
  mergeExactAndSemanticHits,
  mergeExactHitLists,
  type QueryAnchors,
} from '@/lib/rag/retrieval-contract';
import { listEnabledDocumentsForRetrieve } from '@/lib/rag/store';
import {
  documentToChunkRecord,
  getEmbeddingEndpoint,
  type RagHit,
  type RagProviderConfig,
} from '@/lib/rag/types';

export type RagCitation = {
  apiId: string;
  title: string;
  score: number;
  documentId?: number;
  sourceType?: string;
};

export type RagAnswerModePrediction = {
  mode: 'empty' | 'locked_polish' | 'guide_summarize' | 'scenario_locked' | 'llm';
  label: string;
};

export type RagRetrievalProgress = {
  status?: { phase: string; toolName?: string };
  meta?: Record<string, unknown>;
};

export type RagRetrievalResult = {
  empty: boolean;
  emptyMessage?: string;
  turnHistory: HistoryItem[];
  answerQuery: string;
  retrievalQuery: string;
  queryRewritten: boolean;
  followupResolved: boolean;
  preferred: { apiId?: string; title?: string } | null;
  anchors: string[];
  steps: string[];
  exactHits: RagCitation[];
  semanticHits: RagCitation[];
  semanticMode: string;
  /** 向量调用失败时的简短原因（便于调试） */
  embeddingError?: string | null;
  /** 启用知识条数（检索池实际加载量） */
  knowledgePoolSize?: number;
  exactHitCount: number;
  semanticOnlyCount: number;
  reranked: boolean;
  hits: RagHit[];
  citations: RagCitation[];
  answerMode: RagAnswerModePrediction;
};

function historyForCurrentTurn(
  message: string,
  history: HistoryItem[],
  isolation: RagProviderConfig['history_isolation']
): HistoryItem[] {
  if (history.length === 0) return [];
  if (isolation === 'off') return history;
  if (
    isSdkOrClientGuideQuery(message) ||
    needsFollowupResolution(message) ||
    needsLooseFollowup(message)
  ) {
    return history;
  }
  if (isolation === 'strict') {
    return [];
  }
  // balanced：带明确产品/业务意图的独立问句不带历史
  if (detectProductHint(message) || isScenarioOrIntegrationQuery(message)) {
    return [];
  }
  const q = message.trim();
  if (q.length >= 8 && !/^(那|然后|还有|接着|另外|再问|它|这个|该)/.test(q)) {
    return [];
  }
  return history;
}

function needsLooseFollowup(query: string): boolean {
  const q = query.trim();
  if (q.length <= 20 && /参数|字段|响应|返回|错误码|路径|url|地址|说明|用途|含义|呢|吗/.test(q)) {
    return true;
  }
  return /它的|这个接口|该接口|这个字段|该字段|上面的|刚才的|同一个接口|前述/.test(q);
}

/** 产品意图明确时，压掉明显不相关的 SDK/手册噪声命中 */
export function filterHitsForProductIntent(query: string, hits: RagHit[]): RagHit[] {
  const hint = detectProductHint(query);
  if (!hint || hits.length === 0) return hits;
  if (isSdkOrClientGuideQuery(query) || isGuideDocQuery(query)) return hits;

  const matchesHint = (h: RagHit) => {
    const hay = `${h.title}\n${h.source_id}\n${h.content.slice(0, 1200)}`.toLowerCase();
    return hint.labels.some((label) => hay.includes(label.toLowerCase()));
  };

  const matched = hits.filter(matchesHint);
  if (matched.length > 0) return matched;

  const withoutSdkNoise = hits.filter((h) => {
    const hay = `${h.title}\n${h.source_id}`.toLowerCase();
    const looksSdk = /sdk|composer|php|java\s*sdk|python\s*sdk/.test(hay);
    return !(looksSdk && (h.sourceType === 'manual' || h.sourceType === 'url'));
  });
  return withoutSdkNoise.length > 0 ? withoutSdkNoise : hits;
}

function toCitation(h: RagHit): RagCitation {
  return {
    apiId: h.source_id,
    title: h.title,
    score: Number(h.score.toFixed(4)),
    documentId: h.documentId,
    sourceType: h.sourceType,
  };
}

function predictAnswerMode(
  message: string,
  answerQuery: string,
  hits: RagHit[],
  preferred: { apiId?: string; title?: string } | undefined,
  config: RagProviderConfig
): RagAnswerModePrediction {
  const composed = tryComposeStructuredAnswer(answerQuery, hits, preferred);
  if (composed) {
    return { mode: 'locked_polish', label: '事实锁定' };
  }
  const wantsGuideSummarize =
    isGuideDocQuery(message) || isGuideDocQuery(answerQuery);
  if (
    config.enable_guide_summarize !== false &&
    wantsGuideSummarize &&
    pickGuideHitsForSummarize(hits, 1).length > 0
  ) {
    return { mode: 'guide_summarize', label: '手册提炼' };
  }
  if (
    config.enable_scenario_locked !== false &&
    (isScenarioOrIntegrationQuery(message) ||
      isScenarioOrIntegrationQuery(answerQuery))
  ) {
    const appendix = buildScenarioLockedAppendix(hits, preferred);
    if (appendix) {
      return { mode: 'scenario_locked', label: '方案附录' };
    }
  }
  return { mode: 'llm', label: '模型综合' };
}

/**
 * 执行与对话侧一致的双通道检索（精确 + 语义 → 合并 → 重排 → 精确保底）。
 */
export async function runRagRetrieval(params: {
  message: string;
  history?: HistoryItem[];
  config: RagProviderConfig;
  onProgress?: (event: RagRetrievalProgress) => void;
}): Promise<RagRetrievalResult> {
  const { message, history = [], config, onProgress } = params;
  const emit = (event: RagRetrievalProgress) => onProgress?.(event);

  emit({ status: { phase: 'understanding' } });

  const turnHistory = historyForCurrentTurn(
    message,
    history,
    config.history_isolation
  );
  const resolved = resolveRagQuery(message, turnHistory);
  const preferred =
    resolved.resolved && (resolved.focus.apiId || resolved.focus.title)
      ? { apiId: resolved.focus.apiId, title: resolved.focus.title }
      : undefined;

  const docs = await listEnabledDocumentsForRetrieve({
    knowledgeDomains: config.knowledge_domains,
  });
  if (docs.length === 0) {
    return {
      empty: true,
      emptyMessage:
        '知识库为空或条目均未启用。请管理员在「系统设置 → AI Agent → 知识与检索」中新增条目，或同步 API 档案后再试。',
      turnHistory,
      answerQuery: resolved.answerQuery,
      retrievalQuery: resolved.retrievalQuery,
      queryRewritten: false,
      followupResolved: resolved.resolved,
      preferred: preferred || null,
      anchors: [],
      steps: [],
      exactHits: [],
      semanticHits: [],
      semanticMode: '',
      embeddingError: null,
      knowledgePoolSize: 0,
      exactHitCount: 0,
      semanticOnlyCount: 0,
      reranked: false,
      hits: [],
      citations: [],
      answerMode: { mode: 'empty', label: '空知识库' },
    };
  }

  const steps: string[] = [];
  const pushStep = (label: string, toolName?: string) => {
    steps.push(label);
    emit({
      status: { phase: 'tool', toolName: toolName || '知识库' },
    });
    emit({ meta: { steps: [...steps] } });
  };

  if (resolved.resolved) {
    pushStep('多轮指代消解', '多轮消解');
  }

  pushStep('查询改写', '查询改写');
  const rewritten = await rewriteRetrievalQuery({
    question: message,
    retrievalQuery: resolved.retrievalQuery,
    config,
  });
  const anchors: QueryAnchors = rewritten.anchors;
  const retrievalQuery = rewritten.query;
  if (rewritten.rewritten) {
    steps[steps.length - 1] = `查询改写（保锚点）→ ${retrievalQuery.slice(0, 120)}`;
  } else {
    steps[steps.length - 1] = `检索句确定（未改写）→ ${retrievalQuery.slice(0, 120)}`;
  }
  emit({
    meta: {
      steps: [...steps],
      retrievalQuery,
      queryRewritten: rewritten.rewritten,
      anchors: anchors.all.slice(0, 16),
    },
  });

  const chunks = docs.map(documentToChunkRecord);

  pushStep('精确召回', '精确召回');
  const exactLimit = Math.max(config.top_k, config.exact_floor || 8);
  const exactByAnchor = exactRecallByAnchors({
    documents: chunks,
    anchors,
    limit: exactLimit,
  });
  const exactByTitle = exactRecallByTitle({
    documents: chunks,
    query: retrievalQuery,
    limit: exactLimit,
  });
  const exactHits = mergeExactHitLists([exactByAnchor, exactByTitle], exactLimit);
  steps[steps.length - 1] =
    `精确召回 → ${exactHits.length} 条` +
    (exactByTitle.length > 0 ? `（含标题 ${exactByTitle.length}）` : '');
  emit({
    meta: {
      steps: [...steps],
      retrievalQuery,
      exactHitCount: exactHits.length,
      anchors: anchors.all.slice(0, 16),
      knowledgePoolSize: docs.length,
    },
  });

  pushStep('语义召回', '知识检索');
  let queryEmbedding: number[] | null = null;
  let semanticMode = '向量+关键词';
  let embeddingError: string | null = null;
  const emb = getEmbeddingEndpoint(config);
  if (emb.apiKey && emb.model) {
    try {
      const vectors = await createEmbeddings({
        baseUrl: emb.baseUrl,
        apiKey: emb.apiKey,
        model: emb.model,
        dimensions: emb.dimensions,
        inputs: [retrievalQuery.slice(0, 2000)],
      });
      queryEmbedding = vectors[0] ?? null;
      if (!queryEmbedding?.length) {
        embeddingError = 'Embedding 响应为空向量';
        semanticMode = '仅关键词（向量失败）';
        queryEmbedding = null;
      } else {
        const dimOk = chunks.some(
          (c) => c.embedding && c.embedding.length === queryEmbedding!.length
        );
        if (!dimOk) {
          embeddingError = `查询向量维度 ${queryEmbedding.length} 与库内不一致，请重新「刷新向量」`;
          semanticMode = '仅关键词（维度不匹配）';
          queryEmbedding = null;
        }
      }
    } catch (err) {
      embeddingError =
        err instanceof Error ? err.message.slice(0, 200) : String(err).slice(0, 200);
      console.warn('[rag] query embedding failed, keyword-only:', err);
      semanticMode = '仅关键词（向量失败）';
    }
  } else {
    semanticMode = '仅关键词（未配置向量）';
    embeddingError = !emb.model ? '未配置 embedding_model' : '未配置 embedding API Key';
  }

  const mult = Math.max(1, config.candidate_multiplier || 3);
  const candidateK = Math.min(20, Math.max(config.top_k * mult, config.top_k));
  const semanticHits = rankDocumentsWithVirtualSections({
    documents: chunks,
    query: retrievalQuery,
    queryEmbedding,
    topK: candidateK,
    preferred,
  });
  steps[steps.length - 1] = `语义召回（${semanticMode}）→ ${semanticHits.length} 条`;
  if (embeddingError) {
    steps.push(`向量诊断：${embeddingError}`);
  }
  steps.push(`检索池：已启用 ${docs.length} 条`);

  const merged = mergeExactAndSemanticHits({
    exactHits,
    semanticHits,
    topK: candidateK,
  });
  pushStep(
    `双通道合并 → 精确 ${merged.exactCount} + 语义补 ${merged.semanticOnlyCount}`,
    '结果合并'
  );

  pushStep(`结果重排（候选 ${merged.hits.length}）`, '结果重排');
  const { hits: rankedHits, reranked } = await rerankHits({
    query: retrievalQuery,
    hits: merged.hits,
    topK: Math.max(config.top_k, exactHits.length),
    config,
  });
  const retained = ensureExactHitsRetained({
    hits: rankedHits,
    exactHits,
    topK: Math.max(config.top_k, exactHits.length),
  });
  const exactKeys = new Set(
    exactHits.map((h) => String(h.documentId ?? h.source_id))
  );
  const filtered = filterHitsForProductIntent(resolved.answerQuery, retained);
  const hits = ensureExactHitsRetained({
    hits: filtered,
    exactHits: retained.filter((h) =>
      exactKeys.has(String(h.documentId ?? h.source_id))
    ),
    topK: Math.max(config.top_k, exactHits.length),
  });
  steps[steps.length - 1] = reranked
    ? `结果重排完成 → Top ${hits.length}（精确保底 ${exactHits.length}）`
    : `跳过/回退重排 → Top ${hits.length}（精确保底 ${exactHits.length}）`;

  const citations = hits.map(toCitation);
  emit({
    meta: {
      citations,
      followupResolved: resolved.resolved,
      focus: preferred || null,
      retrievalQuery,
      queryRewritten: rewritten.rewritten,
      reranked,
      steps: [...steps],
    },
  });

  const answerMode = predictAnswerMode(
    message,
    resolved.answerQuery,
    hits,
    preferred,
    config
  );
  steps.push(`回答模式：${answerMode.label}`);
  emit({
    meta: {
      answerMode: answerMode.mode,
      steps: [...steps],
      retrievalQuery,
      queryRewritten: rewritten.rewritten,
      reranked,
      followupResolved: resolved.resolved,
      citations,
    },
  });

  return {
    empty: false,
    turnHistory,
    answerQuery: resolved.answerQuery,
    retrievalQuery,
    queryRewritten: rewritten.rewritten,
    followupResolved: resolved.resolved,
    preferred: preferred || null,
    anchors: anchors.all.slice(0, 16),
    steps: [...steps],
    exactHits: exactHits.map(toCitation),
    semanticHits: semanticHits.map(toCitation),
    semanticMode,
    embeddingError,
    knowledgePoolSize: docs.length,
    exactHitCount: merged.exactCount,
    semanticOnlyCount: merged.semanticOnlyCount,
    reranked,
    hits,
    citations,
    answerMode,
  };
}
