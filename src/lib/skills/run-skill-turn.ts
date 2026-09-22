import {
  runCounterCheckoutTurn,
  skillToolDisplayName,
} from '@/lib/skills/counter-checkout';
import { runAssembledSkillTurn } from '@/lib/skills/run-assembled-skill';
import { parseAgentJob } from '@/lib/skills/agent-job';
import { tryRunAgentLoop } from '@/lib/skills/agent-loop';
import {
  getSkillDefinition,
  isSkillEnabled,
} from '@/lib/skills/skill-definition-store';
import {
  isGuidanceSkill,
  type SkillDefinition,
} from '@/lib/skills/skill-definition';
import { AUTO_SKILL_ID, isAutoSkillId } from '@/lib/skills/constants';
import {
  routeSkillForMessage,
  type SkillRouteResult,
} from '@/lib/skills/route-skill-auto';
import { resolveComposeHandoff } from '@/lib/skills/skill-compose';
import type {
  SkillContext,
  SkillCredentialBinding,
  SkillTurnResult,
} from '@/lib/skills/types';
import type { HistoryItem } from '@/lib/rag/resolve-followup';
import type { RagProviderConfig } from '@/lib/rag/types';
import { streamGuidanceOnlyAnswer, streamRagAnswer } from '@/lib/rag/stream-answer';
import {
  guidanceRagStepLabel,
  resolveGuidanceRagMode,
  shouldUseRagForGuidanceSkill,
  withSkillKnowledgeDomains,
} from '@/lib/skills/guidance-rag-policy';
import {
  prependCredentialTip,
  resolveLabaoSkillCredentialBinding,
} from '@/lib/skills/labao-credentials';

function buildGuidanceSystemExtra(def: SkillDefinition): string {
  const body = (def.instructions || def.description || '').trim().slice(0, 12000);
  if (!body) return '';
  return [
    `【当前 Skill：${def.displayName}】`,
    '请优先遵循以下 Skill 指引回答与协助用户；不要声称已调用未配置的支付/开放平台 API。',
    '若指引与平台知识库冲突，以指引中的业务流程为准，并以知识库核对接口细节。',
    '',
    body,
  ].join('\n');
}

function withSkillGuidanceConfig(
  config: RagProviderConfig,
  def: SkillDefinition
): RagProviderConfig {
  const extra = buildGuidanceSystemExtra(def);
  if (!extra) return config;
  const merged = [config.system_prompt_extra, extra]
    .map((s) => String(s || '').trim())
    .filter(Boolean)
    .join('\n\n')
    .slice(0, 16000);
  return { ...config, system_prompt_extra: merged };
}

function parseSkillContext(raw: unknown): SkillContext | null {
  if (!raw || typeof raw !== 'object') return null;
  const o = raw as Record<string, unknown>;
  const ctx: SkillContext = {};

  // 透传会话串联字段（对账 taskId/filePath/OSS STS 等）；排除过大文本
  for (const [k, v] of Object.entries(o)) {
    if (k === 'pending' || k === 'job') continue;
    if (typeof v === 'string') {
      if (v.length > 0 && v.length <= 24_000) {
        (ctx as Record<string, unknown>)[k] = v;
      }
      continue;
    }
    if (typeof v === 'number' && Number.isFinite(v)) {
      (ctx as Record<string, unknown>)[k] = v;
      continue;
    }
    if (typeof v === 'boolean') {
      (ctx as Record<string, unknown>)[k] = v;
    }
  }

  if (o.pending && typeof o.pending === 'object') {
    const p = o.pending as Record<string, unknown>;
    if (typeof p.action === 'string' && p.params && typeof p.params === 'object') {
      ctx.pending = {
        action: p.action,
        params: p.params as Record<string, unknown>,
        summary: typeof p.summary === 'string' ? p.summary : '',
      };
    }
  }
  const job = parseAgentJob(o.job);
  if (job) ctx.job = job;

  if (o.agentMemory && typeof o.agentMemory === 'object') {
    (ctx as Record<string, unknown>).agentMemory = o.agentMemory;
  }
  if (Array.isArray(o.artifacts)) {
    (ctx as Record<string, unknown>).artifacts = o.artifacts;
  }

  return ctx;
}

