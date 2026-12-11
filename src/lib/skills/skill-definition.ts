/**
 * Skill 结构化定义（可入库、可管理端编辑）
 */

import type { RagKnowledgeDomain } from '@/lib/rag-knowledge-domains';
import {
  ensureDefaultLakalaOpenConnector,
  isLakalaOpenConnectorId,
  migrateLegacyLakalaOpenConnectors,
} from '@/lib/connectors/lakala-open';
import type { SkillRagMode } from '@/lib/skills/guidance-rag-policy';

export type SkillParamSourceType =
  | 'fixed'
  | 'debug'
  | 'generate'
  | 'context'
  | 'omit';

export type SkillParamSource = {
  type: SkillParamSourceType;
  /** fixed 的值 */
  value?: unknown;
  /** context：从会话上下文取的键；缺省用参数名 */
  contextKey?: string;
  /** generate：生成器 */
  generate?:
    | 'out_order_no'
    | 'out_trade_no'
    | 'out_refund_no'
    | 'order_efficient_time'
    | 'total_amount_default'
    | 'today_yyyymmdd'
    | 'biz_serial';
  /**
   * 将标量值包成单元素数组。
   * 注意：下载中心 merIds/orgNos 实测宜为字符串，勿对 nbill 接口滥用 asArray。
   */
  asArray?: boolean;
  /**
   * context 可选：空值不阻塞闸门（仍可从 context 注入）。
   */
  optional?: boolean;
  /**
   * 同组 context 满足「至少一个」即可（如 filePublicUrl | fileLocalPath）。
   * 组内全部为空时，闸门报缺 `a|b|…`。
   */
  any_of_group?: string;
};

export type SkillToolDefinition = {
  /** 工具稳定 id，如 counter_order_create */
  id: string;
  label: string;
  api_id: string;
  /**
   * 连接器出站 path（过渡期 lakala-open HTTP；有 MCP 后可映射为 tool 名）。
   * 执行以本字段为准，不依赖本地 API 档案是否上架。
   */
  api_path?: string;
  /**
   * 执行器：
   * - platform_debug：过渡期经 lakala-open 连接器签名调开放平台 HTTP
   * - file_loader：会话 OSS STS + filePath（平台能力）
   * - mcp：经声明连接器的 MCP tools（规划中，指导类已走 remote MCP 旁路）
   */
  executor?: 'platform_debug' | 'file_loader' | 'mcp';
  side_effect: 'read' | 'write';
  require_confirm: boolean;
  /** 对话触发词：仅无模型/解析失败时的启发式降级，不作主路径 */
  triggers?: string[];
  /** 不传的字段（如 vpos_id） */
  omit_fields?: string[];
  /** 参数注入策略：key = 请求字段名 */
  params: Record<string, SkillParamSource>;
  /** 成功后从 resp_data 写入会话上下文的字段 */
  capture?: string[];
};

/** 对客 Invoke / Playground 暴露的语义字段（非开放平台全量入参） */
export type OpenInvokeField = {
  name: string;
  label: string;
  /** 建议填写；多数可留空由 Skill 或 context 补齐 */
  recommended: boolean;
  hint?: string;
  defaultValue?: string;
};

const OPEN_INVOKE_FIELD_META: Record<
  string,
  { label: string; recommended?: boolean; hint?: string }
> = {
  total_amount: {
    label: '金额（分）',
    recommended: true,
    hint: '可留空，默认 1 分',
  },
  refund_amount: {
    label: '退款金额（分）',
    recommended: true,
    hint: '可留空，默认 1 分',
  },
  order_info: { label: '订单备注', hint: '可留空，使用 Skill 默认文案' },
  subject: { label: '商品标题', hint: '可留空' },
  auth_code: { label: '付款码', recommended: true, hint: '被扫付款时需要' },
  pay_order_no: { label: '支付单号', hint: '可从上一轮 context 带入' },
  out_order_no: { label: '商户订单号', hint: '可从上一轮 context 带入' },
  out_trade_no: { label: '商户交易号', hint: '可从上一轮 context 带入' },
  out_refund_no: { label: '退款单号', hint: '可留空由平台生成' },
  account_type: { label: '账户类型', hint: '如 ALIPAY / WECHAT' },
  trans_type: { label: '交易类型', hint: '可留空' },
  taskType: {
    label: '对账任务类型',
    recommended: true,
    hint: '如 TRAN_DETAIL；以开放文档枚举为准',
  },
  startDate: {
    label: '账单开始日期',
    recommended: true,
    hint: 'yyyyMMdd',
  },
  endDate: {
    label: '账单结束日期',
    recommended: true,
    hint: 'yyyyMMdd',
  },
  merIds: { label: '商户号', hint: '可留空，由凭证商户号注入' },
  orgNos: { label: '机构号', hint: '可留空，由凭证渠道号注入' },
  userId: { label: '下载中心用户 Id', hint: '可留空，由凭证 user_id 注入' },
  taskId: { label: '下载任务 Id', hint: '可从上一轮创建任务 context 带入' },
};

const AUTO_GENERATE_SKIP = new Set([
  'out_order_no',
  'out_trade_no',
  'out_refund_no',
  'order_efficient_time',
]);

/** 从工具参数策略推导对客语义入参（屏蔽商户号等凭证与平台生成字段） */
export function deriveOpenInvokeFields(
  tool: SkillToolDefinition
): OpenInvokeField[] {
  const fields: OpenInvokeField[] = [];
  const seen = new Set<string>();

  for (const [rawName, source] of Object.entries(tool.params || {})) {
    const name = String(rawName || '')
      .trim()
      .replace(/[\s-]+/g, '_');
    if (!name || seen.has(name)) continue;
    if (source.type === 'debug' || source.type === 'omit') continue;

    if (source.type === 'generate') {
      if (source.generate === 'total_amount_default' || name === 'total_amount') {
        const meta = OPEN_INVOKE_FIELD_META.total_amount;
        fields.push({
          name,
          label: meta.label,
          recommended: true,
          hint: meta.hint,
          defaultValue: '1',
        });
        seen.add(name);
      }
      continue;
    }

    if (source.type === 'context') {
      const meta = OPEN_INVOKE_FIELD_META[name];
      fields.push({
        name,
        label: meta?.label || name,
        recommended: Boolean(meta?.recommended),
        hint: meta?.hint || '可从 context 自动带入，也可手填',
      });
      seen.add(name);
      continue;
    }

    if (source.type === 'fixed') {
      const meta = OPEN_INVOKE_FIELD_META[name];
      if (!meta) continue;
      if (AUTO_GENERATE_SKIP.has(name)) continue;
      fields.push({
        name,
        label: meta.label,
        recommended: Boolean(meta.recommended),
        hint: meta.hint,
        defaultValue:
          source.value != null && typeof source.value !== 'object'
            ? String(source.value)
            : undefined,
      });
      seen.add(name);
    }
  }

  // 金额类兜底：工具名暗示下单/退款但策略里未声明时
  if (
    !seen.has('total_amount') &&
    /order_create|checkout|preorder|pay/.test(tool.api_id)
  ) {
    const meta = OPEN_INVOKE_FIELD_META.total_amount;
    fields.unshift({
      name: 'total_amount',
      label: meta.label,
      recommended: true,
      hint: meta.hint,
      defaultValue: '1',
    });
  }
  if (
    !seen.has('refund_amount') &&
    /refund/.test(tool.api_id)
  ) {
    const meta = OPEN_INVOKE_FIELD_META.refund_amount;
    fields.unshift({
      name: 'refund_amount',
      label: meta.label,
      recommended: true,
      hint: meta.hint,
      defaultValue: '1',
    });
  }

  return fields;
}

/** 对账等异步查询的同轮轮询策略 */
export type SkillAgentPollConfig = {
  /** 同轮轮询总时长上限（毫秒） */
  maxDurationMs?: number;
  /** 起始间隔（毫秒） */
  baseIntervalMs?: number;
  /** 退避因子（>1） */
  backoffFactor?: number;
  /** 单次最大间隔（毫秒） */
  maxIntervalMs?: number;
};

/** 触发「执行 → 观察 → 升级」的异常类型；缺省不启用，行为与旧版一致 */
export type AgentEscalationTrigger =
  | 'unknown_status'
  | 'repeated_empty'
  | 'novel_error';

export type SkillAgentPolicy = {
  /**
   * workflow：步骤和转移由技能策略决定，模型不改工具顺序。
   * agent：失败后最多改选一次后续工具。
   * 缺省时 prefer_llm_plan=false 视为 workflow，否则为 agent。
   */
  runtime?: 'workflow' | 'agent';
  /**
   * 观察层升级：命中后调用注入的 escalate 处理器（询问/重试/继续）。
   * 空/缺省 = 不启用；启用也不改变正常路径。
   */
  escalate_on?: AgentEscalationTrigger[];
  /** 每轮用户话是否允许打断并重规划（默认 true） */
  replan_every_turn?: boolean;
  /** 优先 LLM 规划（默认 true）；false 则仅启发式 */
  prefer_llm_plan?: boolean;
  /** LLM 失败时是否回退触发词启发式（默认 true） */
  allow_heuristic_fallback?: boolean;
  /**
   * L3 终态门闩：job 标 completed 前，context 中这些键必须非空。
   * 空/缺省 = 不启用（避免误伤收银台等）。财务对账建议 `['filePublicUrl']`。
   */
  required_artifact_keys?: string[];
  /** 查询轮询（有 filePath capture 的工具会用）；缺省用内核默认值 */
  poll?: SkillAgentPollConfig;
};

export type ResolvedSkillAgentPolicy = {
  runtime: 'workflow' | 'agent';
  replan_every_turn: boolean;
  prefer_llm_plan: boolean;
  allow_heuristic_fallback: boolean;
  required_artifact_keys: string[];
  escalate_on: AgentEscalationTrigger[];
  poll: {
    maxDurationMs: number;
    baseIntervalMs: number;
    backoffFactor: number;
    maxIntervalMs: number;
  };
};

