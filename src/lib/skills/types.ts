/** OxAgent 产品 Skill（对话中经连接器发起任务） */

export type SkillOption = {
  id: string;
  displayName: string;
  description: string;
  category: string;
  /** 提供商展示名；可空 */
  provider?: string;
  /** 依赖的连接器 id（如 lakala-open） */
  connectors?: string[];
  /** 就绪策略；缺省对 connectors 全部 AND */
  connector_policy?: {
    require_all?: string[];
    require_any?: string[];
  };
  /** 新任务页示例话术 */
  helpSuggestions?: string[];
  /** 包内可预览 HTML（相对路径） */
  packageHtml?: string[];
};

export type SkillPendingAction = {
  /** 工具 id（模板 Skill 常见 counter_order_close / refund_create；组装 Skill 为任意 tool.id） */
  action: string;
  params: Record<string, unknown>;
  summary: string;
};

export type AgentJobStatus =
  | 'running'
  | 'awaiting_confirm'
  | 'awaiting_input'
  | 'completed'
  | 'cancelled'
  | 'failed';

export type AgentJobStepStatus =
  | 'pending'
  | 'running'
  | 'done'
  | 'skipped'
  | 'failed'
  | 'awaiting_confirm'
  | 'awaiting_input';

/** 缺参暂停时给用户填的一项 */
export type SkillInputField = {
  /** 报文参数名 */
  key: string;
  /** 中文字段名 */
  label: string;
  description: string;
};

/** 多方案暂停时的一项选择 */
export type SkillUserChoice = {
  id: string;
  label: string;
  description?: string;
  /** 选中后优先执行的工具 */
  toolId?: string;
  /** 选中后写入上下文的键值 */
  values?: Record<string, string>;
};

/** upload：一个附件槽位（如营业执照 / 表格 A） */
export type SkillUploadSlot = {
  id: string;
  label: string;
  description?: string;
  /** 写入上下文的键（可含 a|b 组） */
  keys: string[];
  /** 本槽 accept；缺省用 request.accept */
  accept?: string;
  required?: boolean;
};

/**
 * 任务可恢复交互：缺参补录 / 多方案选择 / 上传附件等。
 * 状态仍用 awaiting_input，由 kind 区分控件形态。
 */
export type SkillUserRequest = {
  kind: 'fill' | 'choose' | 'upload';
  title: string;
  description?: string;
  toolId?: string;
  toolLabel?: string;
  fields?: SkillInputField[];
  choices?: SkillUserChoice[];
  /** upload：分类型槽位；有值时优先于单文件 fields */
  slots?: SkillUploadSlot[];
  /** upload：默认 accept（槽位未单独指定时） */
  accept?: string;
  /** upload：兼容旧逻辑；多槽位时等于 slots.length */
  maxFiles?: number;
};

export type AgentJobStep = {
  id: string;
  toolId: string;
  label: string;
  status: AgentJobStepStatus;
  /** 步骤结果短摘要 */
  note?: string;
};

/** 多步长任务（AgentLoop）；刷新后可 resume */
export type AgentJob = {
  id: string;
  goal: string;
  skillId: string;
  status: AgentJobStatus;
  steps: AgentJobStep[];
  /** 下一个待执行步骤下标 */
  cursor: number;
  /** 与 SkillContext.pending 同步；写操作确认门 */
  pending?: SkillPendingAction | null;
  /** 可恢复交互：缺参 / 多方案等，提交后从 cursor 继续 */
  inputRequest?: SkillUserRequest | null;
  /** 对账查询已消耗的轮询毫秒（跨自动续跑累计） */
  pollSpentMs?: number;
  /** 已安排的自动续跑次数 */
  autoResumeCount?: number;
  createdAt: string;
  updatedAt: string;
};