async function executeSkill(
  skillId: string,
  message: string,
  context: SkillContext | null,
  credentials: SkillCredentialBinding | null | undefined,
  config: RagProviderConfig,
  onProgress?: (event: {
    step: string;
    phase?: 'understanding' | 'tool' | 'reasoning' | 'answering';
    toolName?: string;
  }) => void
): Promise<SkillTurnResult> {
  const def = await getSkillDefinition(skillId);
  if (!def) return { handled: false };

  const looped = await tryRunAgentLoop({
    definition: def,
    message,
    context,
    credentials,
    config,
    onProgress,
  });
  if (looped) return looped;

  if (def.kind === 'template' && (def.template === 'counter-checkout' || def.id === 'counter-checkout')) {
    return runCounterCheckoutTurn({ message, context, credentials });
  }

  onProgress?.({ step: `Assembled：${def.displayName}` });
  return runAssembledSkillTurn({
    definition: def,
    message,
    context,
    credentials,
    config,
  });
}

function applyCredentialNotice(
  turn: SkillTurnResult,
  binding: Awaited<ReturnType<typeof resolveLabaoSkillCredentialBinding>>
): SkillTurnResult {
  if (!turn.handled) return turn;
  const out: SkillTurnResult = {
    ...turn,
    credentialSource: binding.source,
  };
  if (binding.tip) {
    out.credentialTip = binding.tip;
    out.content = prependCredentialTip(turn.content, binding.tip);
    out.steps = [`凭证：回退体验参数`, ...(turn.steps || [])];
  } else if (binding.source === 'profile' && binding.profileId != null) {
    out.steps = [
      `凭证：默认组合 #${binding.profileId}`,
      ...(turn.steps || []),
    ];
  }
  return out;
}

function pipeStream(
  source: ReadableStream,
  controller: ReadableStreamDefaultController<Uint8Array>
): Promise<void> {
  const reader = source.getReader();
  return (async () => {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      controller.enqueue(value);
    }
  })();
}

/**
 * 若 skillId 有效则先走 Skill 编排；`auto` 时先路由再决定。
 * 未处理（如纯讲解）时回退普通 RAG 流。
 */
