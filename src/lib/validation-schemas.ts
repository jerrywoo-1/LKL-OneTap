/**
 * API 输入验证 Schema
 * 使用 Zod 进行严格的输入验证
 */

import { z } from 'zod';

// ==================== 用户相关 ====================

// 用户名 / 显示名：1–50 字符，去除首尾空格，禁止控制字符
export const usernameSchema = z
  .string()
  .trim()
  .min(1, '用户名不能为空')
  .max(50, '用户名最多50个字符')
  .refine((val) => !/[\x00-\x08\x0B\x0C\x0E-\x1F\x7F]/.test(val), {
    message: '用户名包含非法字符',
  });

// 密码验证：至少12位，含大小写、数字、特殊字符（与 validatePasswordStrength 一致）
export const passwordSchema = z
  .string()
  .min(12, '密码至少12个字符')
  .max(128, '密码最多128个字符')
  .regex(/[a-z]/, '密码须包含小写字母')
  .regex(/[A-Z]/, '密码须包含大写字母')
  .regex(/[0-9]/, '密码须包含数字')
  .regex(/[^A-Za-z0-9]/, '密码须包含特殊字符');

/** 登录时仅校验非空长度，强密码在注册/改密时强制 */
export const loginPasswordSchema = z
  .string()
  .min(1, '请输入密码')
  .max(128, '密码最多128个字符');

// 邮箱验证
export const emailSchema = z
  .string()
  .email('请输入有效的邮箱地址')
  .max(100, '邮箱最多100个字符');

// 角色验证（可注册/创建的角色，不含访客）
export const roleSchema = z.enum(['admin', 'developer', 'operator']);

// 访客用户名更新
export const visitorUsernameSchema = z.object({
  username: usernameSchema,
});

// 登录请求验证（使用邮箱，邮箱在库内唯一）
export const loginSchema = z.object({
  email: emailSchema,
  password: loginPasswordSchema,
});

// 注册请求验证
export const registerSchema = z.object({
  username: usernameSchema,
  email: emailSchema,
  password: passwordSchema,
  role: roleSchema.optional(),
});

// 用户更新验证
export const userUpdateSchema = z.object({
  username: usernameSchema.optional(),
  email: emailSchema.optional(),
  password: passwordSchema.optional(),
  role: roleSchema.optional(),
});

// ==================== API 文档相关 ====================

// API ID 验证：兼容历史小写蛇形，以及系统生成的 10 位大写字母数字
export const apiIdSchema = z
  .string()
  .min(1, 'API ID不能为空')
  .max(100, 'API ID最多100个字符')
  .regex(
    /^([a-z0-9_]+|[A-Z0-9]{10})$/,
    'API ID 须为历史格式（小写字母/数字/下划线）或系统生成的10位大写字母数字'
  );

// 目录名称验证
export const categorySchema = z
  .string()
  .min(1, '目录名称不能为空')
  .max(50, '目录名称最多50个字符');

// API 名称验证
export const apiNameSchema = z
  .string()
  .min(1, 'API名称不能为空')
  .max(200, 'API名称最多200个字符');

// HTTP 方法验证
export const httpMethodSchema = z.enum(['GET', 'POST', 'PUT', 'DELETE', 'PATCH']);

// URL 验证
export const urlSchema = z
  .string()
  .url('请输入有效的URL')
  .max(2000, 'URL最多2000个字符')
  .optional();

// API 路径验证
export const apiPathSchema = z
  .string()
  .min(1, 'API路径不能为空')
  .max(500, 'API路径最多500个字符');

/** 解析结果或前端可能传空字符串，需与「未填」同等对待（否则 .optional() 仍会校验失败） */
const emptyToUndefined = (val: unknown) =>
  val === '' || val === null || val === undefined ? undefined : val;

