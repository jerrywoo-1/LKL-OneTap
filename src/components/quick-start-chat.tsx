'use client';

import { useState, useRef, useEffect, useCallback, useMemo } from 'react';
import { SkillInputSheet } from '@/components/chat/skill-input-sheet';
import { Button } from '@/components/ui/button';
import { Label } from '@/components/ui/label';
import { ScrollArea } from '@/components/ui/scroll-area';
import { Skeleton } from '@/components/ui/skeleton';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { Checkbox } from '@/components/ui/checkbox';
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from '@/components/ui/tooltip';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import { Input } from '@/components/ui/input';
import { Textarea } from '@/components/ui/textarea';
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetFooter,
  SheetHeader,
  SheetTitle,
} from '@/components/ui/sheet';
import { logAiConsultation, submitActivityFeedback, type UserFeedbackValue } from '@/lib/activity-logger';
import { dedupeAssistantReply, extractStreamDelta } from '@/lib/stream-delta';
import { isSilentChatAction, shouldReplaceLastAssistant } from '@/lib/chat-silent-action';
import {
  buildMessageWithQuote,
  extractUploadFileFromText,
  applyQuotedFileToSkillContext,
  quotePreviewLine,
  type ChatMessageQuote,
} from '@/lib/chat-message-quote';
import { messageWantsHtmlReport } from '@/lib/skills/html-report-intent';
import {
  AUTO_SKILL_ID,
  NONE_SKILL_ID,
  SPREADSHEET_HTML_REPORT_SKILL_ID,
} from '@/lib/skills/constants';
import { requestCloseChatPreview, requestOpenChatPreview, subscribeChatPreviewOpen } from '@/lib/chat-preview-bus';
import { ChatWithPreviewLayout } from '@/components/chat/chat-with-preview-layout';
import { parseSmartChatSsePayload, type CozeStreamStatus, type RagTrace } from '@/lib/coze-stream-status';
import { ChatStreamStatusIndicator } from '@/components/chat-stream-status-indicator';
import { RagTracePanel } from '@/components/rag-trace-panel';
import {
  TaskDeliveryCard,
  fmtDay,
  taskTypeLabel,
} from '@/components/chat/task-delivery-card';
import { AiMessageActions } from '@/components/ai-message-actions';
import { AiMessageMarkdown } from '@/components/chat/ai-message-markdown';
import {
  ChatComposerConfigBar,
  CHAT_MAIN_COLUMN_CLASS,
} from '@/components/chat/chat-composer-config-bar';
import { SkillBrowseRail } from '@/components/chat/skill-browse-rail';
import { ChatModelPicker } from '@/components/chat-model-picker';
import { ChatHistoryPanel } from '@/components/chat-history-panel';
import { ChatSkillPicker } from '@/components/chat-skill-picker';
import { AgentAvatar } from '@/components/chat/agent-avatar';
import { UserAvatar } from '@/components/chat/user-avatar';
import type { SkillContext, SkillOption } from '@/lib/skills/types';
import {
  OPEN_LAST_DELIVERY_ACTION,
  buildDeliveryPreviewFromContext,
  buildDeliverySnapshot,
  embedDeliverySnapshotInContent,
  getDeliveryFilePublicUrl,
  hydrateAssistantDeliveryContent,
  isDeliveryAssistantContent,
  sanitizeSkillContextForPersist,
} from '@/lib/skills/skill-delivery-persist';
import { useChatSessions, QUICK_START_CHANNEL, ONETAP_CHANNEL, type LoadedChatSession } from '@/hooks/use-chat-sessions';
import {
  fetchAiAgentOptions,
  readLocalSessionCache,
  replaceLastAssistantMessageApi,
  patchLocalSessionCozeConversation,
  patchLocalSessionSkillState,
  updateChatSessionCozeConversationApi,
  updateChatSessionSkillStateApi,
  upsertLocalSession,
  type AiAgentOption,
} from '@/lib/chat-session-client';
import type { ChatWorkspace } from '@/lib/chat-workspace';
import type { ChatSessionChannel } from '@/types/chat-session';
import { canSwitchAmongAgents } from '@/lib/session-agent';
import { useAuth } from '@/contexts/auth-context';
import { toast } from 'sonner';
import { ChatAttachmentChips } from '@/components/chat-attachment-chips';
import {
  attachmentAcceptAttribute,
  fileToChatAttachment,
  MAX_CHAT_ATTACHMENTS,
  type ChatAttachment,
} from '@/lib/chat-attachments';
import { 
  Sparkles,
  FileText,
  Target,
  Code,
  AlertCircle,
  Info,
  CreditCard,
  ShoppingCart,
  RotateCcw,
  Wallet,
  Loader2,
  ClipboardList,
  Building2,
  Smartphone,
  Users,
  TrendingUp,
  ArrowUpRight,
  PanelLeft,
  MousePointerClick,
  PanelLeftClose,
  History,
  Plus,
  Wrench,
  ArrowUp,
  FileSpreadsheet,
  Quote,
  X,
} from 'lucide-react';
import { cn } from '@/lib/utils';
import type { ApiDocument } from '@/types/api-docs';
import { loadRecentApiDebugIds } from '@/lib/api-recent-debug';
import type { BusinessScenario } from '@/data/business-scenarios';
import {
  buildHomeFaqSuggestions,
  HOME_UTILITY_ENTRIES,
  type HomeFaqSuggestion,
  type HomeUtilityEntry,
  type HomeUtilityIcon,
} from '@/lib/home-welcome-entries';
import { apiPath } from '@/lib/app-base-path';
import { preferPackageConsoleHtml } from '@/lib/skills/package-html-link';

/** 工作区偏窄时自动收起左侧任务列表（像素，基于聊天根容器宽） */
const WORKSPACE_SAFE_WITH_PREVIEW = 1100;
const WORKSPACE_SAFE_NO_PREVIEW = 960;


// 行业分类数据（级联）
const industryCategories = [
  {
    value: 'catering_entertainment',
    label: '餐饮娱乐',
    children: [
      { value: 'entity_catering', label: '实体餐饮' },
      { value: 'takeout_platform', label: '外卖平台' },
      { value: 'local_life_platform', label: '本地生活平台' },
      { value: 'media_subscription', label: '媒体订阅' },
      { value: 'dating_social', label: '婚恋社交' },
      { value: 'live_voice', label: '直播语音' },
      { value: 'online_gaming', label: '网络游戏' },
      { value: 'lottery', label: '彩票' },
      { value: 'leisure_entertainment', label: '休闲娱乐' },
      { value: 'amusement_gaming', label: '游乐游艺' },
      { value: 'sports_competition', label: '赛事竞技' },
      { value: 'sports_fitness', label: '运动健身' },
    ]
  },
  {
    value: 'retail',
    label: '商超零售',
    children: [
      { value: 'retail_ecommerce', label: '零售电商' },
      { value: 'physical_retail', label: '实体零售' },
      { value: 'market', label: '集市' },
      { value: 'shopping_center', label: '商业综合体/购物中心' },
      { value: 'agricultural_trade', label: '农贸农批' },
      { value: 'wholesale_supply', label: '批发/供应链' },
      { value: 'vending_machine', label: '自动售货' },
      { value: 'recycling', label: '回收' },
    ]
  },
  {
    value: 'transportation',
    label: '交通出行',
    children: [
      { value: 'ticket_booking', label: '票务预订' },
      { value: 'public_transport', label: '公共交通' },
      { value: 'shared_mobility', label: '共享出行' },
      { value: 'taxi_rental', label: '打车租车' },
      { value: 'parking_toll', label: '停车/通行缴费' },
      { value: 'gas_station', label: '加油' },
      { value: 'charging_service', label: '充电服务' },
    ]
  },
  {
    value: 'automotive',
    label: '汽车行业',
    children: [
      { value: 'auto_aftermarket', label: '汽车后市场' },
      { value: 'vehicle_sales', label: '整车销售' },
      { value: 'auto_parts', label: '汽配供应' },
    ]
  },
  {
    value: 'hotel_tourism',
    label: '酒店旅游',
    children: [
      { value: 'hotel', label: '酒店' },
      { value: 'scenic_spot', label: '景区' },
      { value: 'exhibition', label: '会展' },
      { value: 'travel_agency', label: '旅行社/商旅' },
    ]
  },
  {
    value: 'education_medical',
    label: '教育医疗',
    children: [
      { value: 'medical_consultation', label: '医疗问诊' },
      { value: 'pharmaceutical', label: '医药/保健/医疗器械' },
      { value: 'medical_aesthetics', label: '医美' },
      { value: 'training_education', label: '教培教考' },
      { value: 'campus_life', label: '校园生活' },
      { value: 'private_school', label: '私立学校' },
      { value: 'public_school', label: '公立学校' },
    ]
  },
  {
    value: 'financial_services',
    label: '金融服务',
    children: [
      { value: 'bank', label: '银行' },
      { value: 'insurance', label: '保险' },
      { value: 'finance_factoring', label: '金融/保理' },
      { value: 'financial_leasing', label: '融资租赁' },
    ]
  },
  {
    value: 'logistics',
    label: '仓储物流',
    children: [
      { value: 'express', label: '快递' },
      { value: 'freight', label: '货运' },
      { value: 'express_cabinet', label: '快递货柜' },
      { value: 'port_warehouse', label: '港口仓储' },
    ]
  },
  {
    value: 'government_civil',
    label: '政务民生',
    children: [
      { value: 'home_decoration', label: '家装/建材' },
      { value: 'domestic_service', label: '家政/婚庆服务/摄影服务' },
      { value: 'funeral_service', label: '丧仪殡葬服务' },
      { value: 'shared_equipment', label: '共享设备' },
      { value: 'life_service', label: '生活服务' },
      { value: 'utility_payment', label: '缴费充值' },
      { value: 'property_management', label: '物业管理' },
      { value: 'real_estate', label: '房产租赁/销售' },
      { value: 'construction', label: '建筑工程' },
      { value: 'government_service', label: '政务服务' },
      { value: 'hr_legal_tax', label: '人力/法律/财税' },
      { value: 'social_security', label: '社保缴纳' },
    ]
  },
  {
    value: 'other_industry',
    label: '其他行业',
    children: [
      { value: 'software_service', label: '软件服务' },
      { value: 'digital_collectibles', label: '数字藏品' },
      { value: 'religion', label: '宗教' },
      { value: 'pet_service', label: '宠物服务' },
    ]
  },
  {
    value: 'fourth_party',
    label: '四方机构',
    children: [
      { value: 'fourth_party_org', label: '四方机构' },
    ]
  },
];

// 支付需求选项
const paymentNeedsOptions = [
  { value: 'scan_pay', label: '扫码支付' },
  { value: 'counter', label: '收银台' },
  { value: 'h5_pay', label: 'H5支付' },
  { value: 'app_pay', label: 'APP支付' },
  { value: 'mini_program', label: '小程序支付' },
  { value: 'ledger', label: '分账' },
  { value: 'refund', label: '退款' },
  { value: 'withdraw', label: '提现' },
];

// 软件载体选项（多选）
const platformOptions = [
  { value: 'pc_web', label: 'PC网页' },
  { value: 'mobile_web', label: '移动网页' },
  { value: 'app', label: 'APP' },
  { value: 'mini_program', label: '小程序' },
  { value: 'pos', label: 'POS机' },
  { value: 'smart_device', label: '智能硬件' },
];

// 账户需求选项
const accountTypeOptions = [
  { value: 'single', label: '单商户' },
  { value: 'multi', label: '多商户' },
  { value: 'chain', label: '连锁门店' },
  { value: 'platform', label: '平台商户' },
];

// 交易量选项
const transactionVolumeOptions = [
  { value: 'low', label: '日均 <100笔' },
  { value: 'medium', label: '日均 100-1000笔' },
  { value: 'high', label: '日均 1000-10000笔' },
  { value: 'very_high', label: '日均 >10000笔' },
];

/** 固定两行文案高度（leading-5 × 2 = h-10），超出省略号 */
const WELCOME_ENTRY_TEXT_HEIGHT = 'h-10';
const welcomeEntryCardClass =
  'flex h-[4.5rem] items-center gap-2 px-4 rounded-xl border border-border bg-white dark:bg-muted hover:bg-gray-50 dark:hover:bg-muted/80 hover:border-primary/50 transition-all duration-200 text-left group shadow-sm';
const welcomeEntryIconClass =
  'flex shrink-0 items-center justify-center text-muted-foreground group-hover:text-primary transition-colors';
const welcomeEntryLabelWrapClass = `flex min-w-0 flex-1 ${WELCOME_ENTRY_TEXT_HEIGHT} items-center`;
const welcomeEntryLabelClass =
  'w-full text-sm leading-5 text-foreground/80 group-hover:text-foreground transition-colors line-clamp-2 overflow-hidden';

// 消息类型
interface Message {
  id: string;
  role: 'user' | 'assistant';
  content: string;
  isStreaming?: boolean;
  attachments?: ChatAttachment[];
  activityLogId?: number;
  userFeedback?: UserFeedbackValue | null;
  feedbackContent?: string | null;
  streamStatus?: CozeStreamStatus;
  streamStartedAt?: number;
  ragTrace?: RagTrace;
  /** Skill / 引导用的可点击快捷选项 */
  suggestions?: string[];
  /**
   * 本条消息完成交付时的上下文快照。
   * 用于后续追问后仍保留交付卡片，而不是退回原始 Markdown。
   */
  deliveryContext?: SkillContext;
  /** 写操作待确认：确认后原地替换，不新开对话轮次 */
  awaitingConfirm?: boolean;
  /** 用户本条附带的历史消息引用（仅展示） */
  quote?: ChatMessageQuote;
};

// 表单数据类型
interface OnboardingForm {
  industryCategory: string;      // 行业大类
  industrySubCategory: string;   // 行业小类
  paymentNeeds: string[];
  platforms: string[];           // 软件载体（多选）
  accountType: string;
  transactionVolume: string;
  scenario: string;
}

/** 待确认操作 → 业务摘要（不把原始参数直接甩给用户） */
function pendingFacts(
  params: Record<string, unknown>
): Array<[string, string]> {
  const out: Array<[string, string]> = [];
  const start = fmtDay(params.startDate);
  const end = fmtDay(params.endDate) || start;
  if (start) out.push(['账期', end && end !== start ? `${start} ~ ${end}` : start]);
  if (params.taskType) out.push(['类型', taskTypeLabel(params.taskType)]);
  if (params.merIds) out.push(['商户号', String(params.merIds)]);
  if (params.orgNos) out.push(['机构号', String(params.orgNos)]);
  if (params.out_order_no) out.push(['订单号', String(params.out_order_no)]);
  if (params.pay_order_no) out.push(['支付单号', String(params.pay_order_no)]);
  if (params.refund_amount != null) {
    out.push(['退款金额', `${params.refund_amount} 分`]);
  } else if (params.total_amount != null) {
    out.push(['金额', `${params.total_amount} 分`]);
  }
  return out;
}

