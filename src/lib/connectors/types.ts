/**
 * 连接器目录由运营上架；用户只开通并填写鉴权字段。
 * 不接受用户自填任意 MCP 地址。
 */

export const CONNECTOR_ADAPTERS = [
  'lakala_credentials',
  'remote_mcp',
  'stdio_mcp',
] as const;
export type ConnectorAdapter = (typeof CONNECTOR_ADAPTERS)[number];

export type ConnectorKind = 'action' | 'query';

export type ConnectorAuthInput = 'text' | 'password' | 'textarea' | 'select';

/** 远程 MCP 鉴权字段如何注入 HTTP 请求 */
export type ConnectorAuthInject = 'bearer' | 'header' | 'none';

export type ConnectorAuthField = {
  key: string;
  label: string;
  input: ConnectorAuthInput;
  secret?: boolean;
  required?: boolean;
  options?: string[];
  placeholder?: string;
  /**
   * 出站注入：
   * - bearer：Authorization: Bearer <value>（默认：密钥字段 / api_key）
   * - header：自定义请求头（须配 headerName，如 x-ti-app-id）
   * - none：仅存备注，不出站
   */
  inject?: ConnectorAuthInject;
  /** inject=header 时的 HTTP 头名 */
  headerName?: string;
};

export type ConnectorCapability = {
  name: string;
  description: string;
};

export type StdioTransportConfig = {
  command: string;
  args: string[];
  /** 进程环境变量名 → 用户字段 key */
  env_map: Record<string, string>;
};

export type ConnectorCatalogRecord = {
  id: string;
  name: string;
  summary: string;
  kind: ConnectorKind;
  adapter: ConnectorAdapter;
  transportLabel: string;
  /** 上传路径或 https 外链；空则前端用默认图标 */
  logoUrl: string | null;
  endpointUrl: string | null;
  /** 官方申请 API Key / Token 的控制台或文档入口 */
  keyApplyUrl: string | null;
  /** 工具页 Tab 分类；空则只出现在「全部」 */
  category: string | null;
  /** 提供商展示名（如「拉卡拉」「合合信息」）；可空 */
  provider: string | null;
  stdio: StdioTransportConfig | null;
  authFields: ConnectorAuthField[];
  defaultCapabilities: ConnectorCapability[];
  isSystem: boolean;
  isPublished: boolean;
  sortOrder: number;
  updatedAt: string | null;
};

export type LakalaProfileSnapshot = {
  id: number;
  name: string;
  is_default: boolean;
  gateway_env: 'test' | 'prod';
  ready: boolean;
};

/** 用户侧列表/详情：目录元数据 + 开通与配置状态 */
export type ConnectorAccountPublic = {
  id: string;
  name: string;
  kind: ConnectorKind;
  adapter: ConnectorAdapter;
  transport: string;
  summary: string;
  logoUrl: string | null;
  keyApplyUrl: string | null;
  category: string | null;
  provider: string | null;
  authFields: ConnectorAuthField[];
  enabled: boolean;
  configured: boolean;
  probeStatus: 'ready' | 'incomplete' | 'error' | null;
  probeMessage: string | null;
  probedAt: string | null;
  capabilities: ConnectorCapability[];
  fields: Record<string, string>;
  secretFlags: Record<string, boolean>;
  lakalaProfiles?: LakalaProfileSnapshot[];
  /**
   * 拉卡拉统一连接器：用户在详情页选中的默认出站环境。
   * 对话无明确「生产/测试」意图时跟此值；有意图时以话术为准。
   */
  preferredGatewayEnv?: 'test' | 'prod' | null;
};

/** @deprecated 兼容旧调用；新代码用 string 目录 id */
export type ConnectorId = string;

/** 易宝 YOP 官方 MCP（stdio / uvx yop-mcp）工具清单 */
export const YEEPAY_YOP_TOOLS: ConnectorCapability[] = [
  {
    name: 'yeepay_yop_overview',
    description: 'YOP 平台规范、接入流程与站点地图概览',
  },
  {
    name: 'yeepay_yop_product_overview',
    description: '全部产品能力概览',
  },
  {
    name: 'yeepay_yop_product_detail_and_associated_apis',
    description: '指定产品介绍、使用说明与关联 API 列表',
  },
  {
    name: 'yeepay_yop_api_detail',
    description: '指定 API 的请求/响应/错误码/示例定义',
  },
  {
    name: 'yeepay_yop_sdk_and_tools_guide',
    description: 'SDK 与对接工具说明',
  },
  {
    name: 'yeepay_yop_java_sdk_user_guide',
    description: 'yop-java-sdk 使用说明',
  },
  {
    name: 'yeepay_yop_link_detail',
    description: '展开文档子页或外链正文',
  },
  {
    name: 'yeepay_yop_gen_key_pair',
    description: '生成 RSA/SM2 密钥对',
  },
  {
    name: 'yeepay_yop_download_cert',
    description: '按序列号与授权码下载 CFCA 证书',
  },
  {
    name: 'yeepay_yop_parse_certificates',
    description: '解析证书文件得到公私钥字符串',
  },
];

