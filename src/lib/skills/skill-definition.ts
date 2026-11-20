/**
 * Skill 结构化定义（可入库、可管理端编辑）
 */

import type { RagKnowledgeDomain } from '@/lib/rag-knowledge-domains';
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
    | 'today_yyyymmdd';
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
   * 可选：开放平台 path。当 api_id 与档案不一致（导入自动分配 id）时，
   * 执行/种子可按 path 解析已上架档案，避免写死随机 api_id。
   */
  api_path?: string;
  /**
   * 执行器：缺省 platform_debug（开放平台签名调用）；
   * file_loader 使用会话 OSS STS + filePath 拉对象，不经开放平台 HTTP。
   */
  executor?: 'platform_debug' | 'file_loader';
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

export type SkillDefinition = {
  id: string;
  displayName: string;
  description: string;
  category: string;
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
   * 指导类 Skill 的知识库策略（无 tools 时生效）：
   * - off：仅包内 instructions
   * - on_demand：默认；API/文档类问题才检索
   * - always：每轮都检索（旧行为）
   */
  rag_mode?: SkillRagMode;
  /** 触发 RAG 时收窄的知识域；缺省用 Agent 全局配置 */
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
  max_amount_fen: number;
  tools: SkillToolDefinition[];
  help_suggestions: string[];
};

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
    def.id === 'recon-download-center'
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
        def.id === 'recon-download-center'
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
}): SkillDefinition {
  return {
    id: partial.id,
    displayName: partial.displayName,
    description: partial.description || '',
    category: partial.category || 'custom',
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

/** 收银台闭环种子（与现行行为对齐） */
export function seedCounterCheckoutDefinition(): SkillDefinition {
  return {
    id: 'counter-checkout',
    displayName: '收银台闭环',
    description:
      '下单、查支付、关单、退款、查退款（测试环境，复用默认调试参数）',
    category: 'counter',
    kind: 'template',
    template: 'counter-checkout',
    source: 'builtin_template',
    logo: '',
    enabled: true,
    published: false,
    env: 'test',
    max_amount_fen: 100,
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
        side_effect: 'write',
        require_confirm: false,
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
        side_effect: 'write',
        require_confirm: true,
        triggers: ['退款', '退货'],
        params: {
          merchant_no: { type: 'debug' },
          term_no: { type: 'debug' },
          out_refund_no: { type: 'generate', generate: 'out_refund_no' },
          refund_amount: {
            type: 'context',
            contextKey: 'total_amount',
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
 * 财务对账（下载中心）种子：组装型，工具只绑档案 api_id，无硬编码 runner。
 * 导入文档 1624/1625 后，请把档案 api_id 改成下列值，或在管理端改 Skill 工具绑定。
 */
export function seedReconDownloadCenterDefinition(): SkillDefinition {
  return {
    id: 'recon-download-center',
    displayName: '财务对账（下载中心）',
    description:
      '官方场景 Skill：申请/查询对账任务 → OSS 凭证 → 拉取文件并在右侧打开表格预览（自动交付）。输入/枚举/约束见 SKILL.md。',
    category: 'recon',
    kind: 'assembled',
    source: 'platform_assembled',
    version: '0.3.8',
    logo: '',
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

/**
 * 产物型系统预置 Skill：表格 → HTML 报告（与对账编排解耦）。
 */
export function seedSpreadsheetHtmlReportDefinition(): SkillDefinition {
  return {
    id: 'spreadsheet-html-report',
    displayName: '表格 HTML 报告',
    description:
      '产物型系统预置 Skill：将会话中已落地的 xlsx/csv 生成可视化 HTML 报告（汇总/趋势/分布/明细）。先由对账等 Skill 拉取文件，再选用本 Skill。',
    category: 'artifact',
    kind: 'artifact',
    source: 'builtin_template',
    version: '0.1.1',
    logo: '',
    enabled: false,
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
      '【类型】产物型 artifact：不调开放平台 API，基于会话 filePublicUrl/fileLocalPath 生成 HTML。',
      '【输入】filePublicUrl 或 fileLocalPath（通常来自对账 Skill）；可选 fileName、taskType。',
      '【工具】render_html_report → reportPublicUrl（/uploads/reports/）。',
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
    category: 'artifact',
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
    category: 'artifact',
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
    category: 'artifact',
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