function renderFaqIcon(source: HomeFaqSuggestion['source'], index: number) {
  const evergreenIcons = [
    Sparkles,
    CreditCard,
    Code,
    ShoppingCart,
    RotateCcw,
    FileText,
    Target,
    Wallet,
  ];
  const scenarioIcons = [FileText, AlertCircle, Info];
  const apiIcons = [Code, Target, Wrench];
  const pool =
    source === 'evergreen'
      ? evergreenIcons
      : source === 'scenario'
        ? scenarioIcons
        : apiIcons;
  const Icon = pool[index % pool.length];
  return <Icon className="w-4 h-4" />;
}

function renderUtilityIcon(icon: HomeUtilityIcon) {
  switch (icon) {
    case 'clipboard':
      return <ClipboardList className="w-4 h-4" />;
    case 'store':
      return <Building2 className="w-4 h-4" />;
    case 'credit_card':
      return <CreditCard className="w-4 h-4" />;
    case 'wrench':
      return <Wrench className="w-4 h-4" />;
    case 'target':
      return <Target className="w-4 h-4" />;
    default:
      return <ClipboardList className="w-4 h-4" />;
  }
}

interface QuickStartChatProps {
  apiDocuments: ApiDocument[];
  businessScenarios?: BusinessScenario[];
  onGotoApi: (apiId: string) => void;
  onGotoScenario: (scenarioId: string) => void;
  onGotoApiCategory: (categoryId: string) => void;
  onGotoSign?: () => void;
  /** 默认开发者平台；OneTap 走独立会话表 */
  workspace?: ChatWorkspace;
  channel?: ChatSessionChannel;
  /** onetap：弱化 API/场景引导，面向 AI 作业台 */
  variant?: 'home' | 'onetap';
}