export async function runSkillAwareChat(params: {
  message: string;
  history?: HistoryItem[];
  config: RagProviderConfig;
  skillId?: string | null;
  skillContext?: unknown;
  /** 登录用户 id；用于解析默认凭证组合 */
  ownerUserId?: string | null;
}): Promise<ReadableStream> {
  const rawSkillId = params.skillId?.trim() || '';
  if (!rawSkillId) {
    return streamRagAnswer({
      message: params.message,
      history: params.history,
      config: params.config,
    });
  }

  const context = parseSkillContext(params.skillContext);
  const encoder = new TextEncoder();

  let skillId = rawSkillId;
  let route: SkillRouteResult | null = null;

  if (isAutoSkillId(rawSkillId)) {
    route = await routeSkillForMessage({
      message: params.message,
      context,
      config: params.config,
      history: params.history,
    });
    skillId = route.skillId || '';

    if (!skillId) {
      return new ReadableStream({
        async start(controller) {
          const enqueue = (obj: unknown) => {
            controller.enqueue(encoder.encode(`data: ${JSON.stringify(obj)}\n\n`));
          };
          enqueue({
            status: { phase: 'understanding' },
          });
          enqueue({
            meta: {
              skillRoute: AUTO_SKILL_ID,
              routedSkillId: null,
              skillRouteMethod: route!.method,
              skillRouteReason: route!.reason,
              steps: [`Skill Auto：${route!.reason} → 知识库`],
            },
          });
          try {
            const rag = await streamRagAnswer({
              message: params.message,
              history: params.history,
              config: params.config,
            });
            await pipeStream(rag, controller);
            controller.close();
          } catch (error) {
            const msg = error instanceof Error ? error.message : '回答失败';
            enqueue({ content: `\n\n[错误] ${msg}` });
            controller.enqueue(encoder.encode('data: [DONE]\n\n'));
            controller.close();
          }
        },
      });
    }
  }

  const def = await getSkillDefinition(skillId);
  if (!def) {
    return streamRagAnswer({
      message: params.message,
      history: params.history,
      config: params.config,
    });
  }

  if (!(await isSkillEnabled(skillId))) {
    return new ReadableStream({
      start(controller) {
        const enqueue = (obj: unknown) => {
          controller.enqueue(encoder.encode(`data: ${JSON.stringify(obj)}\n\n`));
        };
        enqueue({
          content:
            '所选 Skill 已停用。请在「系统设置 → AI Agent → Skill」中启用，或将 Skill 切回「无」/「Auto」。',
        });
        controller.enqueue(encoder.encode('data: [DONE]\n\n'));
        controller.close();
      },
    });
  }

  // 指导类 Skill：无 API 工具，将 SKILL.md 指引注入对话后走知识库
  if (isGuidanceSkill(def)) {
    const skillLabel = def.displayName || 'Skill';
    const routeMeta = route
      ? {
          skillRoute: AUTO_SKILL_ID as string,
          routedSkillId: skillId,
          skillRouteMethod: route.method,
          skillRouteReason: route.reason,
        }
      : {
          skillRoute: 'manual' as const,
          routedSkillId: skillId,
          skillRouteMethod: 'manual' as const,
          skillRouteReason: '用户指定 Skill',
        };
    const guidedConfig = withSkillGuidanceConfig(params.config, def);
    const ragMode = resolveGuidanceRagMode(def);
    const useRag = shouldUseRagForGuidanceSkill(params.message, ragMode);
    const ragConfig = withSkillKnowledgeDomains(guidedConfig, def);
    return new ReadableStream({
      async start(controller) {
        const enqueue = (obj: unknown) => {
          controller.enqueue(encoder.encode(`data: ${JSON.stringify(obj)}\n\n`));
        };
        try {
          enqueue({ status: { phase: 'understanding' } });
          enqueue({
            status: { phase: 'tool', toolName: skillLabel },
          });
          enqueue({
            meta: {
              ...routeMeta,
              skillMode: 'guidance',
              answerMode: useRag ? 'skill_guidance_rag' : 'skill_guidance',
              steps: [
                ...(route
                  ? [`Skill Auto：${route.reason} → ${skillId}`]
                  : [`Skill：${skillId}`]),
                guidanceRagStepLabel(useRag),
              ],
              suggestions: def.help_suggestions?.length
                ? def.help_suggestions
                : undefined,
            },
          });
          const stream = useRag
            ? await streamRagAnswer({
                message: params.message,
                history: params.history,
                config: ragConfig,
              })
            : await streamGuidanceOnlyAnswer({
                message: params.message,
                history: params.history,
                config: guidedConfig,
              });
          await pipeStream(stream, controller);
          controller.close();
        } catch (error) {
          const msg = error instanceof Error ? error.message : '回答失败';
          enqueue({ content: `\n\n[错误] ${msg}` });
          controller.enqueue(encoder.encode('data: [DONE]\n\n'));
          controller.close();
        }
      },
    });
  }

  // 讲解类问题走 RAG（模板与组装均可；注入 Skill 指引）
  if (
    /怎么用|如何对接|参数说明|什么意思|文档|字段含义|接口说明|怎么接入|对接流程/.test(
      params.message
    )
  ) {
    const guided = withSkillGuidanceConfig(params.config, def);
    return streamRagAnswer({
      message: params.message,
      history: params.history,
      config: withSkillKnowledgeDomains(guided, def),
    });
  }

  const skillLabel = def.displayName || 'Skill';
  let effectiveSkillId = skillId;
  let effectiveDef = def;
  let effectiveContext = context;
  let composeStep: string | null = null;

  {
    const handoff = await resolveComposeHandoff({
      from: def,
      message: params.message,
      context,
    });
    if (handoff) {
      effectiveSkillId = handoff.target.id;
      effectiveDef = handoff.target;
      effectiveContext = handoff.context;
      composeStep = `组合引用：${def.id} → ${handoff.target.id}`;
    }
  }

  const routeMeta = route
    ? {
        skillRoute: AUTO_SKILL_ID as string,
        routedSkillId: effectiveSkillId,
        skillRouteMethod: route.method,
        skillRouteReason: route.reason,
      }
    : {
        skillRoute: 'manual' as const,
        routedSkillId: effectiveSkillId,
        skillRouteMethod: composeStep ? ('compose' as const) : ('manual' as const),
        skillRouteReason: composeStep || '用户指定 Skill',
      };

  return new ReadableStream({
    async start(controller) {
      const enqueue = (obj: unknown) => {
        controller.enqueue(encoder.encode(`data: ${JSON.stringify(obj)}\n\n`));
      };
      const close = () => {
        try {
          controller.enqueue(encoder.encode('data: [DONE]\n\n'));
        } catch {
          /* ignore */
        }
        controller.close();
      };

      const liveSteps: string[] = [];
      const pushLiveStep = (
        step: string,
        toolName?: string,
        phase?: 'understanding' | 'tool' | 'reasoning' | 'answering'
      ) => {
        liveSteps.push(step);
        const label =
          toolName ||
          (step.startsWith('执行：') ? step.replace(/^执行：/, '') : undefined);
        // 任务编排期间一律用 tool 态，避免长时间停在「正在理解问题」
        enqueue({
          status: {
            phase: phase || (label ? 'tool' : 'tool'),
            toolName: label || step.slice(0, 24) || skillLabel,
          },
        });
        enqueue({
          meta: {
            answerMode: 'skill',
            kind: 'task',
            skillId: effectiveSkillId,
            steps: [...liveSteps],
            ...routeMeta,
          },
        });
      };

      try {
        const runLabel = effectiveDef.displayName || effectiveSkillId;
        enqueue({
          status: { phase: 'tool', toolName: runLabel },
        });
        if (route) {
          pushLiveStep(
            `Skill Auto：${route.reason} → ${effectiveSkillId}`,
            `Auto → ${runLabel}`
          );
        } else {
          pushLiveStep(`Skill：${skillLabel}`, skillLabel);
        }
        if (composeStep) {
          pushLiveStep(composeStep, effectiveDef.displayName);
        }

        const binding = await resolveLabaoSkillCredentialBinding({
          ownerUserId: params.ownerUserId,
        });
        const turn = applyCredentialNotice(
          await executeSkill(
            effectiveSkillId,
            params.message,
            effectiveContext,
            {
              ownerUserId: binding.ownerUserId,
              profileId: binding.profileId,
            },
            params.config,
            (ev) => {
              pushLiveStep(ev.step, ev.toolName, ev.phase);
            }
          ),
          binding
        );

        if (!turn.handled) {
          enqueue({
            meta: {
              ...routeMeta,
              steps: [
                ...(route
                  ? [`Skill Auto：${route.reason} → ${effectiveSkillId}`]
                  : [`Skill：${skillId}`]),
                ...(composeStep ? [composeStep] : []),
                'Skill 未处理本轮 → 知识库',
              ],
            },
          });
          const rag = await streamRagAnswer({
            message: params.message,
            history: params.history,
            config: params.config,
          });
          await pipeStream(rag, controller);
          controller.close();
          return;
        }

        const steps = [...liveSteps];
        if (turn.steps?.length) {
          for (const s of turn.steps) {
            if (!steps.includes(s)) steps.push(s);
          }
        }
        if (turn.tools?.length) {
          for (const t of turn.tools) {
            const label =
              effectiveDef.tools.find((x) => x.id === t.tool)?.label ||
              skillToolDisplayName(t.tool);
            const line = `${label} → ${t.ok ? '成功' : '失败'}${
              t.code ? ` (${t.code})` : ''
            }`;
            if (!steps.includes(line)) steps.push(line);
          }
        }
        const job = turn.context?.job;
        if (job?.steps?.length) {
          steps.push(
            `任务进度（${job.status}）：` +
              job.steps
                .map((s, i) => {
                  const mark =
                    s.status === 'done'
                      ? '✅'
                      : s.status === 'failed'
                        ? '❌'
                        : s.status === 'awaiting_confirm'
                          ? '⏸'
                          : '⬜';
                  return `${i + 1}${mark}${s.label}${
                    s.note ? `(${s.note})` : ''
                  }`;
                })
                .join(' → ')
          );
        }

        const awaitingConfirm = Boolean(
          turn.context &&
            typeof turn.context === 'object' &&
            (turn.context as { pending?: unknown }).pending
        );
        enqueue({
          meta: {
            answerMode: 'skill',
            kind: 'task',
            skillId: effectiveSkillId,
            skillContext: turn.context || {},
            skillTools: turn.tools || [],
            steps,
            suggestions: turn.suggestions || [],
            credentialSource: turn.credentialSource,
            credentialTip: turn.credentialTip,
            awaitingConfirm,
            ...(turn.chatPreview ? { chatPreview: turn.chatPreview } : {}),
            ...routeMeta,
          },
        });

        enqueue({ status: { phase: 'answering' } });
        enqueue({ content: turn.content || '（无输出）' });
        close();
      } catch (error) {
        const msg = error instanceof Error ? error.message : 'Skill 执行失败';
        enqueue({ content: `\n\n[错误] ${msg}` });
        close();
      }
    },
  });
}
