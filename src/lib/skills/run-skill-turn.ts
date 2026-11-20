import {
  runCounterCheckoutTurn,
  skillToolDisplayName,
} from '@/lib/skills/counter-checkout';
import { runAssembledSkillTurn } from '@/lib/skills/run-assembled-skill';
import { parseAgentJob } from '@/lib/skills/agent-job';
import { tryRunAgentLoop } from '@/lib/skills/agent-loop';
import { createAskOnAnomalyEscalator } from '@/lib/skills/agent-observation';
import { saveAgentRun } from '@/lib/skills/agent-run-store';
import {
  getSkillDefinition,
  isSkillEnabled,
} from '@/lib/skills/skill-definition-store';
import {
  isGuidanceSkill,
  type SkillDefinition,
} from '@/lib/skills/skill-definition';
import { AUTO_SKILL_ID, isAutoSkillId, SPREADSHEET_QA_SKILL_ID } from '@/lib/skills/constants';
import { buildSheetAnalysisSummary } from '@/lib/skills/artifact/summarize-sheet-analysis';
import {
  routeSkillForMessage,
  type SkillRouteResult,
} from '@/lib/skills/route-skill-auto';
import { resolveComposeHandoff } from '@/lib/skills/skill-compose';
import { messageWantsHtmlReport } from '@/lib/skills/skill-compose';
import { intentForReconciliation } from '@/lib/skills/skill-turn-intent';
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
    // 仅当 Skill 配置 agent.escalate_on 且命中异常时生效
    escalate: createAskOnAnomalyEscalator(),
  });
  if (looped) {
    if (looped.context?.job) {
      void saveAgentRun({ definition: def, context: looped.context });
    }
    return looped;
  }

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
    // 「生成某月账单 + 生成 html」：文件尚未就绪时先留在源 Skill 交付，交付后再 handoff
    const composeDefer =
      intentForReconciliation(
        params.message,
        (context || {}) as Record<string, unknown>
      ) === 'GENERATE';
    const handoff = await resolveComposeHandoff({
      from: def,
      message: params.message,
      context,
      deferUntilReady: composeDefer,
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
        let turn = applyCredentialNotice(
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

        // 表格问答：把工具画像压成一段可读总结，避免用户看到字段清单
        if (turn.handled && effectiveSkillId === SPREADSHEET_QA_SKILL_ID) {
          const analysis =
            typeof (turn.context as Record<string, unknown> | undefined)
              ?.sheetAnalysisMarkdown === 'string'
              ? String(
                  (turn.context as Record<string, unknown>).sheetAnalysisMarkdown
                )
              : '';
          const summary = analysis ? buildSheetAnalysisSummary(analysis) : null;
          if (summary) {
            turn = {
              ...turn,
              content: summary,
              steps: [...(turn.steps || []), '分析总结：基于表格画像生成'],
              suggestions: ['按交易类型拆分', '按日期看趋势', '生成 HTML 报告'],
            };
          }
        }

        // 交付后组合：本轮已拿到可预览文件，且话术还要 HTML 报告 → 继续 handoff 到产物 Skill。
        // 仅当目标 Skill 已就绪（有 source_file）才执行，避免空文件出报告。
        // 注意：完成交付的一轮可能是「确认」/「继续」，此时 params.message 不含 html，
        // 需要回看 job.goal（原始目标）；纯产物回放（无工具调用）不重复生成。
        const jobGoal =
          typeof turn.context?.job?.goal === 'string'
            ? turn.context.job.goal
            : '';
        const composeMessage = messageWantsHtmlReport(params.message)
          ? params.message
          : messageWantsHtmlReport(jobGoal)
            ? jobGoal
            : '';
        if (
          turn.handled &&
          turn.context &&
          (turn.context as Record<string, unknown>).filePublicUrl &&
          composeMessage &&
          (turn.tools?.length || 0) > 0
        ) {
          const post = await resolveComposeHandoff({
            from: effectiveDef,
            message: composeMessage,
            context: turn.context,
            deferUntilReady: true,
          });
          if (post) {
            pushLiveStep(
              `交付后组合：${effectiveDef.id} → ${post.target.id}`,
              post.target.displayName
            );
            const composed = await executeSkill(
              post.target.id,
              composeMessage,
              post.context,
              {
                ownerUserId: binding.ownerUserId,
                profileId: binding.profileId,
              },
              params.config,
              (ev) => pushLiveStep(ev.step, ev.toolName, ev.phase)
            );
            if (composed.handled) {
              turn = {
                ...turn,
                content: [turn.content, composed.content]
                  .filter(Boolean)
                  .join('\n\n---\n\n'),
                context: composed.context || turn.context,
                tools: [...(turn.tools || []), ...(composed.tools || [])],
                steps: [
                  ...(turn.steps || []),
                  `交付后组合：→ ${post.target.id}`,
                  ...(composed.steps || []),
                ],
                suggestions: composed.suggestions?.length
                  ? composed.suggestions
                  : turn.suggestions,
                chatPreview: composed.chatPreview || turn.chatPreview,
                autoContinue: turn.autoContinue,
              };
            }
          }
        }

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
            ...(turn.autoContinue ? { autoContinue: true } : {}),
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