/** 会话内 Skill 上下文（单号串联；由前端回传） */
export type SkillContext = {
  merchant_no?: string;
  out_order_no?: string;
  pay_order_no?: string;
  total_amount?: number;
  out_refund_no?: string;
  refund_no?: string;
  refund_status?: string;
  counter_url?: string;
  /** 下载中心 / 对账任务 */
  taskId?: string;
  taskType?: string;
  startDate?: string;
  endDate?: string;
  filePath?: string;
  fileName?: string;
  /** OSS 临时凭证（摘要展示需脱敏） */
  securityToken?: string;
  accessKeyId?: string;
  accessKeySecret?: string;
  bucketName?: string;
  endPoint?: string;
  regionId?: string;
  expiration?: string;
  /** 已加载的对账文件（相对站点根路径） */
  filePublicUrl?: string;
  /** 对比用第二份表格 */
  filePublicUrlB?: string;
  fileLocalPathB?: string;
  compareFilePublicUrl?: string;
  fileSize?: number;
  filePreview?: string;
  contentType?: string;
  /** HTML 报告产物（产物型 Skill spreadsheet-html-report / compare 写入） */
  reportPublicUrl?: string;
  reportFileName?: string;
  reportTitle?: string;
  reportRowCount?: number;
  /** 表格问答画像 */
  sheetAnalysisMarkdown?: string;
  sheetRowCount?: number;
  /** 链接读取 */
  linkUrl?: string;
  linkTitle?: string;
  linkContent?: string;
  /** 单步写操作确认（与 job.pending 同步） */
  pending?: SkillPendingAction | null;
  /** 多步长任务（AgentLoop）；刷新后可 resume */
  job?: AgentJob | null;
  /**
   * 通用 Agent Memory（与业务无关）：槽位 + 近期工具摘要。
   * 由编排内核读写；前端随 context 回传即可。
   */
  agentMemory?: {
    slots: Record<string, string>;
    recentTools: Array<{
      at: string;
      toolId: string;
      label?: string;
      ok: boolean;
      code?: string;
      error?: string;
      producedKeys?: string[];
    }>;
  };
  /**
   * 会话交付产物登记（多份；按账单区间取回）。
   * 新交付只清工作槽位，不清本列表。
   */
  artifacts?: Array<{
    id: string;
    kind: 'spreadsheet' | 'html_report' | 'file';
    skillId?: string;
    filePublicUrl: string;
    fileName?: string;
    fileSize?: number;
    startDate?: string;
    endDate?: string;
    taskType?: string;
    taskId?: string;
    reportPublicUrl?: string;
    reportTitle?: string;
    createdAt: string;
  }>;
  /**
   * 澄清态：缺少年份/类型时挂起原话术，下一轮补参后拼回完整目标再申请。
   */
  pendingClarify?: {
    reason: string;
    originalMessage: string;
  } | null;
};

export type SkillToolResult = {
  tool: string;
  apiId: string;
  ok: boolean;
  code?: string;
  msg?: string;
  /** 脱敏后的业务数据摘要 */
  summary?: Record<string, unknown>;
  error?: string;
  /** 档案必填未齐。有值时任务暂停补参，不算失败。 */
  missingFields?: SkillInputField[];
};

export type SkillTurnResult = {
  handled: boolean;
  /** false 时由调用方回退普通 RAG */
  content?: string;
  context?: SkillContext;
  tools?: SkillToolResult[];
  steps?: string[];
  /** 可点击快捷选项（前端渲染为选项卡） */
  suggestions?: string[];
  /** OneTap 凭证来源：默认组合 / 体验参数回退 */
  credentialSource?: 'profile' | 'experience';
  /** 回退体验参数等提示文案（展示给用户） */
  credentialTip?: string;
  /**
   * 账单等工作流：本轮未交付完成，前端应静默再发一轮，不必等用户点「继续」。
   */
  autoContinue?: boolean;
  /** 成功加载文件后，前端打开右侧预览 */
  chatPreview?: {
    type: 'spreadsheet' | 'link' | 'pdf' | 'markdown';
    title: string;
    url: string;
  };
};

/** OneTap / 管理试跑传入的执行凭证绑定 */
export type SkillCredentialBinding = {
  ownerUserId: string;
  profileId?: number | null;
  /**
   * 本轮网关环境：话术意图 > 连接器页切换偏好 > 默认测试。
   * 出站时覆盖凭证 env，与选中的凭证组合一致。
   */
  gatewayEnv?: 'test' | 'prod' | null;
  /** 实际绑定的拉卡拉连接器 id（执行详情展示） */
  lakalaConnectorId?: string | null;
};