export const MOSS_TOOLS: ConnectorCapability[] = [
  { name: 'sytOrderPay', description: '收银台下单' },
  { name: 'orderQryList', description: '订单查询' },
  { name: 'orderCls', description: '关闭订单' },
  { name: 'orderRefund', description: '退款' },
];

export const SHUIDI_MCP_URL = 'https://ai.zenicredit.com/mcp/';

/** 公开远程 MCP 端点（运营可在目录里改写） */
export const TIANYANCHA_MCP_URL = 'https://mcp.tianyancha.com/mcp';
/** 企查查 Agent MCP；若厂商变更请运营改目录 endpoint */
export const QICHACHA_MCP_URL = 'https://mcp.qcc.com/mcp';
/** 合合 TextIn 官方远程 MCP（HTTP）；可运营覆写 */
export const TEXTIN_MCP_URL = 'https://api.textin.com/xparse-mcp';
/** 银联 MCP 集市入口；具体服务路径可由运营细化为支付/风控子端点 */
export const UNIONPAY_MCP_MARKET_URL = 'https://mcp.yun.unionpay.com/';

/** 官方 Key / 控制台入口（用户开通页外链） */
export const CONNECTOR_KEY_APPLY_URLS: Record<string, string> = {
  shuidi: 'https://aiagent.shuidi.cn/guide',
  tianyancha: 'https://www.tianyancha.com/ai/developer-docs',
  qichacha: 'https://agent.qcc.com/guide',
  textin: 'https://www.textin.com/',
  'alipay-pay': 'https://opendocs.alipay.com/open/0h3he5',
  'unionpay-pay': 'https://mcp.yun.unionpay.com/',
  'unionpay-risk': 'https://open.unionpay.com/',
  'yeepay-yop': 'https://open.yeepay.com/docs/open/developer/tools/yop-mcp',
};

/** 系统种子默认分类（运营可改） */
export const CONNECTOR_SEED_CATEGORIES: Record<string, string> = {
  'lakala-open': '支付通道',
  'lakala-open-test': '支付通道',
  'lakala-open-prod': '支付通道',
  moss: '支付通道',
  'alipay-pay': '支付通道',
  'unionpay-pay': '支付通道',
  shuidi: '企业尽调',
  tianyancha: '企业尽调',
  qichacha: '企业尽调',
  textin: '文档识别',
  'unionpay-risk': '风控合规',
  'yeepay-yop': '开发工具',
};

/** 系统种子默认提供商（运营可改；空字段时回填，不覆盖已有值） */
export const CONNECTOR_SEED_PROVIDERS: Record<string, string> = {
  'lakala-open': '拉卡拉',
  'lakala-open-test': '拉卡拉',
  'lakala-open-prod': '拉卡拉',
  moss: '拉卡拉',
  'alipay-pay': '支付宝',
  'unionpay-pay': '银联',
  shuidi: '水滴信用',
  tianyancha: '天眼查',
  qichacha: '企查查',
  textin: '合合信息',
  'unionpay-risk': '银联',
  'yeepay-yop': '易宝',
};

export function normalizeConnectorCategory(
  raw: string | null | undefined
): string | null {
  const trimmed = String(raw || '')
    .trim()
    .replace(/\s+/g, ' ')
    .slice(0, 32);
  return trimmed || null;
}

export function normalizeConnectorProvider(
  raw: string | null | undefined
): string | null {
  const trimmed = String(raw || '')
    .trim()
    .replace(/\s+/g, ' ')
    .slice(0, 64);
  return trimmed || null;
}

export const CONNECTOR_ID_RE = /^[a-z][a-z0-9-]{1,62}$/;

export function isConnectorId(value: string | null | undefined): boolean {
  return CONNECTOR_ID_RE.test(String(value || ''));
}

export function isConnectorAdapter(
  value: string | null | undefined
): value is ConnectorAdapter {
  return (CONNECTOR_ADAPTERS as readonly string[]).includes(String(value || ''));
}

export function buildConnectorsHref(id?: string): string {
  if (id && isConnectorId(id)) return `/ai/tools/connectors/${id}`;
  return '/ai/tools/connectors';
}

export function isConnectorsPath(pathname: string): boolean {
  const parts = pathname.split('/').filter(Boolean);
  return parts[0] === 'ai' && (parts[1] === 'connectors' || parts[2] === 'connectors');
}

export function connectorIdFromPath(pathname: string): string | null {
  const parts = pathname.split('/').filter(Boolean);
  if (parts[0] === 'ai' && parts[1] === 'tools' && parts[2] === 'connectors') {
    return isConnectorId(parts[3]) ? parts[3] : null;
  }
  if (parts[0] === 'ai' && parts[1] === 'connectors') {
    return isConnectorId(parts[2]) ? parts[2] : null;
  }
  return null;
}
