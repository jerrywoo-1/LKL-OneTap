import { skillAllowedByAgentScope } from '@/lib/ai-agent-skill-scope';
import { resolveAgentSkillScopeForChannel } from '@/lib/ai-agent-skill-scope-server';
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
import { isUserSkillEnabled } from '@/lib/skills/user-enable-store';
import {
  isGuidanceSkill,
  resolveSkillConnectors,
  type SkillDefinition,
} from '@/lib/skills/skill-definition';
import { assertSkillConnectorsReady } from '@/lib/skills/skill-connector-gate';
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
import {
  streamAgentOnlyAnswer,
  streamGuidanceOnlyAnswer,
  streamRagAnswer,
} from '@/lib/rag/stream-answer';
import {
  guidanceRagStepLabel,
  resolveGuidanceRagMode,
  shouldUseRagForGuidanceSkill,
  withSkillKnowledgeDomains,
} from '@/lib/skills/guidance-rag-policy';
import {
  prependCredentialTip,
  resolveOneTapSkillCredentialBinding,
} from '@/lib/skills/onetap-credentials';
import { listStoredPackageHtmlPaths } from '@/lib/skills/skill-package-storage';
import {
  parseRemoteMcpSkillBinding,
  skillRequestsRemoteMcpConnector,
  streamRemoteMcpGuidanceTurn,
} from '@/lib/skills/guidance-remote-mcp-turn';
import {
  composeMessageWithAttachmentText,
  materializeChatAttachments,
} from '@/lib/chat-attachment-materialize';
import {
  packageHtmlDeliveryOverride,
  rewriteWorkbuddyWorkbenchUrls,
} from '@/lib/skills/package-html-link';

function buildGuidanceSystemExtra(
  def: SkillDefinition,
  htmlPaths: string[] = []
): string {
  const override = packageHtmlDeliveryOverride(htmlPaths);
  const raw = (def.instructions || def.description || '').trim();
  const body = raw.slice(0, Math.max(0, 11000 - override.length));
  if (!body && !override) return '';
  return [
    `【当前 Skill：${def.displayName}】`,
    '请优先遵循以下 Skill 指引回答与协助用户；不要声称已调用未配置的支付/开放平台 API。',
    '若指引与平台知识库冲突，以指引中的业务流程为准，并以知识库核对接口细节。',
    '【排版】使用 Markdown；标题、列表、段落之间必须换行，禁止无换行整段输出。',
    override,
    body,
  ]
    .filter(Boolean)
    .join('\n');
}

function withSkillGuidanceConfig(
  config: RagProviderConfig,
  def: SkillDefinition,
  htmlPaths: string[] = []
): RagProviderConfig {
  const extra = buildGuidanceSystemExtra(def, htmlPaths);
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
  if (looped?.handled) {
    if (looped.context?.job) {
      void saveAgentRun({ definition: def, context: looped.context });
    }
    return looped;
  }

  // Loop 未接管时仍沿用其清掉的上下文（如换题丢弃旧 pending），避免串台
  const fallbackContext = looped?.context ?? context;

  // 兼容旧 kind=template 数据；产品组已迁标准包（assembled），走通用 AgentLoop / assembled
  if (
    def.kind === 'template' &&
    (def.template === 'counter-checkout' || def.id === 'counter-checkout')
  ) {
    return runCounterCheckoutTurn({
      message,
      context: fallbackContext,
      credentials,
    });
  }

  onProgress?.({ step: `Assembled：${def.displayName}` });
  return runAssembledSkillTurn({
    definition: def,
    message,
    context: fallbackContext,
    credentials,
    config,
  });
}

