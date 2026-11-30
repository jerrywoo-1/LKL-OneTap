import { NextRequest } from 'next/server';
import { resolveChatOwner, type ChatOwner } from '@/lib/chat-owner';
import {
  getAiChannelByCode,
  getDefaultAiChannel,
  type AiChannelRow,
} from '@/lib/ai-channel-db';
import { assertAgentAllowedForRole } from '@/lib/ai-agent-access';
import { getCurrentUser } from '@/lib/auth-middleware';
import type { UserRole } from '@/types/auth';
import { extractStreamDelta } from '@/lib/stream-delta';
import {
  parseCozeToolNameFromFunctionCall,
  type CozeStreamPhase,
} from '@/lib/coze-stream-status';
import { uploadCozeImageAttachments } from '@/lib/coze-file-upload';
import { attachmentsFromRequestBody } from '@/lib/chat-attachments';
import {
  buildCozeAdditionalMessages,
  buildCozeUserEnterMessage,
} from '@/lib/coze-chat-messages';
import { inferAgentProvider } from '@/lib/ai-agent-providers';
import { clearCozeConversationContext } from '@/lib/coze-conversation';
import {
  parseOxOpenChannelConfig,
  runOxOpenAgentChat,
} from '@/lib/onetap-remote-client';
import {
  resolveSessionAiChannelCode,
  resolveSessionExternalSessionId,
  resolveSessionSourceApiId,
  resolveSessionSkillState,
  resolveUpdateSessionMeta,
} from '@/lib/chat-session-access';
import {
  normalizeChatWorkspace,
  type ChatWorkspace,
} from '@/lib/chat-workspace';
import { maybeWrapWithApiContext, isApiScopedPrompt } from '@/lib/api-chat-context';
import { getByApiId } from '@/storage/repositories/lkl-api-config';
// AI渠道配置类型
interface AIChannelConfig {
  id: number;
  channel_code: string;
  channel_name: string;
  channel_type: string;
  is_enabled: boolean;
  is_default: boolean;
  priority: number;
  config_values: Record<string, string | number | boolean>;
  remark: string;
}

export const maxDuration = 300;

function toLegacyChannel(row: AiChannelRow): AIChannelConfig {
  return {
    id: row.id,
    channel_code: row.channel_code,
    channel_name: row.channel_name,
    channel_type: row.channel_type,
    is_enabled: row.is_enabled,
    is_default: row.is_default,
    priority: row.priority,
    config_values: row.config_values,
    remark: row.remark,
  };
}

/** 按会话绑定解析 Agent；未绑定则使用当前角色可用的默认 Agent */
async function resolveHomeAiChannelForSession(params: {
  sessionId?: string;
  owner: ChatOwner | null;
  clientAiChannelCode?: string | null;
  role?: UserRole | null;
  workspace: ChatWorkspace;
}): Promise<AIChannelConfig> {
  let boundCode: string | null = null;

  if (params.sessionId && params.owner && !params.sessionId.startsWith('local_')) {
    boundCode = await resolveSessionAiChannelCode(
      params.workspace,
      params.sessionId,
      params.owner
    );
  } else if (params.sessionId?.startsWith('local_') && params.clientAiChannelCode) {
    boundCode = params.clientAiChannelCode;
  }

  if (boundCode) {
    const row = await getAiChannelByCode(boundCode);
    if (!row) {
      throw new Error('该会话绑定的 Agent 不存在，请重新创建会话');
    }
    assertAgentAllowedForRole(row, params.role);
    return toLegacyChannel(row);
  }

  try {
    const def = await getDefaultAiChannel('home_ai', params.role);
    if (def) {
      return toLegacyChannel(def);
    }
  } catch (error) {
    console.error('获取AI渠道配置失败:', error);
  }
  throw new Error('当前没有可用的 AI Agent，请在系统设置 → AI Agent 中启用并设为默认');
}

