/**
 * 产品/分类别名：用户常说「聚合收银台」，库内 category 却是 counter。
 * 用于检索加权与事实题选主接口。
 */

export const CATEGORY_LABELS: Record<string, string> = {
  counter: '聚合收银台',
  scanpay: '聚合扫码',
  refund: '退货',
  ledger: '分账',
};

/** 用户口语 → 库内可匹配词 */
const PRODUCT_HINTS: Array<{
  match: RegExp;
  labels: string[];
  /** 未指定具体接口时，优先这类标题 */
  preferTitle: RegExp;
  /** 未点名时降权 */
  demoteTitle: RegExp;
}> = [
  {
    match: /聚合收银台|收银台/,
    labels: ['聚合收银台', '收银台', 'counter', 'ccss/counter'],
    preferTitle: /订单创建(?!.*加密)/,
    demoteTitle: /查询|关单|关闭|通知|加密|回调|退货|退款/,
  },
  {
    match: /聚合扫码|主扫|被扫|扫码支付/,
    labels: ['聚合扫码', '扫码', 'scanpay', 'labs'],
    preferTitle: /预下单|被扫|付款码/,
    demoteTitle: /查询|关单|撤销|退货|退款|加密/,
  },
  {
    match: /退货|退款/,
    labels: ['退货', '退款', 'refund', 'rfd'],
    preferTitle: /退货(?!.*查询)|退款(?!.*查询)/,
    demoteTitle: /查询|试算|余额|合单/,
  },
  {
    match: /分账/,
    labels: ['分账', 'ledger', 'sacs', 'separate'],
    preferTitle: /分账(?!.*查询|.*撤销|.*回退)/,
    demoteTitle: /查询|撤销|回退|余额/,
  },
];

export function categoryDisplayName(category: string): string {
  const key = String(category || '').trim();
  return CATEGORY_LABELS[key] || key;
}

export function detectProductHint(query: string) {
  const q = query.trim();
  for (const hint of PRODUCT_HINTS) {
    if (hint.match.test(q)) return hint;
  }
  return null;
}

/** 查询显式点名了某类接口时，不再强行改选「创建」 */
export function queryNamesSpecificApi(query: string): boolean {
  return /查询|关单|关闭|通知|加密|撤销|退货|退款|预下单|被扫|主扫|合单/.test(query);
}

/**
 * 产品词命中时给文档加分；「创建」类主接口额外加分，「查询/关单」等未点名时降权。
 */
export function productMatchBoost(
  query: string,
  title: string,
  keywords: string,
  content: string,
  sourceType?: string
): number {
  let boost = 0;

  // SDK 类问题：抬升 SDK/手册条目，压低具体交易/加密 API 档案噪声
  if (
    /php\s*sdk|java\s*sdk|python\s*sdk|\bsdk\b|composer/i.test(query) ||
    (/\bsdk\b/i.test(query) && /对接|接入|集成|安装/i.test(query))
  ) {
    const meta = `${title}\n${keywords}`.toLowerCase();
    if (/sdk|php|composer|java|python|golang|nodejs|客户端/.test(meta)) {
      boost += 0.5;
    }
    if (sourceType === 'manual' || sourceType === 'url') {
      boost += 0.2;
    }
    if (
      sourceType === 'api_config' &&
      /加密|主扫|扫码|preorder|scanpay|encry|合单|分账/.test(meta)
    ) {
      boost -= 0.35;
    }
  }

  const hint = detectProductHint(query);
  if (!hint) return boost;

  const hay = `${title}\n${keywords}\n${content}`.toLowerCase();
  for (const label of hint.labels) {
    if (hay.includes(label.toLowerCase())) {
      boost += 0.12;
      break;
    }
  }
  if (queryNamesSpecificApi(query)) return boost;
  if (hint.preferTitle.test(title)) boost += 0.18;
  if (hint.demoteTitle.test(title)) boost -= 0.12;
  return boost;
}

type HitLike = {
  title: string;
  source_id: string;
  sourceType?: string;
  content: string;
  score: number;
  documentId?: number;
};

/**
 * 事实题选主文档：优先 API 档案；产品+参数且未点名具体接口时，优先「订单创建」等主接口。
 * preferred：多轮指代消解得到的焦点接口。
 */
export function pickPrimaryHit<T extends HitLike>(
  query: string,
  hits: T[],
  preferred?: { apiId?: string; title?: string }
): T {
  const apiHits = hits.filter((h) => h.sourceType === 'api_config');
  const pool = apiHits.length > 0 ? apiHits : hits;

  const preferredApiId = preferred?.apiId;
  if (preferredApiId) {
    const byId = pool.find(
      (h) =>
        h.source_id === preferredApiId ||
        h.source_id.replace(/_/g, '') === preferredApiId.replace(/_/g, '')
    );
    if (byId) return byId;
  }
  if (preferred?.title) {
    const byTitle = pool.find(
      (h) => h.title === preferred.title || h.title.includes(preferred.title!)
    );
    if (byTitle) return byTitle;
  }

  const hint = detectProductHint(query);
  const specific = queryNamesSpecificApi(query);
  const wantsCreate = /订单创建|创建订单|下单/.test(query) && !/加密|查询|关单/.test(query);

  if (wantsCreate) {
    const createHit = pool.find(
      (h) =>
        /订单创建(?!.*加密)|order_create(?!.*encry)|ordercreate(?!.*encry)/i.test(
          `${h.title} ${h.source_id}`
        ) && /请求参数|## 概览/.test(h.content)
    );
    if (createHit) return createHit;
  }

  if (hint && !specific) {
    const preferredHit = pool.find(
      (h) =>
        hint.preferTitle.test(h.title) &&
        /请求参数|## 概览/.test(h.content)
    );
    if (preferredHit) return preferredHit;
  }

  return (
    pool.find((h) => /请求参数|## 概览/.test(h.content)) ||
    pool[0] ||
    hits[0]
  );
}

/**
 * 相近条目：同产品系列可读 API；排除 URL 哈希与明显跨产品噪声。
 */
export function formatSiblingHits<T extends HitLike>(
  primary: T,
  hits: T[],
  limit = 4
): string {
  const primaryCat = pickCategoryFromContent(primary.content);
  const siblings = hits
    .filter((h) => h.documentId !== primary.documentId)
    .filter((h) => h.sourceType === 'api_config')
    .filter((h) => {
      const id = String(h.source_id || '');
      if (/^u:/.test(id) || (/^[a-f0-9]{16,}$/i.test(id) && !/[ _]/.test(id))) {
        return false;
      }
      return Boolean(h.title?.trim());
    })
    .filter((h) => {
      if (!primaryCat) return true;
      const cat = pickCategoryFromContent(h.content);
      // 分类码或中文名任一对齐即可（聚合收银台 / counter）
      if (!cat) return /收银台|counter/i.test(`${h.title} ${h.source_id}`);
      return (
        cat === primaryCat ||
        cat.includes(primaryCat) ||
        primaryCat.includes(cat)
      );
    })
    .slice(0, limit);

  if (siblings.length === 0) return '';
  return `\n\n同系列其它接口：${siblings
    .map((h) => `「${h.title}」(\`${h.source_id}\`)`)
    .join('、')}`;
}

function pickCategoryFromContent(content: string): string {
  const m = content.match(/^分类[:：]\s*(.+)$/m);
  return m?.[1]?.trim() || '';
}
