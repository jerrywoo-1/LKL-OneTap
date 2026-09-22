/**
 * 对客 Skill Invoke / Confirm 运行时
 */
import {
  applyCaptureToContext,
  buildParamsFromToolDef,
} from '@/lib/skills/build-tool-params';
import {
  executeViaPlatformDebug,
  extractBizPayload,
} from '@/lib/skills/execute-via-debug';
import { normalizeSummaryUrls } from '@/lib/skills/normalize-checkout-url';
import { recordSkillInvocation } from '@/lib/skills/skill-invocation-log';
import type { OpenInvocationVia } from '@/lib/open-api/invocation-meta';
import {
  createConfirmToken,
  consumeConfirmToken,
  generateRequestId,
  isSkillEntitledForApp,
  recordOpenInvocation,
  type SkillApp,
} from '@/lib/skills/skill-apps-store';
import { getSkillDefinition } from '@/lib/skills/skill-definition-store';
import { extractSemanticParamsFromInput } from '@/lib/skills/parse-skill-input';
import type { SkillDefinition, SkillToolDefinition } from '@/lib/skills/skill-definition';
import type { SkillContext } from '@/lib/skills/types';

export type OpenInvokeRequest = {
  tool_id?: string;
  /** 自然语言，用于弱匹配工具（需配合 tool_id 或可匹配 triggers） */
  input?: string;
  params?: Record<string, unknown>;
  context?: SkillContext;
  dry_run?: boolean;
  session_id?: string;
};

export type OpenInvokeResponse = {
  success: boolean;
  request_id: string;
  status: 'ok' | 'needs_confirm' | 'dry_run' | 'error';
  code?: string;
  message?: string;
  skill_id?: string;
  tool_id?: string;
  api_id?: string;
  data?: Record<string, unknown> | null;
  request_params?: Record<string, unknown>;
  context?: SkillContext;
  pending?: {
    confirm_token: string;
    expires_at: string;
    summary: string;
  };
  dry_run?: boolean;
};

function hasOrderContext(context?: SkillContext | null): boolean {
  if (!context || typeof context !== 'object') return false;
  return Boolean(
    (context.out_order_no != null && String(context.out_order_no)) ||
      (context.pay_order_no != null && String(context.pay_order_no))
  );
}

function findToolByIntentHint(
  def: SkillDefinition,
  text: string
): SkillToolDefinition | null {
  const t = text.trim();
  const byHint = (pred: (tool: SkillToolDefinition) => boolean) =>
    def.tools.find(pred) || null;

  // 关单：关闭刚刚那笔 / 关掉订单 / 关单 …
  if (
    (/关单|关掉|关闭|取消这|不要了/.test(t) || /把.*[关掉]/.test(t)) &&
    !/查询|怎么|如何|退款|退货/.test(t)
  ) {
    return byHint(
      (tool) =>
        /close/i.test(tool.id) ||
        /close/i.test(tool.api_id) ||
        /关单/.test(tool.label)
    );
  }

  // 查支付状态
  if (
    (/查单|查支付|支付状态|订单状态|有没有付|付了吗|查一下/.test(t) ||
      (/查/.test(t) && /单|支付|状态/.test(t))) &&
    !/退款|退货|关单|关闭/.test(t)
  ) {
    return byHint(
      (tool) =>
        (/query/i.test(tool.id) || /query/i.test(tool.api_id)) &&
        !/refund/i.test(tool.id) &&
        !/refund/i.test(tool.api_id)
    );
  }

  // 退款
  if (/退款|退货|退钱|退一半/.test(t) && !/查询|查退|怎么|如何/.test(t)) {
    return byHint(
      (tool) =>
        (/refund/i.test(tool.id) || /refund/i.test(tool.api_id)) &&
        !/query/i.test(tool.id) &&
        !/query/i.test(tool.api_id)
    );
  }

  // 查退款
  if (/退款查询|查退款|退货查询|退款状态/.test(t)) {
    return byHint(
      (tool) =>
        /refund/i.test(tool.id + tool.api_id) &&
        /query/i.test(tool.id + tool.api_id)
    );
  }

  // 下单
  if (
    /下一笔|来一笔|下个单|下单|创建订单|测试单|体验单|帮我下|来个单/.test(t)
  ) {
    return byHint(
      (tool) =>
        /create|preorder|checkout/i.test(tool.id + tool.api_id) ||
        /下单/.test(tool.label)
    );
  }

  return null;
}