function extractCozeConversationId(
  eventName: string,
  payload: Record<string, unknown>
): string | null {
  const direct =
    (typeof payload.conversation_id === 'string' && payload.conversation_id) ||
    (typeof payload.conversationId === 'string' && payload.conversationId) ||
    '';
  if (direct) return direct;

  const nested = payload.data;
  if (nested && typeof nested === 'object') {
    const data = nested as Record<string, unknown>;
    if (typeof data.conversation_id === 'string' && data.conversation_id) {
      return data.conversation_id;
    }
    if (typeof data.conversationId === 'string' && data.conversationId) {
      return data.conversationId;
    }
  }

  if (
    eventName === 'conversation.chat.created' ||
    eventName === 'chat.created' ||
    eventName === 'conversation.created'
  ) {
    const id = direct || (nested && typeof nested === 'object'
      ? String((nested as Record<string, unknown>).conversation_id || '')
      : '');
    if (id) return id;
  }

  return null;
}

interface CozeBotCallParams {
  message: string;
  userId: string;
  conversationId?: string | null;
  bootstrapHistory: Array<{ role: string; content: string }>;
  imageFileIds?: string[];
  /** 为 false 时不传 conversation_id、不 bootstrap 历史 */
  useCozeContext?: boolean;
  config: Record<string, string | number | boolean>;
  onConversationId?: (id: string) => void;
}

