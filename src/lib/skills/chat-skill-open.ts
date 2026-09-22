/**
 * 对客会话式 Skill Chat：自然语言为主，服务端维护 context / 待确认。
 */
import type { OpenInvocationVia } from '@/lib/open-api/invocation-meta';
import {
  getOrCreateOpenSession,
  listEntitlementsForApp,
  updateOpenSession,
  type SkillApp,
} from '@/lib/skills/skill-apps-store';
import {
  confirmPublishedSkill,
  invokePublishedSkill,
  type OpenInvokeResponse,
} from '@/lib/skills/invoke-skill-open';
import { getSkillDefinition } from '@/lib/skills/skill-definition-store';
import type { SkillDefinition } from '@/lib/skills/skill-definition';
import type { SkillContext } from '@/lib/skills/types';

export type OpenChatRequest = {
  message: string;
  session_id?: string;
  /** 可选：限定 Skill；不传则在已开通范围内自动路由 */
  skill_id?: string;
  dry_run?: boolean;
  /** 可选：客户端带回上一轮 pending.confirm_token（会话丢失时兜底） */
  confirm_token?: string;
};

export type OpenChatResponse = OpenInvokeResponse & {
  session_id: string;
};

function isConfirmMessage(message: string): boolean {
  return /^(确认|确定|好的|可以|是的|执行|同意|ok|yes)[!！。.\s]*$/i.test(
    message.trim()
  );
}

function scoreSkillForMessage(def: SkillDefinition, message: string): number {
  const t = message.trim();
  if (!t) return 0;
  let score = 0;
  for (const tool of def.tools) {
    if (tool.triggers?.some((w) => w && t.includes(w))) score += 3;
    if (t.includes(tool.label) || t.includes(tool.id)) score += 2;
  }
  if (def.help_suggestions?.some((s) => s && t.includes(s.slice(0, 6)))) {
    score += 1;
  }
  return score;
}

async function resolveSkillId(options: {
  app: SkillApp;
  message: string;
  skillId?: string;
  lastSkillId?: string | null;
}): Promise<{ skillId?: string; error?: string }> {
  if (options.skillId?.trim()) {
    return { skillId: options.skillId.trim() };
  }

  const ents = await listEntitlementsForApp(options.app.id);
  const skillIds = [...new Set(ents.map((e) => e.skill_id))];
  if (!skillIds.length) {
    return { error: '当前应用尚未开通任何 Skill，请先在 Skill 市场开通' };
  }

  const defs: SkillDefinition[] = [];
  for (const id of skillIds) {
    const def = await getSkillDefinition(id);
    if (def?.published) defs.push(def);
  }
  if (!defs.length) {
    return { error: '已开通 Skill 均未上架或不可用' };
  }

  if (defs.length === 1) {
    return { skillId: defs[0].id };
  }

  const scored = defs
    .map((d) => ({ id: d.id, score: scoreSkillForMessage(d, options.message) }))
    .filter((x) => x.score > 0)
    .sort((a, b) => b.score - a.score);

  if (scored.length === 1 || (scored.length > 1 && scored[0].score > scored[1].score)) {
    return { skillId: scored[0].id };
  }

  if (options.lastSkillId && defs.some((d) => d.id === options.lastSkillId)) {
    return { skillId: options.lastSkillId };
  }

  return {
    error:
      '无法自动选择 Skill，请在请求中指定 skill_id，或先在 Playground 选择 Skill',
  };
}

export async function chatPublishedSkill(options: {
  app: SkillApp;
  body: OpenChatRequest;
  via?: OpenInvocationVia;
}): Promise<OpenChatResponse> {
  const via = options.via ?? 'http';
  const message = options.body.message?.trim() || '';
  if (!message) {
    return {
      success: false,
      request_id: '',
      status: 'error',
      code: 'INVALID_PARAMS',
      message: '请提供 message',
      session_id: options.body.session_id || '',
    };
  }

  const session = await getOrCreateOpenSession({
    appId: options.app.id,
    sessionId: options.body.session_id,
  });

  // 二次确认：回复「确认」即可，无需换接口
  if (isConfirmMessage(message)) {
    const token =
      options.body.confirm_token?.trim() ||
      session.pending_confirm_token ||
      '';
    if (!token) {
      return {
        success: false,
        request_id: '',
        status: 'error',
        code: 'CONFIRM_INVALID',
        message:
          '当前会话没有待确认的写操作。请先发起关单/退款等写操作，出现 needs_confirm 后再回复「确认」',
        session_id: session.session_id,
        skill_id: session.pending_skill_id || session.last_skill_id || undefined,
      };
    }

    const result = await confirmPublishedSkill({
      app: options.app,
      confirmToken: token,
      // 不强制 skill_id，避免与令牌内记录不一致导致误判无效
      via,
    });

    if (result.success) {
      await updateOpenSession({
        appId: options.app.id,
        sessionId: session.session_id,
        context: (result.context as SkillContext) || session.context,
        lastSkillId: result.skill_id || session.last_skill_id,
        clearPending: true,
      });
    }

    return {
      ...result,
      session_id: session.session_id,
      message: result.success
        ? result.message || '已确认并执行'
        : result.message ||
          '确认失败。请重新发起写操作获取新的待确认，再回复「确认」',
    };
  }

  const resolved = await resolveSkillId({
    app: options.app,
    message,
    skillId: options.body.skill_id,
    lastSkillId: session.last_skill_id,
  });
  if (resolved.error || !resolved.skillId) {
    return {
      success: false,
      request_id: '',
      status: 'error',
      code: 'SKILL_REQUIRED',
      message: resolved.error || '请指定 skill_id',
      session_id: session.session_id,
    };
  }

  const result = await invokePublishedSkill({
    app: options.app,
    skillId: resolved.skillId,
    body: {
      input: message,
      context: session.context as SkillContext,
      dry_run: options.body.dry_run,
      session_id: session.session_id,
    },
    via,
  });

  const nextContext =
    (result.context as SkillContext | undefined) || session.context;

  if (result.status === 'needs_confirm' && result.pending?.confirm_token) {
    await updateOpenSession({
      appId: options.app.id,
      sessionId: session.session_id,
      context: nextContext,
      lastSkillId: result.skill_id || resolved.skillId,
      pendingConfirmToken: result.pending.confirm_token,
      pendingSkillId: result.skill_id || resolved.skillId,
    });
    return {
      ...result,
      session_id: session.session_id,
      message:
        '写操作需二次确认。请在同一会话再发 message:「确认」（无需换接口、无需自行传 confirm_token）',
    };
  }

  await updateOpenSession({
    appId: options.app.id,
    sessionId: session.session_id,
    context: nextContext,
    lastSkillId: result.skill_id || resolved.skillId,
    clearPending: true,
  });

  return { ...result, session_id: session.session_id };
}