function findTool(
  def: SkillDefinition,
  toolId?: string,
  input?: string,
  context?: SkillContext | null
): SkillToolDefinition | null {
  if (toolId?.trim()) {
    const id = toolId.trim();
    return (
      def.tools.find((t) => t.id === id || t.api_id === id || t.label === id) ||
      null
    );
  }
  const text = (input || '').trim();
  if (!text) return null;

  for (const tool of def.tools) {
    if (text === tool.label || text === tool.id || text === tool.api_id) return tool;
    if (tool.triggers?.some((w) => w && text.includes(w))) return tool;
  }

  // 会话上文有单号时，优先按后续指令意图选工具（关闭刚刚那笔…）
  if (hasOrderContext(context)) {
    const fromCtx = findToolByIntentHint(def, text);
    if (fromCtx) return fromCtx;
  }

  // 无触发词命中时，再用宽松意图兜底
  const fromHint = findToolByIntentHint(def, text);
  if (fromHint) return fromHint;

  // 会话式：仅一个工具时，有自然语言即可默认选中
  if (def.tools.length === 1) return def.tools[0];
  return null;
}

function toContext(raw?: SkillContext | null): SkillContext {
  if (!raw || typeof raw !== 'object') return {};
  return { ...raw };
}

function credentialOptionsFromApp(app: SkillApp) {
  return {
    profileId: app.default_credential_profile_id,
    ownerUserId: app.owner_user_id,
    configId: app.bound_debug_config_id,
  };
}

async function runToolOnce(options: {
  app: SkillApp;
  def: SkillDefinition;
  tool: SkillToolDefinition;
  params: Record<string, unknown>;
  context: SkillContext;
  requestId: string;
  dryRun: boolean;
  via?: OpenInvocationVia;
}): Promise<OpenInvokeResponse> {
  const { app, def, tool, params, context, requestId, dryRun } = options;
  const via = options.via ?? 'http';
  const started = Date.now();
  const credOpts = credentialOptionsFromApp(app);

  if (dryRun) {
    // dry_run 也把已组好的单号等写入 context，便于同会话后续「关单/查单」
    const seeded: Record<string, unknown> = {};
    for (const key of tool.capture?.length
      ? tool.capture
      : ['out_order_no', 'pay_order_no', 'total_amount', 'merchant_no']) {
      if (params[key] !== undefined && params[key] !== null && params[key] !== '') {
        seeded[key] = params[key];
      }
    }
    const nextCtx = applyCaptureToContext(context, Object.keys(seeded), seeded);
    void recordOpenInvocation({
      requestId,
      appId: app.id,
      appName: app.name,
      ownerUserId: app.owner_user_id,
      skillId: def.id,
      toolId: tool.id,
      apiId: tool.api_id,
      status: 'dry_run',
      ok: true,
      dryRun: true,
      via,
      durationMs: Date.now() - started,
    });
    return {
      success: true,
      request_id: requestId,
      status: 'dry_run',
      skill_id: def.id,
      tool_id: tool.id,
      api_id: tool.api_id,
      request_params: params,
      context: nextCtx,
      dry_run: true,
      message: 'dry_run：已组装参数，未真实调用',
    };
  }

  if (tool.require_confirm) {
    const token = await createConfirmToken({
      appId: app.id,
      skillId: def.id,
      toolId: tool.id,
      apiId: tool.api_id,
      params,
      context,
      requestId,
    });
    void recordOpenInvocation({
      requestId,
      appId: app.id,
      appName: app.name,
      ownerUserId: app.owner_user_id,
      skillId: def.id,
      toolId: tool.id,
      apiId: tool.api_id,
      status: 'needs_confirm',
      ok: false,
      message: '等待确认',
      via,
      durationMs: Date.now() - started,
    });
    return {
      success: true,
      request_id: requestId,
      status: 'needs_confirm',
      skill_id: def.id,
      tool_id: tool.id,
      api_id: tool.api_id,
      request_params: params,
      context,
      pending: {
        confirm_token: token.plaintext,
        expires_at: token.expiresAt,
        summary: `${tool.label} (${tool.api_id})`,
      },
      message: '写操作需二次确认',
    };
  }

  const res = await executeViaPlatformDebug({
    apiId: tool.api_id,
    bodyParams: params,
    ...credOpts,
  });
  const biz = extractBizPayload(res.data);
  const ok = Boolean(res.success && biz.code === '000000');
  const durationMs = Date.now() - started;

  void recordSkillInvocation({
    skillId: def.id,
    toolName: tool.id,
    apiId: tool.api_id,
    ok,
    code: biz.code,
  });
  void recordOpenInvocation({
    requestId,
    appId: app.id,
    appName: app.name,
    ownerUserId: app.owner_user_id,
    skillId: def.id,
    toolId: tool.id,
    apiId: tool.api_id,
    status: ok ? 'ok' : 'error',
    ok,
    code: biz.code,
    message: ok ? biz.msg || '成功' : res.error || biz.msg || '调用失败',
    via,
    durationMs,
  });

  let nextCtx = context;
  if (ok && biz.resp_data) {
    nextCtx = applyCaptureToContext(context, tool.capture, biz.resp_data);
  }

  const data = biz.resp_data
    ? normalizeSummaryUrls(
        Object.fromEntries(
          (tool.capture?.length
            ? tool.capture
            : Object.keys(biz.resp_data).slice(0, 12)
          )
            .filter((k) => biz.resp_data![k] !== undefined)
            .map((k) => [k, biz.resp_data![k]])
        )
      )
    : null;

  return {
    success: ok,
    request_id: requestId,
    status: ok ? 'ok' : 'error',
    code: biz.code || (ok ? '000000' : 'INVOKE_FAILED'),
    message: ok ? biz.msg || '成功' : res.error || biz.msg || '调用失败',
    skill_id: def.id,
    tool_id: tool.id,
    api_id: tool.api_id,
    data,
    request_params: params,
    context: nextCtx,
  };
}

