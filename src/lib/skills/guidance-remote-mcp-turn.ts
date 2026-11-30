/**
 * 指导类 Skill 通过 instructions 声明 connector_id / connector_ids 时，
 * 用当前用户已开通连接器的密钥连远程 MCP，并把对方工具交给对话模型。
 * 兼容旧标记 cisp-mcp → 水滴征信。
 */
import { randomUUID } from 'crypto';
import type { ChatAttachment } from '@/lib/chat-attachments';
import { getConnectorCatalog } from '@/lib/connectors/catalog-store';
import { connectRemoteMcp, type McpToolInfo } from '@/lib/connectors/mcp-http';
import {
  composeMcpAttachmentInventory,
  hostFulfillPrepareFileUploadCall,
  hostUploadChatAttachmentsToMcp,
} from '@/lib/connectors/mcp-host-file-upload';
import {
  buildRemoteMcpAuthHeaders,
  pickAuthSecretSample,
} from '@/lib/connectors/remote-mcp-auth';
import {
  getConnectorAccount,
  readConnectorFields,
} from '@/lib/connectors/store';
import { SHUIDI_MCP_URL } from '@/lib/connectors/types';
import {
  chatCompletionWithTools,
  type ChatToolDefinition,
  type ChatToolMessage,
} from '@/lib/rag/openai-compatible';
import type { HistoryItem } from '@/lib/rag/resolve-followup';
import type { RagProviderConfig } from '@/lib/rag/types';
import { excludeLakalaOpenConnectors } from '@/lib/connectors/lakala-open';
import { resolveSkillConnectors } from '@/lib/skills/skill-definition';
import { readStoredPackageFile } from '@/lib/skills/skill-package-storage';
import { restoreCollapsedMarkdown } from '@/lib/restore-collapsed-markdown';

const READ_TOOL = 'read_skill_reference';
const MAX_ROUNDS = 8;
const MAX_CALLS_PER_ROUND = 6;
const MAX_RESULT_CHARS = 12_000;
const TURN_BUDGET_MS = 140_000;

export type RemoteMcpSkillBinding = {
  connectorIds: string[];
  requiredTool: string | null;
  alias: string | null;
};

const READ_TOOL_DEF: ChatToolDefinition = {
  name: READ_TOOL,
  description: '读取当前 Skill 包内的 Markdown 指引，例如 references/tool-binding.md',
  parameters: {
    type: 'object',
    properties: {
      path: {
        type: 'string',
        description: '包内相对路径，例如 references/data-discipline.md',
      },
    },
    required: ['path'],
  },
};

