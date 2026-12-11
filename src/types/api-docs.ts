/**
 * 拉卡拉开放平台API文档类型定义
 */

// API参数类型
export interface ApiParameter {
  name: string;
  type: string;
  required: boolean;
  description: string;
  example?: string | number;
  defaultValue?: string | number;
  // 扩展域子参数
  children?: ApiParameter[];
  // 是否为扩展域标记
  isExpandable?: boolean;
  // 参数分组
  group?: string;
}

// 参数分组定义
export interface ParamGroup {
  id: string;
  name: string;
  description?: string;
  icon?: string;
}

// API响应字段
export interface ApiResponseField {
  name: string;
  type: string;
  description: string;
  example?: string | number;
  /** Object/List 等嵌套结构的子字段 */
  children?: ApiResponseField[];
}

// API文档
export interface ApiDocument {
  id: string;
  apiId?: string; // API唯一标识（可选，默认与 id 相同）
  /** 数据库主键，仅来自 MySQL 的配置有此字段；静态兜底数据无此字段，不可在线重命名 */
  configNumericId?: number;
  name: string;
  description: string;
  method: 'GET' | 'POST' | 'PUT' | 'DELETE';
  path: string;
  category: string;
  tags?: string[];
  requestParams: ApiParameter[];
  /** 请求参数分组展示名与说明（入库后可编辑） */
  paramGroups?: ParamGroup[];
  responseFields: ApiResponseField[];
  responseExample: Record<string, unknown>;
  errorCodes?: { code: string; message: string; solution: string }[];
  notes?: string[];
  docUrl?: string; // API文档地址
  testUrl?: string;
  prodUrl?: string;
  /** 目录内展示顺序，数值越小越靠前 */
  sortOrder?: number;
  /** 发布状态：draft 仅管理员可见，published 对全员开放 */
  publishStatus?: 'draft' | 'published';
  /** 调试时对请求体做 SM4 全报文加密 */
  sm4Encrypt?: boolean;
}

// API分类
export interface ApiCategory {
  id: string;
  name: string;
  description: string;
  icon?: string;
  /** 侧栏目录展示顺序，数值越小越靠前 */
  sortOrder?: number;
}

// 调试请求参数
export interface DebugRequest {
  apiId: string;
  params: Record<string, unknown>;
  /** 一级菜单选择的调试参数 ID */
  debugConfigId?: number;
  customCredentials?: {
    appid?: string;
    serial_no?: string;
    merchant_no?: string;
    term_no?: string;
    private_key?: string;
  };
}

// 调试响应
export interface DebugResponse {
  success: boolean;
  status: number;
  statusText: string;
  headers: Record<string, string>;
  data: unknown;
  duration: number;
  request: {
    url: string;
    method: string;
    headers: Record<string, string>;
    body: string;
  };
  signature?: {
    timestamp: string;
    nonce_str: string;
    signature: string;
    authorization: string;
  };
  error?: string;
  /** 档案必填未齐，调用方应暂停任务并请用户填写 */
  missingFields?: Array<{ key: string; label: string; description: string }>;
}

// 环境配置
export interface Environment {
  id: string;
  name: string;
  baseUrl: string;
  description: string;
}
