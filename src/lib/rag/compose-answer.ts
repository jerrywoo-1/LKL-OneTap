import type { RagHit } from '@/lib/rag/types';
import {
  formatSiblingHits,
  pickPrimaryHit,
} from '@/lib/rag/product-aliases';

function extractSection(content: string, heading: string): string | null {
  const sections = content.split(/\n(?=##\s+)/);
  for (const sec of sections) {
    const m = sec.match(/^##\s+(.+?)(?:\n|$)/);
    const label = m?.[1]?.trim() || '';
    if (label === heading || label.includes(heading)) {
      return sec.trim();
    }
  }
  const loose = content.match(
    new RegExp(`(?:^|\\n)(?:##\\s*)?${heading}[:：]?\\s*\\n([\\s\\S]*?)(?=\\n##\\s+|$)`, 'i')
  );
  return loose ? `${heading}\n${loose[1].trim()}` : null;
}

function stripHeading(section: string): string {
  return section.replace(/^##\s+.+?\n/, '').trim();
}

function pickField(content: string, label: string): string | null {
  const re = new RegExp(`^${label}[:：]\\s*(.+)$`, 'm');
  const m = content.match(re);
  return m?.[1]?.trim() || null;
}

/** 从知识正文/关键词还原可跳转的原文 URL（链接导入「来源:」或档案「官方文档:」） */
export function extractKnowledgeSourceUrl(
  content: string,
  keywords?: string
): string | null {
  const fromSource = content.match(/^来源:\s*(\S+)/m)?.[1]?.trim();
  if (fromSource && /^https?:\/\//i.test(fromSource)) return fromSource;
  const fromDoc = content.match(/^官方文档:\s*(\S+)/m)?.[1]?.trim();
  if (fromDoc && /^https?:\/\//i.test(fromDoc)) return fromDoc;
  const fromKw = keywords?.match(/https?:\/\/[^\s]+/)?.[0]?.trim();
  if (fromKw && /^https?:\/\//i.test(fromKw)) return fromKw.replace(/[)，。；,]+$/, '');
  return null;
}

function isInternalSourceId(id: string): boolean {
  return /^u:[a-f0-9]+/i.test(id) || (/^[a-f0-9]{32,}$/i.test(id) && !/[ _]/.test(id));
}

/**
 * 面向用户的引用：优先可点击原文链接；API 档案用 api_id；绝不暴露 u:hash。
 */
export function formatHitCitation(
  hit: Pick<RagHit, 'title' | 'content' | 'source_id' | 'sourceType'>,
  options?: { linkText?: string }
): { inlineParen: string; referenceLine: string; url: string | null; apiId: string | null } {
  const overview = extractSection(hit.content, '概览') || hit.content;
  const apiIdRaw = pickField(overview, 'API ID') || hit.source_id;
  const apiId =
    apiIdRaw && !isInternalSourceId(apiIdRaw) ? apiIdRaw.trim() : null;
  const official = pickField(overview, '官方文档');
  const url =
    extractKnowledgeSourceUrl(hit.content) ||
    (official && /^https?:\/\//i.test(official) ? official : null);
  const title = (hit.title || '原文').trim();
  const linkText = (options?.linkText || title).slice(0, 80);

  if (url) {
    const md = `[${linkText}](${url})`;
    return {
      inlineParen: `（${md}）`,
      referenceLine: `参考：${md}`,
      url,
      apiId,
    };
  }
  if (apiId) {
    return {
      inlineParen: `（\`${apiId}\`）`,
      referenceLine: `参考：\`${apiId}\``,
      url: null,
      apiId,
    };
  }
  return {
    inlineParen: '',
    referenceLine: `参考：${title}`,
    url: null,
    apiId: null,
  };
}

/** 文末引用脚注：单行「参考：A · B」，避免每条独占一行撑开正文 */
export function formatReferenceFooter(
  hits: Array<Pick<RagHit, 'title' | 'content' | 'source_id' | 'sourceType'>>
): string {
  const parts: string[] = [];
  const seen = new Set<string>();
  for (const hit of hits) {
    const body = formatHitCitation(hit)
      .referenceLine.replace(/^参考[：:]\s*/, '')
      .trim();
    if (!body || /^`?u:/i.test(body) || seen.has(body)) continue;
    seen.add(body);
    parts.push(body);
  }
  if (parts.length === 0) return '';
  return `参考：${parts.join(' · ')}`;
}

export type QueryIntent = {
  wantsParams: boolean;
  wantsResponse: boolean;
  wantsLogic: boolean;
  wantsUrl: boolean;
  wantsOverview: boolean;
  /** 用户要可复制的请求/调用样例，而非整表参数文档 */
  wantsSampleCode: boolean;
};

export function detectQueryIntent(query: string): QueryIntent {
  const wantsSampleCode =
    /示例代码|代码示例|请求示例|调用示例|样例代码|示例报文|demo\b|curl\b|帮忙写|写一段|给个示例|给一下示例|sample\s*code/i.test(
      query
    );
  const wantsParams = /参数|入参|字段|请求体|body|报文/.test(query);
  const wantsResponse = /响应|返回|出参|回包|错误码/.test(query);
  const wantsLogic = /逻辑|流程|怎么用|如何调用|步骤|使用说明|注意事项|怎么退/.test(query);
  const wantsUrl = /url|地址|环境|域名|测试环境|生产环境|网关/.test(query);
  // 「是什么原因/意思」是排障，不是「接口是什么」概览
  const wantsOverview =
    /(?:接口)?是什么(?!原因|意思|情况|问题)|用途|路径|接口说明|哪个接口|接口做什么|用来做什么|有什么用/.test(
      query
    );
  return {
    wantsParams,
    wantsResponse,
    wantsLogic,
    wantsUrl,
    wantsOverview,
    wantsSampleCode,
  };
}

/** 是否在要「示例代码 / 请求样例」类答案 */
export function isSampleCodeQuery(query: string): boolean {
  return detectQueryIntent(query).wantsSampleCode;
}

/** 报错/原因类咨询：应走模型综合，勿锁定整份参数表 */
export function isTroubleshootingQuery(query: string): boolean {
  const q = query.trim();
  return /报错|错误提示|错误信息|怎么回事|什么原因|是什么原因|为何|为啥|排查|怎么解决|如何解决|不匹配|失败原因|异常原因|提示[「「"'《]|返回了?.{0,8}错误/i.test(
    q
  );
}

export function isMetaOrChitchatQuery(query: string): boolean {
  const q = query.trim();
  return /你能做什么|你会什么|你是谁|介绍一下你|你的能力|你好|嗨|hello|hi\b|谢谢|感谢/i.test(
    q
  );
}

/**
 * SDK / 客户端库用法问题（如 PHP SDK 对接）。
 * 应走知识库原文，勿当业务「对接方案」硬绑交易接口附录。
 */
export function isSdkOrClientGuideQuery(query: string): boolean {
  const q = query.trim();
  if (
    /php\s*sdk|java\s*sdk|python\s*sdk|go(?:lang)?\s*sdk|node(?:\.?js)?\s*sdk|\.net\s*sdk|composer|maven\s*sdk/i.test(
      q
    )
  ) {
    return true;
  }
  if (/\bsdk\b/i.test(q) && /对接|接入|集成|安装|使用|怎么用|如何用|调用|示例|demo/i.test(q)) {
    return true;
  }
  return false;
}

export function isScenarioOrIntegrationQuery(query: string): boolean {
  const q = query.trim();
  if (isMetaOrChitchatQuery(q)) return false;
  if (isSdkOrClientGuideQuery(q)) return false;
  // 业务怎么做 / 申请 / 退款等：走方案叙事，勿因碰巧命中手册而进 SDK 提炼
  return /对接|接入|方案|场景|怎么接|如何接|集成|公众号|小程序|H5|订票|门票|saas|业务流程|如何申请|怎么申请|申请流程|退款|退货|退款流程|支付流程|下单流程|怎么支付|如何支付|怎么退/i.test(
    q
  );
}

/** 是否像「看手册/SDK」类问题（才允许 guide_summarize） */
export function isGuideDocQuery(query: string): boolean {
  if (isSdkOrClientGuideQuery(query)) return true;
  const q = query.trim();
  if (isScenarioOrIntegrationQuery(q)) return false;
  return /手册|文档|readme|安装|配置环境|composer|maven|gradle|npm\s+install|下载\s*sdk|获取\s*sdk/i.test(
    q
  );
}

function looksLikeSdkGuideHit(hit: RagHit): boolean {
  const hay = `${hit.title}\n${hit.source_id}\n${hit.content.slice(0, 800)}`;
  if (hit.sourceType === 'manual' || hit.sourceType === 'url') {
    return /sdk|php|composer|java|python|golang|nodejs|客户端|手册|指南|接入说明/i.test(hay);
  }
  return /php\s*sdk|官方\s*sdk|sdk\s*对接|sdk\s*使用/i.test(hay);
}

/** 是否为手册/SDK 类命中（宜由模型提炼，不宜整篇粘贴） */
export function isGuideStyleHit(hit: RagHit): boolean {
  if (hit.sourceType === 'manual' || hit.sourceType === 'url') return true;
  return looksLikeSdkGuideHit(hit);
}

export function pickSdkGuideHit(hits: RagHit[]): RagHit | null {
  if (hits.length === 0) return null;
  const ranked = [...hits].sort((a, b) => {
    const sa = looksLikeSdkGuideHit(a) ? 2 : a.sourceType !== 'api_config' ? 1 : 0;
    const sb = looksLikeSdkGuideHit(b) ? 2 : b.sourceType !== 'api_config' ? 1 : 0;
    if (sb !== sa) return sb - sa;
    return b.score - a.score;
  });
  const best = ranked[0];
  return looksLikeSdkGuideHit(best) || best.sourceType !== 'api_config' ? best : null;
}

/** 选出适合「模型提炼」的手册命中列表（优先 SDK/manual/url） */
export function pickGuideHitsForSummarize(hits: RagHit[], limit = 2): RagHit[] {
  const guides = hits.filter(isGuideStyleHit);
  const pool = guides.length > 0 ? guides : hits.filter((h) => h.sourceType !== 'api_config');
  return (pool.length > 0 ? pool : hits).slice(0, limit);
}

export type FactPackOptions = {
  includeParams?: boolean;
  /** 仅顶层必填参数（方案附录用） */
  requiredParamsOnly?: boolean;
  maxRequiredParams?: number;
  includeNotes?: boolean;
  includeResponse?: boolean;
  includeSiblings?: boolean;
  allHits?: RagHit[];
};

function extractTopLevelRequiredParams(reqSection: string, maxLines: number): string {
  const body = stripHeading(reqSection);
  const lines = body.split('\n').map((l) => l.trimEnd()).filter((l) => l.length > 0);
  // 顶层：无前导空白；子字段有缩进
  const topLevel = lines.filter((l) => /^-\s+`/.test(l));
  const required = topLevel.filter((l) => /\[必填\]/.test(l));
  return (required.length > 0 ? required : topLevel).slice(0, maxLines).join('\n');
}

function categoryKeyOf(hit: RagHit): string {
  const overview = extractSection(hit.content, '概览') || hit.content;
  const raw = pickField(overview, '分类') || '';
  const m = raw.match(/（\s*([a-z0-9_]+)\s*）/i) || raw.match(/\(([a-z0-9_]+)\)/i);
  if (m?.[1]) return m[1].toLowerCase();
  const hay = `${hit.title} ${hit.source_id} ${raw}`;
  if (/收银台|counter/i.test(hay)) return 'counter';
  if (/扫码|scanpay/i.test(hay)) return 'scanpay';
  if (/退货|refund/i.test(hay)) return 'refund';
  if (/分账|ledger/i.test(hay)) return 'ledger';
  return raw.toLowerCase();
}

export function composeFactPackFromHit(
  hit: RagHit,
  options: FactPackOptions = {}
): string | null {
  const {
    includeParams = true,
    requiredParamsOnly = false,
    maxRequiredParams = 12,
    includeNotes = true,
    includeResponse = false,
    includeSiblings = false,
    allHits = [],
  } = options;

  const overview = extractSection(hit.content, '概览') || hit.content;
  const name = pickField(overview, '名称') || hit.title;
  const method = pickField(overview, '方法');
  const path = pickField(overview, '路径');
  const description = pickField(overview, '简介');
  const category = pickField(overview, '分类');
  const citation = formatHitCitation(hit, { linkText: '原文' });

  if (!path && !extractSection(hit.content, '请求参数')) return null;

  const blocks: string[] = [];
  blocks.push(`### 「${name}」${citation.inlineParen}`);
  if (category) blocks.push(`\n分类：${category}`);
  if (description) blocks.push(`\n${description}`);
  if (path) blocks.push(`\n\n路径：\`${path}\`${method ? `（${method}）` : ''}`);

  if (includeParams) {
    const req = extractSection(hit.content, '请求参数');
    if (req) {
      const body = requiredParamsOnly
        ? extractTopLevelRequiredParams(req, maxRequiredParams)
        : stripHeading(req);
      if (body) {
        blocks.push(
          requiredParamsOnly
            ? `\n\n#### 关键必填参数（完整列表可再问「${name}的请求参数」）\n\n${body}`
            : `\n\n#### 请求参数\n\n${body}`
        );
      }
    }
  }
  if (includeResponse) {
    const res = extractSection(hit.content, '响应字段');
    if (res) blocks.push(`\n\n#### 响应字段\n\n${stripHeading(res)}`);
  }
  if (includeNotes) {
    const notes = extractSection(hit.content, '注意事项与使用说明');
    if (notes) blocks.push(`\n\n#### 使用说明\n\n${stripHeading(notes)}`);
  }
  if (includeSiblings && allHits.length > 0) {
    blocks.push(formatSiblingHits(hit, allHits));
  }
  blocks.push(`\n\n${citation.referenceLine}`);
  return blocks.join('');
}

/**
 * 方案题附录：精简主接口速览 + 同产品查询/通知，不甩全文参数与跨产品接口。
 */
export function buildScenarioLockedAppendix(
  hits: RagHit[],
  preferred?: { apiId?: string; title?: string }
): string | null {
  if (hits.length === 0) return null;
  const primary = pickPrimaryHit('订单创建 请求参数 使用说明', hits, preferred);
  const primaryCat = categoryKeyOf(primary);
  const primaryPack = composeFactPackFromHit(primary, {
    includeParams: true,
    requiredParamsOnly: true,
    maxRequiredParams: 10,
    includeNotes: true,
    includeResponse: false,
    includeSiblings: false,
  });
  if (!primaryPack) return null;

  const extras: string[] = [];
  const wantExtra =
    /订单查询|支付结果通知|订单通知|关单|order_query|order_notify|order_close|counterorderquery|counterordernotify/i;
  const rejectExtra =
    /合单|加密|分账|扫码|merge|encry|ledger|scanpay|micropay|preorder|被扫|主扫/i;

  for (const h of hits) {
    if (h.documentId === primary.documentId) continue;
    if (h.sourceType && h.sourceType !== 'api_config') continue;
    const label = `${h.title} ${h.source_id}`;
    if (rejectExtra.test(label)) continue;
    if (!wantExtra.test(label)) continue;
    const cat = categoryKeyOf(h);
    if (primaryCat && cat && cat !== primaryCat) continue;
    const pack = composeFactPackFromHit(h, {
      includeParams: false,
      includeNotes: false,
      includeResponse: false,
    });
    if (pack) extras.push(pack);
    if (extras.length >= 2) break;
  }

  return [
    '## 关键接口速览',
    '（完整参数请追问具体接口名；以下仅为方案对照摘要。）',
    primaryPack,
    ...extras,
  ].join('\n\n');
}

export function tryComposeStructuredAnswer(
  query: string,
  hits: RagHit[],
  preferred?: { apiId?: string; title?: string }
): string | null {
  if (hits.length === 0) return null;
  if (isMetaOrChitchatQuery(query)) return null;
  if (isTroubleshootingQuery(query)) return null;

  // SDK/手册类：交给模型提炼，不在此整篇锁定原文
  if (isSdkOrClientGuideQuery(query)) return null;

  if (isScenarioOrIntegrationQuery(query)) return null;

  const intent = detectQueryIntent(query);
  // 示例代码题交给模型综合组样例，勿整表 locked_polish（即使顺带提到「参数」）
  if (intent.wantsSampleCode) return null;

  const isFactoid =
    intent.wantsParams ||
    intent.wantsResponse ||
    intent.wantsLogic ||
    intent.wantsUrl ||
    intent.wantsOverview;
  if (!isFactoid) return null;

  // 只有明确问参数才贴参数表；「接口是什么/路径」只给概览与路径
  const showParams = intent.wantsParams;
  const showLogic = intent.wantsLogic || intent.wantsUrl;
  const showResponse = intent.wantsResponse;

  const hit = pickPrimaryHit(query, hits, preferred);
  const pack = composeFactPackFromHit(hit, {
    includeParams: showParams,
    includeNotes: showLogic,
    includeResponse: showResponse,
    includeSiblings: true,
    allHits: hits,
  });
  if (!pack) return null;
  return pack
    .replace(/^### 「/, '根据知识库「')
    .replace(/^(根据知识库「[^」]+」(?:（[\s\S]*?）)?)(\n)/, '$1：$2');
}

export function buildVerbatimBlocks(
  hits: Array<{ title: string; content: string; source_id: string }>,
  query: string
): string {
  const intent = detectQueryIntent(query);
  const lines: string[] = [
    '下列【原文】中的路径、字段名（含下划线）、URL 必须原样复制到回答中，禁止删改、拼接或挤成一行：',
  ];
  const ordered = [...hits];
  const primary = pickPrimaryHit(
    query,
    hits.map((h, i) => ({
      ...h,
      score: hits.length - i,
      documentId: i,
      sourceType: 'api_config' as const,
    }))
  );
  ordered.sort((a, b) => {
    if (a.source_id === primary.source_id) return -1;
    if (b.source_id === primary.source_id) return 1;
    return 0;
  });

  for (const [i, h] of ordered.slice(0, 3).entries()) {
    const parts: string[] = [];
    const overview = extractSection(h.content, '概览');
    if (overview) parts.push(overview);
    if (intent.wantsSampleCode) {
      const reqEx = extractSection(h.content, '请求示例');
      const resEx = extractSection(h.content, '响应示例');
      if (reqEx) parts.push(reqEx);
      if (resEx) parts.push(resEx);
      // 参数行含「示例:」时便于组 JSON；非整表强制粘贴
      const req = extractSection(h.content, '请求参数');
      if (req) parts.push(req);
    } else {
      if (intent.wantsParams) {
        const req = extractSection(h.content, '请求参数');
        if (req) parts.push(req);
      }
      if (intent.wantsResponse) {
        const res = extractSection(h.content, '响应字段');
        if (res) parts.push(res);
      }
    }
    const notes = extractSection(h.content, '注意事项与使用说明');
    if (
      notes &&
      (intent.wantsLogic ||
        intent.wantsUrl ||
        intent.wantsSampleCode ||
        isTroubleshootingQuery(query))
    ) {
      parts.push(notes);
    }
    if (parts.length === 0) parts.push(h.content.slice(0, 6000));
    lines.push(`【原文${i + 1} · ${h.title} · ${h.source_id}】\n${parts.join('\n\n')}`);
  }
  return lines.join('\n\n');
}