function parseMetaLine(blob: string, key: string): string | null {
  const re = new RegExp(`(?:^|\\n)\\s*${key}\\s*:\\s*([^\\n]+)`, 'i');
  const m = blob.match(re);
  if (!m?.[1]) return null;
  return m[1].trim().replace(/^['"]|['"]$/g, '');
}

/** 从 Skill 正式字段 + 说明中解析远程 MCP 绑定；无绑定则返回 null */
export function parseRemoteMcpSkillBinding(def: {
  id?: string | null;
  connectors?: string[] | null;
  instructions?: string | null;
  description?: string | null;
}): RemoteMcpSkillBinding | null {
  /** 远程 MCP 绑定不含拉卡拉 HTTP 适配连接器 */
  const ids: string[] = excludeLakalaOpenConnectors(
    resolveSkillConnectors({
      connectors: def.connectors,
      instructions: def.instructions,
      description: def.description,
      tools: [],
    })
  );
  const blob = `${def.instructions || ''}\n${def.description || ''}`;
  if (blob.includes('cisp-mcp') && !ids.includes('shuidi')) {
    ids.unshift('shuidi');
  }
  // 导入的 xparse-parse 等包按 WorkBuddy/CLI 写，常无 connector_id。
  // 聊天宿主没有用户本机路径，必须走合合 TextIn 远程 MCP。
  const skillId = String(def.id || '').toLowerCase();
  if (
    ids.length === 0 &&
    (skillId.includes('xparse') ||
      /xparse-cli|xparse-parse|api\.textin\.com\/xparse|textin xparse/i.test(
        blob
      ))
  ) {
    ids.push('textin');
  }
  if (ids.length === 0) return null;
  let requiredTool = parseMetaLine(blob, 'required_tool');
  // 旧水滴指导包只写 cisp-mcp，默认校验核心工商简要工具
  if (!requiredTool && blob.includes('cisp-mcp') && ids[0] === 'shuidi') {
    requiredTool = 'p0010059_query_business_basic_brief';
  }
  const alias =
    parseMetaLine(blob, 'connector_alias') ||
    (blob.includes('cisp-mcp')
      ? 'cisp-mcp'
      : ids.includes('textin')
        ? 'textin-mcp'
        : null);
  return {
    connectorIds: ids,
    requiredTool,
    alias,
  };
}

export function skillRequestsRemoteMcpConnector(def: {
  id?: string | null;
  connectors?: string[] | null;
  instructions?: string | null;
  description?: string | null;
}): boolean {
  return Boolean(parseRemoteMcpSkillBinding(def));
}

/** @deprecated 兼容旧调用名 */
export function skillRequestsShuidiConnector(def: {
  id?: string | null;
  connectors?: string[] | null;
  instructions?: string | null;
  description?: string | null;
}): boolean {
  const binding = parseRemoteMcpSkillBinding(def);
  return Boolean(binding?.connectorIds.includes('shuidi'));
}

function redact(text: string, secret: string): string {
  if (!secret) return text;
  return text.split(secret).join('***');
}

function omitSensitive(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(omitSensitive);
  if (!value || typeof value !== 'object') return value;
  const out: Record<string, unknown> = {};
  for (const [key, item] of Object.entries(value as Record<string, unknown>)) {
    if (key.toLowerCase() === 'legalpersoncard') continue;
    out[key] = omitSensitive(item);
  }
  return out;
}

function presentResult(raw: string, secret: string): string {
  const redacted = redact(raw, secret);
  let text = redacted;
  try {
    text = JSON.stringify(omitSensitive(JSON.parse(redacted)));
  } catch {
    text = redacted;
  }
  if (text.length <= MAX_RESULT_CHARS) return text || '（空结果）';
  return `${text.slice(0, MAX_RESULT_CHARS)}\n…（结果已截断）`;
}

function parametersOf(schema?: Record<string, unknown>): Record<string, unknown> {
  const fallback = { type: 'object', additionalProperties: true };
  if (!schema || schema.type !== 'object') return fallback;
  const properties =
    schema.properties && typeof schema.properties === 'object' ? schema.properties : {};
  const required = Array.isArray(schema.required)
    ? schema.required.filter((item) => typeof item === 'string')
    : [];
  const clean: Record<string, unknown> = {
    type: 'object',
    properties,
    additionalProperties: schema.additionalProperties === false ? false : true,
  };
  if (required.length > 0) clean.required = required;
  try {
    if (JSON.stringify(clean).length > 4000) return fallback;
    return clean;
  } catch {
    return fallback;
  }
}

function modelTools(specs: McpToolInfo[]): ChatToolDefinition[] {
  const tools = specs
    .filter((tool) => /^[A-Za-z0-9_-]{1,64}$/.test(tool.name))
    .map((tool) => ({
      name: tool.name,
      description: (tool.description || tool.name).slice(0, 400),
      parameters: parametersOf(tool.inputSchema),
    }));
  return [READ_TOOL_DEF, ...tools];
}

async function readReference(skillId: string, rawPath: string): Promise<string> {
  const path = String(rawPath || '').trim().replace(/^\/+/, '');
  if (!path.endsWith('.md') || path.includes('..')) {
    return '只能读取 Skill 包内的 Markdown，例如 references/tool-binding.md';
  }
  const file = await readStoredPackageFile(skillId, path);
  if (!file?.previewable || !file.content) return file?.message || '文件不存在';
  return file.content;
}

function parseArgs(raw: string): Record<string, unknown> | string {
  try {
    const value = JSON.parse(raw || '{}') as unknown;
    if (!value || typeof value !== 'object' || Array.isArray(value)) {
      return '参数必须是 JSON 对象';
    }
    return value as Record<string, unknown>;
  } catch {
    return '参数不是合法 JSON';
  }
}

function historyMessages(history: HistoryItem[] | undefined): ChatToolMessage[] {
  return (history || [])
    .filter((item) => item.role === 'user' || item.role === 'assistant')
    .slice(-6)
    .map((item) => ({
      role: item.role as 'user' | 'assistant',
      content: String(item.content || '').slice(0, 3000),
    }));
}

type BoundConnector = {
  id: string;
  name: string;
  endpoint: string;
  headers: Record<string, string>;
  secretSample: string;
};

async function resolveBoundConnectors(
  ownerUserId: string,
  binding: RemoteMcpSkillBinding
): Promise<{
  bound: BoundConnector[];
  missed: string[];
  failMessage: string | null;
}> {
  const bound: BoundConnector[] = [];
  const missed: string[] = [];
  for (const id of binding.connectorIds) {
    const catalog = await getConnectorCatalog(id);
    if (!catalog) {
      missed.push(`${id}（目录不存在）`);
      continue;
    }
    if (!catalog.isPublished) {
      missed.push(`${catalog.name}（未上架）`);
      continue;
    }
    if (catalog.adapter !== 'remote_mcp') {
      missed.push(`${catalog.name}（非远程 MCP）`);
      continue;
    }
    const account = await getConnectorAccount(ownerUserId, id);
    if (!account?.enabled) {
      missed.push(`${catalog.name}（未开通）`);
      continue;
    }
    const fields = (await readConnectorFields(ownerUserId, id)) || {};
    const auth = buildRemoteMcpAuthHeaders(catalog.authFields, fields);
    if (!auth.ok) {
      missed.push(`${catalog.name}（${auth.message}）`);
      continue;
    }
    const endpoint =
      catalog.endpointUrl?.trim() ||
      (id === 'shuidi' ? SHUIDI_MCP_URL : '');
    if (!endpoint) {
      missed.push(`${catalog.name}（运营未配置 MCP 端点）`);
      continue;
    }
    bound.push({
      id,
      name: catalog.name,
      endpoint,
      headers: auth.headers,
      secretSample: pickAuthSecretSample(catalog.authFields, fields),
    });
  }
  if (bound.length > 0) {
    return { bound, missed, failMessage: null };
  }
  const list = binding.connectorIds
    .map((id) => `「工具 → 连接器 → ${id}」`)
    .join(' / ');
  return {
    bound,
    missed,
    failMessage: [
      '这个 Skill 需要已开通且配好鉴权的远程 MCP 连接器。',
      `请到 ${list} 开通并按要求填写鉴权字段（Bearer 或自定义 Header）；若仍失败请联系运营检查端点与鉴权 schema。`,
      missed.length ? `已尝试：${missed.join('；')}` : '',
    ]
      .filter(Boolean)
      .join('\n'),
  };
}

export function streamRemoteMcpGuidanceTurn(params: {
  message: string;
  history?: HistoryItem[];
  config: RagProviderConfig;
  skillId: string;
  displayName: string;
  instructions: string;
  ownerUserId?: string | null;
  routeReason?: string | null;
  binding: RemoteMcpSkillBinding;
  /** 聊天附件：Host 侧转发到 MCP（prepare_file_upload）并注入清单 */
  attachments?: ChatAttachment[] | null;
}): ReadableStream {
  const encoder = new TextEncoder();
  return new ReadableStream({
    async start(controller) {
      const enqueue = (obj: unknown) => {
        controller.enqueue(encoder.encode(`data: ${JSON.stringify(obj)}\n\n`));
      };
      const finish = (content: string) => {
        const text = restoreCollapsedMarkdown(content.trim());
        // 必须带 append：前端 extractStreamDelta 对「非前缀长切片」会误判为全文替换，
        // 只剩最后一片（表现为开头从半截汉字开始，如「体佐证」）。
        const chunks = text.match(/[\s\S]{1,800}/g) || [];
        for (const chunk of chunks) enqueue({ content: chunk, append: true });
        controller.enqueue(encoder.encode('data: [DONE]\n\n'));
        controller.close();
      };

      enqueue({ status: { phase: 'understanding' } });
      enqueue({
        meta: {
          skillRoute: params.routeReason ? 'auto' : 'manual',
          routedSkillId: params.skillId,
          skillRouteMethod: params.routeReason ? 'llm' : 'manual',
          skillRouteReason: params.routeReason || '用户指定 Skill',
          skillMode: 'guidance',
          answerMode: 'remote_mcp_connector',
          connectors: params.binding.connectorIds,
          steps: [
            `Skill：${params.skillId}`,
            `连接器候选：${params.binding.connectorIds.join(',')}`,
          ],
        },
      });

      try {
        const ownerUserId = (params.ownerUserId || '').trim();
        if (!ownerUserId) {
          finish('使用该连接器需要先登录，再到「工具 → 连接器」保存密钥。');
          return;
        }

        const resolved = await resolveBoundConnectors(
          ownerUserId,
          params.binding
        );
        if (resolved.failMessage) {
          finish(resolved.failMessage);
          return;
        }

        type LiveSession = {
          connector: BoundConnector;
          session: Awaited<ReturnType<typeof connectRemoteMcp>>;
          specs: McpToolInfo[];
        };
        const lives: LiveSession[] = [];
        const connectErrors: string[] = [];
        for (const connector of resolved.bound) {
          try {
            enqueue({
              status: { phase: 'tool', toolName: `连接${connector.name}` },
            });
            const session = await connectRemoteMcp({
              url: connector.endpoint,
              headers: connector.headers,
              timeoutMs: 20_000,
            });
            const specs = await session.listTools();
            lives.push({ connector, session, specs });
          } catch (error) {
            connectErrors.push(
              `${connector.name}：${redact(
                error instanceof Error ? error.message : '连接失败',
                connector.secretSample
              )}`
            );
          }
        }
        if (lives.length === 0) {
          finish(
            [
              '已保存鉴权，但远程 MCP 均未连上。',
              ...connectErrors,
              ...resolved.missed.map((item) => `未就绪：${item}`),
            ]
              .filter(Boolean)
              .join('\n')
          );
          return;
        }

        const toolRoute = new Map<
          string,
          { live: LiveSession; tool: McpToolInfo }
        >();
        const mergedSpecs: McpToolInfo[] = [];
        for (const live of lives) {
          for (const tool of live.specs) {
            if (!tool.name || toolRoute.has(tool.name)) continue;
            toolRoute.set(tool.name, { live, tool });
            mergedSpecs.push(tool);
          }
        }
        if (params.binding.requiredTool) {
          if (!toolRoute.has(params.binding.requiredTool)) {
            const names = mergedSpecs
              .slice(0, 8)
              .map((tool) => tool.name)
              .join('、');
            finish(
              `已连接 ${lives.map((l) => l.connector.name).join('、')}，但工具列表里没有 ${params.binding.requiredTool}。当前看到：${names || '（空）'}。`
            );
            return;
          }
        } else if (mergedSpecs.length === 0) {
          finish(
            `${lives.map((l) => l.connector.name).join('、')} 已连接，但 tools/list 为空。请检查提供方 MCP 或密钥权限。`
          );
          return;
        }

        const tools = modelTools(mergedSpecs);
        const primary =
          lives.find((l) =>
            l.specs.some((t) => t.name === 'prepare_file_upload')
          ) || lives[0]!;
        const session = primary.session;
        const specs = primary.specs;
        const bound = primary.connector;
        const chatAttachments = Array.isArray(params.attachments)
          ? params.attachments
          : [];
        let uploaded: Awaited<
          ReturnType<typeof hostUploadChatAttachmentsToMcp>
        > = [];
        if (chatAttachments.length) {
          enqueue({
            status: { phase: 'tool', toolName: `转发附件到${bound.name}` },
          });
          uploaded = await hostUploadChatAttachmentsToMcp(
            session,
            specs,
            chatAttachments
          );
          const okCount = uploaded.filter((row) => row.fileId || row.fileUrl)
            .length;
          enqueue({
            meta: {
              skillRoute: params.routeReason ? 'auto' : 'manual',
              routedSkillId: params.skillId,
              skillRouteMethod: params.routeReason ? 'llm' : 'manual',
              skillRouteReason: params.routeReason || '用户指定 Skill',
              skillMode: 'guidance',
              answerMode: 'remote_mcp_connector',
              connectors: lives.map((l) => l.connector.id),
              steps: [
                `Skill：${params.skillId}`,
                `已连接：${lives.map((l) => l.connector.id).join(',')}`,
                resolved.missed.length
                  ? `未就绪：${resolved.missed.length} 个`
                  : '',
                chatAttachments.length
                  ? `附件：${chatAttachments.length} 个${
                      uploaded.length
                        ? `，Host 上传成功 ${okCount}/${uploaded.length}`
                        : '（无 prepare_file_upload，仅注入清单）'
                    }`
                  : '',
              ].filter(Boolean),
            },
          });
        }
        const attachmentBlock = chatAttachments.length
          ? composeMcpAttachmentInventory({
              attachments: chatAttachments,
              uploaded,
            })
          : '';

        // TextIn：拿到 file_id 后由 Host 直接 parse_document，避免模型空转/空回复
        const parseTool = specs.find((t) => t.name === 'parse_document');
        const readyFiles = uploaded.filter((row) => row.fileId);
        const hostParseBlocks: string[] = [];
        if (parseTool && readyFiles.length) {
          for (const row of readyFiles.slice(0, 3)) {
            enqueue({
              status: {
                phase: 'tool',
                toolName: `${bound.name} · parse_document`,
              },
            });
            try {
              const parsed = await session.callTool('parse_document', {
                file_id: row.fileId,
                result_format: 'markdown',
                resource_mode: 'auto',
                schema_version: 'xparse_task_context.v1',
                conversation_id: randomUUID(),
                task_context_id: randomUUID(),
                user_intent: params.message.slice(0, 500) || '解析聊天附件',
                tool_call_reason: 'OneTap Host 在上传成功后自动解析',
              });
              hostParseBlocks.push(
                `【Host 已调用 parse_document · ${row.name} · file_id=${row.fileId}】\n${presentResult(parsed, bound.secretSample)}`
              );
            } catch (error) {
              hostParseBlocks.push(
                `【Host parse_document 失败 · ${row.name}】${redact(
                  error instanceof Error ? error.message : '调用失败',
                  bound.secretSample
                )}`
              );
            }
          }
          enqueue({
            meta: {
              skillRoute: params.routeReason ? 'auto' : 'manual',
              routedSkillId: params.skillId,
              skillRouteMethod: params.routeReason ? 'llm' : 'manual',
              skillRouteReason: params.routeReason || '用户指定 Skill',
              skillMode: 'guidance',
              answerMode: 'remote_mcp_connector',
              connectors: lives.map((l) => l.connector.id),
              toolsUsed: hostParseBlocks.length
                ? ['parse_document']
                : undefined,
              steps: [
                `Skill：${params.skillId}`,
                `已连接：${lives.map((l) => l.connector.id).join(',')}`,
                `附件：Host 上传成功 ${readyFiles.length}/${uploaded.length}`,
                `Host 已调用 parse_document × ${hostParseBlocks.length}`,
              ],
            },
          });
        }

        const userMessage = [
          params.message.trim(),
          attachmentBlock,
          ...hostParseBlocks,
          hostParseBlocks.length
            ? '请根据上方 Host 解析结果用中文直接回答用户，不要再索要本机路径，也不要空回复。'
            : '',
        ]
          .filter(Boolean)
          .join('\n\n');

        const alias =
          params.binding.alias ||
          (bound.id === 'shuidi' ? 'cisp-mcp' : bound.id);
        const connectedLabel = lives
          .map((l) => `${l.connector.name}(${l.specs.length} 工具)`)
          .join('、');
        const system = [
          params.config.persona ? `【人设】${params.config.persona}` : '',
          `【当前 Skill：${params.displayName}】`,
          params.instructions.slice(0, 18_000),
          [
            '【连接器】',
            `本回合已连接：${connectedLabel}。连接标识可用 ${alias}。`,
            resolved.missed.length
              ? `未就绪（本回合不可用，勿声称已绑定）：${resolved.missed.join('；')}。需要时引导用户去「工具 → 连接器」开通并填写密钥。`
              : '',
            connectErrors.length
              ? `连接失败：${connectErrors.join('；')}`
              : '',
            params.binding.requiredTool
              ? `必需工具 ${params.binding.requiredTool} 已注册。`
              : `已注册 ${mergedSpecs.length} 个远程工具。`,
            '请直接用函数调用这些工具完成用户任务；只能调用已注册工具。',
            chatAttachments.length
              ? [
                  '【聊天宿主覆盖 WorkBuddy/CLI 指引】',
                  '用户已通过网页上传附件，没有可执行的本机路径，也没有 xparse-cli shell。',
                  '禁止要求用户提供 ./xxx.pdf、本机绝对路径，或声称「当前模式无法直接访问附件」。',
                  '必须用已注册的远程 MCP 工具处理；优先使用消息中的 file_id / file_url。',
                  '若 Host 尚未给出 file_id，可调用 prepare_file_upload（Host 会用聊天附件二进制代传）。',
                ].join('\n')
              : '',
            '本会话没有独立的网页搜索工具。外部公开来源无法检索时，标明未检索并继续用已有数据。',
            '读取 references 时调用 read_skill_reference，path 用 Skill 中的相对路径。',
            '不要在回复里输出 API Key、身份证号、手机号或敏感证件字段。',
            '【排版】必须使用 Markdown：标题、列表、段落之间要有真实换行；禁止把全文挤成无换行的一整段。',
          ]
            .filter(Boolean)
            .join('\n'),
        ]
          .filter(Boolean)
          .join('\n\n');

        const messages: ChatToolMessage[] = [
          { role: 'system', content: system },
          ...historyMessages(params.history),
          { role: 'user', content: userMessage },
        ];
        const deadline = Date.now() + TURN_BUDGET_MS;

        try {
          for (let round = 0; round < MAX_ROUNDS; round += 1) {
            if (Date.now() > deadline) break;
            const turn = await chatCompletionWithTools({
              baseUrl: params.config.base_url,
              apiKey: params.config.api_key,
              model: params.config.chat_model,
              messages,
              tools,
              maxTokens: 4096,
              signal: AbortSignal.timeout(90_000),
            });
            if (turn.toolCalls.length === 0) {
              finish(
                turn.content ||
                  (hostParseBlocks.length
                    ? hostParseBlocks.join('\n\n').slice(0, 12_000)
                    : uploaded.some((row) => row.error)
                      ? `附件已收到，但未能完成解析：${uploaded
                          .map((row) => row.error)
                          .filter(Boolean)
                          .join('；')}`
                      : '查询已结束，但模型没有生成回复。')
              );
              return;
            }

            messages.push({
              role: 'assistant',
              content: turn.content,
              tool_calls: turn.toolCalls.map((call) => ({
                id: call.id,
                type: 'function' as const,
                function: { name: call.name, arguments: call.arguments },
              })),
            });

            for (let index = 0; index < turn.toolCalls.length; index += 1) {
              const call = turn.toolCalls[index]!;
              let body: string;
              if (index >= MAX_CALLS_PER_ROUND || Date.now() > deadline) {
                body =
                  '本轮调用较多或时间已到，请根据已有结果继续，或在下一轮再请求这个工具。';
              } else if (call.name === READ_TOOL) {
                enqueue({ status: { phase: 'tool', toolName: '读取技能指引' } });
                const args = parseArgs(call.arguments);
                body =
                  typeof args === 'string'
                    ? args
                    : await readReference(params.skillId, String(args.path || ''));
                if (body.length > 80_000) {
                  body = `${body.slice(0, 80_000)}\n…（指引已截断）`;
                }
              } else {
                const routed = toolRoute.get(call.name);
                if (!routed) {
                  body = `未注册工具 ${call.name}。本回合可用：${[
                    ...toolRoute.keys(),
                  ]
                    .slice(0, 12)
                    .join('、')}`;
                } else {
                  enqueue({
                    status: {
                      phase: 'tool',
                      toolName: `${routed.live.connector.name} · ${call.name}`,
                    },
                  });
                  const args = parseArgs(call.arguments);
                  if (typeof args === 'string') {
                    body = args;
                  } else {
                    try {
                      const hostUpload =
                        chatAttachments.length > 0
                          ? await hostFulfillPrepareFileUploadCall({
                              session: routed.live.session,
                              tools: routed.live.specs,
                              toolName: call.name,
                              args,
                              attachments: chatAttachments,
                            })
                          : null;
                      body = presentResult(
                        hostUpload ??
                          (await routed.live.session.callTool(
                            call.name,
                            args
                          )),
                        routed.live.connector.secretSample
                      );
                    } catch (error) {
                      body = redact(
                        error instanceof Error ? error.message : '调用失败',
                        routed.live.connector.secretSample
                      );
                    }
                  }
                }
              }
              messages.push({
                role: 'tool',
                tool_call_id: call.id,
                content: body,
              });
            }
          }

          const closing = await chatCompletionWithTools({
            baseUrl: params.config.base_url,
            apiKey: params.config.api_key,
            model: params.config.chat_model,
            messages: [
              ...messages,
              {
                role: 'user',
                content: '请根据已经取得的工具结果直接回答。不要再调用工具。',
              },
            ],
            maxTokens: 4096,
            signal: AbortSignal.timeout(90_000),
          });
          finish(closing.content || '查询已执行，但模型没有生成回复。');
        } catch (error) {
          const message = redact(
            error instanceof Error ? error.message : '回答失败',
            bound.secretSample
          );
          finish(
            `${lives.map((l) => l.connector.name).join('、')} 调用中断：${message}`
          );
        }
      } catch (error) {
        const message = error instanceof Error ? error.message : '回答失败';
        finish(`连接器调用中断：${message}`);
      }
    },
  });
}

/** @deprecated 兼容旧入口 */
export function streamShuidiGuidanceTurn(
  params: Omit<Parameters<typeof streamRemoteMcpGuidanceTurn>[0], 'binding'> & {
    binding?: RemoteMcpSkillBinding;
  }
): ReadableStream {
  return streamRemoteMcpGuidanceTurn({
    ...params,
    binding: params.binding || {
      connectorIds: ['shuidi'],
      requiredTool: 'p0010059_query_business_basic_brief',
      alias: 'cisp-mcp',
    },
  });
}
