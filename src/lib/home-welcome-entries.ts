/**
 * 开始页欢迎区：动态常见问题 + 实用工具入口配置
 */
import type { BusinessScenario } from '@/data/business-scenarios';
import { businessScenarios as defaultBusinessScenarios } from '@/data/business-scenarios';
import type { ApiDocument } from '@/types/api-docs';

export type HomeFaqSource = 'evergreen' | 'scenario' | 'api_doc';

export interface HomeFaqSuggestion {
  id: string;
  label: string;
  source: HomeFaqSource;
  /** 发给智能助手时附带的参考摘要（用户消息仍只展示 label） */
  aiHint?: string;
}

export type HomeUtilityAction =
  | { type: 'open_onboarding' }
  | { type: 'goto_scenario'; scenarioId: string }
  | { type: 'goto_api_category'; categoryId: string }
  | { type: 'goto_api'; apiId: string }
  | { type: 'goto_sign' };

export type HomeUtilityIcon =
  | 'clipboard'
  | 'store'
  | 'credit_card'
  | 'wrench'
  | 'target';

export interface HomeUtilityEntry {
  id: string;
  label: string;
  icon: HomeUtilityIcon;
  action: HomeUtilityAction;
}

/** 常青兜底池（运营无需维护卡片，仅作填充） */
const EVERGREEN_FAQ: string[] = [
  '如何快速接入支付接口？',
  '收银台订单创建流程是什么？',
  '如何处理支付回调通知？',
  '主扫和被扫有什么区别？',
  '如何申请退款？',
  '支付失败常见原因有哪些？',
  '如何配置商户密钥？',
  '测试环境和生产环境 URL 是什么？',
];

const FAQ_DISPLAY_COUNT = 8;
const EVERGREEN_SLOTS = 2;
const SCENARIO_SLOTS = 3;
const API_DOC_SLOTS = 2;
const RECENT_RESUME_SLOTS = 1;

/** 实用工具：动作型入口，与常见问题数据源分离 */
export const HOME_UTILITY_ENTRIES: HomeUtilityEntry[] = [
  {
    id: 'onboarding',
    label: '接入方案推荐',
    icon: 'clipboard',
    action: { type: 'open_onboarding' },
  },
  {
    id: 'online_mall',
    label: '互联网钱包支付流程',
    icon: 'target',
    action: { type: 'goto_scenario', scenarioId: 'online_mall' },
  },
  {
    id: 'counter_category',
    label: '聚合收银台接口',
    icon: 'credit_card',
    action: { type: 'goto_api_category', categoryId: 'counter' },
  },
  {
    id: 'sign_tool',
    label: '签名调试工具',
    icon: 'wrench',
    action: { type: 'goto_sign' },
  },
];

function seededShuffle<T>(items: T[], seed: number): T[] {
  const arr = [...items];
  let s = seed;
  for (let i = arr.length - 1; i > 0; i--) {
    s = (s * 1103515245 + 12345) & 0x7fffffff;
    const j = s % (i + 1);
    [arr[i], arr[j]] = [arr[j], arr[i]];
  }
  return arr;
}

function daySeed(): number {
  const d = new Date();
  return d.getFullYear() * 1000 + d.getMonth() * 32 + d.getDate();
}

function normalizeQuestionKey(label: string): string {
  return label.replace(/\s+/g, '').trim();
}

function collectScenarioFaqs(scenarios: BusinessScenario[]): Array<{ label: string; aiHint: string; scenarioId: string }> {
  const out: Array<{ label: string; aiHint: string; scenarioId: string }> = [];
  for (const scenario of scenarios) {
    for (const item of scenario.common_issues ?? []) {
      const label = item.question?.trim();
      if (!label) continue;
      out.push({
        label,
        aiHint: `业务场景「${scenario.name}」参考：${item.answer}`,
        scenarioId: scenario.id,
      });
    }
  }
  return out;
}

function buildApiDocFaqs(api: ApiDocument): HomeFaqSuggestion[] {
  const out: HomeFaqSuggestion[] = [];

  for (const err of api.errorCodes ?? []) {
    const msg = err.message?.trim();
    if (!msg) continue;
    const label =
      msg.length <= 36 ? `「${msg}」怎么处理？` : `${api.name} 返回错误时如何排查？`;
    out.push({
      id: `api_err_${api.id}_${err.code || msg}`,
      label,
      source: 'api_doc',
      aiHint: `接口 ${api.name}（${api.path}）错误码 ${err.code || '-'}：${msg}。建议：${err.solution || '请结合文档与调试结果排查。'}`,
    });
  }

  for (const note of api.notes ?? []) {
    const text = typeof note === 'string' ? note.trim() : '';
    if (!text || text.length > 120) continue;
    const label =
      text.endsWith('？') || text.endsWith('?')
        ? text
        : `关于 ${api.name}：${text.length > 40 ? `${text.slice(0, 40)}…` : text}`;
    out.push({
      id: `api_note_${api.id}_${text.slice(0, 24)}`,
      label,
      source: 'api_doc',
      aiHint: `接口 ${api.name} 注意事项：${text}`,
    });
  }

  if (out.length === 0) {
    out.push({
      id: `api_intro_${api.id}`,
      label: `${api.name} 的请求参数和示例怎么用？`,
      source: 'api_doc',
      aiHint: `请结合 ${api.name}（${api.method} ${api.path}）的文档说明请求参数与调试方式。`,
    });
  }

  return out;
}