// 新增 API 验证
export const apiCreateSchema = z.object({
  /** 可选；不传则服务端自动生成 10 位大写字母数字 */
  api_id: z.preprocess(emptyToUndefined, apiIdSchema.optional()),
  /** 可选：创建时顺带挂到某产品；档案本身可不归属任何产品 */
  category: z.preprocess(
    emptyToUndefined,
    z.string().max(64, '产品 ID 最多64个字符').optional()
  ),
  name: apiNameSchema,
  doc_url: urlSchema,
  description: z.string().max(2000, '描述最多2000个字符').optional(),
  method: z.preprocess(emptyToUndefined, httpMethodSchema.optional()),
  path: z.preprocess(emptyToUndefined, apiPathSchema.optional()),
  request_params: z.array(z.any()).optional(),
  response_fields: z.array(z.any()).optional(),
  response_example: z.any().optional(),
  error_codes: z.array(z.any()).optional(),
  notes: z.array(z.any()).optional(),
  publish_status: z.enum(['draft', 'published']).optional(),
  sm4_encrypt: z.boolean().optional(),
});

// 删除 API 验证
export const apiDeleteSchema = z.object({
  api_id: apiIdSchema,
});

// ==================== 业务场景 ====================

export const scenarioStepSchema = z.object({
  step_id: z.string().min(1, '步骤 ID 不能为空').max(64),
  name: z.string().min(1, '步骤名称不能为空').max(200),
  description: z.string().max(2000).optional().default(''),
  api_id: z.string().max(100).optional().default(''),
  is_required: z.boolean(),
  tips: z.array(z.string().max(500)).optional(),
  next_step_condition: z.string().max(500).optional(),
});

export const scenarioUpdateSchema = z.object({
  name: apiNameSchema,
  icon: z.string().max(512).optional(),
  description: z.string().max(2000).optional().default(''),
  use_case: z.string().max(500).optional().default(''),
  category: z.enum(['business', 'platform', 'settlement']),
  flow_diagram: z.string().max(8000).optional(),
  prerequisites: z
    .preprocess(
      (value) =>
        Array.isArray(value)
          ? value.map((item) => String(item).trim()).filter(Boolean)
          : [],
      z.array(z.string().max(500)).optional()
    ),
  common_issues: z
    .preprocess(
      (value) => {
        if (!Array.isArray(value)) return [];
        return value
          .filter((item): item is { question?: string; answer?: string } => !!item && typeof item === 'object')
          .map((item) => ({
            question: String(item.question ?? '').trim(),
            answer: String(item.answer ?? '').trim(),
          }))
          .filter((item) => item.question && item.answer);
      },
      z
        .array(
          z.object({
            question: z.string().min(1).max(500),
            answer: z.string().min(1).max(2000),
          })
        )
        .optional()
    ),
  steps: z.array(scenarioStepSchema).min(1, '至少保留一个接入步骤'),
  sort_order: z.number().int().min(0).optional(),
  publish_status: z.enum(['draft', 'published']).optional(),
});

export const scenarioCreateSchema = scenarioUpdateSchema.extend({
  scenario_id: apiIdSchema,
});

export const scenarioIdParamSchema = z.object({
  scenario_id: apiIdSchema,
});


// 调试请求验证
export const debugRequestSchema = z.object({
  apiId: apiIdSchema,
  params: z.record(z.string(), z.any()).optional().default({}),
  /** 用户在一级菜单选择的调试参数 ID，私钥由服务端按 ID 加载 */
  debugConfigId: z.number().int().positive().optional(),
  customCredentials: z.object({
    appid: z.string().max(50).optional(),
    serial_no: z.string().max(50).optional(),
    merchant_no: z.string().max(50).optional(),
    term_no: z.string().max(50).optional(),
    private_key: z.string().max(10000).optional(),
  }).optional(),
  useRealApi: z.boolean().optional().default(true),
});

// ==================== 工具函数 ====================

/**
 * 验证输入数据
 * @param schema Zod schema
 * @param data 待验证数据
 * @returns 验证结果
 */
export function validateInput<T>(
  schema: z.ZodSchema<T>,
  data: unknown
): { success: true; data: T } | { success: false; error: z.ZodError } {
  const result = schema.safeParse(data);
  
  if (result.success) {
    return { success: true, data: result.data };
  }
  
  return { success: false, error: result.error };
}

/**
 * 格式化验证错误信息
 * @param error Zod 错误
 * @returns 格式化的错误信息
 */
export function formatValidationErrors(error: z.ZodError): string {
  return error.issues
    .map((issue) => {
      const path = issue.path.join('.');
      return path ? `${path}: ${issue.message}` : issue.message;
    })
    .join('; ');
}

