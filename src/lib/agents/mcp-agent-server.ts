/**
 * OxAgent Open MCP：把对客 Agent 能力暴露为 MCP Tools
 */
import type { McpServer } from '@modelcontextprotocol/server';
import { z } from 'zod';
import {
  collectOpenAgentChatText,
  startOpenAgentChat,
} from '@/lib/agents/chat-agent-open';
import {
  listEntitlementsForAgentApp,
  type AgentApp,
} from '@/lib/agents/agent-apps-store';
import {
  getPublishedOxAgent,
  listPublishedOxAgents,
} from '@/lib/agents/list-open-agents';

function jsonToolResult(data: unknown, isError = false) {
  return {
    content: [{ type: 'text' as const, text: JSON.stringify(data, null, 2) }],
    isError,
  };
}

export function registerAgentMcpTools(server: McpServer, app: AgentApp): void {
  server.registerTool(
    'agents_list',
    {
      title: '列出已开通 OxAgent',
      description: '列出当前 API Key 应用已开通且可用的 OxAgent。',
      inputSchema: z.object({}),
    },
    async () => {
      try {
        const [catalog, ents] = await Promise.all([
          listPublishedOxAgents(),
          listEntitlementsForAgentApp(app.id),
        ]);
        const entitled = new Set(ents.map((e) => e.channel_code));
        const data = catalog.filter((a) => entitled.has(a.id));
        return jsonToolResult({ success: true, data });
      } catch (error) {
        const message = error instanceof Error ? error.message : '列出失败';
        return jsonToolResult({ success: false, code: 'INTERNAL', message }, true);
      }
    }
  );

  server.registerTool(
    'agent_get',
    {
      title: 'OxAgent 详情',
      description: '查看某个已开通 OxAgent 的基本信息。',
      inputSchema: z.object({
        agent_id: z.string().min(1).describe('OxAgent channel_code'),
      }),
    },
    async ({ agent_id }) => {
      try {
        const entitled = await listEntitlementsForAgentApp(app.id);
        if (!entitled.some((e) => e.channel_code === agent_id)) {
          return jsonToolResult(
            {
              success: false,
              code: 'AGENT_NOT_FOUND',
              message: '未开通该 Agent 或不存在',
            },
            true
          );
        }
        const item = await getPublishedOxAgent(agent_id);
        if (!item) {
          return jsonToolResult(
            {
              success: false,
              code: 'AGENT_NOT_FOUND',
              message: 'Agent 未启用或非 OxAgent',
            },
            true
          );
        }
        return jsonToolResult({ success: true, data: item });
      } catch (error) {
        const message = error instanceof Error ? error.message : '查询失败';
        return jsonToolResult({ success: false, code: 'INTERNAL', message }, true);
      }
    }
  );

  server.registerTool(
    'agent_chat',
    {
      title: '会话式调用 OxAgent',
      description:
        '主推工具。用自然语言与已开通 OxAgent 对话（知识问答）。' +
        '多轮请带回上一轮返回的 session_id。返回完整回答文本（非 SSE）。',
      inputSchema: z.object({
        message: z.string().min(1),
        session_id: z.string().min(1).optional(),
        agent_id: z
          .string()
          .min(1)
          .optional()
          .describe('开通多个时可限定；不传则自动选择'),
        skill_id: z.string().min(1).optional(),
      }),
    },
    async ({ message, session_id, agent_id, skill_id }) => {
      try {
        const started = await startOpenAgentChat({
          app,
          body: { message, session_id, agent_id, skill_id },
          via: 'mcp',
        });
        if (!started.ok) {
          return jsonToolResult(started.body, true);
        }
        const text = await collectOpenAgentChatText(started.data.stream);
        return jsonToolResult({
          success: true,
          request_id: started.data.requestId,
          session_id: started.data.sessionId,
          agent_id: started.data.channelCode,
          message: text,
        });
      } catch (error) {
        const msg = error instanceof Error ? error.message : '调用失败';
        return jsonToolResult({ success: false, code: 'INTERNAL', message: msg }, true);
      }
    }
  );
}