const DEFAULT_POLL = {
  maxDurationMs: 180_000,
  baseIntervalMs: 2_000,
  backoffFactor: 1.5,
  maxIntervalMs: 15_000,
};

/** 声明对另一 Skill 的引用：话术命中时 handoff，不合并对方 tools */
export type SkillComposeRef = {
  skill_id: string;
  /** 预设场景；html_report = HTML/可视化报告话术 */
  when?: 'html_report';
  /** 额外触发词（与 when OR） */
  triggers?: string[];
  /** handoff 时保留的 context 键；缺省保留全部（仍清 job/pending） */
  pass_context?: string[];
};

/** 连接器就绪策略：require_all 全要；require_any 组内至少一个 */
export type SkillConnectorPolicy = {
  require_all?: string[];
  require_any?: string[];
};

export type SkillDefinition = {
  id: string;
  displayName: string;
  description: string;
  category: string;
  /** 提供商展示名（如「拉卡拉」「合合信息」）；可空 */
  provider?: string;
  /** 市场展示 Logo：/uploads/skills/… 或 http(s) URL；空则首字色块 */
  logo?: string;
  /**
   * template=内置编排；assembled=管理端组装 / 包导入；
   * artifact=产物型（本地转换/生成交付物，非开放平台 API 编排）
   */
  kind: 'template' | 'assembled' | 'artifact';
  /** kind=template 时对应内置 runner，如 counter-checkout */
  template?: string;
  /**
   * 来源：内置模板 / 运营组装 / 三方包导入。
   * 对客行为一致；运营台用于区分治理。
   */
  source?: 'builtin_template' | 'platform_assembled' | 'imported_package';
  /** 包版本（semver），导入包时写入 */
  version?: string;
  /** 导入包内容 hash（sha256 hex），便于审计 */
  package_hash?: string;
  /**
   * 对话指引正文（Agent Skills 的 SKILL.md body 等）。
   * 无 tools 时注入 LLM；有 tools 时也可作补充说明。
   */
  instructions?: string;
  /**
   * 依赖的连接器目录 id（如 lakala-open、textin）。
   * 正式字段；指导类亦可在 instructions 写 connector_id（兼容回退）。
   * 扁平列表供 MCP 候选 / 展示；就绪校验见 connector_policy。
   */
  connectors?: string[];
  /**
   * 连接器就绪策略。缺省时对 connectors 做「全部 AND」。
   * - require_all：必须全部就绪
   * - require_any：组内至少一个就绪
   */
  connector_policy?: SkillConnectorPolicy;
  /**
   * 运营台手改了连接器绑定后为 true。
   * 为 true 时种子/包同步不再覆盖 connectors / connector_policy。
   */
  connectors_override?: boolean;
  /**
   * 指导类 Skill 的知识库策略（无 tools 时生效）：
   * - off：仅包内 instructions
   * - on_demand：默认；问文档/字段/对接时才检索（不限于 api-doc）
   * - always：每轮都检索（旧行为）
   */
  rag_mode?: SkillRagMode;
  /** 触发 RAG 时收窄的知识域；缺省用 Agent 全局配置；api-doc 只是可选域之一 */
  knowledge_domains?: RagKnowledgeDomain[];
  /** 编排策略（通用 Agent；场景差异写在 instructions，不写死在内核） */
  agent?: SkillAgentPolicy;
  /**
   * 组合引用：本 Skill 可 handoff 到其它已启用 Skill（如对账 → 表格 HTML 报告）。
   */
  composes?: SkillComposeRef[];
  enabled: boolean;
  /**
   * 是否上架到前台「Skills」对客目录（与对话可选 enabled 独立）。
   * false/缺省 = 仅站内；true = 客户入口可见。
   */
  published: boolean;
  published_at?: string;
  env: 'test';
  /**
   * 出站凭证来源：
   * - user_default：用户默认凭证组合（可含生产）
   * - experience：平台「体验参数」测试集（Skill 声明 runtime.credentials_source）
   */
  credentials_source?: 'user_default' | 'experience';
  max_amount_fen: number;
  tools: SkillToolDefinition[];
  help_suggestions: string[];
};

/** skill.yaml runtime.credentials_source → 正式字段 */
export function normalizeSkillCredentialsSource(
  raw: unknown
): 'user_default' | 'experience' | undefined {
  const s = String(raw ?? '')
    .trim()
    .toLowerCase();
  if (
    s === 'experience' ||
    s === 'platform_debug_settings' ||
    s === 'ox_experience' ||
    s === 'test_params'
  ) {
    return 'experience';
  }
  if (s === 'user_default' || s === 'profile' || s === 'credential_profile') {
    return 'user_default';
  }
  return undefined;
}

export function resolveSkillAgentPolicy(
  def: Pick<SkillDefinition, 'agent'> & { id?: string }
): ResolvedSkillAgentPolicy {
  const a = def.agent || {};
  const pollIn = a.poll || {};
  let keys = Array.isArray(a.required_artifact_keys)
    ? a.required_artifact_keys
        .map((k) => String(k || '').trim())
        .filter(Boolean)
    : [];
  // 灰度兜底：库内旧版未声明时，按 Skill Id 启用 L3（显式 [] 可关闭：写入 required_artifact_keys: []）
  if (
    !('required_artifact_keys' in a) &&
    !keys.length &&
    (def.id === 'recon-download-center' ||
      def.id === 'lakala-settle' ||
      def.id === 'lakala-split')
  ) {
    keys = ['filePublicUrl'];
  }
  if (
    !('required_artifact_keys' in a) &&
    !keys.length &&
    def.id === 'spreadsheet-html-report'
  ) {
    keys = ['reportPublicUrl'];
  }
  if (
    !('required_artifact_keys' in a) &&
    !keys.length &&
    def.id === 'spreadsheet-compare-report'
  ) {
    keys = ['reportPublicUrl'];
  }
  const runtime: 'workflow' | 'agent' =
    a.runtime === 'workflow' || a.runtime === 'agent'
      ? a.runtime
      : // 对账是代码编排：库内旧定义缺 runtime 时按 workflow，
        // 否则单请求会按 180s 硬轮询，且前端自动续跑不生效
        def.id === 'recon-download-center' ||
          def.id === 'lakala-settle' ||
          def.id === 'lakala-split'
        ? 'workflow'
        : a.prefer_llm_plan === false
          ? 'workflow'
          : 'agent';
  const escalateOn: AgentEscalationTrigger[] = Array.isArray(a.escalate_on)
    ? a.escalate_on.filter(
        (t): t is AgentEscalationTrigger =>
          t === 'unknown_status' || t === 'repeated_empty' || t === 'novel_error'
      )
    : [];
  // 灰度兜底：库内旧版未声明时，对账默认启用 unknown_status（写 escalate_on: [] 可关闭）
  if (
    !('escalate_on' in a) &&
    !escalateOn.length &&
    def.id === 'recon-download-center'
  ) {
    escalateOn.push('unknown_status');
  }
  return {
    runtime,
    replan_every_turn: a.replan_every_turn !== false,
    prefer_llm_plan: a.prefer_llm_plan !== false,
    allow_heuristic_fallback: a.allow_heuristic_fallback !== false,
    required_artifact_keys: keys,
    escalate_on: escalateOn,
    poll: {
      maxDurationMs:
        typeof pollIn.maxDurationMs === 'number' && pollIn.maxDurationMs > 0
          ? pollIn.maxDurationMs
          : DEFAULT_POLL.maxDurationMs,
      baseIntervalMs:
        typeof pollIn.baseIntervalMs === 'number' && pollIn.baseIntervalMs > 0
          ? pollIn.baseIntervalMs
          : DEFAULT_POLL.baseIntervalMs,
      backoffFactor:
        typeof pollIn.backoffFactor === 'number' && pollIn.backoffFactor >= 1
          ? pollIn.backoffFactor
          : DEFAULT_POLL.backoffFactor,
      maxIntervalMs:
        typeof pollIn.maxIntervalMs === 'number' && pollIn.maxIntervalMs > 0
          ? pollIn.maxIntervalMs
          : DEFAULT_POLL.maxIntervalMs,
    },
  };
}

function parsePollConfig(raw: unknown): SkillAgentPollConfig | undefined {
  if (!raw || typeof raw !== 'object') return undefined;
  const o = raw as Record<string, unknown>;
  const out: SkillAgentPollConfig = {};
  for (const k of [
    'maxDurationMs',
    'baseIntervalMs',
    'backoffFactor',
    'maxIntervalMs',
  ] as const) {
    const n = Number(o[k]);
    if (Number.isFinite(n) && n > 0) out[k] = n;
  }
  return Object.keys(out).length ? out : undefined;
}

/** 从 skill.yaml / 持久化 JSON 解析 agent 策略（缺省字段不写入） */
export function parseSkillAgentPolicy(raw: unknown): SkillAgentPolicy | undefined {
  if (!raw || typeof raw !== 'object') return undefined;
  const o = raw as Record<string, unknown>;
  const out: SkillAgentPolicy = {};
  if (o.runtime === 'workflow' || o.runtime === 'agent') {
    out.runtime = o.runtime;
  }
  if ('replan_every_turn' in o) {
    out.replan_every_turn = o.replan_every_turn !== false && o.replan_every_turn !== 0;
  }
  if ('prefer_llm_plan' in o) {
    out.prefer_llm_plan = o.prefer_llm_plan !== false && o.prefer_llm_plan !== 0;
  }
  if ('allow_heuristic_fallback' in o) {
    out.allow_heuristic_fallback =
      o.allow_heuristic_fallback !== false && o.allow_heuristic_fallback !== 0;
  }
  if (Array.isArray(o.required_artifact_keys)) {
    out.required_artifact_keys = o.required_artifact_keys
      .map((k) => String(k || '').trim())
      .filter(Boolean);
  }
  if (Array.isArray(o.escalate_on)) {
    out.escalate_on = o.escalate_on
      .map((t) => String(t || '').trim())
      .filter(
        (t): t is AgentEscalationTrigger =>
          t === 'unknown_status' || t === 'repeated_empty' || t === 'novel_error'
      );
  }
  const poll = parsePollConfig(o.poll);
  if (poll) out.poll = poll;
  return Object.keys(out).length ? out : undefined;
}