export async function invokePublishedSkill(options: {
  app: SkillApp;
  skillId: string;
  body: OpenInvokeRequest;
  via?: OpenInvocationVia;
}): Promise<OpenInvokeResponse> {
  const via = options.via ?? 'http';
  const requestId = generateRequestId();
  const def = await getSkillDefinition(options.skillId);
  if (!def || !def.published) {
    return {
      success: false,
      request_id: requestId,
      status: 'error',
      code: 'SKILL_NOT_FOUND',
      message: 'Skill 不存在或未上架',
      skill_id: options.skillId,
    };
  }

  if (!def.tools.length) {
    return {
      success: false,
      request_id: requestId,
      status: 'error',
      code: 'SKILL_GUIDANCE_ONLY',
      message:
        '该 Skill 为指导类（无 API 工具），请通过对话 Chat 使用，不支持 Invoke',
      skill_id: def.id,
    };
  }

  const entitled = await isSkillEntitledForApp(options.app.id, def.id);
  if (!entitled) {
    void recordOpenInvocation({
      requestId,
      appId: options.app.id,
      appName: options.app.name,
      ownerUserId: options.app.owner_user_id,
      skillId: def.id,
      toolId: options.body.tool_id || '-',
      apiId: '-',
      status: 'error',
      ok: false,
      code: 'SKILL_NOT_ENABLED',
      message: '请先在 Skill 市场开通后再调用',
      via,
    });
    return {
      success: false,
      request_id: requestId,
      status: 'error',
      code: 'SKILL_NOT_ENABLED',
      message: '该应用尚未开通此 Skill，请先在「Skill 市场」开通',
      skill_id: def.id,
    };
  }

  const context = toContext(options.body.context);
  const tool = findTool(def, options.body.tool_id, options.body.input, context);
  if (!tool) {
    return {
      success: false,
      request_id: requestId,
      status: 'error',
      code: 'TOOL_REQUIRED',
      message: hasOrderContext(context)
        ? '未能识别后续指令。可尝试：查一下支付状态 / 关闭刚刚那笔订单 / 退 1 分'
        : '请提供 tool_id，或 input 能匹配到工具触发词（如「下一笔」「关单」「查支付」）',
      skill_id: def.id,
    };
  }

  const orderCtxRequired = ['out_order_no', 'pay_order_no'].some((k) => {
    const src = tool.params?.[k];
    return src?.type === 'context';
  });
  const overrideHasOrder = Boolean(
    options.body.params?.out_order_no || options.body.params?.pay_order_no
  );
  if (orderCtxRequired && !hasOrderContext(context) && !overrideHasOrder) {
    return {
      success: false,
      request_id: requestId,
      status: 'error',
      code: 'CONTEXT_REQUIRED',
      message:
        '当前会话还没有上一笔订单。请先下单（同一 session_id），再发「关闭刚刚那笔订单」等后续指令',
      skill_id: def.id,
      tool_id: tool.id,
      api_id: tool.api_id,
    };
  }

  const fromNl = extractSemanticParamsFromInput({
    input: options.body.input,
    tool,
    maxAmountFen: def.max_amount_fen,
  });
  if (fromNl.error) {
    void recordOpenInvocation({
      requestId,
      appId: options.app.id,
      appName: options.app.name,
      ownerUserId: options.app.owner_user_id,
      skillId: def.id,
      toolId: tool.id,
      apiId: tool.api_id,
      status: 'error',
      ok: false,
      code: 'PARAM_ERROR',
      message: fromNl.error,
      via,
    });
    return {
      success: false,
      request_id: requestId,
      status: 'error',
      code: 'PARAM_ERROR',
      message: fromNl.error,
      skill_id: def.id,
      tool_id: tool.id,
      api_id: tool.api_id,
    };
  }

  // 显式 params 优先于自然语言抽取；二者均优先于 Skill 默认组参
  const overrides: Record<string, unknown> = {
    ...fromNl.params,
    ...(options.body.params || {}),
  };

  const built = await buildParamsFromToolDef({
    tool,
    context,
    overrides,
    maxAmountFen: def.max_amount_fen,
    ...credentialOptionsFromApp(options.app),
  });
  if (built.error) {
    void recordOpenInvocation({
      requestId,
      appId: options.app.id,
      appName: options.app.name,
      ownerUserId: options.app.owner_user_id,
      skillId: def.id,
      toolId: tool.id,
      apiId: tool.api_id,
      status: 'error',
      ok: false,
      code: 'PARAM_ERROR',
      message: built.error,
      via,
    });
    return {
      success: false,
      request_id: requestId,
      status: 'error',
      code: 'PARAM_ERROR',
      message: built.error,
      skill_id: def.id,
      tool_id: tool.id,
      api_id: tool.api_id,
    };
  }

  return runToolOnce({
    app: options.app,
    def,
    tool,
    params: built.params,
    context,
    requestId,
    dryRun: Boolean(options.body.dry_run),
    via,
  });
}