/**
 * 根据场景数据、API 档案与最近调试记录拼装欢迎页常见问题（默认 8 条）
 */
export function buildHomeFaqSuggestions(
  apiDocuments: ApiDocument[],
  recentApiIds: string[] = [],
  scenarios: BusinessScenario[] = defaultBusinessScenarios
): HomeFaqSuggestion[] {
  const used = new Set<string>();
  const result: HomeFaqSuggestion[] = [];
  const seed = daySeed();

  const take = (item: HomeFaqSuggestion) => {
    const key = normalizeQuestionKey(item.label);
    if (!key || used.has(key)) return false;
    used.add(key);
    result.push(item);
    return true;
  };

  const recentApi =
    recentApiIds
      .map((id) => apiDocuments.find((d) => d.id === id || d.apiId === id))
      .find(Boolean) ?? null;

  // 1) 最近调试 API 续问
  if (recentApi && result.length < FAQ_DISPLAY_COUNT) {
    take({
      id: `recent_resume_${recentApi.id}`,
      label: `继续了解「${recentApi.name}」接口怎么调试？`,
      source: 'api_doc',
      aiHint: `用户最近在调试 ${recentApi.name}（${recentApi.method} ${recentApi.path}），请说明关键参数、示例与常见失败原因。`,
    });
  }

  // 2) 最近 API 档案衍生
  if (recentApi) {
    const apiFaqs = seededShuffle(buildApiDocFaqs(recentApi), seed + 7);
    for (const item of apiFaqs) {
      if (result.filter((r) => r.source === 'api_doc').length >= API_DOC_SLOTS + RECENT_RESUME_SLOTS) {
        break;
      }
      take(item);
    }
  }

  // 3) 业务场景 common_issues
  let scenarioPool = collectScenarioFaqs(scenarios);
  if (recentApi?.category) {
    const relatedScenarioIds = new Set(
      scenarios
        .filter((s) =>
          s.steps.some((step) => {
            const doc = apiDocuments.find((d) => d.id === step.api_id || d.apiId === step.api_id);
            return doc?.category === recentApi.category;
          })
        )
        .map((s) => s.id)
    );
    if (relatedScenarioIds.size > 0) {
      const related = scenarioPool.filter((q) => relatedScenarioIds.has(q.scenarioId));
      const rest = scenarioPool.filter((q) => !relatedScenarioIds.has(q.scenarioId));
      scenarioPool = [...seededShuffle(related, seed + 3), ...seededShuffle(rest, seed + 5)];
    } else {
      scenarioPool = seededShuffle(scenarioPool, seed + 3);
    }
  } else {
    scenarioPool = seededShuffle(scenarioPool, seed + 3);
  }

  for (const item of scenarioPool) {
    if (result.filter((r) => r.source === 'scenario').length >= SCENARIO_SLOTS) break;
    take({
      id: `scenario_${item.scenarioId}_${normalizeQuestionKey(item.label).slice(0, 16)}`,
      label: item.label,
      source: 'scenario',
      aiHint: item.aiHint,
    });
  }

  // 4) 常青兜底
  const evergreen = seededShuffle(EVERGREEN_FAQ, seed + 11);
  for (const label of evergreen) {
    if (result.filter((r) => r.source === 'evergreen').length >= EVERGREEN_SLOTS) break;
    take({
      id: `evergreen_${normalizeQuestionKey(label).slice(0, 20)}`,
      label,
      source: 'evergreen',
    });
  }

  // 5) 不足时用场景 / 常青 / 任意 API 填满
  if (result.length < FAQ_DISPLAY_COUNT) {
    for (const item of scenarioPool) {
      if (result.length >= FAQ_DISPLAY_COUNT) break;
      take({
        id: `scenario_fill_${item.scenarioId}_${normalizeQuestionKey(item.label).slice(0, 12)}`,
        label: item.label,
        source: 'scenario',
        aiHint: item.aiHint,
      });
    }
  }
  if (result.length < FAQ_DISPLAY_COUNT) {
    for (const label of EVERGREEN_FAQ) {
      if (result.length >= FAQ_DISPLAY_COUNT) break;
      take({
        id: `evergreen_fill_${normalizeQuestionKey(label).slice(0, 16)}`,
        label,
        source: 'evergreen',
      });
    }
  }
  if (result.length < FAQ_DISPLAY_COUNT && apiDocuments.length > 0) {
    const extras = seededShuffle(
      apiDocuments.filter((d) => d.publishStatus !== 'draft'),
      seed + 19
    );
    for (const api of extras) {
      if (result.length >= FAQ_DISPLAY_COUNT) break;
      for (const item of buildApiDocFaqs(api)) {
        if (result.length >= FAQ_DISPLAY_COUNT) break;
        take(item);
      }
    }
  }

  return result.slice(0, FAQ_DISPLAY_COUNT);
}
