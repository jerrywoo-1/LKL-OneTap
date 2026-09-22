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

/** 是否像 API / 文档 / 字段类问题，需要补充平台知识库 */
export function messageNeedsPlatformRag(message: string): boolean {
  const t = message.trim();
  if (!t || isGenericSkillInvocation(t)) return false;

  return (
    /怎么用|如何使用|如何对接|怎么对接|如何调用|怎么调用|参数说明|什么意思|是什么|文档|手册|字段含义|接口说明|请求参数|响应字段|错误码|路径|url|地址|api[\s_-]?id|sdk|字段名|http|post|get|\/api\//i.test(
      t
    ) ||
    /哪个接口|什么接口|有哪些接口|调用方式|签名|验签|回调|示例代码|代码示例|请求体|响应体/.test(
      t
    )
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

export function withSkillKnowledgeDomains(
  config: RagProviderConfig,
  def: Pick<SkillDefinition, 'knowledge_domains'>
): RagProviderConfig {
  if (!def.knowledge_domains?.length) return config;
  return {
    ...config,
    knowledge_domains: def.knowledge_domains,
  };
}

export function guidanceRagStepLabel(useRag: boolean): string {
  return useRag
    ? '指导类 Skill：注入指引 → 按需检索知识库'
    : '指导类 Skill：仅包内指引对话（未检索知识库）';
}