// 调用扣子Bot（方案 B：conversation_id + auto_save_history）
async function callCozeBot(params: CozeBotCallParams): Promise<ReadableStream> {
  const {
    message,
    userId,
    conversationId,
    bootstrapHistory,
    imageFileIds = [],
    useCozeContext = true,
    config,
    onConversationId,
  } = params;
  const botId = config.bot_id as string;
  const accessToken = config.access_token as string;
  const baseUrl = (config.base_url as string) || 'https://api.coze.cn';
  const requestTimeoutMs =
    typeof config.timeout_ms === 'number' ? config.timeout_ms : 35000;
  const initialIdleTimeoutMs =
    typeof config.initial_idle_timeout_ms === 'number'
      ? config.initial_idle_timeout_ms
      : 18000;
  const deltaIdleTimeoutMs =
    typeof config.delta_idle_timeout_ms === 'number'
      ? config.delta_idle_timeout_ms
      : 8000;

  if (!botId || !accessToken) {
    throw new Error('扣子Bot未配置Bot ID或Access Token');
  }

  const hasConversationId = Boolean(conversationId);
  const useConversation = hasConversationId;
  const historyForBootstrap =
    !hasConversationId && useCozeContext ? bootstrapHistory : [];
  const memoryOffClearedSession = !useCozeContext && hasConversationId;
  const effectiveUserId =
    !useCozeContext && !hasConversationId
      ? `${userId}__nomem_${Date.now()}`
      : userId;
  const autoSaveHistory = useCozeContext || memoryOffClearedSession;
  const chatUrl = useConversation
    ? `${baseUrl}/v3/chat?conversation_id=${encodeURIComponent(conversationId!)}`
    : `${baseUrl}/v3/chat`;

  console.log(
    '调用扣子Bot:',
    JSON.stringify({
      botId,
      baseUrl,
      useConversation,
      useCozeContext,
      memoryOffClearedSession,
      autoSaveHistory,
      userId: effectiveUserId.slice(0, 40),
      imageCount: imageFileIds.length,
    })
  );

  const timeoutController = new AbortController();
  const timeoutId = setTimeout(() => timeoutController.abort(), requestTimeoutMs);

  let response: Response;
  try {
    response = await fetch(chatUrl, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${accessToken}`,
      },
      body: JSON.stringify({
        bot_id: botId,
        user_id: effectiveUserId,
        stream: true,
        auto_save_history: autoSaveHistory,
        additional_messages: useConversation
          ? [buildCozeUserEnterMessage(message, imageFileIds)]
          : buildCozeAdditionalMessages(message, historyForBootstrap, imageFileIds),
      }),
      signal: timeoutController.signal,
    });
  } catch (error) {
    clearTimeout(timeoutId);
    if (error instanceof Error && error.name === 'AbortError') {
      throw new Error('扣子Bot调用超时，请稍后重试');
    }
    throw error;
  } finally {
    clearTimeout(timeoutId);
  }

  const contentType = response.headers.get('content-type') || '';

  if (!response.ok) {
    let errorMsg = `扣子Bot调用失败: ${response.status}`;
    try {
      const errorData = await response.json();
      errorMsg = `扣子Bot调用失败: ${errorData.msg || errorData.message || response.statusText}`;
    } catch {
      errorMsg = `扣子Bot调用失败: ${response.statusText}`;
    }
    throw new Error(errorMsg);
  }

  // Coze 鉴权失败等场景会返回 200 + application/json，需在返回流之前抛出以便切换渠道
  if (contentType.includes('application/json')) {
    const errorData = (await response.json()) as { code?: number; msg?: string; message?: string };
    const msg = errorData.msg || errorData.message;
    if (errorData.code || msg) {
      throw new Error(msg || `扣子Bot错误: ${errorData.code}`);
    }
  }

  const reader = response.body?.getReader();
  if (!reader) {
    throw new Error('无法读取响应流');
  }

  const encoder = new TextEncoder();

  const readWithTimeout = async (
    streamReader: ReadableStreamDefaultReader<Uint8Array>,
    timeoutMs: number
  ) => {
    let timer: ReturnType<typeof setTimeout> | undefined;
    try {
      return await Promise.race([
        streamReader.read(),
        new Promise<{ done: true; value?: undefined }>((resolve) => {
          timer = setTimeout(() => resolve({ done: true }), timeoutMs);
        }),
      ]);
    } finally {
      if (timer) clearTimeout(timer);
    }
  };

  return new ReadableStream({
    async start(controller) {
      let isClosed = false;
      let lastActivityAt = Date.now();
      let receivedAnyAnswer = false;
      let accumulated = '';
      let conversationIdEmitted = false;
      let lastStatusKey = '';
      let answeringStatusEmitted = false;

      const emitStreamStatus = (phase: CozeStreamPhase, toolName?: string) => {
        const key = `${phase}:${toolName ?? ''}`;
        if (key === lastStatusKey) return;
        lastStatusKey = key;
        lastActivityAt = Date.now();
        safeEnqueue(
          `data: ${JSON.stringify({
            status: {
              phase,
              ...(toolName ? { toolName } : {}),
            },
          })}\n\n`
        );
      };

      const markCozeActivity = () => {
        lastActivityAt = Date.now();
      };

      const safeEnqueue = (data: string) => {
        if (isClosed) return;
        controller.enqueue(encoder.encode(data));
      };

      const safeClose = () => {
        if (isClosed) return;
        isClosed = true;
        controller.close();
      };

      const safeError = (error: Error) => {
        if (isClosed) return;
        isClosed = true;
        controller.error(error);
      };

      try {
        const decoder = new TextDecoder();
        let buffer = '';

        while (true) {
          const idleTimeout =
            receivedAnyAnswer || lastStatusKey
              ? deltaIdleTimeoutMs
              : initialIdleTimeoutMs;
          const result = await readWithTimeout(reader, idleTimeout);

          const { done, value } = result;
          if (done) break;
          
          buffer += decoder.decode(value, { stream: true });

          // SSE 事件以空行分隔，兼容 Coze 的 "event: xxx\ndata: {...}" 格式
          const events = buffer.split('\n\n');
          buffer = events.pop() || '';

          for (const rawEvent of events) {
            const lines = rawEvent.split('\n');
            let eventName = '';
            const dataParts: string[] = [];

            for (const line of lines) {
              const trimmedLine = line.trim();
              if (!trimmedLine) continue;
              if (trimmedLine.startsWith('event:')) {
                eventName = trimmedLine.slice(6).trim();
              } else if (trimmedLine.startsWith('data:')) {
                dataParts.push(trimmedLine.slice(5).trim());
              }
            }

            if (dataParts.length === 0) continue;
            const rawData = dataParts.join('\n');

            if (rawData === '[DONE]') {
              safeEnqueue('data: [DONE]\n\n');
              safeClose();
              return;
            }

            let payload: unknown;
            try {
              payload = JSON.parse(rawData);
            } catch {
              continue;
            }

            if (!payload || typeof payload !== 'object') {
              continue;
            }

            const data = payload as Record<string, unknown>;
            const content = typeof data.content === 'string' ? data.content : '';
            const messageType = typeof data.type === 'string' ? data.type : '';
            const reasoningContent =
              typeof data.reasoning_content === 'string'
                ? data.reasoning_content
                : '';
            const errorMsg = typeof data.msg === 'string' ? data.msg : '';
            const code = data.code;
            const isAnswerMessage = !messageType || messageType === 'answer';

            markCozeActivity();

            const discoveredConversationId = extractCozeConversationId(eventName, data);
            if (discoveredConversationId && !conversationIdEmitted) {
              conversationIdEmitted = true;
              onConversationId?.(discoveredConversationId);
              safeEnqueue(
                `data: ${JSON.stringify({
                  meta: { conversationId: discoveredConversationId },
                })}\n\n`
              );
            }

            if (
              eventName === 'conversation.chat.created' ||
              eventName === 'conversation.chat.in_progress'
            ) {
              emitStreamStatus('understanding');
              continue;
            }

            if (
              (eventName === 'conversation.message.delta' ||
                eventName === 'conversation.message.completed') &&
              reasoningContent
            ) {
              emitStreamStatus('reasoning');
            }

            if (
              (eventName === 'conversation.message.delta' ||
                eventName === 'conversation.message.completed') &&
              messageType === 'function_call' &&
              content
            ) {
              emitStreamStatus(
                'tool',
                parseCozeToolNameFromFunctionCall(content) ?? undefined
              );
              continue;
            }

            if (
              (eventName === 'conversation.message.delta' ||
                eventName === 'conversation.message.completed') &&
              messageType === 'tool_response'
            ) {
              emitStreamStatus('tool');
              continue;
            }

            if (
              (eventName === 'conversation.message.delta' ||
                eventName === 'conversation.message.completed') &&
              content &&
              isAnswerMessage
            ) {
              if (!answeringStatusEmitted && !receivedAnyAnswer) {
                answeringStatusEmitted = true;
                emitStreamStatus('answering');
              }
              const { delta, next, replace } = extractStreamDelta(accumulated, content);
              accumulated = next;
              if (replace) {
                safeEnqueue(
                  `data: ${JSON.stringify({ content: next, replace: true })}\n\n`
                );
                receivedAnyAnswer = true;
                lastActivityAt = Date.now();
              } else if (delta) {
                safeEnqueue(`data: ${JSON.stringify({ content: delta })}\n\n`);
                receivedAnyAnswer = true;
                lastActivityAt = Date.now();
              }
            } else if (eventName === 'conversation.chat.completed') {
              safeEnqueue('data: [DONE]\n\n');
              safeClose();
              return;
            } else if (code && errorMsg) {
              throw new Error(`扣子Bot错误: ${errorMsg}`);
            }
          }

          // 防止流长期无增量但不断有噪音事件，主动结束避免体感卡顿
          if (receivedAnyAnswer && Date.now() - lastActivityAt > deltaIdleTimeoutMs) {
            break;
          }
        }

        if (!receivedAnyAnswer) {
          throw new Error('扣子Bot未返回有效内容，请检查 Bot ID 与 Access Token 是否有效');
        }

        safeEnqueue('data: [DONE]\n\n');
        safeClose();
      } catch (error) {
        console.error('扣子Bot stream error:', error);
        safeError(error instanceof Error ? error : new Error('扣子Bot流处理失败'));
      }
    },
  });
}

/** smart 渠道单 API 会话：服务端按 source_api_id 补全接口上下文（客户端未带时兜底） */
async function enrichMessageForApiSession(
  message: string,
  sessionId: string | undefined,
  owner: ChatOwner | null,
  workspace: ChatWorkspace
): Promise<string> {
  if (!message.trim() || isApiScopedPrompt(message)) return message;
  if (!sessionId || sessionId.startsWith('local_') || !owner) return message;

  const sourceApiId = await resolveSessionSourceApiId(workspace, sessionId, owner);
  if (!sourceApiId) return message;

  const api = await getByApiId(sourceApiId);
  if (!api) return message;

  return maybeWrapWithApiContext(message, {
    apiId: api.api_id,
    apiName: api.name,
    apiDescription: api.description ?? undefined,
    method: api.method,
    path: api.path,
  });
}

export async function POST(request: NextRequest) {
  try {
    const body = await request.json();
    const message = typeof body.message === 'string' ? body.message : '';
    const history = Array.isArray(body.history) ? body.history : [];
    const images = body.images;
    let requestAttachments: ReturnType<typeof attachmentsFromRequestBody> = [];
    try {
      requestAttachments = attachmentsFromRequestBody(body);
    } catch (attErr) {
      const msg = attErr instanceof Error ? attErr.message : '附件无效';
      return new Response(JSON.stringify({ error: msg }), {
        status: 400,
        headers: { 'Content-Type': 'application/json' },
      });
    }
    const sessionId =
      typeof body.sessionId === 'string' && body.sessionId ? body.sessionId : undefined;
    const chatWorkspace = normalizeChatWorkspace(
      typeof body.chatWorkspace === 'string' ? body.chatWorkspace : undefined
    );
    const useCozeContext = body.useCozeContext !== false;
    const cozeConversationId =
      useCozeContext &&
      typeof body.cozeConversationId === 'string' &&
      body.cozeConversationId
        ? body.cozeConversationId
        : null;
    const owner = await resolveChatOwner(request);
    const authUser = await getCurrentUser();
    const role = (authUser?.role ?? 'visitor') as UserRole;
    const outboundMessage = await enrichMessageForApiSession(
      message,
      sessionId,
      owner,
      chatWorkspace
    );

    if (!message && requestAttachments.length === 0) {
      return new Response(JSON.stringify({ error: '消息或图片不能同时为空' }), {
        status: 400,
        headers: { 'Content-Type': 'application/json' },
      });
    }

    const clientAiChannelCode =
      typeof body.aiChannelCode === 'string' && body.aiChannelCode.trim()
        ? body.aiChannelCode.trim()
        : null;

    let channel: AIChannelConfig;
    try {
      channel = await resolveHomeAiChannelForSession({
        sessionId,
        owner,
        clientAiChannelCode,
        role,
        workspace: chatWorkspace,
      });
    } catch (resolveErr) {
      const msg = resolveErr instanceof Error ? resolveErr.message : '无法解析 Agent';
      return new Response(JSON.stringify({ error: msg }), {
        status: 400,
        headers: { 'Content-Type': 'application/json' },
      });
    }

    const errors: string[] = [];

    try {
      const row = await getAiChannelByCode(channel.channel_code);
      const provider = row?.provider ?? inferAgentProvider(channel.channel_code);

      console.log(`使用 Agent: ${channel.channel_name} (${channel.channel_code})`);

      if (provider === 'lakala' && requestAttachments.length > 0) {
        return new Response(
          JSON.stringify({
            error:
              '当前 Agent（拉卡拉）不支持附件，请移除文件或切换到 OxAgent / 扣子智能体',
          }),
          { status: 400, headers: { 'Content-Type': 'application/json' } }
        );
      }

      let stream: ReadableStream;

      if (provider === 'ox_open') {
        const skillId =
          typeof body.skillId === 'string' && body.skillId.trim()
            ? body.skillId.trim()
            : null;
        try {
          stream = await runOxOpenAgentChat({
            config: parseOxOpenChannelConfig(channel.config_values),
            message: outboundMessage,
            sessionId,
            history,
            skillId,
          });
        } catch (e) {
          const msg = e instanceof Error ? e.message : '调用 OneTap Ox 失败';
          return new Response(JSON.stringify({ error: msg }), {
            status: 502,
            headers: { 'Content-Type': 'application/json' },
          });
        }
        return new Response(stream, {
          headers: {
            'Content-Type': 'text/event-stream',
            'Cache-Control': 'no-cache',
            Connection: 'keep-alive',
            'X-AI-Channel': channel.channel_code,
            'X-AI-Channel-Name': encodeURIComponent(channel.channel_name),
          },
        });
      }

      if (provider === 'openai_rag') {
        if (chatWorkspace !== 'onetap') {
          return new Response(
            JSON.stringify({
              error:
                '须通过「OneTap Ox（Open API）」渠道（oxak_）调用，不能继续使用本地 OxAgent 会话。请点击「新建任务」，选择已配置 Key 的 OneTap 渠道后再提问。',
            }),
            { status: 400, headers: { 'Content-Type': 'application/json' } }
          );
        }
        const ownerUserIdForEnable =
          owner?.ownerType === 'user' ? owner.ownerId : authUser?.userId ?? null;
        if (ownerUserIdForEnable) {
          const { isUserExpertEnabled } = await import(
            '@/lib/agents/user-enable-store'
          );
          const expertEnabled = await isUserExpertEnabled(
            ownerUserIdForEnable,
            channel.channel_code
          );
          if (!expertEnabled) {
            return new Response(
              JSON.stringify({
                error:
                  '该专家尚未为当前账号开通。请到「工具 → 专家」开通后再试。',
              }),
              { status: 403, headers: { 'Content-Type': 'application/json' } }
            );
          }
        }
        const skillId =
          typeof body.skillId === 'string' && body.skillId.trim()
            ? body.skillId.trim()
            : null;
        let skillContext =
          body.skillContext && typeof body.skillContext === 'object'
            ? body.skillContext
            : null;
        if (
          !skillContext &&
          sessionId &&
          owner &&
          !sessionId.startsWith('local_')
        ) {
          const stored = await resolveSessionSkillState(
            chatWorkspace,
            sessionId,
            owner
          );
          if (stored?.skillContext) {
            skillContext = stored.skillContext;
          }
        }
        const modelProviderId =
          typeof body.modelProviderId === 'string' && body.modelProviderId.trim()
            ? body.modelProviderId.trim()
            : null;
        const { runRagChat } = await import('@/lib/rag/agent-facade');
        stream = await runRagChat({
          message: outboundMessage,
          history,
          channelCode: channel.channel_code,
          skillId,
          skillContext,
          modelProviderId,
          ownerUserId:
            owner?.ownerType === 'user' ? owner.ownerId : authUser?.userId ?? null,
          attachments: requestAttachments,
        });
        return new Response(stream, {
          headers: {
            'Content-Type': 'text/event-stream',
            'Cache-Control': 'no-cache',
            Connection: 'keep-alive',
            'X-AI-Channel': channel.channel_code,
            'X-AI-Channel-Name': encodeURIComponent(channel.channel_name),
          },
        });
      }

      if (provider === 'lakala') {
        const { callLakalaRealtimeChat } = await import('@/lib/lakala-ai-realtime');
        const lakalaRes = await callLakalaRealtimeChat({
          message: outboundMessage,
          sessionId,
          channelCode: channel.channel_code,
          channelType: 'home_ai',
        });
        if (!lakalaRes.ok) {
          const errText = await lakalaRes.text();
          throw new Error(`拉卡拉AI请求失败: ${lakalaRes.status} ${errText.slice(0, 200)}`);
        }
        if (!lakalaRes.body) {
          throw new Error('拉卡拉AI未返回流式响应');
        }
        const { transformLakalaRealtimeSseStream } = await import('@/lib/lakala-sse-transform');
        return new Response(transformLakalaRealtimeSseStream(lakalaRes.body), {
          headers: {
            'Content-Type': 'text/event-stream',
            'Cache-Control': 'no-cache',
            Connection: 'keep-alive',
            'X-AI-Channel': channel.channel_code,
            'X-AI-Channel-Name': encodeURIComponent(channel.channel_name),
          },
        });
      }

      if (provider === 'coze') {
          const stableUserId = owner
            ? `lkl_${owner.ownerType}_${owner.ownerId}${sessionId ? `_${sessionId}` : ''}`
            : `lkl_guest_${sessionId || Date.now()}`;

          const accessToken = String(channel.config_values.access_token || '');
          const cozeBaseUrl = String(channel.config_values.base_url || 'https://api.coze.cn');
          let imageFileIds: string[] = [];
          if (requestAttachments.length > 0) {
            if (!accessToken) {
              throw new Error('扣子 Agent 未配置 Access Token，无法上传图片');
            }
            imageFileIds = await uploadCozeImageAttachments(
              requestAttachments,
              accessToken,
              cozeBaseUrl
            );
          }

          let cozeConversationForCall = cozeConversationId;
          if (
            !useCozeContext &&
            sessionId &&
            owner &&
            !sessionId.startsWith('local_')
          ) {
            const storedCozeId = await resolveSessionExternalSessionId(
              chatWorkspace,
              sessionId,
              owner
            );
            if (storedCozeId) {
              if (accessToken) {
                try {
                  await clearCozeConversationContext(
                    accessToken,
                    cozeBaseUrl,
                    storedCozeId
                  );
                  cozeConversationForCall = storedCozeId;
                } catch (clearErr) {
                  console.warn(
                    '[smart-chat] 记忆模式关闭时清除扣子上下文失败，改用无会话调用:',
                    clearErr
                  );
                  cozeConversationForCall = null;
                }
              } else {
                cozeConversationForCall = null;
              }
            }
          }

          stream = await callCozeBot({
            message: outboundMessage,
            userId: stableUserId,
            conversationId: cozeConversationForCall,
            bootstrapHistory: useCozeContext ? history : [],
            imageFileIds,
            useCozeContext,
            config: channel.config_values,
            onConversationId: (id) => {
              if (
                useCozeContext &&
                sessionId &&
                owner &&
                !sessionId.startsWith('local_')
              ) {
                void resolveUpdateSessionMeta(chatWorkspace, sessionId, owner, {
                  externalSessionId: id,
                }).catch((err) => {
                  console.error('[smart-chat] 保存扣子 conversation_id 失败:', err);
                });
              }
            },
          });
      } else {
        throw new Error(`未知的 Agent 类型: ${channel.channel_code}`);
      }

      return new Response(stream, {
        headers: {
          'Content-Type': 'text/event-stream',
          'Cache-Control': 'no-cache',
          Connection: 'keep-alive',
          'X-AI-Channel': channel.channel_code,
          'X-AI-Channel-Name': encodeURIComponent(channel.channel_name),
        },
      });
    } catch (error) {
      const errorMsg = error instanceof Error ? error.message : '未知错误';
      console.error(`Agent ${channel.channel_name} 调用失败:`, errorMsg);
      errors.push(`${channel.channel_name}: ${errorMsg}`);
    }

    return new Response(JSON.stringify({
      error: '所有AI渠道均不可用，请联系管理员检查配置',
      details: errors,
    }), {
      status: 500,
      headers: { 'Content-Type': 'application/json' },
    });
  } catch (error) {
    console.error('Smart chat API error:', error);
    return new Response(JSON.stringify({ error: '服务内部错误' }), {
      status: 500,
      headers: { 'Content-Type': 'application/json' },
    });
  }
}