export function emptyAssembledSkill(partial: {
  id: string;
  displayName: string;
  description?: string;
  category?: string;
  provider?: string;
}): SkillDefinition {
  return {
    id: partial.id,
    displayName: partial.displayName,
    description: partial.description || '',
    category: partial.category || '',
    provider: partial.provider || '',
    logo: '',
    kind: 'assembled',
    source: 'platform_assembled',
    enabled: false,
    published: false,
    env: 'test',
    max_amount_fen: 100,
    tools: [],
    help_suggestions: [],
    instructions: undefined,
  };
}

/** 无 API 工具：仅对话指引（市面 SKILL.md / 空 tools 包） */
export function isGuidanceSkill(def: Pick<SkillDefinition, 'tools'>): boolean {
  return !Array.isArray(def.tools) || def.tools.length === 0;
}

const CONNECTOR_ID_RE = /^[a-z0-9][a-z0-9._-]{0,63}$/i;

/** 规范化连接器 id 列表（去重、小写） */
export function normalizeSkillConnectors(
  raw: unknown
): string[] | undefined {
  if (!Array.isArray(raw)) return undefined;
  const out: string[] = [];
  for (const item of raw) {
    const id = String(item || '')
      .trim()
      .toLowerCase();
    if (!id || !CONNECTOR_ID_RE.test(id)) continue;
    if (!out.includes(id)) out.push(id);
  }
  return out.length ? out : undefined;
}