function applyCredentialNotice(
  turn: SkillTurnResult,
  binding: Awaited<ReturnType<typeof resolveOneTapSkillCredentialBinding>>
): SkillTurnResult {
  if (!turn.handled) return turn;
  const out: SkillTurnResult = {
    ...turn,
    credentialSource: binding.source,
  };
  if (binding.tip) {
    out.credentialTip = binding.tip;
    out.content = prependCredentialTip(turn.content, binding.tip);
    out.steps = [
      binding.source === 'experience'
        ? `凭证：平台体验参数（测试）`
        : `凭证：回退体验参数`,
      ...(turn.steps || []),
    ];
  } else if (binding.source === 'experience') {
    out.steps = [`凭证：平台体验参数（测试）`, ...(turn.steps || [])];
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
  controller: ReadableStreamDefaultController<Uint8Array>,
  rewriteContent?: (text: string) => string
): Promise<void> {
  const reader = source.getReader();
  if (!rewriteContent) {
    return (async () => {
      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        controller.enqueue(value);
      }
    })();
  }

  const decoder = new TextDecoder();
  const encoder = new TextEncoder();
  let pending = '';
  let urlHold = '';
  const rewriteHeld = (content: string, flush: boolean) => {
    const combined = urlHold + content;
    if (!flush) {
      const idx = combined.search(/https?:\/\/\S*$/i);
      if (idx >= 0 && !/workbuddy\.host/i.test(combined.slice(idx))) {
        urlHold = combined.slice(idx);
        return rewriteContent(combined.slice(0, idx));
      }
    }
    urlHold = '';
    return rewriteContent(combined);
  };
  const emitBlock = (block: string, flushUrl: boolean) => {
    const trimmed = block.trim();
    if (!trimmed) return;
    if (!trimmed.startsWith('data:')) {
      controller.enqueue(encoder.encode(`${block}\n\n`));
      return;
    }
    const payload = trimmed.slice(5).trim();
    if (payload === '[DONE]') {
      if (urlHold) {
        controller.enqueue(
          encoder.encode(
            `data: ${JSON.stringify({ content: rewriteContent(urlHold) })}\n\n`
          )
        );
        urlHold = '';
      }
      controller.enqueue(encoder.encode('data: [DONE]\n\n'));
      return;
    }
    try {
      const obj = JSON.parse(payload) as { content?: unknown };
      if (typeof obj.content === 'string') {
        obj.content = rewriteHeld(obj.content, flushUrl);
      }
      controller.enqueue(encoder.encode(`data: ${JSON.stringify(obj)}\n\n`));
    } catch {
      controller.enqueue(encoder.encode(`${block}\n\n`));
    }
  };

  return (async () => {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      pending += decoder.decode(value, { stream: true });
      const parts = pending.split('\n\n');
      pending = parts.pop() ?? '';
      for (const part of parts) emitBlock(part, false);
    }
    if (pending.trim()) emitBlock(pending, true);
    else if (urlHold) {
      controller.enqueue(
        encoder.encode(
          `data: ${JSON.stringify({ content: rewriteContent(urlHold) })}\n\n`
        )
      );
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
  /** 当前专家 channel；用于 Skill 白名单 */
  channelCode?: string | null;
  attachments?: import('@/lib/chat-attachments').ChatAttachment[] | null;
}): Promise<ReadableStream> {
  const rawSkillId = params.skillId?.trim() || '';
  if (!rawSkillId) {
    return streamRagAnswer({
      message: params.message,
      history: params.history,
      config: params.config,
      attachments: params.attachments,
    });
  }

  const context = parseSkillContext(params.skillContext);
  const encoder = new TextEncoder();
  const chatAttachments = Array.isArray(params.attachments)
    ? params.attachments
    : [];
  /** Skill / MCP 路径：把可抽正文注入 message，避免模型误判「无附件」 */
  let skillMessage = params.message;
  if (chatAttachments.length) {
    const materialized = await materializeChatAttachments(chatAttachments);
    skillMessage = composeMessageWithAttachmentText(
      params.message,
      materialized
    );
  }

  let skillId = rawSkillId;
  let route: SkillRouteResult | null = null;

  if (isAutoSkillId(rawSkillId)) {
    route = await routeSkillForMessage({
      message: params.message,
      context,
      config: params.config,
      history: params.history,
      ownerUserId: params.ownerUserId,
      channelCode: params.channelCode,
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
              attachments: params.attachments,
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
      attachments: params.attachments,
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

  if (
    params.ownerUserId &&
    !(await isUserSkillEnabled(params.ownerUserId, skillId))
  ) {
    return new ReadableStream({
      start(controller) {
        const enqueue = (obj: unknown) => {
          controller.enqueue(encoder.encode(`data: ${JSON.stringify(obj)}\n\n`));
        };
        enqueue({
          content:
            '所选技能尚未为当前账号开通。请到「工具 → 技能」开通后再试，或将 Skill 切回「无」/「Auto」。',
        });
        controller.enqueue(encoder.encode('data: [DONE]\n\n'));
        controller.close();
      },
    });
  }

  {
    const skillScope = await resolveAgentSkillScopeForChannel(params.channelCode);
    if (!skillAllowedByAgentScope(skillId, skillScope)) {
      return new ReadableStream({
        start(controller) {
          const enqueue = (obj: unknown) => {
            controller.enqueue(
              encoder.encode(`data: ${JSON.stringify(obj)}\n\n`)
            );
          };
          enqueue({
            content:
              '所选技能不在当前专家的可用范围内。请切换 Skill，或由运营在专家配置中开放该技能。',
          });
          controller.enqueue(encoder.encode('data: [DONE]\n\n'));
          controller.close();
        },
      });
    }
  }

  // 指导类 Skill：无 API 工具，将 SKILL.md 指引注入对话后走知识库。
  // 声明 connectors / connector_id 时走已开通远程 MCP（与编排共用连接器门闩）。
  if (isGuidanceSkill(def)) {
    const mcpBinding = parseRemoteMcpSkillBinding(def);
    if (mcpBinding && skillRequestsRemoteMcpConnector(def)) {
      const mcpGate = await assertSkillConnectorsReady({
        def: {
          ...def,
          connectors: mcpBinding.connectorIds,
        },
        ownerUserId: params.ownerUserId,
      });
      if (!mcpGate.ok && mcpGate.message) {
        return new ReadableStream({
          start(controller) {
            const enqueue = (obj: unknown) => {
              controller.enqueue(
                encoder.encode(`data: ${JSON.stringify(obj)}\n\n`)
              );
            };
            enqueue({
              meta: {
                answerMode: 'skill_guidance',
                kind: 'task',
                skillId,
                steps: ['连接器未就绪'],
                connectors: mcpGate.connectorIds,
                routedSkillId: skillId,
              },
            });
            enqueue({ content: mcpGate.message });
            controller.enqueue(encoder.encode('data: [DONE]\n\n'));
            controller.close();
          },
        });
      }
      return streamRemoteMcpGuidanceTurn({
        message: skillMessage,
        history: params.history,
        config: params.config,
        skillId,
        displayName: def.displayName || skillId,
        instructions: def.instructions || def.description || '',
        ownerUserId: params.ownerUserId,
        routeReason: route?.reason,
        binding: mcpBinding,
        attachments: chatAttachments,
      });
    }
    // 未绑 MCP 时仍可能按 WorkBuddy 指引索要本机路径；有聊天附件时显式覆盖
    if (chatAttachments.length) {
      skillMessage = [
        skillMessage,
        '【聊天宿主说明】附件已由用户在网页上传，没有本机文件路径，也无法执行 xparse-cli。请基于上方附件摘录/说明作答；若必须 OCR/结构化解析，请提示用户开通「工具 → 连接器 → 合合 TextIn」。不要要求用户提供 ./xxx.pdf。',
      ]
        .filter(Boolean)
        .join('\n\n');
    }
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
    const packageHtmlPaths = await listStoredPackageHtmlPaths(skillId);
    const guidedConfig = withSkillGuidanceConfig(
      params.config,
      def,
      packageHtmlPaths
    );
    const ragMode = resolveGuidanceRagMode(def);
    const agentUseRag = params.config.use_rag !== false;
    const useRag =
      agentUseRag && shouldUseRagForGuidanceSkill(params.message, ragMode);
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
                attachments: chatAttachments,
              })
            : await streamGuidanceOnlyAnswer({
                message: skillMessage,
                history: params.history,
                config: guidedConfig,
              });
          await pipeStream(
            stream,
            controller,
            packageHtmlPaths.length
              ? (text) => rewriteWorkbuddyWorkbenchUrls(text, packageHtmlPaths)
              : undefined
          );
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

  // 讲解类问题走 RAG（模板与组装均可；注入 Skill 指引）；专家关闭知识库时仅人设/指引
  if (
    /怎么用|如何对接|参数说明|什么意思|文档|字段含义|接口说明|怎么接入|对接流程/.test(
      params.message
    )
  ) {
    const guided = withSkillGuidanceConfig(params.config, def);
    if (params.config.use_rag === false) {
      return streamGuidanceOnlyAnswer({
        message: skillMessage,
        history: params.history,
        config: guided,
      });
    }
    return streamRagAnswer({
      message: params.message,
      history: params.history,
      config: withSkillKnowledgeDomains(guided, def),
      attachments: chatAttachments,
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

  const skillConnectors = resolveSkillConnectors(effectiveDef);

  // 编排出站前：声明的连接器必须已开通（缺则引导，禁止裸调网关）
  {
    const gate = await assertSkillConnectorsReady({
      def: effectiveDef,
      ownerUserId: params.ownerUserId,
    });
    if (!gate.ok && gate.message) {
      return new ReadableStream({
        start(controller) {
          const enqueue = (obj: unknown) => {
            controller.enqueue(
              encoder.encode(`data: ${JSON.stringify(obj)}\n\n`)
            );
          };
          enqueue({
            meta: {
              answerMode: 'skill',
              kind: 'task',
              skillId: effectiveSkillId,
              steps: ['连接器未就绪'],
              connectors: gate.connectorIds.length
                ? gate.connectorIds
                : skillConnectors,
              ...routeMeta,
            },
          });
          enqueue({ content: gate.message });
          controller.enqueue(encoder.encode('data: [DONE]\n\n'));
          controller.close();
        },
      });
    }
  }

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
      const toolsUsedAcc: string[] = [];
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
            connectors: skillConnectors,
            toolsUsed: toolsUsedAcc.length ? [...toolsUsedAcc] : undefined,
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

        const binding = await resolveOneTapSkillCredentialBinding({
          ownerUserId: params.ownerUserId,
          credentialsSource: effectiveDef.credentials_source,
          skillConnectors: resolveSkillConnectors(effectiveDef),
          message: params.message,
        });
        if (binding.source === 'experience') {
          const envTag =
            binding.gatewayEnv === 'prod' ? '生产' : '测试';
          pushLiveStep(
            `凭证：平台体验参数（${envTag}）`,
            '体验参数',
            'understanding'
          );
        } else if (binding.profileId != null) {
          const envTag =
            binding.gatewayEnv === 'prod'
              ? '生产'
              : binding.gatewayEnv === 'test'
                ? '测试'
                : null;
          pushLiveStep(
            envTag
              ? `凭证：组合 #${binding.profileId}（${envTag} · ${binding.lakalaConnectorId || 'lakala-open'}）`
              : `凭证：组合 #${binding.profileId}`,
            '凭证组合',
            'understanding'
          );
        }
        let turn = applyCredentialNotice(
          await executeSkill(
            effectiveSkillId,
            params.message,
            effectiveContext,
            {
              ownerUserId: binding.ownerUserId,
              profileId: binding.profileId,
              gatewayEnv: binding.gatewayEnv,
              lakalaConnectorId: binding.lakalaConnectorId,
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
                gatewayEnv: binding.gatewayEnv,
                lakalaConnectorId: binding.lakalaConnectorId,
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
          const agentUseRag = params.config.use_rag !== false;
          enqueue({
            meta: {
              ...routeMeta,
              steps: [
                ...(route
                  ? [`Skill Auto：${route.reason} → ${effectiveSkillId}`]
                  : [`Skill：${skillId}`]),
                ...(composeStep ? [composeStep] : []),
                agentUseRag
                  ? 'Skill 未处理本轮 → 知识库'
                  : 'Skill 未处理本轮 → 专家人设（未连接系统知识库）',
              ],
            },
          });
          const fallback = agentUseRag
            ? await streamRagAnswer({
                message: params.message,
                history: params.history,
                config: params.config,
                attachments: chatAttachments,
              })
            : await streamAgentOnlyAnswer({
                message: params.message,
                history: params.history,
                config: params.config,
              });
          await pipeStream(fallback, controller);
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
            if (t.tool && !toolsUsedAcc.includes(t.tool)) {
              toolsUsedAcc.push(t.tool);
            }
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
            connectors: skillConnectors,
            toolsUsed: toolsUsedAcc.length ? [...toolsUsedAcc] : undefined,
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
