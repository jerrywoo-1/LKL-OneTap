import {
  isRagKnowledgeDomain,
  type RagKnowledgeDomain,
} from '@/lib/rag-knowledge-domains';
import type { RagProviderConfig } from '@/lib/rag/types';
import type { SkillDefinition } from '@/lib/skills/skill-definition';

export type SkillRagMode = 'off' | 'on_demand' | 'always';

export function normalizeSkillRagMode(raw: unknown): SkillRagMode {
  const s = String(raw ?? '')
    .trim()
    .toLowerCase();
  if (s === 'off' || s === 'never' || s === 'false' || s === '0') return 'off';
  if (s === 'always' || s === 'on' || s === 'true' || s === '1') return 'always';
  return 'on_demand';
}

export function parseSkillKnowledgeDomains(
  raw: unknown
): RagKnowledgeDomain[] | undefined {
  if (!Array.isArray(raw)) return undefined;
  const out = raw
    .map((d) => String(d).trim())
    .filter((d) => isRagKnowledgeDomain(d));
  return out.length ? out : undefined;
}

/** 是否为「仅唤起 Skill / 按指引协助」类泛化话术（不触发知识库检索） */
function isGenericSkillInvocation(message: string): boolean {
  const t = message.trim();
  if (!t) return true;
  if (/^按[「"']/.test(t) && /指引协助|的指引|协助我/.test(t)) return true;
  if (/^请按/.test(t) && /指引|skill|协助/i.test(t)) return true;
  if (/^使用?「/.test(t) && /skill|指引/.test(t)) return true;
  return false;
}

/**
 * 是否像「需要查知识库」的问题（文档 / 字段 / 对接 / SOP…）。
 * 不特指 api-doc；具体域由 Skill.knowledge_domains 收窄。
 */
export function messageNeedsPlatformRag(message: string): boolean {
  const t = message.trim();
  if (!t || isGenericSkillInvocation(t)) return false;

  return (
    /怎么用|如何使用|如何对接|怎么对接|如何调用|怎么调用|参数说明|什么意思|是什么|文档|手册|字段含义|接口说明|请求参数|响应字段|错误码|路径|url|地址|api[\s_-]?id|sdk|字段名|http|post|get|\/api\//i.test(
      t
    ) ||
    /哪个接口|什么接口|有哪些接口|调用方式|签名|验签|回调|示例代码|代码示例|请求体|响应体/.test(
      t
    ) ||
    /对账口径|结算规则|入网材料|运营流程|SOP|制度|怎么配/.test(t)
  );
}

export function shouldUseRagForGuidanceSkill(
  message: string,
  ragMode: SkillRagMode | undefined
): boolean {
  const mode = normalizeSkillRagMode(ragMode ?? 'on_demand');
  if (mode === 'off') return false;
  if (mode === 'always') return true;
  return messageNeedsPlatformRag(message);
}

export function resolveGuidanceRagMode(
  def: Pick<SkillDefinition, 'rag_mode'>
): SkillRagMode {
  return normalizeSkillRagMode(def.rag_mode ?? 'on_demand');
}

/**
 * 按 Skill 场景推断默认知识域（未显式配置时）。
 * 业务 Skill 优先 ops/recon，避免全局先搜 api-doc。
 */
export function defaultKnowledgeDomainsForSkill(def: {
  id?: string | null;
  category?: string | null;
  knowledge_domains?: RagKnowledgeDomain[] | null;
}): RagKnowledgeDomain[] | undefined {
  if (def.knowledge_domains?.length) return def.knowledge_domains;
  const id = String(def.id || '').toLowerCase();
  const cat = String(def.category || '');

  if (
    id === 'lakala-open-invoke' ||
    id === 'yeepay-yop-guide' ||
    id === 'link-reader'
  ) {
    return ['api-doc', 'onboarding'];
  }
  if (
    id === 'recon-download-center' ||
    id === 'lakala-settle' ||
    id === 'lakala-split' ||
    cat === '对账结算' ||
    cat === 'recon'
  ) {
    return ['recon', 'ops-sop'];
  }
  if (
    id === 'counter-checkout' ||
    id === 'lakala-scanpay' ||
    cat === '收单收银' ||
    cat === 'counter' ||
    cat === 'scanpay'
  ) {
    return ['ops-sop', 'onboarding'];
  }
  if (cat === '商户入网' || /due-diligence|license-ocr|onboarding/i.test(id)) {
    return ['ops-sop', 'onboarding'];
  }
  if (cat === '风控合规' || /risk|pre-review/i.test(id)) {
    return ['ops-sop'];
  }
  if (cat === '产物交付' || /spreadsheet|artifact/i.test(id)) {
    return undefined;
  }
  return undefined;
}

export function withSkillKnowledgeDomains(
  config: RagProviderConfig,
  def: Pick<SkillDefinition, 'knowledge_domains' | 'id' | 'category'>
): RagProviderConfig {
  const domains = defaultKnowledgeDomainsForSkill(def);
  if (!domains?.length) return config;
  return {
    ...config,
    knowledge_domains: domains,
  };
}

export function guidanceRagStepLabel(useRag: boolean): string {
  return useRag
    ? '指导类 Skill：注入指引 → 按需检索知识库'
    : '指导类 Skill：仅包内指引对话（未检索知识库）';
}