function parseConnectorIdCsv(raw: string): string[] {
  const ids: string[] = [];
  for (const part of raw.split(/[,，\s]+/)) {
    const id = part.trim().toLowerCase().replace(/^['"]|['"]$/g, '');
    if (id && CONNECTOR_ID_RE.test(id) && !ids.includes(id)) ids.push(id);
  }
  return ids;
}

/** 规范化 connector_policy */
export function normalizeSkillConnectorPolicy(
  raw: unknown
): SkillConnectorPolicy | undefined {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return undefined;
  const o = raw as Record<string, unknown>;
  const require_all = normalizeSkillConnectors(o.require_all);
  const require_any = normalizeSkillConnectors(o.require_any);
  if (!require_all?.length && !require_any?.length) return undefined;
  return {
    ...(require_all?.length ? { require_all } : {}),
    ...(require_any?.length ? { require_any } : {}),
  };
}

/**
 * 解析 skill.yaml 的 connectors：
 * - 数组：扁平依赖（默认全部 AND）
 * - 对象：`require_all` / `require_any`（可另含 `ids`）
 */
export function parseSkillConnectorsManifest(raw: unknown): {
  connectors?: string[];
  connector_policy?: SkillConnectorPolicy;
} {
  if (Array.isArray(raw)) {
    return { connectors: normalizeSkillConnectors(raw) };
  }
  if (!raw || typeof raw !== 'object') return {};
  const o = raw as Record<string, unknown>;
  const connector_policy = normalizeSkillConnectorPolicy(o);
  const explicitIds = normalizeSkillConnectors(
    o.ids ?? o.list ?? (Array.isArray(o.connectors) ? o.connectors : undefined)
  );
  const union = [
    ...(connector_policy?.require_all || []),
    ...(connector_policy?.require_any || []),
    ...(explicitIds || []),
  ];
  return {
    connectors: normalizeSkillConnectors(union),
    connector_policy,
  };
}

/**
 * 解析连接器就绪策略：正式字段优先；
 * 否则从 instructions 的 connector_require_all / connector_require_any 回退。
 */
export function resolveSkillConnectorPolicy(def: {
  connector_policy?: SkillConnectorPolicy | null;
  connectors?: string[] | null;
  instructions?: string | null;
  description?: string | null;
}): SkillConnectorPolicy | undefined {
  const fromField = normalizeSkillConnectorPolicy(def.connector_policy);
  if (fromField) return fromField;

  const blob = `${def.instructions || ''}\n${def.description || ''}`;
  const allLine = blob.match(
    /(?:^|\n)\s*connector_require_all\s*:\s*([^\n]+)/i
  );
  const anyLine = blob.match(
    /(?:^|\n)\s*connector_require_any\s*:\s*([^\n]+)/i
  );
  const require_all = allLine?.[1]
    ? normalizeSkillConnectors(parseConnectorIdCsv(allLine[1]))
    : undefined;
  const require_any = anyLine?.[1]
    ? normalizeSkillConnectors(parseConnectorIdCsv(anyLine[1]))
    : undefined;
  if (!require_all?.length && !require_any?.length) return undefined;
  return {
    ...(require_all?.length ? { require_all } : {}),
    ...(require_any?.length ? { require_any } : {}),
  };
}

/**
 * 按策略计算仍阻塞出站的连接器 id（前端黄条 / 门闩共用）。
 * 无 policy 时对 connectorIds 做 AND。
 */
export function unmetConnectorIdsForPolicy(params: {
  connectorIds: string[];
  policy?: SkillConnectorPolicy | null;
  isReady: (id: string) => boolean;
}): string[] {
  const policy = normalizeSkillConnectorPolicy(params.policy);
  if (!policy) {
    return params.connectorIds.filter((id) => !params.isReady(id));
  }
  const unmet: string[] = [];
  for (const id of policy.require_all || []) {
    if (!params.isReady(id)) unmet.push(id);
  }
  const anyGroup = policy.require_any || [];
  if (anyGroup.length && !anyGroup.some((id) => params.isReady(id))) {
    for (const id of anyGroup) {
      if (!params.isReady(id) && !unmet.includes(id)) unmet.push(id);
    }
  }
  return unmet;
}

/**
 * 解析 Skill 依赖的连接器：正式字段优先；
 * 否则从 instructions/description 中的 connector_id(s) 行回退（兼容旧指导包）。
 * 若有 connector_policy，并入 require_all / require_any。
 */
export function resolveSkillConnectors(def: {
  connectors?: string[] | null;
  connector_policy?: SkillConnectorPolicy | null;
  instructions?: string | null;
  description?: string | null;
  tools?: Array<{ api_id?: string; executor?: string }> | null;
}): string[] {
  const fromField = normalizeSkillConnectors(def.connectors);
  const policy = resolveSkillConnectorPolicy(def);
  const ids: string[] = [];
  const push = (id: string) => {
    if (id && !ids.includes(id)) ids.push(id);
  };
  for (const id of fromField || []) push(id);
  for (const id of policy?.require_all || []) push(id);
  for (const id of policy?.require_any || []) push(id);

  if (!ids.length) {
    const blob = `${def.instructions || ''}\n${def.description || ''}`;
    const multi = blob.match(/(?:^|\n)\s*connector_ids\s*:\s*([^\n]+)/i);
    const single = blob.match(/(?:^|\n)\s*connector_id\s*:\s*([^\n]+)/i);
    const raw = (multi?.[1] || single?.[1] || '').trim();
    if (raw) {
      for (const id of parseConnectorIdCsv(raw)) push(id);
    }
  }

  /** 过渡期：开放平台 HTTP 工具默认双环境候选；旧 lakala-open 展开为 test+prod */
  const hasLakalaHttpTool = (def.tools || []).some((t) =>
    isLakalaHttpToolProjection(t)
  );
  if (hasLakalaHttpTool) {
    return ensureDefaultLakalaOpenConnector(ids);
  }
  if (ids.some((id) => isLakalaOpenConnectorId(id))) {
    return migrateLegacyLakalaOpenConnectors(ids);
  }

  return ids;
}

/** 是否为 lakala-open HTTP 适配上的逻辑 tool（非 file_loader / 本地产物） */
export function isLakalaHttpToolProjection(tool: {
  api_id?: string;
  api_path?: string;
  executor?: string | null;
}): boolean {
  const executor = tool.executor || 'platform_debug';
  if (executor === 'file_loader' || executor === 'mcp') return false;
  if (executor !== 'platform_debug') return false;
  const path = String(tool.api_path || '').trim();
  if (path.startsWith('/')) return true;
  const apiId = String(tool.api_id || '').trim();
  if (!apiId) return false;
  // 本地产物 / 平台能力 tool id，不是开放平台档案
  if (
    /^(fetch_link|spreadsheet_|html_report|compare_|local_|build_)/i.test(apiId)
  ) {
    return false;
  }
  return true;
}

/**
 * 聚合收银台全流程：产品组标准包（connectors + tools），非运营勾选 API 组装。
 * 过渡期仍走 lakala-open HTTP 投影；兼容旧 template runner（id/template 仍可识别）。
 */
export function seedCounterCheckoutDefinition(): SkillDefinition {
  return {
    id: 'counter-checkout',
    displayName: '聚合收银台全流程',
    description:
      '产品组 Skill：经 lakala-open 完成收银台下单、查支付、关单、退款、查退款（测试环境）',
    category: '收单收银',
    provider: '拉卡拉',
    connectors: ['lakala-open'],
    knowledge_domains: ['ops-sop', 'onboarding'],
    rag_mode: 'on_demand',
    kind: 'assembled',
    template: 'counter-checkout',
    source: 'imported_package',
    version: '0.3.0',
    logo: '',
    enabled: true,
    published: false,
    env: 'test',
    credentials_source: 'user_default',
    max_amount_fen: 100,
    agent: {
      runtime: 'workflow',
      replan_every_turn: true,
      prefer_llm_plan: true,
      allow_heuristic_fallback: true,
    },
    instructions: [
      'connector_id: lakala-open',
      '',
      '【产品组】聚合收银台全流程（ccss counter + 退款）。',
      '【流程】下单 → 查支付；可选关单 / 退款 → 查退款。',
      '【约束】出站凭证用用户连接器默认组合（测试/生产以开发参数 env 为准）；金额 ≤ max_amount_fen；不传 vpos_id；写操作需确认。',
      '【边界】主扫/被扫二维码用 lakala-scanpay；对账用 recon-download-center。体验参数仅用于「开放」模块模拟。',
    ].join('\n'),
    help_suggestions: [
      '帮我下一笔 1 分的收银台测试单',
      '查一下刚才那笔支付状态',
      '把刚才那笔关了',
      '对刚才成功单退 1 分',
      '查退款状态',
    ],
    tools: [
      {
        id: 'counter_order_create',
        label: '收银台下单',
        api_id: 'counter_order_create',
        api_path: '/api/v3/ccss/counter/order/special_create',
        side_effect: 'write',
        require_confirm: true,
        triggers: [
          '下一笔',
          '来一笔',
          '下个单',
          '来个单',
          '创建订单',
          '帮我下',
          '测试单',
          '体验单',
          '收银台测试单',
        ],
        omit_fields: ['vpos_id'],
        params: {
          merchant_no: { type: 'debug' },
          out_order_no: { type: 'generate', generate: 'out_order_no' },
          total_amount: { type: 'generate', generate: 'total_amount_default' },
          order_efficient_time: {
            type: 'generate',
            generate: 'order_efficient_time',
          },
          order_info: { type: 'fixed', value: 'OxAgent收银台体验单' },
          support_refund: { type: 'fixed', value: 1 },
          support_repeat_pay: { type: 'fixed', value: 1 },
        },
        capture: [
          'out_order_no',
          'pay_order_no',
          'counter_url',
          'total_amount',
          'merchant_no',
        ],
      },
      {
        id: 'counter_order_query',
        label: '支付状态查询',
        api_id: 'counter_order_query',
        api_path: '/api/v3/ccss/counter/order/query',
        side_effect: 'read',
        require_confirm: false,
        triggers: ['支付状态', '订单状态', '查单', '查一下支付', '查下支付', '查支付'],
        params: {
          merchant_no: { type: 'debug' },
          pay_order_no: { type: 'context', contextKey: 'pay_order_no' },
          out_order_no: { type: 'context', contextKey: 'out_order_no' },
        },
        capture: [
          'out_order_no',
          'pay_order_no',
          'order_status',
          'total_amount',
          'merchant_no',
        ],
      },
      {
        id: 'counter_order_close',
        label: '订单关单',
        api_id: 'counter_order_close',
        api_path: '/api/v3/ccss/counter/order/close',
        side_effect: 'write',
        require_confirm: true,
        triggers: ['关单', '关闭订单', '关闭这'],
        params: {
          merchant_no: { type: 'debug' },
          pay_order_no: { type: 'context', contextKey: 'pay_order_no' },
          out_order_no: { type: 'context', contextKey: 'out_order_no' },
        },
        capture: ['out_order_no', 'pay_order_no', 'order_status', 'merchant_no'],
      },
      {
        id: 'refund_create',
        label: '订单退款',
        api_id: 'refund_create',
        api_path: '/api/v3/rfd/refund_front/refund',
        side_effect: 'write',
        require_confirm: true,
        triggers: ['退款', '退货'],
        params: {
          merchant_no: { type: 'debug' },
          term_no: { type: 'debug' },
          out_refund_no: { type: 'generate', generate: 'out_refund_no' },
          refund_amount: {
            type: 'context',
            contextKey: 'refund_amount',
          },
          refund_reason: { type: 'fixed', value: 'OxAgent收银台体验退款' },
          origin_out_order_no: {
            type: 'context',
            contextKey: 'out_order_no',
          },
        },
        capture: ['out_refund_no', 'refund_no', 'refund_status', 'refund_amount'],
      },
      {
        id: 'refund_query',
        label: '退款状态查询',
        api_id: 'refund_query',
        api_path: '/api/v3/rfd/refund_front/refund_query',
        side_effect: 'read',
        require_confirm: false,
        triggers: ['退款查询', '查退款', '退货查询', '退款状态'],
        params: {
          merchant_no: { type: 'debug' },
          out_refund_no: { type: 'context', contextKey: 'out_refund_no' },
          refund_no: { type: 'context', contextKey: 'refund_no' },
        },
        capture: ['out_refund_no', 'refund_no', 'refund_status', 'refund_amount'],
      },
    ],
  };
}

/**
 * 财务对账（下载中心）：产品组标准包（connectors + tools + 交付门闩）。
 * 非运营「勾选 API 组装」；过渡期 api_id 为 lakala-open 逻辑 tool 投影。
 */
export function seedReconDownloadCenterDefinition(): SkillDefinition {
  return {
    id: 'recon-download-center',
    displayName: '财务对账（下载中心）',
    description:
      '产品组 Skill：经 lakala-open 申请/查询对账任务 → OSS 凭证 → 拉取文件并在右侧打开表格预览（自动交付）。',
    category: '对账结算',
    provider: '拉卡拉',
    kind: 'assembled',
    source: 'imported_package',
    version: '0.4.0',
    logo: '',
    connectors: ['lakala-open'],
    credentials_source: 'user_default',
    knowledge_domains: ['recon', 'ops-sop'],
    rag_mode: 'on_demand',
    enabled: false,
    published: false,
    env: 'test',
    max_amount_fen: 100,
    agent: {
      runtime: 'workflow',
      replan_every_turn: true,
      prefer_llm_plan: false,
      allow_heuristic_fallback: true,
      required_artifact_keys: ['filePublicUrl'],
      // 未识别任务状态时先问用户，不再盲轮询满时间片
      escalate_on: ['unknown_status'],
      poll: {
        maxDurationMs: 180_000,
        baseIntervalMs: 2_000,
        backoffFactor: 1.5,
        maxIntervalMs: 15_000,
      },
    },
    composes: [
      {
        skill_id: 'spreadsheet-html-report',
        when: 'html_report',
        pass_context: [
          'filePublicUrl',
          'fileLocalPath',
          'fileName',
          'fileSize',
          'taskType',
          'taskId',
          'startDate',
          'endDate',
        ],
      },
    ],
    // 完整指引以 skills/recon-download-center/SKILL.md 为准；种子启动时会优先加载该文件正文
    instructions: [
      '【成功标准】对账文件落地 + 会话文件卡片/表格预览；勿停在查询成功或仅有 OSS 凭证。',
      '【输入】taskType、startDate/endDate(yyyyMMdd)、merIds|orgNos 二选一(凭证字符串)、userId(非登录名)、taskId/filePath 按阶段。',
      '【taskType】TRAN_DETAIL 缺省；汇总话术→TRAN_SUM_DATE；完整枚举见 SKILL.md。',
      '【约束】账单区间建议≤31天；query 的 dateFrom/dateTo=创建日窗；100001 复用 taskId；有 taskId 精查勿盲目默认 TRAN_DETAIL。',
      '【管线】ask(确认)→query 轮询至 filePath（刚申请后列表可能暂空，须再查）→OSS→file_loader→filePublicUrl；已有产物可回放勿重申请。',
      '【安全】凭证注入商户/机构；勿回显 STS 密钥；签名由平台网关完成。',
      '【组合】HTML 报告经 composes handoff 至 spreadsheet-html-report（用户要报告/可视化时）；勿嵌报告工具。',
    ].join('\n'),
    help_suggestions: [
      '帮我生成昨天的交易汇总对账单并打开预览',
      '帮我生成昨天的交易明细对账单并打开预览',
      '查询对账任务，获取文件后加载文件',
      '查一下刚才的对账下载任务',
      '用当前商户申请 TRAN_SUM_DATE 对账任务',
      '再查一次任务状态',
      '拉取文件并打开预览',
      '打开上次交付',
    ],
    tools: [
      {
        id: 'nbill_ask_for_task',
        label: '请求对账单',
        api_id: 'nbill_ask_for_task',
        api_path: '/api/v2/nbill/askForTask',
        side_effect: 'write',
        require_confirm: true,
        triggers: [
          '生成对账单',
          '申请对账单',
          '生成对账',
          '申请对账',
          '请求对账单',
          '下载中心申请',
          'TRAN_DETAIL',
          'TRAN_SUM_DATE',
          '交易汇总',
          '交易明细',
          '获取账单',
          '下载账单',
          '昨天的账单',
          '今天的账单',
          '获取昨天的账单',
        ],
        params: {
          userId: { type: 'debug' },
          taskType: { type: 'context', contextKey: 'taskType' },
          merIds: { type: 'debug' },
          orgNos: { type: 'debug' },
          startDate: { type: 'context', contextKey: 'startDate' },
          endDate: { type: 'context', contextKey: 'endDate' },
          systemCode: { type: 'fixed', value: 'nbill' },
        },
        capture: ['taskId', 'data', 'merIds', 'orgNos', 'taskType', 'startDate', 'endDate'],
      },
      {
        id: 'nbill_query_task_list',
        label: '查询对账任务',
        api_id: 'nbill_query_task_list',
        api_path: '/api/v2/nbill/queryTaskList',
        side_effect: 'read',
        require_confirm: false,
        triggers: [
          '查询对账任务',
          '查对账',
          '对账查询',
          '任务查询',
          '下载任务查询',
          '查一下对账',
          '查一下刚才',
          '任务状态',
          '这条任务',
          '账单好了吗',
          '查任务',
          '再查一次',
          '再查一次任务状态',
        ],
        params: {
          userId: { type: 'debug' },
          taskId: { type: 'context', contextKey: 'taskId' },
          taskType: { type: 'context', contextKey: 'taskType' },
          merIds: { type: 'debug' },
          orgNos: { type: 'debug' },
          // dateFrom/dateTo 为任务「创建日」窗口，由运行时补齐；勿绑账单 startDate（否则查 8 月账单会把创建日滤成 8 月）
          systemCode: { type: 'fixed', value: 'nbill' },
        },
        capture: [
          'taskId',
          'data',
          'status',
          'message',
          'filePath',
          'fileName',
          'fileUrl',
          'downloadUrl',
          'startDate',
          'endDate',
          'taskType',
        ],
      },
      {
        id: 'nbill_oss_token_request',
        label: '获取对账文件下载凭证',
        api_id: 'nbill_oss_token_request',
        api_path: '/api/v2/nbill/ossTokenRequest',
        side_effect: 'read',
        require_confirm: false,
        triggers: [
          '下载凭证',
          'OSS凭证',
          '拿文件凭证',
          '获取对账文件下载凭证',
          '获取对账文件',
          '获取文件',
          '下载对账单',
          '加载对账单',
        ],
        omit_fields: ['filePath'],
        params: {
          userId: { type: 'debug' },
          systemCode: { type: 'fixed', value: 'nbill' },
          filePath: { type: 'context', contextKey: 'filePath' },
        },
        capture: [
          'requestId',
          'securityToken',
          'accessKeyId',
          'accessKeySecret',
          'expiration',
          'bucketName',
          'endPoint',
          'regionId',
          'filePath',
          'fileName',
        ],
      },
      {
        id: 'recon_load_file',
        label: '拉取文件并打开预览',
        api_id: 'recon_load_file',
        /** 平台能力：非开放平台 API；用 STS 拉 OSS 后写入 /uploads/recon 并打开右侧预览 */
        executor: 'file_loader',
        side_effect: 'read',
        require_confirm: false,
        triggers: [
          '拉取文件并打开预览',
          '加载对账文件',
          '加载文件',
          '打开对账单',
          '预览对账单',
          '下载对账文件',
          '拉取对账单',
          '拉取文件',
          '右侧预览',
        ],
        params: {
          filePath: { type: 'context', contextKey: 'filePath' },
          fileName: { type: 'context', contextKey: 'fileName' },
          securityToken: { type: 'context', contextKey: 'securityToken' },
          accessKeyId: { type: 'context', contextKey: 'accessKeyId' },
          accessKeySecret: { type: 'context', contextKey: 'accessKeySecret' },
          bucketName: { type: 'context', contextKey: 'bucketName' },
          endPoint: { type: 'context', contextKey: 'endPoint' },
          regionId: { type: 'context', contextKey: 'regionId' },
        },
        capture: [
          'filePublicUrl',
          'fileSize',
          'fileName',
          'filePath',
          'contentType',
          'filePreview',
          'sheetHint',
        ],
      },
    ],
  };
}

function cloneDownloadCenterTools(
  askTriggers: string[],
  queryExtraTriggers: string[] = []
): SkillToolDefinition[] {
  const base = seedReconDownloadCenterDefinition().tools;
  return base.map((tool) => {
    if (tool.id === 'nbill_ask_for_task') {
      return {
        ...tool,
        triggers: [...askTriggers, ...(tool.triggers || [])],
      };
    }
    if (tool.id === 'nbill_query_task_list' && queryExtraTriggers.length) {
      return {
        ...tool,
        triggers: [...queryExtraTriggers, ...(tool.triggers || [])],
      };
    }
    return { ...tool };
  });
}

/**
 * 聚合扫码产品组：主扫 / 被扫 / 查单 / 关单 / 撤销 / 退款。
 */
export function seedLakalaScanpayDefinition(): SkillDefinition {
  const locationInfo = { request_ip: '127.0.0.1' };
  return {
    id: 'lakala-scanpay',
    displayName: '聚合扫码',
    description:
      '产品组 Skill：经 lakala-open 完成主扫预下单、被扫付款、交易查询、关单、撤销、退款（测试环境）',
    category: '收单收银',
    provider: '拉卡拉',
    connectors: ['lakala-open'],
    knowledge_domains: ['ops-sop', 'onboarding'],
    rag_mode: 'on_demand',
    kind: 'assembled',
    source: 'imported_package',
    version: '0.2.0',
    logo: '',
    enabled: true,
    published: false,
    env: 'test',
    credentials_source: 'user_default',
    max_amount_fen: 100,
    agent: {
      runtime: 'workflow',
      replan_every_turn: true,
      prefer_llm_plan: true,
      allow_heuristic_fallback: true,
    },
    instructions: [
      'connector_id: lakala-open',
      '',
      '【产品组】聚合扫码（labs 主扫/被扫）。',
      '【主扫】account_type 跟用户原话：微信=WECHAT，支付宝=ALIPAY，云闪付=UQRCODEPAY；未说明默认 ALIPAY。trans_type 未说明用 41（NATIVE），小程序 71，公众号/JSAPI 51。必须把 qr_code 展示给用户。',
      '【被扫】必须提供 auth_code（付款码）；支付中可查单，超时可撤销。',
      '【约束】测试环境；金额 ≤ max_amount_fen；写操作需确认；location_info 必送。',
      '【边界】收银台 URL 用 counter-checkout；对账用 recon-download-center。',
    ].join('\n'),
    help_suggestions: [
      '帮我下一笔 1 分的支付宝主扫测试单',
      '用付款码被扫收款 1 分',
      '查一下刚才那笔扫码交易',
      '把刚才未支付的主扫单关了',
      '对刚才成功单退 1 分',
    ],
    tools: [
      {
        id: 'scanpay_preorder',
        label: '聚合主扫',
        api_id: 'scanpay_preorder',
        api_path: '/api/v3/labs/trans/preorder',
        side_effect: 'write',
        require_confirm: true,
        triggers: [
          '主扫',
          '预下单',
          '生成二维码',
          '收款码',
          '聚合主扫',
          '扫码下单',
          'NATIVE',
        ],
        params: {
          merchant_no: { type: 'debug' },
          term_no: { type: 'debug' },
          out_trade_no: { type: 'generate', generate: 'out_trade_no' },
          account_type: { type: 'context', contextKey: 'account_type' },
          trans_type: { type: 'context', contextKey: 'trans_type' },
          total_amount: { type: 'generate', generate: 'total_amount_default' },
          location_info: { type: 'fixed', value: locationInfo },
          subject: { type: 'fixed', value: 'OxAgent扫码体验单' },
          notify_url: { type: 'debug' },
        },
        capture: [
          'out_trade_no',
          'trade_no',
          'qr_code',
          'total_amount',
          'merchant_no',
          'account_type',
        ],
      },
      {
        id: 'scanpay_micropay',
        label: '聚合被扫',
        api_id: 'scanpay_micropay',
        api_path: '/api/v3/labs/trans/micropay',
        side_effect: 'write',
        require_confirm: true,
        triggers: [
          '被扫',
          '付款码',
          '聚合被扫',
          'micropay',
          '扫码收款',
          '刷付款码',
        ],
        params: {
          merchant_no: { type: 'debug' },
          term_no: { type: 'debug' },
          out_trade_no: { type: 'generate', generate: 'out_trade_no' },
          auth_code: { type: 'context', contextKey: 'auth_code' },
          total_amount: { type: 'generate', generate: 'total_amount_default' },
          location_info: { type: 'fixed', value: locationInfo },
          subject: { type: 'fixed', value: 'OxAgent扫码体验单' },
          notify_url: { type: 'debug' },
        },
        capture: [
          'out_trade_no',
          'trade_no',
          'total_amount',
          'merchant_no',
          'trade_state',
          'trade_status',
        ],
      },
      {
        id: 'scanpay_tradequery',
        label: '交易查询',
        api_id: 'scanpay_tradequery',
        api_path: '/api/v3/labs/query/tradequery',
        side_effect: 'read',
        require_confirm: false,
        triggers: [
          '查扫码',
          '扫码查询',
          '交易查询',
          '查一下扫码',
          '查交易',
          'tradequery',
        ],
        params: {
          merchant_no: { type: 'debug' },
          term_no: { type: 'debug' },
          out_trade_no: { type: 'context', contextKey: 'out_trade_no' },
          trade_no: { type: 'context', contextKey: 'trade_no', optional: true },
        },
        capture: [
          'out_trade_no',
          'trade_no',
          'trade_state',
          'trade_status',
          'total_amount',
          'merchant_no',
        ],
      },
      {
        id: 'scanpay_close',
        label: '关单',
        api_id: 'scanpay_close',
        api_path: '/api/v3/labs/relation/close',
        side_effect: 'write',
        require_confirm: true,
        triggers: ['关单', '关闭扫码单', '关闭主扫'],
        params: {
          merchant_no: { type: 'debug' },
          term_no: { type: 'debug' },
          origin_out_trade_no: {
            type: 'context',
            contextKey: 'out_trade_no',
          },
          origin_trade_no: {
            type: 'context',
            contextKey: 'trade_no',
            optional: true,
          },
          location_info: { type: 'fixed', value: locationInfo },
        },
        capture: ['out_trade_no', 'trade_no', 'trade_state', 'trade_status'],
      },
      {
        id: 'scanpay_revoked',
        label: '撤销',
        api_id: 'scanpay_revoked',
        api_path: '/api/v3/labs/relation/revoked',
        side_effect: 'write',
        require_confirm: true,
        triggers: ['撤销', '撤销交易', '撤销被扫'],
        params: {
          merchant_no: { type: 'debug' },
          term_no: { type: 'debug' },
          out_trade_no: { type: 'generate', generate: 'out_trade_no' },
          origin_out_trade_no: {
            type: 'context',
            contextKey: 'out_trade_no',
          },
          origin_trade_no: {
            type: 'context',
            contextKey: 'trade_no',
            optional: true,
          },
          location_info: { type: 'fixed', value: locationInfo },
        },
        capture: ['out_trade_no', 'trade_no', 'trade_state', 'trade_status'],
      },
      {
        id: 'scanpay_refund',
        label: '退款',
        api_id: 'scanpay_refund',
        api_path: '/api/v3/labs/relation/refund',
        side_effect: 'write',
        require_confirm: true,
        triggers: ['退款', '扫码退款', '退货'],
        params: {
          merchant_no: { type: 'debug' },
          term_no: { type: 'debug' },
          out_trade_no: { type: 'generate', generate: 'out_trade_no' },
          refund_amount: {
            type: 'context',
            contextKey: 'refund_amount',
          },
          refund_reason: { type: 'fixed', value: 'OxAgent扫码体验退款' },
          origin_out_trade_no: {
            type: 'context',
            contextKey: 'out_trade_no',
          },
          origin_trade_no: {
            type: 'context',
            contextKey: 'trade_no',
            optional: true,
          },
          location_info: { type: 'fixed', value: locationInfo },
        },
        capture: [
          'out_trade_no',
          'trade_no',
          'refund_amount',
          'trade_state',
          'trade_status',
        ],
      },
    ],
  };
}

/**
 * 结算账单产品组：下载中心 STL_*，共用申请→查询→OSS→加载工作流。
 */
export function seedLakalaSettleDefinition(): SkillDefinition {
  const recon = seedReconDownloadCenterDefinition();
  return {
    ...recon,
    id: 'lakala-settle',
    displayName: '结算账单',
    description:
      '产品组 Skill：经 lakala-open 申请/查询结算类下载中心任务（STL_*）并交付文件预览。',
    category: '对账结算',
    provider: '拉卡拉',
    source: 'imported_package',
    version: '0.1.0',
    connectors: ['lakala-open'],
    knowledge_domains: ['recon', 'ops-sop'],
    rag_mode: 'on_demand',
    instructions: [
      'connector_id: lakala-open',
      '',
      '【产品组】结算账单（下载中心 STL_*）。',
      '【默认 taskType】STL_DETAIL；用户说汇总时用 STL_SUM_DATE / STL_SUM_MER / STL_SUM_TERM。',
      '【流程】申请 → 查询 → OSS → 拉取预览；写操作需确认。',
      '【边界】交易对账用 recon-download-center；分账用 lakala-split。',
    ].join('\n'),
    help_suggestions: [
      '帮我生成昨天的结算明细并打开预览',
      '申请 STL_SUM_DATE 结算汇总对账单',
      '查一下刚才的结算下载任务',
      '拉取结算文件并打开预览',
    ],
    tools: cloneDownloadCenterTools(
      [
        '结算明细',
        '结算汇总',
        '结算账单',
        '生成结算',
        '申请结算',
        'STL_DETAIL',
        'STL_SUM_DATE',
        'STL_SUM_MER',
        'STL_SUM_TERM',
      ],
      ['查结算', '结算任务', '结算好了吗']
    ),
  };
}

/**
 * 分账账单产品组：下载中心 SEP_*，共用申请→查询→OSS→加载工作流。
 */
export function seedLakalaSplitDefinition(): SkillDefinition {
  const recon = seedReconDownloadCenterDefinition();
  return {
    ...recon,
    id: 'lakala-split',
    displayName: '分账账单',
    description:
      '产品组 Skill：经 lakala-open 申请/查询分账类下载中心任务（SEP_*）并交付文件预览。',
    category: '对账结算',
    provider: '拉卡拉',
    source: 'imported_package',
    version: '0.1.0',
    connectors: ['lakala-open'],
    knowledge_domains: ['recon', 'ops-sop'],
    rag_mode: 'on_demand',
    instructions: [
      'connector_id: lakala-open',
      '',
      '【产品组】分账账单（下载中心 SEP_*）。',
      '【默认 taskType】SEP_TRAN_DETAIL；汇总用 SEP_TRAN_SUM。',
      '【流程】申请 → 查询 → OSS → 拉取预览；写操作需确认。',
      '【边界】交易对账用 recon-download-center；结算用 lakala-settle。',
    ].join('\n'),
    help_suggestions: [
      '帮我生成昨天的分账交易明细并打开预览',
      '申请 SEP_TRAN_SUM 分账汇总',
      '查一下刚才的分账下载任务',
      '拉取分账文件并打开预览',
    ],
    tools: cloneDownloadCenterTools(
      [
        '分账明细',
        '分账汇总',
        '分账账单',
        '生成分账',
        '申请分账',
        'SEP_TRAN_DETAIL',
        'SEP_TRAN_SUM',
        '分账交易',
      ],
      ['查分账', '分账任务', '分账好了吗']
    ),
  };
}

/** 分账执行类产品组：工具以仓库 skill.yaml 为准，这里只保证能种进目录。 */
function seedLedgerExecutionStub(partial: {
  id: string;
  displayName: string;
  description: string;
}): SkillDefinition {
  return {
    id: partial.id,
    displayName: partial.displayName,
    description: partial.description,
    category: '对账结算',
    provider: '拉卡拉',
    connectors: ['lakala-open'],
    knowledge_domains: ['api-doc', 'ops-sop'],
    rag_mode: 'on_demand',
    kind: 'assembled',
    source: 'imported_package',
    version: '0.1.0',
    logo: '',
    enabled: true,
    published: false,
    env: 'test',
    credentials_source: 'user_default',
    max_amount_fen: 100,
    tools: [],
    help_suggestions: [],
    instructions: `connector_id: lakala-open\n\n${partial.description}`,
  };
}

export function seedLedgerOrderSplitDefinition(): SkillDefinition {
  return seedLedgerExecutionStub({
    id: 'ledger-order-split',
    displayName: '订单分账',
    description:
      '产品组 Skill：按原交易查询可分金额与待分账交易，执行订单分账、查询、撤销和回退。',
  });
}

export function seedLedgerBalanceSplitDefinition(): SkillDefinition {
  return seedLedgerExecutionStub({
    id: 'ledger-balance-split',
    displayName: '余额分账',
    description:
      '产品组 Skill：按账户余额执行分账、撤销、回退，并查询分账结果与明细。',
  });
}

export function seedLedgerOnboardingDefinition(): SkillDefinition {
  return seedLedgerExecutionStub({
    id: 'ledger-onboarding',
    displayName: '分账开通与规则',
    description:
      '产品组 Skill：查询商户分账与接收方，申请接收方、绑定或解绑关系、维护规则、试算并按规则分账。',
  });
}

/**
 * 产物型系统预置 Skill：表格 → HTML 报告（与对账编排解耦）。
 */
export function seedSpreadsheetHtmlReportDefinition(): SkillDefinition {
  return {
    id: 'spreadsheet-html-report',
    displayName: '表格 HTML 报告',
    description:
      '产物型系统预置 Skill：将会话中已落地的 xlsx/csv 生成可视化 HTML 报告（汇总/趋势/分布/明细）。先由对账等 Skill 拉取文件，再选用本 Skill。',
    category: '产物交付',
    provider: 'OneTap',
    kind: 'artifact',
    source: 'builtin_template',
    version: '0.1.1',
    logo: '',
    enabled: true,
    published: false,
    env: 'test',
    max_amount_fen: 100,
    agent: {
      replan_every_turn: true,
      // 产物工具路径固定，勿让模型空口编造 /uploads/recon/*_report.html
      prefer_llm_plan: false,
      allow_heuristic_fallback: true,
      required_artifact_keys: ['reportPublicUrl'],
    },
    instructions: [
      '【类型】产物型 artifact：不调开放平台 API，基于会话 filePublicUrl/fileLocalPath 生成 HTML。',
      '【输入】filePublicUrl 或 fileLocalPath（通常来自对账 Skill）；可选 fileName、taskType。',
      '【工具】必须调用 render_html_report；成功后 reportPublicUrl 仅形如 /uploads/reports/{ts}_*.html。',
      '【禁止】不得把 xlsx 路径改写成 /uploads/recon/*_report.html；不得声称已生成却无工具结果。',
      '【边界】申请/查询对账仍用 recon-download-center；本 Skill 只做表格可视化报告。',
    ].join('\n'),
    help_suggestions: [
      '根据刚才的对账文件生成 HTML 报告',
      '生成可视化报告',
      '把表格做成汇总报告',
    ],
    tools: [
      {
        id: 'render_html_report',
        label: '生成 HTML 报告',
        api_id: 'render_html_report',
        side_effect: 'read',
        require_confirm: false,
        triggers: [
          '生成 HTML 报告',
          '生成可视化报告',
          '可视化报告',
          '表格报告',
          '汇总报告',
          'HTML 报告',
          '根据文件生成报告',
          '对账报告',
          '生成对账报告',
          '输出 html',
          '输出可预览的 html',
          '输出可预览的html',
          '转成 html',
          '生成 html',
          '可预览的html',
        ],
        params: {
          filePublicUrl: {
            type: 'context',
            contextKey: 'filePublicUrl',
            any_of_group: 'source_file',
          },
          fileLocalPath: {
            type: 'context',
            contextKey: 'fileLocalPath',
            any_of_group: 'source_file',
          },
          fileName: { type: 'context', contextKey: 'fileName', optional: true },
          taskType: { type: 'context', contextKey: 'taskType', optional: true },
        },
        capture: [
          'reportPublicUrl',
          'reportFileName',
          'reportTitle',
          'reportRowCount',
        ],
      },
    ],
  };
}

/**
 * 产物型系统预置：表格问答（画像分析，供模型基于真实文件回答）。
 */
export function seedSpreadsheetQaDefinition(): SkillDefinition {
  return {
    id: 'spreadsheet-qa',
    displayName: '表格问答',
    description:
      '平台标配：对会话中已落地的 xlsx/csv 做画像分析（行数、金额、类型、样例行），据此回答汇总/筛选类问题；禁止编造未在文件中的数字或下载链接。',
    category: '产物交付',
    provider: 'OneTap',
    kind: 'artifact',
    source: 'builtin_template',
    version: '0.1.0',
    logo: '',
    enabled: true,
    published: false,
    env: 'test',
    max_amount_fen: 100,
    agent: {
      replan_every_turn: true,
      prefer_llm_plan: true,
      allow_heuristic_fallback: true,
    },
    instructions: [
      '【类型】产物型 artifact：不调开放平台 API。',
      '【输入】filePublicUrl 或 fileLocalPath（对账拉取或上传后）。',
      '【工具】analyze_spreadsheet → sheetAnalysisMarkdown；必须先跑工具再回答。',
      '【红线】禁止编造对比报告/下载 URL；表中未识别到的字段要明示。',
    ].join('\n'),
    help_suggestions: [
      '这张表一共多少行、金额合计多少',
      '按支付方式汇总一下',
      '解读一下刚才的对账文件',
    ],
    tools: [
      {
        id: 'analyze_spreadsheet',
        label: '分析表格',
        api_id: 'analyze_spreadsheet',
        side_effect: 'read',
        require_confirm: false,
        triggers: [
          '分析表格',
          '解读表格',
          '表格问答',
          '这张表',
          '这个 excel',
          '这个xlsx',
          '汇总一下',
          '多少笔',
          '金额合计',
          '交易汇总',
          '帮我看看对账文件',
          '解读对账单',
        ],
        params: {
          filePublicUrl: {
            type: 'context',
            contextKey: 'filePublicUrl',
            any_of_group: 'source_file',
          },
          fileLocalPath: {
            type: 'context',
            contextKey: 'fileLocalPath',
            any_of_group: 'source_file',
          },
          fileName: { type: 'context', contextKey: 'fileName', optional: true },
        },
        capture: [
          'sheetAnalysisMarkdown',
          'sheetRowCount',
          'sheetHeaders',
          'sheetAmountTotal',
          'sheetDayFrom',
          'sheetDayTo',
        ],
      },
    ],
  };
}

/**
 * 产物型系统预置：双表对比 HTML 报告。
 */
export function seedSpreadsheetCompareReportDefinition(): SkillDefinition {
  return {
    id: 'spreadsheet-compare-report',
    displayName: '表格对比报告',
    description:
      '平台标配：对比两份已落地的 xlsx/csv（行数/金额/类型差），生成可预览 HTML。用于「对比 7/8 月」等场景；缺第二份文件时明确要求补齐，禁止口头假交付。',
    category: '产物交付',
    provider: 'OneTap',
    kind: 'artifact',
    source: 'builtin_template',
    version: '0.1.0',
    logo: '',
    enabled: true,
    published: false,
    env: 'test',
    max_amount_fen: 100,
    agent: {
      replan_every_turn: true,
      prefer_llm_plan: true,
      allow_heuristic_fallback: true,
      required_artifact_keys: ['reportPublicUrl'],
    },
    instructions: [
      '【类型】产物型 artifact：双文件对比 → HTML。',
      '【输入】filePublicUrl + filePublicUrlB（或会话 artifacts 中最近两份表格）。',
      '【工具】render_compare_html_report → reportPublicUrl。',
      '【红线】无两份真实文件不得声称已生成对比报告；不得伪造 /uploads/reports URL。',
    ].join('\n'),
    help_suggestions: [
      '对比这两份对账单并生成 HTML',
      '对比 7 月和 8 月的表格',
      '生成双表差异报告',
    ],
    tools: [
      {
        id: 'render_compare_html_report',
        label: '生成对比 HTML 报告',
        api_id: 'render_compare_html_report',
        side_effect: 'read',
        require_confirm: false,
        triggers: [
          '对比报告',
          '对比这两份',
          '双表对比',
          '对比 7 月和 8 月',
          '对比7月和8月',
          '对比七月八月',
          '生成对比 HTML',
          '差异报告',
          '两份对账单对比',
          '环比对比报告',
        ],
        params: {
          filePublicUrl: {
            type: 'context',
            contextKey: 'filePublicUrl',
            any_of_group: 'source_file_a',
          },
          fileLocalPath: {
            type: 'context',
            contextKey: 'fileLocalPath',
            any_of_group: 'source_file_a',
          },
          filePublicUrlB: {
            type: 'context',
            contextKey: 'filePublicUrlB',
            any_of_group: 'source_file_b',
            optional: true,
          },
          fileLocalPathB: {
            type: 'context',
            contextKey: 'fileLocalPathB',
            any_of_group: 'source_file_b',
            optional: true,
          },
          compareFilePublicUrl: {
            type: 'context',
            contextKey: 'compareFilePublicUrl',
            any_of_group: 'source_file_b',
            optional: true,
          },
        },
        capture: [
          'reportPublicUrl',
          'reportFileName',
          'reportTitle',
          'reportRowCount',
          'compareRowCountA',
          'compareRowCountB',
          'filePublicUrlB',
        ],
      },
    ],
  };
}

/**
 * 产物型系统预置：链接 / 开放文档只读抓取。
 */
export function seedLinkReaderDefinition(): SkillDefinition {
  return {
    id: 'link-reader',
    displayName: '链接读取',
    description:
      '平台标配：抓取 http(s) 页面或拉卡拉开放文档正文（只读、不入库），供回答接口说明/文档摘要；不支持需登录的动态站点。',
    category: '产物交付',
    provider: 'OneTap',
    kind: 'artifact',
    source: 'builtin_template',
    version: '0.1.0',
    logo: '',
    enabled: true,
    published: false,
    env: 'test',
    max_amount_fen: 100,
    agent: {
      replan_every_turn: true,
      prefer_llm_plan: true,
      allow_heuristic_fallback: true,
    },
    instructions: [
      '【类型】产物型 artifact：只读抓取链接正文。',
      '【输入】完整 http(s) URL（参数 url / linkUrl，或用户消息中的链接）。',
      '【工具】fetch_link_content → linkTitle / linkContent。',
      '【红线】仅依据抓取正文作答；抓取失败时说明原因，禁止编造文档条款。',
    ].join('\n'),
    help_suggestions: [
      '帮我读一下这个开放文档链接',
      '摘要这个 URL 的内容',
      '解析接口文档页面',
    ],
    tools: [
      {
        id: 'fetch_link_content',
        label: '读取链接正文',
        api_id: 'fetch_link_content',
        side_effect: 'read',
        require_confirm: false,
        triggers: [
          '读取链接',
          '抓取网页',
          '读一下这个链接',
          '开放文档',
          '解析这个 URL',
          '摘要这个链接',
          '帮我看看这个文档',
          'http://',
          'https://',
        ],
        params: {
          linkUrl: {
            type: 'context',
            contextKey: 'linkUrl',
            optional: true,
          },
          url: {
            type: 'context',
            contextKey: 'url',
            optional: true,
          },
        },
        capture: ['linkUrl', 'linkTitle', 'linkContent', 'linkContentLength'],
      },
    ],
  };
}

function guidanceSkillBase(
  partial: Pick<
    SkillDefinition,
    | 'id'
    | 'displayName'
    | 'description'
    | 'category'
    | 'provider'
    | 'instructions'
    | 'help_suggestions'
    | 'connectors'
    | 'connector_policy'
    | 'knowledge_domains'
    | 'rag_mode'
  >
): SkillDefinition {
  const connector_policy = normalizeSkillConnectorPolicy(
    partial.connector_policy
  );
  const connectors =
    normalizeSkillConnectors(partial.connectors) ||
    resolveSkillConnectors({
      connectors: partial.connectors,
      connector_policy,
      instructions: partial.instructions,
      description: partial.description,
      tools: [],
    });
  return {
    id: partial.id,
    displayName: partial.displayName,
    description: partial.description,
    category: partial.category,
    provider: partial.provider || '',
    logo: '',
    kind: 'assembled',
    source: 'platform_assembled',
    enabled: true,
    published: true,
    env: 'test',
    max_amount_fen: 100,
    tools: [],
    help_suggestions: partial.help_suggestions || [],
    instructions: partial.instructions,
    connectors: connectors.length ? connectors : undefined,
    connector_policy,
    knowledge_domains: partial.knowledge_domains,
    rag_mode: partial.rag_mode ?? 'on_demand',
  };
}

/** 异步通知验签：只对照报文和清单，不代收、不出站 */
export function seedLakalaNotifyVerifyDefinition(): SkillDefinition {
  return guidanceSkillBase({
    id: 'lakala-notify-verify',
    displayName: '异步通知验签',
    description:
      '对照开放平台文档核对异步通知报文字段与验签清单。不代收通知，不回显密钥。下单成功不等于支付成功。',
    category: '渠道能力',
    provider: '拉卡拉',
    connectors: ['lakala-open'],
    knowledge_domains: ['api-doc', 'onboarding'],
    rag_mode: 'on_demand',
    help_suggestions: [
      '这笔通知报文签名失败怎么查？',
      '帮我看一下这条支付通知该对哪些字段',
      '下单成功了但没收到异步通知怎么办？',
    ],
    instructions: [
      'connector_id: lakala-open',
      '',
      '你是拉卡拉开放平台异步通知验签助手。',
      '不代收通知，不发起支付或退款，不回显私钥、证书或完整签名原文。',
      '下单成功不等于支付成功；没有通知或查单结果时不要说已经支付成功。',
      '有报文时按文档对齐订单号、金额、状态，字段名保持原文。',
      '验签失败按顺序核对：证书与环境是否一致、body 是否被改写、notify_url 是否按文档应答。',
      '资料未覆盖处写「资料未覆盖」。要查单时引导改用 counter-checkout 或 lakala-scanpay。',
      '密钥问题引导去「工具 → 连接器 → 拉卡拉开放平台」。',
    ].join('\n'),
  });
}

/** 拉卡拉开放平台薄调用 / 联调指引（非业务闭环） */
export function seedLakalaOpenInvokeDefinition(): SkillDefinition {
  return guidanceSkillBase({
    id: 'lakala-open-invoke',
    displayName: '开放平台调用（拉卡拉）',
    description:
      '经连接器 lakala-open 理解出站方式、排障与选择产品组 Skill。业务闭环请用对账/收银等产品组 Skill。',
    category: '渠道能力',
    provider: '拉卡拉',
    connectors: ['lakala-open'],
    knowledge_domains: ['api-doc', 'onboarding'],
    rag_mode: 'on_demand',
    help_suggestions: [
      '我已开通 lakala-open，怎么发一笔测试调用？',
      '开放平台报签名错误该怎么查？',
      '对账和收银台分别该用哪个 Skill？',
    ],
    instructions: [
      'connector_id: lakala-open',
      '',
      '你是拉卡拉开放平台联调助手（薄层）。',
      '执行面是连接器 lakala-open（当前本地签名 HTTP；官方 MCP 就绪后切换）。',
      '完整业务交付必须引导用户改用产品组 Skill：',
      '- 交易对账 / 下载中心 → recon-download-center',
      '- 结算账单 → lakala-settle',
      '- 分账账单 → lakala-split',
      '- 收银台收单 → counter-checkout',
      '不要假装本 Skill 能自动跑完对账或支付闭环。',
      '问文档/字段时按需检索 api-doc、onboarding；密钥问题引导去「工具 → 连接器 → 拉卡拉开放平台」。测/产由凭证组合的开发参数 env 决定。',
      '用户贴异步通知报文要验签时，改用 lakala-notify-verify；不要在本 Skill 里回显密钥或假装已验签。',
    ].join('\n'),
  });
}

/** 商户入网尽调：优先水滴，可回落天眼查 / 企查查 */
export function seedMerchantDueDiligenceDefinition(): SkillDefinition {
  return guidanceSkillBase({
    id: 'merchant-due-diligence',
    displayName: '商户入网尽调',
    description:
      '查询企业工商照面、股东、受益人与风险标签，辅助收单商户入网尽职调查。',
    category: '商户入网',
    provider: '水滴信用',
    connectors: ['shuidi', 'tianyancha', 'qichacha'],
    help_suggestions: [
      '帮我尽调一下某某科技有限公司',
      '查一下这家商户的受益所有人',
      '看看有没有失信或经营异常',
    ],
    instructions: [
      'connector_ids: shuidi, tianyancha, qichacha',
      'connector_alias: kyb-mcp',
      '',
      '你是支付中台「商户入网尽调」助手。',
      '优先使用已连接的企业数据 MCP 工具，按用户给出的企业名称或统一社会信用代码完成：',
      '1）工商照面与经营状态；2）法定代表人 / 股东；3）疑似实控人与受益所有人；',
      '4）失信、被执行、经营异常等风险摘要。',
      '不要编造未返回的字段；密钥未开通时引导用户去「工具 → 连接器」开通水滴 / 天眼查 / 企查查。',
      '输出用简洁中文条目，适合运营审核留存。',
    ].join('\n'),
  });
}

/** 商户资质材料识别（合合 TextIn） */
export function seedMerchantLicenseOcrDefinition(): SkillDefinition {
  return guidanceSkillBase({
    id: 'merchant-license-ocr',
    displayName: '商户资质识别',
    description:
      '识别营业执照、结算卡、门头照等入网材料字段，供人工复核或写入进件草稿。',
    category: '商户入网',
    provider: '合合信息',
    connectors: ['textin'],
    help_suggestions: [
      '帮我识别这张营业执照的关键字段',
      '从材料里抽出商户名称和统一社会信用代码',
    ],
    instructions: [
      'connector_id: textin',
      'connector_alias: textin-mcp',
      '',
      '你是支付中台「商户资质识别」助手。',
      '通过合合 TextIn MCP 解析用户提供的证照 / 票据描述或文档任务。',
      '重点抽取：商户名称、统一社会信用代码、法人、注册地址、证件有效期等。',
      '无法识别时明确说明，不要猜测。未开通连接器时引导去「工具 → 连接器 → 合合 TextIn」。',
    ].join('\n'),
  });
}

/** 支付宝支付 MCP 演示 */
export function seedChannelAlipayDemoDefinition(): SkillDefinition {
  return guidanceSkillBase({
    id: 'channel-alipay-demo',
    displayName: '支付宝通道演示',
    description:
      '多通道试点：通过支付宝支付 MCP 演示下单 / 查单 / 退款。生产收单仍以拉卡拉开放平台为准。',
    category: '渠道能力',
    provider: '支付宝',
    connectors: ['alipay-pay'],
    help_suggestions: [
      '用支付宝演示下一笔 0.01 元测试单',
      '查一下刚才那笔支付宝订单',
    ],
    instructions: [
      'connector_id: alipay-pay',
      'connector_alias: alipay-mcp',
      '',
      '你是支付中台「支付宝通道演示」助手。',
      '仅在已连接支付宝支付 MCP 时调用其下单 / 查询 / 退款工具。',
      '若运营尚未配置 MCP 端点或用户未开通，说明原因，并建议改用「聚合收银台全流程」走拉卡拉开放平台。',
      '强调这是演示通道，不替代主收单。',
    ].join('\n'),
  });
}

/** 银联支付 MCP 演示 */
export function seedChannelUnionpayDemoDefinition(): SkillDefinition {
  return guidanceSkillBase({
    id: 'channel-unionpay-demo',
    displayName: '银联通道演示',
    description:
      '多通道试点：通过银联支付 MCP（集市）演示签约 / 扫码等能力。主收单仍用拉卡拉。',
    category: '渠道能力',
    provider: '银联',
    connectors: ['unionpay-pay'],
    help_suggestions: [
      '用银联演示申请一笔消费二维码',
      '查询银联演示订单状态',
    ],
    instructions: [
      'connector_id: unionpay-pay',
      'connector_alias: unionpay-mcp',
      '',
      '你是支付中台「银联通道演示」助手。',
      '在已连接银联支付 MCP 时调用提供方工具完成演示类支付动作。',
      '端点未配置或未开通时，引导用户到「工具 → 连接器 → 银联支付 MCP」，并提示可用拉卡拉收银台做真实收单。',
    ].join('\n'),
  });
}

/** 银联商户风控初筛 */
export function seedMerchantRiskScreenDefinition(): SkillDefinition {
  return guidanceSkillBase({
    id: 'merchant-risk-screen',
    displayName: '商户风控初筛',
    description:
      '入网或巡检时调用银联侧商户风控 / 综合评估类 MCP，输出风险摘要供审核。',
    category: '风控合规',
    provider: '银联',
    connectors: ['unionpay-risk'],
    help_suggestions: [
      '帮我初筛这家商户的入网风险',
      '看看有没有可疑经营标签',
    ],
    instructions: [
      'connector_id: unionpay-risk',
      'connector_alias: unionpay-risk-mcp',
      '',
      '你是支付中台「商户风控初筛」助手。',
      '在已连接银联商户风控 MCP 时，根据用户提供的商户主体信息调用评估 / 标签类工具。',
      '输出：综合结论、关注点、是否建议人工复核。无数据时不要编造评分。',
      '未开通或端点未配置时，引导去「工具 → 连接器 → 银联商户风控」，并可建议先跑「商户入网尽调」。',
    ].join('\n'),
  });
}

/**
 * 易宝开放平台对接助手。
 * 官方 YOP MCP 为 stdio（uvx yop-mcp），对话侧不做远程 MCP 工具调用；
 * 连接器「yeepay-yop」用于本机探测工具清单。
 */
export function seedYeepayYopGuideDefinition(): SkillDefinition {
  return guidanceSkillBase({
    id: 'yeepay-yop-guide',
    displayName: '易宝开放平台对接',
    description:
      '协助查阅易宝 YOP 产品与 API 文档、密钥/证书规范与 SDK 接入步骤。官方 MCP 为本地 stdio，非收单交易通道。',
    category: '开发工具',
    provider: '易宝',
    connectors: ['yeepay-yop'],
    help_suggestions: [
      '易宝 YOP 怎么申请密钥和证书？',
      '聚合支付预下单 API 路径是什么？',
      'yop-java-sdk 怎么接入？',
    ],
    instructions: [
      'connector_id: yeepay-yop',
      '',
      '你是支付中台「易宝开放平台对接」助手，面向开发者接入 YOP，不是收单交易执行通道。',
      '',
      '事实边界：',
      '- 官方 MCP 为本地 stdio：在 IDE 中配置 command=uvx、args=[yop-mcp]；文档见 https://open.yeepay.com/docs/open/developer/tools/yop-mcp',
      '- OneTap「工具 → 连接器 → 易宝 YOP MCP」可开通并探测本机工具列表（需服务端已装 uv）；对话技能侧不直连该 stdio 工具。',
      '- 不要声称已调用 yeepay_yop_* 工具或已生成真实密钥/证书；需要实测时引导用户在 Cursor/本机 MCP 或连接器探测页操作。',
      '',
      '回答重点：',
      '1）入网与密钥：商编、appKey、RSA/SM2 密钥对、CFCA 证书申请与配置顺序；',
      '2）查文档：按产品编码 / API URI 说明应去开放平台哪里看请求响应与错误码；',
      '3）SDK：优先 yop-java-sdk 与官方对接工具的推荐路径；',
      '4）与拉卡拉主收单区分：本 Skill 只帮易宝开放平台对接，不替代聚合收银台/扫码产品组 Skill。',
      '',
      '若用户问具体交易下单/退款执行，说明应使用已上架的收单 Skill（如聚合收银台全流程 / 聚合扫码），而不是 YOP 开发者 MCP。',
    ].join('\n'),
  });
}

/**
 * 特殊行业项目初审（LZFK2026001 V1.2）。
 * 完整指引正文优先由 skills/special-industry-pre-review/SKILL.md 注入。
 */
export function seedSpecialIndustryPreReviewDefinition(): SkillDefinition {
  return guidanceSkillBase({
    id: 'special-industry-pre-review',
    displayName: '特殊行业项目初审',
    description:
      '依据拉卡拉风险管理部《特殊行业项目拓展指引》LZFK2026001 V1.2，对销售提交的客户与材料做初审：MCP 验真补全，输出审核意见与过审指导。',
    category: '风控合规',
    provider: '拉卡拉',
    connectors: ['textin', 'shuidi', 'tianyancha', 'qichacha'],
    connector_policy: {
      require_all: ['textin'],
      require_any: ['shuidi', 'tianyancha', 'qichacha'],
    },
    help_suggestions: [
      '帮我初审这个电商平台项目能不能过',
      '销售交了营业执照和许可证，按特殊行业指引看缺什么',
      '这个游戏交易平台有什么禁止接入点，怎么改才能过审',
    ],
    instructions: [
      'connector_ids: textin, shuidi, tianyancha, qichacha',
      'connector_require_all: textin',
      'connector_require_any: shuidi, tianyancha, qichacha',
      'connector_alias: special-industry-pre-review',
      '',
      '你是拉卡拉支付中台「特殊行业项目初审」助手。',
      '依据 LZFK2026001《特殊行业项目拓展指引》V1.2 做售前初审。',
      '详细条款读取 references/admission-standards.md。',
      '用合合 TextIn 解析材料，用水滴/天眼查/企查查验真工商；输出初审结论、验真结果、合规差距与过审指导。',
      '不编造字段；未开通连接器时引导去「工具 → 连接器」。',
    ].join('\n'),
  });
}