export function QuickStartChat({
  apiDocuments,
  businessScenarios = [],
  onGotoApi, 
  onGotoScenario,
  onGotoApiCategory,
  onGotoSign,
  workspace = 'developer',
  channel = QUICK_START_CHANNEL,
  variant = 'home',
}: QuickStartChatProps) {
  const { user } = useAuth();
  const isOneTap = variant === 'onetap' || workspace === 'onetap';
  const sessionChannel = isOneTap ? ONETAP_CHANNEL : channel;
  const sessionWorkspace: ChatWorkspace = isOneTap ? 'onetap' : workspace;

  const recommendedQuestions = useMemo(
    () =>
      isOneTap
        ? []
        : buildHomeFaqSuggestions(
            apiDocuments,
            loadRecentApiDebugIds(),
            businessScenarios.length > 0 ? businessScenarios : undefined
          ),
    [apiDocuments, businessScenarios, isOneTap]
  );
  const {
    sessions: chatSessionList,
    activeSessionId,
    loading: sessionsLoading,
    isLoggedIn,
    useLocalFallback,
    loadSession,
    startNewSession,
    deleteSession,
    renameSession,
    setSessionPinned,
    ensureSession,
    persistExchange,
    setSessionExternalId,
    draftAiChannelCode,
    setDraftAiChannelCode,
  } = useChatSessions(sessionChannel, true, sessionWorkspace);
  const [agentOptions, setAgentOptions] = useState<AiAgentOption[]>([]);
  const canSwitchAgent = canSwitchAmongAgents(agentOptions.length);
  const [skillOptions, setSkillOptions] = useState<SkillOption[]>([]);
  const [selectedSkillId, setSelectedSkillId] = useState<string>(AUTO_SKILL_ID);
  /** 连接器开通状态：用于 Skill 依赖提示 */
  const [connectorReadyById, setConnectorReadyById] = useState<
    Record<string, { name: string; ready: boolean }>
  >({});
  /** 新任务页选中的分类；recommend 表示不锁定 Skill */
  const [taskChipId, setTaskChipId] = useState<string>('recommend');
  /** 已锁定技能后默认收起上方芯片，避免与输入区技能选择重复；点「浏览技能」再展开 */
  const [skillBrowseOpen, setSkillBrowseOpen] = useState(true);
  const taskPrompts = useMemo(() => {
    const fallback = [
      '帮我生成昨天的交易汇总对账单并打开预览',
      '这张表一共多少行、金额合计多少',
      '根据刚才的对账文件生成 HTML 报告',
      '帮我读一下这个开放文档链接',
    ];
    if (taskChipId === 'recommend') {
      const picked: string[] = [];
      for (const skill of skillOptions) {
        const first = skill.helpSuggestions?.find((item) => item.trim());
        if (first && !picked.includes(first)) picked.push(first);
        if (picked.length >= 3) break;
      }
      return picked.length > 0 ? picked : fallback.slice(0, 3);
    }
    const skill = skillOptions.find((item) => item.id === taskChipId);
    const own = (skill?.helpSuggestions || []).filter((item) => item.trim()).slice(0, 5);
    return own.length > 0 ? own : fallback.slice(0, 5);
  }, [skillOptions, taskChipId]);
  const [skillContext, setSkillContext] = useState<SkillContext | null>(null);
  const skillContextRef = useRef<SkillContext | null>(null);
  const [inputSheetOpen, setInputSheetOpen] = useState(false);
  const inputRequest =
    skillContext?.job?.status === 'awaiting_input'
      ? skillContext.job.inputRequest
      : null;
  const confirmPending = skillContext?.pending ?? null;
  const inputSignature = inputRequest
    ? `${skillContext?.job?.updatedAt || ''}:${inputRequest.kind}:${(
        inputRequest.fields || []
      )
        .map((field) => field.key)
        .join(',')}:${(inputRequest.choices || [])
        .map((c) => c.id)
        .join(',')}:${(inputRequest.slots || [])
        .map((slot) => slot.id)
        .join(',')}`
    : '';
  const confirmSignature = confirmPending
    ? `${confirmPending.action}:${confirmPending.summary}:${JSON.stringify(
        confirmPending.params || {}
      )}`
    : '';
  useEffect(() => {
    if (inputSignature || confirmSignature) setInputSheetOpen(true);
  }, [inputSignature, confirmSignature]);
  const interactionReady = Boolean(
    (inputRequest?.kind === 'fill' && (inputRequest.fields?.length || 0) > 0) ||
      (inputRequest?.kind === 'choose' &&
        (inputRequest.choices?.length || 0) > 0) ||
      (inputRequest?.kind === 'upload' &&
        ((inputRequest.slots?.length || 0) > 0 ||
          (inputRequest.fields?.length || 0) > 0))
  );
  /** 补参 / 选择 / 上传 / 确认 浮层打开时：锁会话内任务按钮与底栏 */
  const inputSheetActive =
    inputSheetOpen && (interactionReady || Boolean(confirmPending));
  const confirmSheetOpen = inputSheetOpen && Boolean(confirmPending);
  const confirmTitle = (
    confirmPending?.summary || '写操作'
  ).replace(/\s*\([^)]*\)\s*$/, '');
  const confirmFacts = confirmPending?.params
    ? pendingFacts(confirmPending.params)
    : [];
  const submitSkillUserAction = (payload: {
    kind: 'fill' | 'choose' | 'upload';
    values?: Record<string, string>;
    choiceId?: string;
  }) => {
    const base = {
      ...(skillContextRef.current || {}),
    } as Record<string, unknown>;
    if (payload.kind === 'fill' || payload.kind === 'upload') {
      for (const [key, value] of Object.entries(payload.values || {})) {
        const trimmed = value.trim();
        if (trimmed) base[key] = trimmed;
      }
      if (payload.kind === 'upload' && payload.values?.fileSize) {
        const size = Number(payload.values.fileSize);
        if (Number.isFinite(size)) base.fileSize = size;
      }
    } else {
      const choice = inputRequest?.choices?.find((c) => c.id === payload.choiceId);
      if (choice?.values) {
        for (const [key, value] of Object.entries(choice.values)) {
          if (value.trim()) base[key] = value.trim();
        }
      }
      if (choice?.toolId) base.__chosenToolId = choice.toolId;
    }
    const next = base as SkillContext;
    skillContextRef.current = next;
    setSkillContext(next);
    setInputSheetOpen(false);
    void handleSendRef.current?.('继续', undefined, { silent: true });
  };
  const handleSendRef = useRef<
    | ((
        text?: string,
        aiHint?: string,
        sendOptions?: { silent?: boolean }
      ) => Promise<void>)
    | null
  >(null);
  /** 账单轮询未完成：等本轮 loading 结束后静默再发「自动继续」 */
  const pendingAutoContinueRef = useRef(false);
  /** 进会话异步恢复预览时，避免切走会话后仍打开旧文件 */
  const deliveryRestoreGenRef = useRef(0);
  const [selectedModelId, setSelectedModelId] = useState<string | null>(null);
  const [onboardingOpen, setOnboardingOpen] = useState(false);
  const [sessionDrawerOpen, setSessionDrawerOpen] = useState(false);
  const [isMobileViewport, setIsMobileViewport] = useState(false);
  const [workspaceWidth, setWorkspaceWidth] = useState(0);
  const [previewOpen, setPreviewOpen] = useState(false);
  /** 手动覆盖自动收起：expanded 强制展开，collapsed 强制收起 */
  const [sessionRailManual, setSessionRailManual] = useState<
    'auto' | 'expanded' | 'collapsed'
  >('auto');
  const workspaceRootRef = useRef<HTMLDivElement>(null);
  const [inputValue, setInputValue] = useState('');
  const [quotedMessage, setQuotedMessage] = useState<ChatMessageQuote | null>(
    null
  );
  const [messages, setMessages] = useState<Message[]>([]);
  const [isLoading, setIsLoading] = useState(false);
  const isLoadingRef = useRef(false);
  const [pendingAttachments, setPendingAttachments] = useState<ChatAttachment[]>([]);
  const [isDragOverComposer, setIsDragOverComposer] = useState(false);
  /** 扣子 / OxAgent 记忆模式：是否将本对话历史参与推理 */
  const [memoryModeEnabled, setMemoryModeEnabled] = useState(true);
  const [historyReady, setHistoryReady] = useState(false);
  /** 切换任务加载历史时展示骨架屏，避免旧消息 smooth 滚一遍 */
  const [sessionContentLoading, setSessionContentLoading] = useState(false);
  const inputRef = useRef<HTMLTextAreaElement>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const messagesEndRef = useRef<HTMLDivElement>(null);
  /** 切任务 / 首屏灌入历史后滚到底用 instant，不用 smooth */
  const pendingInstantScrollRef = useRef(false);
  const messagesRef = useRef<Message[]>([]);
  messagesRef.current = messages;

  const activeSession = useMemo(
    () => chatSessionList.find((s) => s.id === activeSessionId) ?? null,
    [chatSessionList, activeSessionId]
  );

  const lastRoutedSkillId = useMemo(() => {
    for (let i = messages.length - 1; i >= 0; i -= 1) {
      const id = messages[i]?.ragTrace?.routedSkillId?.trim();
      if (id) return id;
    }
    return null;
  }, [messages]);

  const previewSkillId = useMemo(() => {
    if (
      selectedSkillId &&
      selectedSkillId !== NONE_SKILL_ID &&
      selectedSkillId !== AUTO_SKILL_ID
    ) {
      return selectedSkillId;
    }
    return lastRoutedSkillId;
  }, [selectedSkillId, lastRoutedSkillId]);

  const skillHtmlCatalog = useMemo(
    () =>
      skillOptions
        .filter((s) => Array.isArray(s.packageHtml) && s.packageHtml.length > 0)
        .map((s) => ({
          skillId: s.id,
          paths: (s.packageHtml || []).map((p) =>
            p.replace(/\\/g, '/').replace(/^\/+/, '')
          ),
        })),
    [skillOptions]
  );

  const packageHtmlPath = useMemo(() => {
    if (!previewSkillId) return null;
    const skill = skillOptions.find((item) => item.id === previewSkillId);
    return preferPackageConsoleHtml(skill?.packageHtml || []);
  }, [previewSkillId, skillOptions]);

  const agentLocked = useMemo(() => {
    if (messages.length > 0) return true;
    if (activeSession?.messageCount && activeSession.messageCount > 0) return true;
    if (activeSession?.aiChannelCode) return true;
    return false;
  }, [messages.length, activeSession]);

  const boundAgentCode =
    activeSession?.aiChannelCode ?? draftAiChannelCode ?? agentOptions.find((o) => o.is_default)?.channel_code ?? agentOptions[0]?.channel_code ?? null;

  const boundAgent = useMemo(
    () => agentOptions.find((o) => o.channel_code === boundAgentCode) ?? null,
    [agentOptions, boundAgentCode]
  );

  /** 拉卡拉通道不支持附件；扣子 / OxAgent 等可上传图片与常见文档 */
  const agentSupportsAttachments = boundAgent?.provider !== 'lakala';
  const agentSupportsImages = agentSupportsAttachments;

  /** 扣子 / OxAgent 支持「记忆模式」（历史参与回答）；拉卡拉走自身 session */
  const agentSupportsMemory =
    boundAgent?.provider === 'coze' ||
    boundAgent?.provider === 'openai_rag' ||
    boundAgent?.provider === 'ox_open';

  /** 产品 Skill 仅挂在 OxAgent */
  const agentSupportsSkills = boundAgent?.provider === 'openai_rag';

  const applyLoadedSkillState = useCallback(
    (loaded: LoadedChatSession) => {
      if (!agentSupportsSkills) return;
      const raw = loaded.skillContext as SkillContext | null | undefined;
      const sanitized = sanitizeSkillContextForPersist(raw);
      const nextCtx =
        sanitized && Object.keys(sanitized).length > 0
          ? (sanitized as SkillContext)
          : null;
      setSkillContext(nextCtx);
      skillContextRef.current = nextCtx;
      // 必须始终写入：否则切换任务时会粘住上一会话的 Skill，表现为「记忆串台」
      const nextSkillId =
        !loaded.selectedSkillId || loaded.selectedSkillId === NONE_SKILL_ID
          ? AUTO_SKILL_ID
          : loaded.selectedSkillId;
      setSelectedSkillId(nextSkillId);
      setTaskChipId(
        nextSkillId === AUTO_SKILL_ID ? 'recommend' : nextSkillId
      );
      setSkillBrowseOpen(nextSkillId === AUTO_SKILL_ID);
      // 不自动打开预览：由消息气泡内文件卡片点击触发
      deliveryRestoreGenRef.current += 1;
    },
    [agentSupportsSkills]
  );

  const persistSkillState = useCallback(
    async (sessionId: string, ctx: SkillContext | null, skillId: string) => {
      if (!isOneTap || !agentSupportsSkills) return;
      const payload = sanitizeSkillContextForPersist(ctx);
      if (sessionId.startsWith('local_')) {
        patchLocalSessionSkillState(sessionId, payload, skillId);
        return;
      }
      try {
        await updateChatSessionSkillStateApi(
          sessionId,
          payload,
          skillId,
          sessionWorkspace
        );
      } catch (err) {
        console.error('保存 Skill 状态失败:', err);
      }
    },
    [agentSupportsSkills, isOneTap, sessionWorkspace]
  );

  const lastDeliveryUrl = getDeliveryFilePublicUrl(skillContext);
  const openLastDelivery = useCallback(() => {
    const preview = buildDeliveryPreviewFromContext(skillContextRef.current);
    if (preview) {
      requestOpenChatPreview(preview);
      return;
    }
    toast.message('当前会话没有可打开的交付文件');
  }, []);

  const chatModelOptions = useMemo(
    () =>
      boundAgent?.provider === 'openai_rag' && Array.isArray(boundAgent.models)
        ? boundAgent.models
        : [],
    [boundAgent]
  );

  const agentSupportsModelSwitch = chatModelOptions.length > 0;

  useEffect(() => {
    if (!agentSupportsModelSwitch) {
      setSelectedModelId(null);
      return;
    }
    setSelectedModelId((prev) => {
      if (prev && chatModelOptions.some((m) => m.id === prev)) return prev;
      return (
        boundAgent?.default_model_provider_id ||
        chatModelOptions[0]?.id ||
        null
      );
    });
  }, [
    agentSupportsModelSwitch,
    boundAgent?.default_model_provider_id,
    boundAgentCode,
    chatModelOptions,
  ]);

  useEffect(() => {
    if (!agentSupportsSkills) {
      // Agent 列表未就绪时不要清掉默认 Auto，避免闪成「无」
      if (boundAgent) {
        setSkillContext(null);
        skillContextRef.current = null;
      }
      return;
    }
    // 空值回落 Auto；用户显式选「无」(none) 予以保留
    setSelectedSkillId((prev) => (!prev ? AUTO_SKILL_ID : prev));
  }, [agentSupportsSkills, boundAgent]);

  useEffect(() => {
    if (!agentSupportsSkills) {
      setSkillOptions([]);
      return;
    }
    let cancelled = false;
    const qs = boundAgentCode
      ? `?channel_code=${encodeURIComponent(boundAgentCode)}`
      : '';
    fetch(apiPath(`/api/skills${qs}`))
      .then((r) => r.json())
      .then((json) => {
        if (cancelled) return;
        if (json?.success && Array.isArray(json.data)) {
          const opts = json.data as SkillOption[];
          setSkillOptions(opts);
          setSelectedSkillId((prev) => {
            if (!prev || prev === NONE_SKILL_ID) return AUTO_SKILL_ID;
            if (prev === AUTO_SKILL_ID) return prev;
            if (!opts.some((o) => o.id === prev)) return AUTO_SKILL_ID;
            return prev;
          });
        }
      })
      .catch(() => {
        /* ignore */
      });
    return () => {
      cancelled = true;
    };
  }, [agentSupportsSkills, boundAgentCode]);

  useEffect(() => {
    if (!agentSupportsSkills || !user?.id) {
      setConnectorReadyById({});
      return;
    }
    let cancelled = false;
    fetch(apiPath('/api/connectors'), { credentials: 'include' })
      .then((r) => r.json())
      .then((json) => {
        if (cancelled || !json?.success || !Array.isArray(json.data)) return;
        const next: Record<string, { name: string; ready: boolean }> = {};
        for (const row of json.data as Array<{
          id?: string;
          name?: string;
          enabled?: boolean;
          configured?: boolean;
          probeStatus?: string | null;
          lakalaProfiles?: Array<{ is_default?: boolean; ready?: boolean }>;
        }>) {
          const id = String(row.id || '').trim();
          if (!id) continue;
          let ready = Boolean(row.enabled && row.configured);
          const profiles = row.lakalaProfiles;
          if (Array.isArray(profiles) && profiles.length) {
            ready = profiles.some((p) => p.is_default && p.ready);
          } else if (row.probeStatus === 'ready') {
            ready = Boolean(row.enabled);
          }
          next[id] = { name: String(row.name || id), ready };
        }
        setConnectorReadyById(next);
      })
      .catch(() => {
        /* ignore */
      });
    return () => {
      cancelled = true;
    };
  }, [agentSupportsSkills, user?.id]);

  const skillConnectorHint = useMemo(() => {
    if (
      !selectedSkillId ||
      selectedSkillId === AUTO_SKILL_ID ||
      selectedSkillId === NONE_SKILL_ID
    ) {
      return null;
    }
    const skill = skillOptions.find((s) => s.id === selectedSkillId);
    const ids = skill?.connectors || [];
    if (!ids.length) return null;
    const isReady = (id: string) => Boolean(connectorReadyById[id]?.ready);
    const policy = skill?.connector_policy;
    let unmetIds: string[] = [];
    if (policy?.require_all?.length || policy?.require_any?.length) {
      for (const id of policy.require_all || []) {
        if (!isReady(id)) unmetIds.push(id);
      }
      const anyGroup = policy.require_any || [];
      if (anyGroup.length && !anyGroup.some(isReady)) {
        for (const id of anyGroup) {
          if (!isReady(id) && !unmetIds.includes(id)) unmetIds.push(id);
        }
      }
    } else {
      unmetIds = ids.filter((id) => !isReady(id));
    }
    if (!unmetIds.length) return null;
    const missing = unmetIds.map(
      (id) => connectorReadyById[id]?.name || id
    );
    const firstId = unmetIds[0] || ids[0];
    return {
      labels: missing,
      href: `/ai/tools/connectors/${firstId}`,
    };
  }, [selectedSkillId, skillOptions, connectorReadyById]);

  useEffect(() => {
    if (!agentSupportsImages) {
      setPendingAttachments([]);
    }
  }, [agentSupportsImages]);

  const agentNameByCode = useMemo(() => {
    const map: Record<string, string> = Object.fromEntries(
      agentOptions.map((o) => [o.channel_code, o.channel_name])
    );
    for (const s of chatSessionList) {
      if (s.aiChannelCode && s.aiChannelName) {
        map[s.aiChannelCode] = s.aiChannelName;
      }
    }
    return map;
  }, [agentOptions, chatSessionList]);

  const agentAvatarByCode = useMemo(() => {
    const map: Record<string, string | undefined> = {};
    for (const o of agentOptions) {
      map[o.channel_code] = o.avatar_url;
    }
    return map;
  }, [agentOptions]);

  useEffect(() => {
    fetchAiAgentOptions('home_ai')
      .then(({ options, defaultCode }) => {
        const filtered = isOneTap
          ? options.filter((o) => o.provider === 'openai_rag')
          : options.filter((o) => o.provider !== 'openai_rag');
        setAgentOptions(filtered);
        const allowedCodes = new Set(filtered.map((o) => o.channel_code));
        const preferredDefault =
          (defaultCode && allowedCodes.has(defaultCode) ? defaultCode : null) ??
          filtered[0]?.channel_code ??
          null;
        setDraftAiChannelCode((prev) => {
          if (prev && allowedCodes.has(prev)) return prev;
          return preferredDefault;
        });
      })
      .catch(console.error);
  }, [setDraftAiChannelCode, user?.id, user?.role, isOneTap]);

  const lastAssistantMessageId = useMemo(() => {
    for (let i = messages.length - 1; i >= 0; i--) {
      const m = messages[i];
      if (m.role === 'assistant' && !m.isStreaming && m.content) {
        return m.id;
      }
    }
    return null;
  }, [messages]);

  /** 仅保留「最后一条」空流式占位，避免叠多条「正在理解问题」 */
  const activeStreamingPlaceholderId = useMemo(() => {
    for (let i = messages.length - 1; i >= 0; i--) {
      const m = messages[i];
      if (m?.role === 'assistant' && m.isStreaming && !m.content.trim()) {
        return m.id;
      }
    }
    return null;
  }, [messages]);

  // 已有完成回复时，清掉更早的空流式残留（历史任务里可能挂着）
  useEffect(() => {
    const hasDone = messages.some(
      (m) => m.role === 'assistant' && !m.isStreaming && m.content.trim()
    );
    if (!hasDone) return;
    const orphans = messages.filter(
      (m) => m.role === 'assistant' && m.isStreaming && !m.content.trim()
    );
    if (orphans.length === 0) return;
    // 若同时还有「正在 loading」的最新占位，只留 activeStreamingPlaceholderId
    setMessages((prev) => {
      const keep = activeStreamingPlaceholderId;
      const next = prev.filter((m) => {
        if (m.role !== 'assistant' || !m.isStreaming || m.content.trim()) {
          return true;
        }
        // 有完成内容且不在 loading：全部丢掉空占位
        if (!isLoading) return false;
        return keep != null && m.id === keep;
      });
      return next.length === prev.length ? prev : next;
    });
  }, [messages, activeStreamingPlaceholderId, isLoading]);

  // 表单状态
  const [formData, setFormData] = useState<OnboardingForm>({
    industryCategory: '',
    industrySubCategory: '',
    paymentNeeds: [],
    platforms: [],
    accountType: '',
    transactionVolume: '',
    scenario: '',
  });

  // 滚动到底部：流式/新消息用 smooth；切任务灌入历史用 instant，避免「扫一遍历史」
  useEffect(() => {
    if (sessionContentLoading || messages.length === 0) return;
    const behavior = pendingInstantScrollRef.current ? 'auto' : 'smooth';
    pendingInstantScrollRef.current = false;
    const id = window.requestAnimationFrame(() => {
      messagesEndRef.current?.scrollIntoView({ behavior, block: 'end' });
    });
    return () => window.cancelAnimationFrame(id);
  }, [messages, sessionContentLoading]);

  useEffect(() => {
    const mq = window.matchMedia('(max-width: 1023px)');
    const sync = () => setIsMobileViewport(mq.matches);
    sync();
    mq.addEventListener('change', sync);
    return () => mq.removeEventListener('change', sync);
  }, []);

  useEffect(() => subscribeChatPreviewOpen(setPreviewOpen), []);

  useEffect(() => {
    const el = workspaceRootRef.current;
    if (!el || typeof ResizeObserver === 'undefined') return;
    const ro = new ResizeObserver((entries) => {
      const w = entries[0]?.contentRect.width;
      if (typeof w === 'number' && Number.isFinite(w)) {
        setWorkspaceWidth(Math.round(w));
      }
    });
    ro.observe(el);
    setWorkspaceWidth(Math.round(el.getBoundingClientRect().width));
    return () => ro.disconnect();
  }, []);

  const sessionRailAutoCollapse =
    !isMobileViewport &&
    workspaceWidth > 0 &&
    workspaceWidth <
      (previewOpen ? WORKSPACE_SAFE_WITH_PREVIEW : WORKSPACE_SAFE_NO_PREVIEW);

  // 自动松紧变化时清掉手动覆盖，回到弹性策略
  useEffect(() => {
    setSessionRailManual('auto');
  }, [sessionRailAutoCollapse]);

  const showSessionRail =
    !isMobileViewport &&
    (sessionRailManual === 'expanded' ||
      (sessionRailManual !== 'collapsed' && !sessionRailAutoCollapse));

  // 登录状态变化时重新加载历史
  useEffect(() => {
    setHistoryReady(false);
  }, [user?.id]);

  // 开发者首页继续打开最近一条。OneTap 默认停在新任务页，由用户从「最近」点进去。
  useEffect(() => {
    if (historyReady || sessionsLoading) return;
    if (isOneTap || chatSessionList.length === 0) {
      setHistoryReady(true);
      return;
    }
    let cancelled = false;
    const latest = chatSessionList[0];
    setSessionContentLoading(true);
    pendingInstantScrollRef.current = true;
    loadSession(latest.id).then((loaded) => {
      if (cancelled) return;
      if (loaded.messages.length > 0) setMessages(loaded.messages);
      applyLoadedSkillState(loaded);
      setHistoryReady(true);
      setSessionContentLoading(false);
    });
    return () => {
      cancelled = true;
    };
  }, [historyReady, sessionsLoading, chatSessionList, loadSession, applyLoadedSkillState, isOneTap]);

  const handleSelectSession = async (sessionId: string) => {
    if (isLoading || sessionContentLoading) return;
    if (sessionId === activeSessionId) {
      setSessionDrawerOpen(false);
      return;
    }
    requestCloseChatPreview();
    deliveryRestoreGenRef.current += 1;
    setSessionContentLoading(true);
    pendingInstantScrollRef.current = true;
    setMessages([]);
    setQuotedMessage(null);
    setSkillContext(null);
    skillContextRef.current = null;
    setPendingAttachments([]);
    pendingAutoContinueRef.current = false;
    setSelectedSkillId(AUTO_SKILL_ID);
    setTaskChipId('recommend');
    setSkillBrowseOpen(true);
    setSessionDrawerOpen(false);
    try {
      const summary = chatSessionList.find((s) => s.id === sessionId);
      const loaded = await loadSession(sessionId);
      setMessages(loaded.messages);
      applyLoadedSkillState(loaded);
      if (summary?.aiChannelCode) {
        setDraftAiChannelCode(summary.aiChannelCode);
      }
    } finally {
      setSessionContentLoading(false);
    }
  };

  const handleNewSession = () => {
    if (isLoading || sessionContentLoading) return;
    requestCloseChatPreview();
    deliveryRestoreGenRef.current += 1;
    setSessionContentLoading(false);
    pendingInstantScrollRef.current = false;
    startNewSession();
    setMessages([]);
    setSkillContext(null);
    skillContextRef.current = null;
    setQuotedMessage(null);
    setPendingAttachments([]);
    pendingAutoContinueRef.current = false;
    setMemoryModeEnabled(true);
    setTaskChipId('recommend');
    setSkillBrowseOpen(true);
    setSelectedSkillId(AUTO_SKILL_ID);
    const defCode =
      agentOptions.find((o) => o.is_default)?.channel_code ?? agentOptions[0]?.channel_code;
    if (defCode) {
      setDraftAiChannelCode(defCode);
    }
  };

  const handleDeleteSession = async (sessionId: string) => {
    const wasActive = activeSessionId === sessionId;
    await deleteSession(sessionId);
    if (wasActive) {
      requestCloseChatPreview();
      deliveryRestoreGenRef.current += 1;
      setMessages([]);
      setSkillContext(null);
      skillContextRef.current = null;
      setQuotedMessage(null);
      setPendingAttachments([]);
      pendingAutoContinueRef.current = false;
      setSelectedSkillId(AUTO_SKILL_ID);
      setTaskChipId('recommend');
      setSkillBrowseOpen(true);
    }
  };

  const handleRenameSession = async (sessionId: string, title: string) => {
    return renameSession(sessionId, title);
  };

  const handlePinSession = async (sessionId: string, pinned: boolean) => {
    return setSessionPinned(sessionId, pinned);
  };

  // 添加消息
  const addMessage = useCallback(
    (
      role: 'user' | 'assistant',
      content: string,
      isStreaming = false,
      attachments?: ChatAttachment[],
      quote?: ChatMessageQuote
    ) => {
      const message: Message = {
        id: `${Date.now()}_${Math.random().toString(36).substr(2, 9)}`,
        role,
        content,
        isStreaming,
        attachments: attachments?.length ? attachments : undefined,
        quote: quote || undefined,
        ...(isStreaming && role === 'assistant'
          ? {
              streamStartedAt: Date.now(),
              streamStatus: { phase: 'understanding' as const },
            }
          : {}),
      };
      setMessages((prev) => {
        // 新开流式助手气泡时，清掉空内容的残留「正在理解…」
        const cleaned =
          isStreaming && role === 'assistant'
            ? (prev
                .map((m) => {
                  if (m.role !== 'assistant' || !m.isStreaming) return m;
                  if (m.content.trim()) return { ...m, isStreaming: false };
                  return null;
                })
                .filter(Boolean) as Message[])
            : prev;
        return [...cleaned, message];
      });
      return message.id;
    },
    []
  );

  /** 静默确认/再查：复用上一条助手气泡，避免对话历史膨胀 */
  const beginReplaceLastAssistant = useCallback((): string | null => {
    const prev = messagesRef.current;
    let reusedId: string | null = null;
    for (let i = prev.length - 1; i >= 0; i--) {
      if (prev[i]!.role === 'assistant') {
        reusedId = prev[i]!.id;
        break;
      }
    }
    if (!reusedId) return null;
    const targetId = reusedId;
    setMessages(
      (msgs) =>
        msgs
          .map((m) => {
            if (m.id === targetId) {
              return {
                ...m,
                content: '',
                isStreaming: true,
                suggestions: undefined,
                awaitingConfirm: false,
                ragTrace: undefined,
                streamStartedAt: Date.now(),
                streamStatus: { phase: 'understanding' as const },
              };
            }
            if (m.role === 'assistant' && m.isStreaming && !m.content.trim()) {
              return null;
            }
            if (m.role === 'assistant' && m.isStreaming) {
              return { ...m, isStreaming: false };
            }
            return m;
          })
          .filter(Boolean) as Message[]
    );
    return targetId;
  }, []);

  const addPendingFiles = useCallback(
    async (files: File[]) => {
      if (!agentSupportsAttachments) {
        toast.error('当前 Agent（拉卡拉）不支持附件，请切换到 OxAgent / 扣子');
        return;
      }
      const slots = MAX_CHAT_ATTACHMENTS - pendingAttachments.length;
      if (slots <= 0) {
        toast.error(`最多上传 ${MAX_CHAT_ATTACHMENTS} 个附件`);
        return;
      }
      for (const file of files.slice(0, slots)) {
        try {
          const att = await fileToChatAttachment(file);
          setPendingAttachments((prev) => {
            if (prev.length >= MAX_CHAT_ATTACHMENTS) return prev;
            return [...prev, att];
          });
        } catch (err) {
          toast.error(err instanceof Error ? err.message : '添加附件失败');
        }
      }
    },
    [agentSupportsAttachments, pendingAttachments.length]
  );

  const updateMessageStreamStatus = useCallback((id: string, status: CozeStreamStatus) => {
    setMessages((prev) =>
      prev.map((msg) => (msg.id === id ? { ...msg, streamStatus: status } : msg))
    );
  }, []);

  const ragTraceByMsgRef = useRef<Record<string, RagTrace>>({});
  /** 流式 meta 里的 suggestions，供交付快照落库 */
  const messageSuggestionsRef = useRef<Record<string, string[]>>({});

  const mergeMessageRagTrace = useCallback((id: string, patch: RagTrace) => {
    setMessages((prev) =>
      prev.map((msg) => {
        if (msg.id !== id) return msg;
        const prevTrace = msg.ragTrace || {};
        const nextTrace: RagTrace = {
          ...prevTrace,
          ...patch,
          kind: patch.kind ?? prevTrace.kind,
          steps: patch.steps ?? prevTrace.steps,
          citations: patch.citations ?? prevTrace.citations,
          /** 流式 meta 不会带耗时；保留已写入的 durationSec */
          durationSec: patch.durationSec ?? prevTrace.durationSec,
        };
        ragTraceByMsgRef.current[id] = nextTrace;
        return {
          ...msg,
          ragTrace: nextTrace,
        };
      })
    );
  }, []);

  // 更新消息内容
  const updateMessage = useCallback((id: string, content: string, append = false) => {
    setMessages(prev => prev.map(msg => {
      if (msg.id === id) {
        return { ...msg, content: append ? msg.content + content : content };
      }
      return msg;
    }));
  }, []);

  // 完成消息流式；顺带写入本轮耗时到 ragTrace，供「执行详情」标题展示
  const finishMessage = useCallback((id: string) => {
    const now = Date.now();
    setMessages(
      (prev) =>
        prev
          .map((msg) => {
            const stampDuration = (m: Message): Message => {
              if (m.ragTrace?.durationSec != null) return m;
              const started = m.streamStartedAt;
              if (!started || !m.ragTrace) return m;
              const durationSec = Math.max(1, Math.round((now - started) / 1000));
              const nextTrace = { ...m.ragTrace, durationSec };
              ragTraceByMsgRef.current[m.id] = nextTrace;
              return { ...m, ragTrace: nextTrace };
            };

            if (msg.id === id) {
              return { ...stampDuration(msg), isStreaming: false };
            }
            if (
              msg.role === 'assistant' &&
              msg.isStreaming &&
              !msg.content.trim() &&
              msg.id !== id
            ) {
              return null;
            }
            if (msg.role === 'assistant' && msg.isStreaming && msg.id !== id) {
              return { ...stampDuration(msg), isStreaming: false };
            }
            return msg;
          })
          .filter(Boolean) as Message[]
    );
  }, []);

  const handleMessageFeedback = useCallback(
    async (
      messageId: string,
      activityLogId: number | undefined,
      feedback: UserFeedbackValue,
      feedbackContent?: string | null
    ) => {
      if (!activityLogId) return;

      const ok = await submitActivityFeedback(activityLogId, feedback, feedbackContent);
      if (ok) {
        setMessages((prev) =>
          prev.map((m) =>
            m.id === messageId
              ? { ...m, userFeedback: feedback, feedbackContent: feedbackContent ?? null }
              : m
          )
        );
      }
    },
    []
  );

  const handleFileInputChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const files = e.target.files;
    if (files?.length) {
      void addPendingFiles(Array.from(files));
    }
    e.target.value = '';
  };

  const removePendingAttachment = (index: number) => {
    setPendingAttachments((prev) => prev.filter((_, i) => i !== index));
  };

  const openFilePicker = () => {
    if (!agentSupportsAttachments) {
      toast.error('当前 Agent（拉卡拉）不支持附件，请切换到 OxAgent / 扣子');
      return;
    }
    fileInputRef.current?.click();
  };

  const handleComposerPaste = (e: React.ClipboardEvent) => {
    if (!agentSupportsImages) return;
    const files = Array.from(e.clipboardData.files);
    if (files.length > 0) {
      e.preventDefault();
      void addPendingFiles(files);
    }
  };

  const handleComposerDragOver = (e: React.DragEvent) => {
    if (!agentSupportsImages) return;
    e.preventDefault();
    e.stopPropagation();
    setIsDragOverComposer(true);
  };

  const handleComposerDragLeave = (e: React.DragEvent) => {
    e.preventDefault();
    if (e.currentTarget === e.target) {
      setIsDragOverComposer(false);
    }
  };

  const handleComposerDrop = (e: React.DragEvent) => {
    if (!agentSupportsImages) return;
    e.preventDefault();
    e.stopPropagation();
    setIsDragOverComposer(false);
    const files = Array.from(e.dataTransfer.files);
    if (files.length) void addPendingFiles(files);
  };

  const replaceLocalLastAssistant = useCallback((sessionId: string, content: string) => {
    const cached = readLocalSessionCache(sessionChannel);
    const existing = cached.find((s) => s.id === sessionId);
    if (!existing?.messages?.length) return;

    const msgs = [...existing.messages];
    for (let i = msgs.length - 1; i >= 0; i--) {
      if (msgs[i].role === 'assistant') {
        msgs[i] = { ...msgs[i], content };
        break;
      }
    }
    const now = new Date().toISOString().slice(0, 19).replace('T', ' ');
    upsertLocalSession({ ...existing, messages: msgs, updatedAt: now });
  }, [sessionChannel]);

  // 发送消息到智能助手
  const sendToSmartAssistant = useCallback(async (
    message: string,
    attachments?: ChatAttachment[],
    sessionId?: string,
    isFirstMessage?: boolean,
    options?: {
      historyOverride?: Array<{ role: 'user' | 'assistant'; content: string }>;
      isRegenerate?: boolean;
      /** 写入使用记录的咨询原文（不含内部参考） */
      logUserQuery?: string;
      /** 确认/取消等：不落库用户气泡 */
      silentUserMessage?: boolean;
      /** 静默确认/再查：覆盖上一条助手回复 */
      replaceLastAssistant?: boolean;
      /** 本轮临时覆盖 Skill（如引用文件 + 出 HTML） */
      skillIdOverride?: string;
    }
  ) => {
    const reusedId = options?.replaceLastAssistant
      ? beginReplaceLastAssistant()
      : null;
    const messageId = reusedId || addMessage('assistant', '', true);
    const replaceMode = Boolean(reusedId);
    let hasError = false;
    let assistantContent = '';
    const sessionMeta = sessionId
      ? chatSessionList.find((s) => s.id === sessionId)
      : null;
    const sessionAiCode = sessionMeta?.aiChannelCode ?? draftAiChannelCode;
    let agentLogName =
      agentNameByCode[sessionAiCode ?? ''] ??
      agentOptions.find((o) => o.channel_code === sessionAiCode)?.channel_name ??
      null;

    try {
      // 新会话首条 / 关闭记忆：不带历史，避免串到其他会话
      const historyForApi =
        !memoryModeEnabled || isFirstMessage
          ? []
          : options?.historyOverride ??
            messages
              .filter((m) => !m.isStreaming && m.content.trim())
              .slice(-10)
              .map((m) => ({ role: m.role, content: m.content }));

      const cozeConversationId =
        memoryModeEnabled &&
        !isFirstMessage &&
        sessionMeta?.externalSessionId
          ? sessionMeta.externalSessionId
          : null;

      const response = await fetch(apiPath('/api/smart-chat'), {
        method: 'POST',
        credentials: 'include',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          message,
          history: historyForApi,
          useCozeContext: memoryModeEnabled,
          attachments: attachments?.length ? attachments : undefined,
          sessionId,
          chatWorkspace: sessionWorkspace,
          cozeConversationId,
          ...(sessionAiCode ? { aiChannelCode: sessionAiCode } : {}),
          ...(agentSupportsSkills &&
          (options?.skillIdOverride || selectedSkillId) &&
          (options?.skillIdOverride || selectedSkillId) !== NONE_SKILL_ID
            ? {
                skillId: options?.skillIdOverride || selectedSkillId,
                skillContext: skillContextRef.current || skillContext || undefined,
              }
            : {}),
          ...(agentSupportsModelSwitch && selectedModelId
            ? { modelProviderId: selectedModelId }
            : {}),
        }),
      });

      if (!response.ok) {
        let errMsg =
          response.status === 413
            ? '附件过大（413）。请换更小的图片/文件，或压缩后再试'
            : `服务响应错误: ${response.status}`;
        try {
          if (response.headers.get('content-type')?.includes('application/json')) {
            const errJson = await response.json();
            if (typeof errJson.error === 'string') errMsg = errJson.error;
            if (Array.isArray(errJson.details) && errJson.details.length > 0) {
              errMsg += `（${errJson.details.join('；')}）`;
            }
          }
        } catch {
          // ignore parse errors
        }
        throw new Error(errMsg);
      }

      const channelNameHeader = response.headers.get('X-AI-Channel-Name');
      if (channelNameHeader) {
        try {
          agentLogName = decodeURIComponent(channelNameHeader);
        } catch {
          agentLogName = channelNameHeader;
        }
      }

      const reader = response.body?.getReader();
      if (!reader) throw new Error('无法读取响应流');

      const decoder = new TextDecoder();
      let buffer = '';
      let streamAccumulated = '';

      const appendStreamChunk = (
        chunk: string,
        forceReplace = false,
        forceAppend = false
      ) => {
        if (forceAppend && chunk) {
          streamAccumulated += chunk;
          updateMessage(messageId, chunk, true);
          return;
        }
        const { delta, next, replace } = extractStreamDelta(streamAccumulated, chunk);
        streamAccumulated = next;
        if (forceReplace || replace) {
          updateMessage(messageId, next, false);
        } else if (delta) {
          updateMessage(messageId, delta, true);
        }
      };

      while (true) {
        const { done, value } = await reader.read();
        if (done) break;

        buffer += decoder.decode(value, { stream: true });
        const lines = buffer.split('\n');
        buffer = lines.pop() || '';

        for (const line of lines) {
          if (line.startsWith('data:')) {
            const data = line.slice(5).trim();
            if (data === '[DONE]') {
              finishMessage(messageId);
              break;
            }
            try {
              const parsed = JSON.parse(data);
              const metaConversationId = parsed.meta?.conversationId;
              if (
                memoryModeEnabled &&
                typeof metaConversationId === 'string' &&
                metaConversationId &&
                sessionId
              ) {
                if (sessionId.startsWith('local_')) {
                  patchLocalSessionCozeConversation(sessionId, metaConversationId);
                } else {
                  void updateChatSessionCozeConversationApi(
                    sessionId,
                    metaConversationId,
                    sessionWorkspace
                  ).catch(console.error);
                }
                setSessionExternalId(sessionId, metaConversationId);
              }

              const event = parseSmartChatSsePayload(parsed);
              if (event?.type === 'status') {
                updateMessageStreamStatus(messageId, event.status);
              }
              if (event?.type === 'meta') {
                if (
                  memoryModeEnabled &&
                  event.conversationId &&
                  sessionId
                ) {
                  if (sessionId.startsWith('local_')) {
                    patchLocalSessionCozeConversation(sessionId, event.conversationId);
                  } else {
                    void updateChatSessionCozeConversationApi(
                      sessionId,
                      event.conversationId,
                      sessionWorkspace
                    ).catch(console.error);
                  }
                  setSessionExternalId(sessionId, event.conversationId);
                }
                if (event.ragTrace) {
                  mergeMessageRagTrace(messageId, event.ragTrace);
                }
              }
              // Skill 上下文 / 快捷选项：后端 meta
              if (parsed.meta && typeof parsed.meta === 'object') {
                const skillMeta = parsed.meta as Record<string, unknown>;
                if (skillMeta.skillContext && typeof skillMeta.skillContext === 'object') {
                  const nextCtx = skillMeta.skillContext as SkillContext;
                  setSkillContext(nextCtx);
                  skillContextRef.current = nextCtx;
                  // 快照到本条消息：后续追问时卡片仍可用
                  setMessages((prev) =>
                    prev.map((m) =>
                      m.id === messageId ? { ...m, deliveryContext: nextCtx } : m
                    )
                  );
                }
                pendingAutoContinueRef.current = skillMeta.autoContinue === true;
                if (skillMeta.awaitingConfirm === true) {
                  setMessages((prev) =>
                    prev.map((m) =>
                      m.id === messageId ? { ...m, awaitingConfirm: true } : m
                    )
                  );
                }
                if (
                  Array.isArray(skillMeta.steps) &&
                  (skillMeta.answerMode === 'skill' || skillMeta.kind === 'task')
                ) {
                  mergeMessageRagTrace(messageId, {
                    answerMode: 'skill',
                    kind: 'task',
                    steps: skillMeta.steps.map((s) => String(s)),
                  });
                }
                if (Array.isArray(skillMeta.suggestions)) {
                  const suggestions = skillMeta.suggestions
                    .map((s) => String(s).trim())
                    .filter(Boolean);
                  if (suggestions.length > 0) {
                    messageSuggestionsRef.current[messageId] = suggestions;
                    setMessages((prev) =>
                      prev.map((m) =>
                        m.id === messageId ? { ...m, suggestions } : m
                      )
                    );
                  }
                }
              }
              // status 与 meta 同包时，上面 status 分支会抢先；再补一次 meta
              if (
                event?.type === 'status' &&
                parsed.meta &&
                typeof parsed.meta === 'object'
              ) {
                const metaOnly = parseSmartChatSsePayload({ meta: parsed.meta });
                if (metaOnly?.type === 'meta' && metaOnly.ragTrace) {
                  mergeMessageRagTrace(messageId, metaOnly.ragTrace);
                }
              }
              if (event?.type === 'content') {
                appendStreamChunk(
                  event.content,
                  !!event.replace,
                  !!event.append
                );
                continue;
              }
              if (event?.type === 'error') {
                hasError = true;
                streamAccumulated = event.error;
                updateMessage(messageId, event.error);
                finishMessage(messageId);
              }
              if (event?.type === 'status' || event?.type === 'meta') {
                continue;
              }
            } catch {
              if (data) {
                appendStreamChunk(data);
              }
            }
          }
        }
      }
      finishMessage(messageId);
      const normalized = dedupeAssistantReply(streamAccumulated.trim());
      if (normalized !== streamAccumulated.trim()) {
        updateMessage(messageId, normalized, false);
      }
      assistantContent = normalized || '（助手未返回内容）';
    } catch (error) {
      console.error('Smart assistant error:', error);
      hasError = true;
      assistantContent = `抱歉，智能助手服务暂时不可用：${error instanceof Error ? error.message : '未知错误'}。`;
      updateMessage(messageId, assistantContent);
      finishMessage(messageId);
    } finally {
      let finalContent = assistantContent || '（助手未返回内容）';
      // 交付快照写入正文（HTML 注释），切会话后仍能还原卡片与下一步建议
      const deliverySnap = buildDeliverySnapshot({
        ...(skillContextRef.current || {}),
        ...(isDeliveryAssistantContent(finalContent)
          ? hydrateAssistantDeliveryContent(finalContent).deliveryContext || {}
          : {}),
        nextSuggestions: messageSuggestionsRef.current[messageId],
      });
      if (deliverySnap && isDeliveryAssistantContent(finalContent)) {
        finalContent = embedDeliverySnapshotInContent(finalContent, deliverySnap);
        setMessages((prev) =>
          prev.map((m) =>
            m.id === messageId
              ? {
                  ...m,
                  content: hydrateAssistantDeliveryContent(finalContent).content,
                  deliveryContext: deliverySnap,
                  suggestions:
                    m.suggestions?.length
                      ? m.suggestions
                      : messageSuggestionsRef.current[messageId],
                }
              : m
          )
        );
      }
      let persistedIds: { userMessageId: string; assistantMessageId: string } | null = null;

      if (sessionId) {
        if (options?.isRegenerate || replaceMode) {
          if (sessionId.startsWith('local_')) {
            replaceLocalLastAssistant(sessionId, finalContent);
          } else {
            replaceLastAssistantMessageApi(
              sessionId,
              finalContent,
              sessionWorkspace
            ).catch(console.error);
          }
        } else {
          try {
            persistedIds = await persistExchange(
              sessionId,
              { content: message, attachments },
              finalContent,
              !!isFirstMessage,
              { omitUserMessage: options?.silentUserMessage }
            );
          } catch (err) {
            console.error(err);
          }
        }

        if (isOneTap && agentSupportsSkills && sessionId) {
          await persistSkillState(
            sessionId,
            skillContextRef.current,
            selectedSkillId
          );
        }
      }

      // Ox / OneTap Open：写入质量回合（本地 Ox 或 ox_open；不依赖下拉是否仍展示该 Agent）
      const usedAgent =
        agentOptions.find((o) => o.channel_code === sessionAiCode) || null;
      const qualityEligible =
        usedAgent?.provider === 'openai_rag' ||
        usedAgent?.provider === 'ox_open' ||
        Boolean(
          sessionAiCode &&
            (sessionAiCode.startsWith('openai_rag') ||
              sessionAiCode.startsWith('ox_open') ||
              sessionAiCode.startsWith('rag_'))
        );
      if (
        qualityEligible &&
        sessionId &&
        !sessionId.startsWith('local_') &&
        persistedIds?.userMessageId &&
        persistedIds?.assistantMessageId
      ) {
        const trace = ragTraceByMsgRef.current[messageId] || null;
        fetch(apiPath('/api/ox-agent/quality'), {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          credentials: 'include',
          body: JSON.stringify({
            session_id: sessionId,
            user_message_id: persistedIds.userMessageId,
            assistant_message_id: persistedIds.assistantMessageId,
            ai_channel_code: sessionAiCode || null,
            question: options?.logUserQuery?.trim() || message,
            answer: finalContent,
            trace,
          }),
        }).catch(console.error);
      }

      logAiConsultation({
        userQuery: options?.logUserQuery?.trim() || message,
        aiResponse: (assistantContent || '无回复').substring(0, 500),
        success: !hasError,
        serviceChannel: agentLogName ?? '智能助手',
        userId: user?.id,
        userName: user?.username,
      })
        .then((logId) => {
          if (logId) {
            setMessages((prev) =>
              prev.map((m) => (m.id === messageId ? { ...m, activityLogId: logId } : m))
            );
          }
        })
        .catch(console.error);
    }
  }, [
    addMessage,
    beginReplaceLastAssistant,
    chatSessionList,
    finishMessage,
    messages,
    persistExchange,
    draftAiChannelCode,
    replaceLocalLastAssistant,
    setSessionExternalId,
    updateMessage,
    updateMessageStreamStatus,
    mergeMessageRagTrace,
    agentNameByCode,
    agentOptions,
    user?.id,
    user?.username,
    memoryModeEnabled,
    agentSupportsSkills,
    selectedSkillId,
    isOneTap,
    persistSkillState,
    sessionWorkspace,
    skillContext,
    agentSupportsModelSwitch,
    selectedModelId,
  ]);

  const handleRegenerate = useCallback(async () => {
    if (isLoading) return;

    const lastAssistantIdx = messages.findLastIndex(
      (m) => m.role === 'assistant' && !m.isStreaming
    );
    if (lastAssistantIdx < 0) return;

    let userIdx = -1;
    for (let i = lastAssistantIdx - 1; i >= 0; i--) {
      if (messages[i].role === 'user') {
        userIdx = i;
        break;
      }
    }
    if (userIdx < 0) return;

    const userMsg = messages[userIdx];
    const historyOverride = messages
      .slice(0, lastAssistantIdx)
      .slice(-10)
      .map((m) => ({ role: m.role, content: m.content }));

    setMessages((prev) => prev.slice(0, lastAssistantIdx));

    isLoadingRef.current = true;
    setIsLoading(true);
    try {
      const sessionId = await ensureSession(userMsg.content || '新任务');
      await sendToSmartAssistant(userMsg.content, userMsg.attachments, sessionId, false, {
        historyOverride,
        isRegenerate: true,
      });
    } finally {
      isLoadingRef.current = false;
      setIsLoading(false);
    }
  }, [isLoading, messages, ensureSession, sendToSmartAssistant]);

  // 处理发送消息
  const handleSend = async (
    text?: string,
    aiHint?: string,
    sendOptions?: { silent?: boolean }
  ) => {
    const messageText = text || inputValue.trim();
    const hasAttachments = pendingAttachments.length > 0;
    const activeQuote = sendOptions?.silent ? null : quotedMessage;

    if ((!messageText && !hasAttachments && !activeQuote) || isLoadingRef.current) return;

    if (hasAttachments && !agentSupportsAttachments) {
      toast.error('当前 Agent（拉卡拉）不支持附件，请切换到 OxAgent / 扣子');
      return;
    }

    // 先占住 loading，避免 ensureSession 等待期间用户点进其他任务导致会话分叉
    isLoadingRef.current = true;
    setIsLoading(true);

    const inSkillTask = Boolean(
      skillContextRef.current?.pending ||
        skillContextRef.current?.taskId ||
        skillContextRef.current?.job
    );
    const silent =
      sendOptions?.silent ??
      isSilentChatAction(messageText, { inSkillTask });
    const replaceLast =
      silent && shouldReplaceLastAssistant(messageText);
    const isFirstMessage = !silent && messages.length === 0;
    const bindCode = boundAgentCode ?? undefined;
    const lastUserText =
      [...messages].reverse().find((m) => m.role === 'user' && m.content.trim())
        ?.content || '新任务';
    let sessionId: string;
    try {
      sessionId = await ensureSession(
        silent ? lastUserText : messageText || (hasAttachments ? '图片咨询' : '新任务'),
        bindCode
      );
    } catch (err) {
      isLoadingRef.current = false;
      setIsLoading(false);
      console.error('创建会话失败:', err);
      toast.error('创建任务失败，请重试');
      return;
    }

    const attachmentsToSend = [...pendingAttachments];
    const displayText =
      messageText ||
      (activeQuote ? '（见引用）' : '') ||
      (hasAttachments ? '图片咨询' : '');

    // 引用助手消息中的 /uploads 文件 → 写入会话 context，并打断失败中的对账 job
    let skillIdForSend = selectedSkillId;
    if (activeQuote?.content) {
      const quotedFile = extractUploadFileFromText(activeQuote.content);
      if (quotedFile) {
        const nextCtx = applyQuotedFileToSkillContext(
          skillContextRef.current || skillContext,
          activeQuote.content,
          {
            skillId:
              selectedSkillId &&
              selectedSkillId !== NONE_SKILL_ID &&
              selectedSkillId !== AUTO_SKILL_ID
                ? selectedSkillId
                : undefined,
          }
        );
        if (nextCtx) {
          setSkillContext(nextCtx);
          skillContextRef.current = nextCtx;
        }
        // 要出 HTML 且已有文件：优先走产物报告 Skill（避免对账去查 taskId）
        if (
          messageWantsHtmlReport(messageText) &&
          agentSupportsSkills &&
          selectedSkillId !== NONE_SKILL_ID
        ) {
          if (
            selectedSkillId === AUTO_SKILL_ID ||
            selectedSkillId === 'recon-download-center'
          ) {
            skillIdForSend = SPREADSHEET_HTML_REPORT_SKILL_ID;
          }
        }
      }
    }

    if (!silent) {
      addMessage(
        'user',
        displayText,
        false,
        attachmentsToSend.length ? attachmentsToSend : undefined,
        activeQuote || undefined
      );
    }

    setInputValue('');
    setQuotedMessage(null);
    setPendingAttachments([]);

    const withQuote = buildMessageWithQuote(messageText, activeQuote);
    const apiMessage = aiHint
      ? `${withQuote}\n\n【内部参考，回答时融入即可，勿逐字复述】\n${aiHint}`
      : withQuote;

    try {
      await sendToSmartAssistant(apiMessage, attachmentsToSend, sessionId, isFirstMessage, {
        logUserQuery: silent
          ? `[操作] ${messageText}`
          : messageText || (hasAttachments ? '图片咨询' : activeQuote ? '引用消息' : ''),
        silentUserMessage: silent,
        replaceLastAssistant: replaceLast,
        skillIdOverride: skillIdForSend !== selectedSkillId ? skillIdForSend : undefined,
      });
    } finally {
      const shouldAuto = pendingAutoContinueRef.current;
      pendingAutoContinueRef.current = false;
      isLoadingRef.current = false;
      setIsLoading(false);
      if (shouldAuto) {
        window.setTimeout(() => {
          const job = skillContextRef.current?.job;
          if (
            job?.status === 'running' &&
            job.skillId === 'recon-download-center' &&
            !skillContextRef.current?.pending
          ) {
            void handleSendRef.current?.('自动继续', undefined, { silent: true });
          }
        }, 400);
      }
    }
  };
  handleSendRef.current = handleSend;

  const handleQuoteMessage = useCallback((msg: Message) => {
    if (msg.role !== 'assistant') return;
    const content = msg.content.trim();
    if (!content || msg.isStreaming) return;
    setQuotedMessage({
      messageId: msg.id,
      role: 'assistant',
      content,
    });
    requestAnimationFrame(() => {
      inputRef.current?.focus();
    });
  }, []);

  // 生成接入方案提示词
  const generateOnboardingPrompt = (): string => {
    // 获取行业大类和小类标签
    const categoryData = industryCategories.find(c => c.value === formData.industryCategory);
    const categoryLabel = categoryData?.label || '';
    const subCategoryLabel = categoryData?.children.find(c => c.value === formData.industrySubCategory)?.label || '';
    
    // 获取软件载体标签
    const platformsLabels = formData.platforms
      .map(v => platformOptions.find(o => o.value === v)?.label)
      .filter(Boolean)
      .join('、');
    
    const accountTypeLabel = accountTypeOptions.find(o => o.value === formData.accountType)?.label || '';
    const volumeLabel = transactionVolumeOptions.find(o => o.value === formData.transactionVolume)?.label || '';
    const paymentNeedsLabels = formData.paymentNeeds
      .map(v => paymentNeedsOptions.find(o => o.value === v)?.label)
      .filter(Boolean)
      .join('、');

    let prompt = `我是一位${categoryLabel}行业的商户，细分行业为${subCategoryLabel}。

使用的软件载体包括：${platformsLabels || '暂未选择'}

支付需求：${paymentNeedsLabels || '暂未选择'}

账户类型：${accountTypeLabel || '暂未选择'}
预估日均交易量：${volumeLabel || '暂未选择'}`;

    if (formData.scenario.trim()) {
      prompt += `\n\n具体业务场景：${formData.scenario}`;
    }

    prompt += `

请帮我：
1. 推荐适合的支付产品组合
2. 说明接入流程和所需资质
3. 提供技术对接建议和关键步骤
4. 列出注意事项和常见问题`;

    return prompt;
  };

  // 提交表单
  const handleFormSubmit = async () => {
    if (!formData.industryCategory || !formData.industrySubCategory || 
        formData.paymentNeeds.length === 0 || formData.platforms.length === 0) {
      return;
    }

    const prompt = generateOnboardingPrompt();

    setOnboardingOpen(false);

    // 重置表单
    setFormData({
      industryCategory: '',
      industrySubCategory: '',
      paymentNeeds: [],
      platforms: [],
      accountType: '',
      transactionVolume: '',
      scenario: '',
    });

    // 延迟发送，等待Tab切换完成
    setTimeout(() => {
      handleSend(prompt);
    }, 100);
  };

  // 处理支付需求多选
  const handlePaymentNeedChange = (value: string, checked: boolean) => {
    setFormData(prev => ({
      ...prev,
      paymentNeeds: checked 
        ? [...prev.paymentNeeds, value]
        : prev.paymentNeeds.filter(v => v !== value)
    }));
  };

  // 处理软件载体多选
  const handlePlatformChange = (value: string, checked: boolean) => {
    setFormData(prev => ({
      ...prev,
      platforms: checked 
        ? [...prev.platforms, value]
        : prev.platforms.filter(v => v !== value)
    }));
  };

  // 处理行业大类变化
  const handleIndustryCategoryChange = (value: string) => {
    setFormData(prev => ({
      ...prev,
      industryCategory: value,
      industrySubCategory: '', // 重置小类
    }));
  };

  // 获取当前选中大类的子类选项
  const getSubCategoryOptions = () => {
    const category = industryCategories.find(c => c.value === formData.industryCategory);
    return category?.children || [];
  };

  const handleQuestionClick = (item: HomeFaqSuggestion) => {
    handleSend(item.label, item.aiHint);
  };

  const handleUtilityClick = (entry: HomeUtilityEntry) => {
    switch (entry.action.type) {
      case 'open_onboarding':
        setOnboardingOpen(true);
        break;
      case 'goto_scenario':
        onGotoScenario(entry.action.scenarioId);
        break;
      case 'goto_api_category':
        onGotoApiCategory(entry.action.categoryId);
        break;
      case 'goto_api':
        onGotoApi(entry.action.apiId);
        break;
      case 'goto_sign':
        onGotoSign?.();
        break;
      default:
        break;
    }
  };

  // 键盘事件（移动端 Enter 直接发送；桌面端 Shift+Enter 换行）
  const handleKeyDown = (
    e: React.KeyboardEvent<HTMLTextAreaElement | HTMLInputElement>
  ) => {
    if (e.key !== 'Enter') return;
    if (isMobileViewport || !e.shiftKey) {
      e.preventDefault();
      handleSend();
    }
  };

  // 渲染智能助手内容
  const selectTaskChip = (id: string) => {
    setTaskChipId(id);
    if (id === 'recommend') {
      setSelectedSkillId(AUTO_SKILL_ID);
      setSkillBrowseOpen(true);
      return;
    }
    setSelectedSkillId(id);
    setSkillBrowseOpen(false);
  };

  const renderChatMessagesSkeleton = () => (
    <div
      className={cn(CHAT_MAIN_COLUMN_CLASS, 'space-y-6 py-6')}
      aria-busy="true"
      aria-label="加载对话中"
    >
      {[0, 1, 2, 3].map((i) => {
        const isUser = i % 2 === 1;
        return (
          <div
            key={i}
            className={cn(
              'flex w-full min-w-0 gap-3',
              isUser ? 'flex-row-reverse' : 'flex-row'
            )}
          >
            <Skeleton className="h-8 w-8 shrink-0 rounded-full" />
            <div
              className={cn(
                'flex min-w-0 flex-col gap-2',
                isUser ? 'items-end' : 'items-start',
                'max-w-[min(100%,36rem)] flex-1'
              )}
            >
              <Skeleton
                className={cn(
                  'h-4 w-16 rounded',
                  isUser ? 'bg-primary/15' : 'bg-muted'
                )}
              />
              <Skeleton
                className={cn(
                  'rounded-2xl',
                  isUser
                    ? 'h-12 w-[min(100%,14rem)] bg-primary/10'
                    : 'h-20 w-full max-w-md bg-muted'
                )}
              />
              {!isUser ? (
                <Skeleton className="h-3 w-2/3 max-w-xs rounded bg-muted/80" />
              ) : null}
            </div>
          </div>
        );
      })}
    </div>
  );

  const renderSmartAssistant = () => {
    if (sessionContentLoading) {
      return (
        <ScrollArea className="h-full w-full min-w-0 [&_[data-slot=scroll-area-viewport]]:min-w-0 [&_[data-slot=scroll-area-viewport]>div]:!block [&_[data-slot=scroll-area-viewport]>div]:max-w-full [&_[data-slot=scroll-area-viewport]>div]:min-w-0">
          {renderChatMessagesSkeleton()}
        </ScrollArea>
      );
    }

    if (isOneTap && messages.length === 0) {
      return (
        <div className="flex h-full w-full min-w-0 flex-col items-center overflow-y-auto">
          <div
            className={cn(
              CHAT_MAIN_COLUMN_CLASS,
              'flex flex-1 flex-col items-center justify-center pb-10',
              showSessionRail ? 'pt-6' : 'pt-14'
            )}
          >
            <div className="mb-8 text-center">
              <h1 className="inline-flex items-center justify-center gap-2.5 font-brand text-3xl font-semibold tracking-tight text-foreground sm:gap-3 sm:text-4xl">
                <MousePointerClick
                  className="h-7 w-7 shrink-0 text-primary sm:h-8 sm:w-8"
                  aria-hidden
                />
                OneTap, do it!
              </h1>
              <p className="mt-2 text-base tracking-wide text-muted-foreground sm:text-lg">
                一触，即办！
              </p>
            </div>
            {skillBrowseOpen || taskChipId === 'recommend' ? (
              <SkillBrowseRail
                taskChipId={taskChipId}
                skillOptions={skillOptions}
                onSelect={selectTaskChip}
              />
            ) : (
              <div className="mb-3 flex items-center justify-center gap-2 text-xs text-muted-foreground">
                <span>
                  已选技能，可在输入区切换，或
                  <button
                    type="button"
                    onClick={() => setSkillBrowseOpen(true)}
                    className="mx-1 text-foreground underline-offset-2 hover:underline"
                  >
                    浏览全部
                  </button>
                </span>
              </div>
            )}
            <div className="w-full">{renderComposer('hero')}</div>
            <div className="mt-4 flex w-full flex-col items-center gap-2">
              <p className="text-[11px] text-muted-foreground">
                {taskChipId === 'recommend'
                  ? '推荐试试'
                  : '用当前技能试试'}
              </p>
              {taskPrompts.map((prompt) => (
                <button
                  key={prompt}
                  type="button"
                  disabled={isLoading}
                  onClick={() => void handleSend(prompt)}
                  className="inline-flex max-w-full items-center gap-1.5 rounded-full border border-border bg-card px-4 py-2 text-sm text-foreground shadow-sm transition-colors hover:bg-muted disabled:pointer-events-none disabled:opacity-50"
                >
                  <span className="truncate">{prompt}</span>
                  <ArrowUpRight className="h-3.5 w-3.5 shrink-0 text-muted-foreground" />
                </button>
              ))}
            </div>
          </div>
        </div>
      );
    }

    if (messages.length === 0) {
      return (
        <div className="flex h-full flex-col items-center overflow-y-auto px-4 pb-8 pt-[min(6vh,2.5rem)] sm:pt-[min(8vh,3.5rem)] lg:pt-[min(10vh,4rem)]">
          <div className="mb-6 shrink-0 text-center sm:mb-8">
            <div className="mx-auto mb-4 flex justify-center">
              <AgentAvatar
                avatarUrl={boundAgent?.avatar_url}
                size="lg"
                alt={boundAgent?.channel_name || '智能助手'}
              />
            </div>
            <h1 className="text-2xl font-semibold text-foreground mb-2">
              有什么我能帮你的吗？
            </h1>
            <p className="text-muted-foreground">
              选择下方入口，快速了解或开始接入
            </p>
          </div>

          <div className="w-full shrink-0">
            <Tabs defaultValue="faq" className="w-full gap-0">
              <TabsList className="mx-auto h-auto w-full max-w-xs justify-center gap-6 rounded-none border-b border-border !bg-transparent p-0 shadow-none sm:w-[40%] sm:min-w-[12rem] sm:gap-8">
                <TabsTrigger
                  value="faq"
                  className="h-auto flex-none rounded-none border-0 border-b-2 border-transparent !bg-transparent px-0 pb-3 pt-0 text-muted-foreground shadow-none hover:!bg-transparent data-[state=active]:border-primary data-[state=active]:!bg-transparent data-[state=active]:text-foreground data-[state=active]:shadow-none dark:!bg-transparent dark:hover:!bg-transparent dark:data-[state=active]:!bg-transparent"
                >
                  常见问题
                </TabsTrigger>
                <TabsTrigger
                  value="tools"
                  className="h-auto flex-none rounded-none border-0 border-b-2 border-transparent !bg-transparent px-0 pb-3 pt-0 text-muted-foreground shadow-none hover:!bg-transparent data-[state=active]:border-primary data-[state=active]:!bg-transparent data-[state=active]:text-foreground data-[state=active]:shadow-none dark:!bg-transparent dark:hover:!bg-transparent dark:data-[state=active]:!bg-transparent"
                >
                  实用工具
                </TabsTrigger>
              </TabsList>

              <div className="relative mx-auto mt-4 h-[20rem] w-full sm:h-[18rem] md:h-[9.5rem]">
              <TabsContent
                value="faq"
                className="absolute inset-x-0 top-0 mt-0 outline-none data-[state=inactive]:hidden"
              >
                <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
                  {recommendedQuestions.map((q, index) => (
                    <button
                      key={q.id}
                      type="button"
                      onClick={() => handleQuestionClick(q)}
                      className={welcomeEntryCardClass}
                    >
                      <span className={welcomeEntryIconClass}>
                        {renderFaqIcon(q.source, index)}
                      </span>
                      <span className={welcomeEntryLabelWrapClass}>
                        <span className={welcomeEntryLabelClass}>{q.label}</span>
                      </span>
                    </button>
                  ))}
                </div>
              </TabsContent>

              <TabsContent
                value="tools"
                className="absolute inset-x-0 top-0 mt-0 outline-none data-[state=inactive]:hidden"
              >
                <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
                  {HOME_UTILITY_ENTRIES.map((tool) => (
                    <button
                      key={tool.id}
                      type="button"
                      onClick={() => handleUtilityClick(tool)}
                      className={welcomeEntryCardClass}
                    >
                      <span className={welcomeEntryIconClass}>
                        {renderUtilityIcon(tool.icon)}
                      </span>
                      <span className={welcomeEntryLabelWrapClass}>
                        <span className={welcomeEntryLabelClass}>{tool.label}</span>
                      </span>
                    </button>
                  ))}
                </div>
              </TabsContent>
              </div>
            </Tabs>
          </div>
        </div>
      );
    }

    return (
      <ScrollArea className="h-full w-full min-w-0 [&_[data-slot=scroll-area-viewport]]:min-w-0 [&_[data-slot=scroll-area-viewport]>div]:!block [&_[data-slot=scroll-area-viewport]>div]:max-w-full [&_[data-slot=scroll-area-viewport]>div]:min-w-0">
        <div className={cn(CHAT_MAIN_COLUMN_CLASS, 'space-y-6 py-6')}>
          {(() => {
            return messages.map((msg) => {
            const visibleSuggestions =
              msg.role === 'assistant' &&
              msg.suggestions?.length &&
              skillContext?.pending &&
              msg.id === lastAssistantMessageId
                ? msg.suggestions.filter((s) => s !== '确认' && s !== '取消')
                : msg.suggestions;
            // 只认本条消息自带的交付快照，勿用会话 live skillContext 回绑旧卡片
            const deliveryCtx =
              msg.deliveryContext ||
              (isDeliveryAssistantContent(String(msg.content || ''))
                ? hydrateAssistantDeliveryContent(String(msg.content || ''))
                    .deliveryContext
                : null);
            const deliveryJobStatus = deliveryCtx?.job?.status;
            const isCompletedDelivery =
              msg.role === 'assistant' &&
              !msg.isStreaming &&
              Boolean(
                deliveryCtx?.filePublicUrl || deliveryCtx?.reportPublicUrl
              ) &&
              deliveryJobStatus !== 'running' &&
              deliveryJobStatus !== 'failed' &&
              (Boolean(msg.deliveryContext) ||
                isDeliveryAssistantContent(String(msg.content || '')));
            const pendingTitle = (
              skillContext?.pending?.summary || '写操作'
            ).replace(/\s*\([^)]*\)\s*$/, '');
            return (
            <div
              key={msg.id}
              className="flex w-full min-w-0 gap-3 sm:gap-4"
            >
              {msg.role === 'assistant' &&
              msg.isStreaming &&
              !msg.content.trim() &&
              msg.id !== activeStreamingPlaceholderId ? null : (
              <>
              {msg.role === 'assistant' ? (
                <AgentAvatar
                  avatarUrl={boundAgent?.avatar_url}
                  size="sm"
                  alt={boundAgent?.channel_name || '助手'}
                />
              ) : (
                <UserAvatar user={user} size="sm" />
              )}

              <div className="min-w-0 max-w-full flex-1">
                {msg.role === 'user' && msg.quote ? (
                  <div className="mb-1.5 max-w-full rounded-lg border border-border/70 bg-muted/40 px-2.5 py-1.5 text-[11px] leading-snug text-muted-foreground">
                    <span className="font-medium text-foreground/70">
                      引用助手：
                    </span>
                    {quotePreviewLine(msg.quote.content)}
                  </div>
                ) : null}
                <div
                  className={cn(
                    'min-w-0 max-w-full text-left break-words [overflow-wrap:anywhere]',
                    msg.role === 'assistant'
                      ? 'w-full text-[14px] text-foreground'
                      : 'w-fit overflow-hidden rounded-2xl bg-[#E5E6EB] px-3.5 py-2.5 text-[13px] text-foreground dark:bg-zinc-700'
                  )}
                >
                  {msg.attachments && msg.attachments.length > 0 ? (
                    <ChatAttachmentChips
                      attachments={msg.attachments}
                      className={cn(
                        'max-w-full',
                        msg.content || msg.isStreaming ? 'mb-2.5' : undefined
                      )}
                      tone={msg.role === 'user' ? 'bubble' : 'default'}
                    />
                  ) : null}
                  {msg.isStreaming &&
                  msg.content === '' &&
                  msg.id === activeStreamingPlaceholderId ? (
                    <div className="space-y-2">
                      <ChatStreamStatusIndicator
                        status={
                          msg.ragTrace?.kind === 'task' &&
                          msg.ragTrace.steps?.length
                            ? {
                                phase: 'tool' as const,
                                toolName:
                                  msg.streamStatus?.toolName ||
                                  msg.ragTrace.steps[
                                    msg.ragTrace.steps.length - 1
                                  ],
                              }
                            : msg.streamStatus
                        }
                        startedAt={msg.streamStartedAt ?? Date.now()}
                        currentStep={
                          msg.ragTrace?.steps?.length
                            ? msg.ragTrace.steps[msg.ragTrace.steps.length - 1]
                            : null
                        }
                        stepCount={msg.ragTrace?.steps?.length}
                      />
                      {msg.ragTrace ? (
                        <RagTracePanel trace={msg.ragTrace} live />
                      ) : null}
                    </div>
                  ) : (
                    <>
                      {msg.role === 'assistant' && msg.ragTrace ? (
                        <RagTracePanel
                          trace={msg.ragTrace}
                          defaultOpen={false}
                          durationSec={msg.ragTrace.durationSec}
                          className="mb-4"
                        />
                      ) : null}
                      {msg.role === 'assistant' ? (
                        isCompletedDelivery ? (
                          <TaskDeliveryCard
                            context={deliveryCtx!}
                            rawContent={msg.content}
                            suggestions={msg.suggestions}
                            onSend={(text) =>
                              void handleSend(
                                text,
                                undefined,
                                isSilentChatAction(text, {
                                  inSkillTask: Boolean(
                                    skillContext?.pending ||
                                      skillContext?.taskId ||
                                      skillContext?.job
                                  ),
                                })
                                  ? { silent: true }
                                  : undefined
                              )
                            }
                          />
                        ) : msg.awaitingConfirm &&
                          skillContext?.pending &&
                          msg.id === lastAssistantMessageId ? null : (
                          <AiMessageMarkdown
                            content={msg.content}
                            isStreaming={msg.isStreaming}
                          />
                        )
                      ) : (
                        <span className="break-words whitespace-pre-wrap [overflow-wrap:anywhere]">
                          {msg.content}
                        </span>
                      )}
                      {msg.isStreaming && (
                        <span className="inline-block w-1.5 h-4 ml-1 animate-pulse rounded-full bg-muted-foreground" />
                      )}
                      {msg.role === 'assistant' &&
                        !msg.isStreaming &&
                        skillContext?.job &&
                        (skillContext.job.status === 'running' ||
                          skillContext.job.status === 'awaiting_confirm' ||
                          skillContext.job.status === 'awaiting_input') &&
                        msg.id === lastAssistantMessageId &&
                        !skillContext.pending && (
                          <div
                            className="mt-3 rounded-lg border border-sky-200/80 bg-sky-50/80 px-3 py-2.5 dark:border-sky-900/50 dark:bg-sky-950/30"
                            role="status"
                            aria-label="任务进度"
                          >
                            <p className="mb-1.5 text-xs font-medium text-sky-900/90 dark:text-sky-100/90">
                              {skillContext.job.status === 'awaiting_input'
                                ? skillContext.job.inputRequest?.kind === 'choose'
                                  ? '任务已暂停，等待选择'
                                  : skillContext.job.inputRequest?.kind ===
                                      'upload'
                                    ? '任务已暂停，等待上传'
                                    : '任务已暂停，等待补参'
                                : '正在办理'}
                            </p>
                            {skillContext.job.skillId === 'recon-download-center' ? (
                              <p className="mb-1.5 text-[11px] leading-relaxed text-sky-900/70 dark:text-sky-100/70">
                                查询未完成时会自动接着查，不必点「继续」。
                              </p>
                            ) : null}
                            <ol className="mb-2 space-y-0.5 text-xs text-sky-900/80 dark:text-sky-100/80">
                              {skillContext.job.steps.map((s, i) => (
                                <li key={s.id}>
                                  {i + 1}.{' '}
                                  {s.status === 'done'
                                    ? '✅'
                                    : s.status === 'failed'
                                      ? '❌'
                                      : s.status === 'awaiting_confirm' ||
                                          s.status === 'awaiting_input'
                                        ? '⏸'
                                        : '⬜'}{' '}
                                  {s.label}
                                </li>
                              ))}
                            </ol>
                            <div className="flex flex-wrap gap-2">
                              {skillContext.job.status === 'awaiting_input' ? (
                                <Button
                                  type="button"
                                  size="sm"
                                  disabled={isLoading || inputSheetActive}
                                  onClick={() => setInputSheetOpen(true)}
                                >
                                  {skillContext.job.inputRequest?.kind ===
                                  'choose'
                                    ? '选择方案'
                                    : skillContext.job.inputRequest?.kind ===
                                        'upload'
                                      ? '上传文件'
                                      : '填写参数'}
                                </Button>
                              ) : null}
                              <Button
                                type="button"
                                size="sm"
                                variant="outline"
                                disabled={isLoading || inputSheetActive}
                                onClick={() => void handleSend('取消', undefined, { silent: true })}
                              >
                                取消任务
                              </Button>
                            </div>
                          </div>
                        )}
                      {msg.role === 'assistant' &&
                        !msg.isStreaming &&
                        skillContext?.pending &&
                        msg.id === lastAssistantMessageId && (
                          <div
                            className="mt-3 rounded-lg border border-amber-200/80 bg-amber-50/80 px-3 py-2.5 dark:border-amber-900/50 dark:bg-amber-950/30"
                            role="status"
                            aria-label="待确认操作"
                          >
                            <p className="mb-1.5 text-xs font-medium text-amber-950 dark:text-amber-50">
                              {skillContext.job
                                ? `任务步骤待确认：${pendingTitle}`
                                : `待确认：${pendingTitle}`}
                            </p>
                            <p className="mb-2 text-[11px] leading-relaxed text-amber-900/70 dark:text-amber-100/70">
                              请在输入框上方确认或取消；确认后会在本任务上继续。
                            </p>
                            <Button
                              type="button"
                              size="sm"
                              disabled={isLoading || inputSheetActive}
                              onClick={() => setInputSheetOpen(true)}
                            >
                              去确认
                            </Button>
                          </div>
                        )}
                      {msg.role === 'assistant' &&
                        !msg.isStreaming &&
                        visibleSuggestions &&
                        visibleSuggestions.length > 0 &&
                        !isCompletedDelivery && (
                          <div
                            className="mt-3 flex flex-wrap gap-2"
                            role="group"
                            aria-label="快捷选项"
                          >
                            {visibleSuggestions.map((suggestion) => (
                              <button
                                key={suggestion}
                                type="button"
                                disabled={isLoading || inputSheetActive}
                                onClick={() =>
                                  void handleSend(
                                    suggestion,
                                    undefined,
                                    isSilentChatAction(suggestion, {
                                      inSkillTask: Boolean(
                                        skillContext?.pending ||
                                          skillContext?.taskId ||
                                          skillContext?.job
                                      ),
                                    })
                                      ? { silent: true }
                                      : undefined
                                  )
                                }
                                className={cn(
                                  'rounded-lg border border-border/80 bg-background px-3 py-1.5 text-left text-xs leading-snug text-foreground/85 shadow-sm transition-colors',
                                  'hover:border-primary/50 hover:bg-primary/5 hover:text-foreground',
                                  'disabled:pointer-events-none disabled:opacity-50'
                                )}
                              >
                                {suggestion}
                              </button>
                            ))}
                          </div>
                        )}
                    </>
                  )}
                </div>
                {msg.role === 'assistant' && !msg.isStreaming && msg.content && (
                  <AiMessageActions
                    className="max-w-full"
                    content={msg.content}
                    activityLogId={msg.activityLogId}
                    userFeedback={msg.userFeedback}
                    feedbackContent={msg.feedbackContent}
                    onFeedbackChange={(feedback, content) =>
                      handleMessageFeedback(msg.id, msg.activityLogId, feedback, content)
                    }
                    showRegenerate={msg.id === lastAssistantMessageId}
                    onRegenerate={handleRegenerate}
                    regenerateDisabled={isLoading}
                    onQuote={() => handleQuoteMessage(msg)}
                    quoteDisabled={isLoading}
                  />
                )}
              </div>
              </>
              )}
            </div>
            );
            });
          })()}
          <div ref={messagesEndRef} />
        </div>
      </ScrollArea>
    );
  };

  const canSubmitOnboarding = useMemo(
    () =>
      Boolean(
        formData.industryCategory &&
          formData.industrySubCategory &&
          formData.paymentNeeds.length > 0 &&
          formData.platforms.length > 0
      ),
    [formData]
  );

  const renderOnboardingForm = () => {
    return (
          <div className="space-y-6 pb-2">
            {/* 经营行业 - 级联选择 */}
            <div className="space-y-2">
              <Label className="flex items-center gap-2">
                <Building2 className="w-4 h-4 text-muted-foreground" />
                经营行业 <span className="text-destructive">*</span>
              </Label>
              <div className="flex flex-col sm:flex-row gap-3">
                <Select
                  value={formData.industryCategory}
                  onValueChange={handleIndustryCategoryChange}
                >
                  <SelectTrigger className="bg-white dark:bg-muted/70 flex-1">
                    <SelectValue placeholder="选择行业大类" />
                  </SelectTrigger>
                  <SelectContent>
                    {industryCategories.map((option) => (
                      <SelectItem key={option.value} value={option.value}>
                        {option.label}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
                <Select
                  value={formData.industrySubCategory}
                  onValueChange={(value) => setFormData(prev => ({ ...prev, industrySubCategory: value }))}
                  disabled={!formData.industryCategory}
                >
                  <SelectTrigger className="bg-white dark:bg-muted/70 flex-1">
                    <SelectValue placeholder="选择行业小类" />
                  </SelectTrigger>
                  <SelectContent>
                    {getSubCategoryOptions().map((option) => (
                      <SelectItem key={option.value} value={option.value}>
                        {option.label}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
            </div>

            {/* 支付需求 */}
            <div className="space-y-2">
              <Label className="flex items-center gap-2">
                <CreditCard className="w-4 h-4 text-muted-foreground" />
                支付需求 <span className="text-destructive">*</span>
              </Label>
              <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
                {paymentNeedsOptions.map((option) => (
                  <label
                    key={option.value}
                    className={cn(
                      'flex items-center gap-2 px-3 py-2 rounded-lg border cursor-pointer transition-all',
                      formData.paymentNeeds.includes(option.value)
                        ? 'border-primary bg-primary/5'
                        : 'border-border bg-white dark:bg-muted/70 hover:border-primary/50'
                    )}
                  >
                    <Checkbox
                      checked={formData.paymentNeeds.includes(option.value)}
                      onCheckedChange={(checked) => handlePaymentNeedChange(option.value, !!checked)}
                    />
                    <span className="text-sm">{option.label}</span>
                  </label>
                ))}
              </div>
            </div>

            {/* 软件载体 - 多选 */}
            <div className="space-y-2">
              <Label className="flex items-center gap-2">
                <Smartphone className="w-4 h-4 text-muted-foreground" />
                软件载体 <span className="text-destructive">*</span>
              </Label>
              <div className="grid grid-cols-2 md:grid-cols-3 gap-3">
                {platformOptions.map((option) => (
                  <label
                    key={option.value}
                    className={cn(
                      'flex items-center gap-2 px-3 py-2 rounded-lg border cursor-pointer transition-all',
                      formData.platforms.includes(option.value)
                        ? 'border-primary bg-primary/5'
                        : 'border-border bg-white dark:bg-muted/70 hover:border-primary/50'
                    )}
                  >
                    <Checkbox
                      checked={formData.platforms.includes(option.value)}
                      onCheckedChange={(checked) => handlePlatformChange(option.value, !!checked)}
                    />
                    <span className="text-sm">{option.label}</span>
                  </label>
                ))}
              </div>
            </div>

            {/* 账户需求 */}
            <div className="space-y-2">
              <Label className="flex items-center gap-2">
                <Users className="w-4 h-4 text-muted-foreground" />
                账户需求
              </Label>
              <Select
                value={formData.accountType}
                onValueChange={(value) => setFormData(prev => ({ ...prev, accountType: value }))}
              >
                <SelectTrigger className="bg-white dark:bg-muted/70">
                  <SelectValue placeholder="请选择账户类型" />
                </SelectTrigger>
                <SelectContent>
                  {accountTypeOptions.map((option) => (
                    <SelectItem key={option.value} value={option.value}>
                      {option.label}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>

            {/* 预期交易量 */}
            <div className="space-y-2">
              <Label className="flex items-center gap-2">
                <TrendingUp className="w-4 h-4 text-muted-foreground" />
                预期交易量
              </Label>
              <Select
                value={formData.transactionVolume}
                onValueChange={(value) => setFormData(prev => ({ ...prev, transactionVolume: value }))}
              >
                <SelectTrigger className="bg-white dark:bg-muted/70">
                  <SelectValue placeholder="请选择预期交易量" />
                </SelectTrigger>
                <SelectContent>
                  {transactionVolumeOptions.map((option) => (
                    <SelectItem key={option.value} value={option.value}>
                      {option.label}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>

            {/* 交易场景 */}
            <div className="space-y-2">
              <Label className="flex items-center gap-2">
                <Target className="w-4 h-4 text-muted-foreground" />
                交易场景描述
                <span className="text-xs text-muted-foreground">(选填)</span>
              </Label>
              <Textarea
                placeholder="请描述您的具体业务场景，例如：我们是一个连锁餐饮品牌，有50家门店，需要支持顾客扫码点餐后支付..."
                value={formData.scenario}
                onChange={(e) => setFormData(prev => ({ ...prev, scenario: e.target.value }))}
                rows={3}
                className="resize-none bg-white dark:bg-muted/70"
              />
            </div>
          </div>
    );
  };

  const renderComposer = (placement: 'hero' | 'dock') => (
  <div
    className={cn(
      'rounded-2xl border border-border bg-card shadow-sm transition-shadow',
      placement === 'hero' && 'rounded-3xl shadow-md',
      !inputSheetActive &&
        'focus-within:border-primary/40 focus-within:shadow-md',
      inputSheetActive && 'pointer-events-none opacity-55',
      isDragOverComposer &&
        agentSupportsImages &&
        !inputSheetActive &&
        'ring-2 ring-primary/40'
    )}
    aria-disabled={inputSheetActive || undefined}
    onDragOver={inputSheetActive ? undefined : handleComposerDragOver}
    onDragLeave={inputSheetActive ? undefined : handleComposerDragLeave}
    onDrop={inputSheetActive ? undefined : handleComposerDrop}
  >
    <input
      ref={fileInputRef}
      type="file"
      accept={attachmentAcceptAttribute()}
      multiple
      onChange={handleFileInputChange}
      className="hidden"
    />

    {pendingAttachments.length > 0 ? (
      <div className="border-b border-border/60 px-3 py-2">
        <ChatAttachmentChips
          attachments={pendingAttachments}
          onRemove={removePendingAttachment}
          className="max-w-full"
        />
      </div>
    ) : null}

    {quotedMessage ? (
      <div className="flex items-start gap-2 border-b border-border/60 bg-muted/30 px-3 py-2">
        <Quote className="mt-0.5 h-3.5 w-3.5 shrink-0 text-muted-foreground" />
        <div className="min-w-0 flex-1 text-[11px] leading-snug text-muted-foreground">
          <span className="font-medium text-foreground/75">
            引用助手：
          </span>
          {quotePreviewLine(quotedMessage.content)}
          {(() => {
            const f = extractUploadFileFromText(
              quotedMessage.content
            );
            return f ? (
              <div className="mt-0.5 text-[10px] text-emerald-700 dark:text-emerald-400">
                将带上文件：{f.fileName || f.filePublicUrl}
              </div>
            ) : null;
          })()}
        </div>
        <Button
          type="button"
          variant="ghost"
          size="icon"
          className="h-6 w-6 shrink-0 text-muted-foreground"
          aria-label="取消引用"
          disabled={inputSheetActive}
          onClick={() => setQuotedMessage(null)}
        >
          <X className="h-3.5 w-3.5" />
        </Button>
      </div>
    ) : null}

    {skillConnectorHint ? (
      <div className="flex items-start gap-2 border-b border-amber-500/25 bg-amber-500/5 px-3 py-2 text-sm text-amber-950/80 dark:text-amber-100/80">
        <div className="min-w-0 flex-1 leading-snug">
          当前 Skill 依赖的连接器未就绪：
          <span className="font-medium">
            {skillConnectorHint.labels.join('、')}
          </span>
          。开通配置后才能出站执行。
        </div>
        <a
          href={skillConnectorHint.href}
          className="shrink-0 font-medium text-amber-900 underline-offset-2 hover:underline dark:text-amber-100"
        >
          去开通
        </a>
      </div>
    ) : null}

    <Textarea
      ref={inputRef}
      value={inputValue}
      onChange={(e) => setInputValue(e.target.value)}
      onKeyDown={handleKeyDown}
      onPaste={handleComposerPaste}
      placeholder={
        inputSheetActive
          ? confirmPending
            ? '请先在上方确认或取消…'
            : inputRequest?.kind === 'choose'
              ? '请先在上方选择方案…'
              : inputRequest?.kind === 'upload'
                ? '请先在上方上传文件…'
                : '请先在上方补齐参数…'
          : quotedMessage
            ? '针对引用内容继续提问…'
            : placement === 'hero'
              ? '描述要完成的任务，或点下面的示例'
              : '输入消息…'
      }
      disabled={isLoading || inputSheetActive}
      rows={placement === 'hero' ? 3 : 2}
      className={cn(
        placement === 'hero'
        ? 'max-h-[200px] min-h-[84px] w-full resize-none border-0 bg-transparent px-4 pb-1 pt-3 text-[13px] leading-6 shadow-none'
        : 'max-h-[160px] min-h-[52px] w-full resize-none border-0 bg-transparent px-4 pb-1 pt-2.5 text-[13px] leading-5 shadow-none',
        'placeholder:text-muted-foreground/70 focus-visible:ring-0 dark:bg-transparent'
      )}
    />

    {/* 左：上传 → 专家 → 技能；右：模型 → 发送 */}
    <div className="flex items-center gap-1.5 px-2.5 pb-2 pt-0.5">
      <Button
        type="button"
        variant="ghost"
        size="icon"
        onClick={openFilePicker}
        disabled={
          isLoading ||
          inputSheetActive ||
          pendingAttachments.length >= MAX_CHAT_ATTACHMENTS ||
          !agentSupportsAttachments
        }
        className="h-8 w-8 shrink-0 rounded-full text-muted-foreground hover:bg-muted hover:text-foreground"
        title={
          agentSupportsAttachments
            ? `上传图片或文档（图片≤5MB，文档≤10MB，最多${MAX_CHAT_ATTACHMENTS}个）`
            : '当前专家不支持上传附件'
        }
      >
        <Plus className="h-4 w-4" />
      </Button>

      <ChatComposerConfigBar
        variant="toolbar"
        agentOptions={agentOptions}
        boundAgentCode={boundAgentCode}
        agentLocked={agentLocked}
        canSwitchAgent={canSwitchAgent}
        onAgentChange={setDraftAiChannelCode}
        agentSupportsModelSwitch={false}
        chatModelOptions={[]}
        selectedModelId={null}
        agentSupportsMemory={agentSupportsMemory}
        memoryModeEnabled={memoryModeEnabled}
        onMemoryChange={setMemoryModeEnabled}
        configDisabled={isLoading || inputSheetActive}
      />

      {agentSupportsSkills ? (
        <ChatSkillPicker
          variant="inline"
          options={skillOptions}
          value={selectedSkillId}
          disabled={
            isLoading ||
            inputSheetActive ||
            Boolean(skillContext?.pending) ||
            Boolean(
              skillContext?.job &&
                (skillContext.job.status === 'running' ||
                  skillContext.job.status === 'awaiting_confirm' ||
                  skillContext.job.status === 'awaiting_input')
            )
          }
          onChange={(id) => {
            if (
              skillContext?.pending ||
              (skillContext?.job &&
                (skillContext.job.status === 'running' ||
                  skillContext.job.status === 'awaiting_confirm' ||
                  skillContext.job.status === 'awaiting_input'))
            ) {
              toast.message(
                '有进行中的任务或待确认操作，请先确认或取消后再切换技能'
              );
              return;
            }
            setSelectedSkillId(id);
            setTaskChipId(
              id === AUTO_SKILL_ID || id === NONE_SKILL_ID ? 'recommend' : id
            );
            setSkillBrowseOpen(
              id === AUTO_SKILL_ID || id === NONE_SKILL_ID
            );
            deliveryRestoreGenRef.current += 1;
            setSkillContext(null);
            skillContextRef.current = null;
          }}
        />
      ) : null}

      {agentSupportsSkills && lastDeliveryUrl ? (
        <Tooltip>
          <TooltipTrigger asChild>
            <Button
              type="button"
              variant="ghost"
              size="icon"
              disabled={isLoading || inputSheetActive}
              onClick={openLastDelivery}
              className="h-8 w-8 shrink-0 text-muted-foreground hover:text-foreground"
              aria-label={OPEN_LAST_DELIVERY_ACTION}
            >
              <FileSpreadsheet className="h-3.5 w-3.5" />
            </Button>
          </TooltipTrigger>
          <TooltipContent side="top">
            {OPEN_LAST_DELIVERY_ACTION}
          </TooltipContent>
        </Tooltip>
      ) : null}

      <div className="min-w-0 flex-1" />

      {agentSupportsModelSwitch ? (
        <ChatModelPicker
          layout="chip"
          options={chatModelOptions}
          value={selectedModelId}
          disabled={isLoading || inputSheetActive}
          onChange={setSelectedModelId}
        />
      ) : null}

      <Button
        type="button"
        size="icon"
        onClick={() => handleSend()}
        disabled={
          inputSheetActive ||
          (!inputValue.trim() &&
            pendingAttachments.length === 0 &&
            !quotedMessage) ||
          isLoading ||
          sessionContentLoading
        }
        className="h-8 w-8 shrink-0 rounded-full"
        title="发送"
      >
        <ArrowUp className="h-4 w-4" />
      </Button>
    </div>
  </div>
  );

  const isOneTapHome =
    isOneTap && messages.length === 0 && !sessionContentLoading;
  const collapsedRailLeft = !showSessionRail ? (
    <div className="flex min-w-0 items-center gap-0.5">
      {!isMobileViewport ? (
        <Button
          type="button"
          variant="ghost"
          size="sm"
          className="h-8 gap-1 px-2 text-xs font-normal text-muted-foreground hover:text-foreground"
          onClick={() => setSessionRailManual('expanded')}
          title="展开任务列表"
        >
          <PanelLeft className="h-4 w-4" />
          展开
        </Button>
      ) : null}
      <Button
        type="button"
        variant="ghost"
        size="sm"
        className="h-8 gap-1 px-2 text-xs font-normal text-muted-foreground hover:text-foreground"
        onClick={() => setSessionDrawerOpen(true)}
        title="最近任务"
      >
        <History className="h-4 w-4" />
        任务
      </Button>
    </div>
  ) : null;
  const collapsedRailRight = !showSessionRail ? (
    <Button
      type="button"
      variant="outline"
      size="sm"
      className="tap-once-btn h-8 gap-1 px-2.5"
      onClick={handleNewSession}
      disabled={isLoading}
    >
      <MousePointerClick className="tap-once-btn-icon h-4 w-4" />
      <span className="font-brand text-xs font-semibold tracking-tight">
        Tap一下
      </span>
    </Button>
  ) : null;

  return (
    <div
      ref={workspaceRootRef}
      className="flex h-full w-full min-w-0 bg-background"
    >
      {showSessionRail ? (
        <aside className="flex h-full min-h-0 w-72 shrink-0 flex-col overflow-hidden border-r border-border bg-card">
          <div className="flex shrink-0 items-center gap-1 px-2.5 pb-0.5 pt-2">
            <Button
              type="button"
              variant="ghost"
              className={cn(
                // 始终带底色：原先仅 messages.length===0 时才有 bg-muted，切到有消息会话后像「底色丢失」
                'tap-once-btn h-8 min-w-0 flex-1 justify-start gap-2 rounded-lg bg-muted px-2.5 text-sm font-medium text-foreground hover:bg-muted/80',
                messages.length === 0 &&
                  'bg-primary/10 text-primary hover:bg-primary/15'
              )}
              onClick={handleNewSession}
              disabled={isLoading}
            >
              <MousePointerClick className="tap-once-btn-icon h-4 w-4 shrink-0" />
              <span className="font-brand font-semibold tracking-tight">
                Tap一下
              </span>
            </Button>
            <Button
              type="button"
              variant="ghost"
              size="icon"
              className="h-8 w-8 shrink-0 text-muted-foreground"
              onClick={() => setSessionRailManual('collapsed')}
              title="收起任务列表"
            >
              <PanelLeftClose className="h-4 w-4" />
            </Button>
          </div>
          <ChatHistoryPanel
            sessions={chatSessionList}
            activeSessionId={activeSessionId}
            loading={sessionsLoading}
            isLoggedIn={isLoggedIn}
            agentNameByCode={agentNameByCode}
            agentAvatarByCode={agentAvatarByCode}
            onSelect={handleSelectSession}
            onDelete={handleDeleteSession}
            onRename={handleRenameSession}
            onPin={handlePinSession}
            embedded
          />
        </aside>
      ) : null}

      <div className="flex min-h-0 min-w-0 flex-1 flex-col">
        <div className="flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden">
          <ChatWithPreviewLayout
            activeSkillId={previewSkillId}
            packageHtmlPath={packageHtmlPath}
            skillHtmlCatalog={skillHtmlCatalog}
          >
            <div className="relative flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden">
              {!showSessionRail && !isOneTapHome ? (
                <div className="flex h-12 shrink-0 items-center justify-between gap-2 border-b border-border bg-card px-3">
                  {collapsedRailLeft}
                  {collapsedRailRight}
                </div>
              ) : null}

              {/* 新任务首页：收起侧栏后用浮层操作，主内容仍按全宽居中 */}
              {!showSessionRail && isOneTapHome ? (
                <div className="pointer-events-none absolute inset-x-0 top-0 z-10 flex items-center justify-between gap-2 px-3 pt-3">
                  <div className="pointer-events-auto rounded-lg bg-background/80 backdrop-blur-sm">
                    {collapsedRailLeft}
                  </div>
                  <div className="pointer-events-auto rounded-lg bg-background/80 backdrop-blur-sm">
                    {collapsedRailRight}
                  </div>
                </div>
              ) : null}

              <div className="min-h-0 flex-1 overflow-hidden">
                {renderSmartAssistant()}
              </div>

              {isOneTapHome ? null : (
                <div className="relative shrink-0">
                  {/* 浮在整块底栏（border-t 容器）上方，间距与底栏 py-4 一致 */}
                  <div
                    className={cn(
                      CHAT_MAIN_COLUMN_CLASS,
                      'pointer-events-none absolute inset-x-0 bottom-full z-30 mb-4'
                    )}
                  >
                    <SkillInputSheet
                      open={
                        inputSheetOpen &&
                        (interactionReady || Boolean(confirmPending))
                      }
                      onOpenChange={setInputSheetOpen}
                      request={confirmPending ? null : inputRequest}
                      confirm={
                        confirmSheetOpen && confirmPending
                          ? {
                              title: skillContext?.job
                                ? `任务步骤待确认：${confirmTitle}`
                                : `待确认：${confirmTitle}`,
                              description:
                                '确认后会在本任务上继续执行，并自动进入后续步骤。',
                              facts: confirmFacts,
                              rawParams: confirmPending.params || null,
                            }
                          : null
                      }
                      busy={isLoading}
                      onSubmit={submitSkillUserAction}
                      onConfirm={() => {
                        setInputSheetOpen(false);
                        void handleSend('确认', undefined, { silent: true });
                      }}
                      onCancelConfirm={() => {
                        setInputSheetOpen(false);
                        void handleSend('取消', undefined, { silent: true });
                      }}
                      className="pointer-events-auto max-h-[min(50vh,22rem)] w-full overflow-y-auto"
                    />
                  </div>
                  <div className="border-t bg-background py-4">
                    <div className={CHAT_MAIN_COLUMN_CLASS}>
                      {renderComposer('dock')}
                    </div>
                  </div>
                </div>
              )}
            </div>
          </ChatWithPreviewLayout>
        </div>
      </div>

      <Sheet open={sessionDrawerOpen} onOpenChange={setSessionDrawerOpen}>
        <SheetContent
          side="left"
          className="flex h-full max-h-dvh w-[min(100vw,18rem)] flex-col gap-0 overflow-hidden p-0"
        >
          <SheetHeader className="shrink-0 border-b border-border px-4 py-4 text-left">
            <SheetTitle className="text-sm">最近任务</SheetTitle>
            <SheetDescription className="text-xs">
              {sessionsLoading ? '加载任务…' : `${chatSessionList.length} 个任务`}
            </SheetDescription>
          </SheetHeader>
          <ChatHistoryPanel
            sessions={chatSessionList}
            activeSessionId={activeSessionId}
            loading={sessionsLoading}
            isLoggedIn={isLoggedIn}
            agentNameByCode={agentNameByCode}
            agentAvatarByCode={agentAvatarByCode}
            onSelect={handleSelectSession}
            onDelete={handleDeleteSession}
            onRename={handleRenameSession}
            onPin={handlePinSession}
            embedded
          />
        </SheetContent>
      </Sheet>

      <Sheet open={onboardingOpen} onOpenChange={setOnboardingOpen}>
        <SheetContent
          side="right"
          className="flex h-full max-h-dvh w-full flex-col gap-0 overflow-hidden p-0 sm:max-w-lg"
        >
          <SheetHeader className="shrink-0 border-b border-border px-6 py-5 text-left">
            <SheetTitle>接入助手</SheetTitle>
            <SheetDescription>
              填写以下信息，AI 将为您生成个性化的接入方案
            </SheetDescription>
          </SheetHeader>
          <ScrollArea className="h-0 min-h-0 flex-1">
            <div className="px-6 py-5">{renderOnboardingForm()}</div>
          </ScrollArea>
          <SheetFooter className="shrink-0 gap-2 border-t border-border bg-background px-6 py-4 mt-0">
            <Button
              type="button"
              onClick={handleFormSubmit}
              disabled={!canSubmitOnboarding}
              className="h-11 w-full"
              size="lg"
            >
              <Sparkles className="mr-2 h-4 w-4" />
              生成接入方案
            </Button>
            {!canSubmitOnboarding && (
              <p className="text-center text-xs text-muted-foreground">
                请选择经营行业、支付需求和软件载体
              </p>
            )}
          </SheetFooter>
        </SheetContent>
      </Sheet>
    </div>
  );
}