export async function confirmPublishedSkill(options: {
  app: SkillApp;
  confirmToken: string;
  /** 可选；不传则从 confirm_token 解析 */
  skillId?: string;
  via?: OpenInvocationVia;
}): Promise<OpenInvokeResponse> {
  const via = options.via ?? 'http';
  const consumed = await consumeConfirmToken({
    token: options.confirmToken,
    appId: options.app.id,
    skillId: options.skillId,
  });
  if (!consumed) {
    const requestId = generateRequestId();
    return {
      success: false,
      request_id: requestId,
      status: 'error',
      code: 'CONFIRM_INVALID',
      message: '确认令牌无效、已使用或已过期',
      skill_id: options.skillId,
    };
  }

  const skillId = consumed.skillId;
  const requestId = consumed.requestId || generateRequestId();
  const def = await getSkillDefinition(skillId);
  if (!def || !def.published) {
    return {
      success: false,
      request_id: requestId,
      status: 'error',
      code: 'SKILL_NOT_FOUND',
      message: 'Skill 不存在或未上架',
      skill_id: skillId,
    };
  }

  if (!(await isSkillEntitledForApp(options.app.id, def.id))) {
    return {
      success: false,
      request_id: requestId,
      status: 'error',
      code: 'SKILL_NOT_ENABLED',
      message: '该应用尚未开通此 Skill，请先在「Skill 市场」开通',
      skill_id: def.id,
    };
  }

  const tool = def.tools.find((t) => t.id === consumed.toolId);
  if (!tool) {
    return {
      success: false,
      request_id: requestId,
      status: 'error',
      code: 'TOOL_NOT_FOUND',
      message: '确认令牌对应工具不存在',
      skill_id: def.id,
    };
  }

  const started = Date.now();
  const context = toContext(consumed.context as SkillContext | null);
  const res = await executeViaPlatformDebug({
    apiId: tool.api_id,
    bodyParams: consumed.params,
    ...credentialOptionsFromApp(options.app),
  });
  const biz = extractBizPayload(res.data);
  const ok = Boolean(res.success && biz.code === '000000');
  const durationMs = Date.now() - started;

  void recordSkillInvocation({
    skillId: def.id,
    toolName: tool.id,
    apiId: tool.api_id,
    ok,
    code: biz.code,
  });
  void recordOpenInvocation({
    requestId,
    appId: options.app.id,
    appName: options.app.name,
    ownerUserId: options.app.owner_user_id,
    skillId: def.id,
    toolId: tool.id,
    apiId: tool.api_id,
    status: ok ? 'ok' : 'error',
    ok,
    code: biz.code,
    message: ok ? biz.msg || '成功' : res.error || biz.msg || '调用失败',
    via,
    durationMs,
  });

  let nextCtx = context;
  if (ok && biz.resp_data) {
    nextCtx = applyCaptureToContext(context, tool.capture, biz.resp_data);
  }

  const data = biz.resp_data
    ? normalizeSummaryUrls(
        Object.fromEntries(
          (tool.capture?.length
            ? tool.capture
            : Object.keys(biz.resp_data).slice(0, 12)
          )
            .filter((k) => biz.resp_data![k] !== undefined)
            .map((k) => [k, biz.resp_data![k]])
        )
      )
    : null;

  return {
    success: ok,
    request_id: requestId,
    status: ok ? 'ok' : 'error',
    code: biz.code || (ok ? '000000' : 'INVOKE_FAILED'),
    message: ok ? biz.msg || '成功' : res.error || biz.msg || '调用失败',
    skill_id: def.id,
    tool_id: tool.id,
    api_id: tool.api_id,
    data,
    request_params: consumed.params,
    context: nextCtx,
  };
}
