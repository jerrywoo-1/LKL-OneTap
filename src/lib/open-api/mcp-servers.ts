import type { AiCapabilityKind } from '@/lib/platform-ai-nav';

/** 对客 MCP Server 目录（可扩展） */
export type OpenMcpServerDef = {
  id: string;
  kind: AiCapabilityKind;
  name: string;
  description: string;
  path: string;
  keyPrefix: string;
  transport: 'streamable-http';
  /** MCP 客户端里的 server 名建议 */
  clientServerKey: string;
  primaryTool: string;
  tools: Array<{ name: string; summary: string }>;
};

export const OPEN_MCP_SERVERS: readonly OpenMcpServerDef[] = [
  {
    id: 'skill-open',
    kind: 'skill',
    name: 'Skill Open MCP',
    description: '自然语言调用已开通 Skill（组参、确认、多轮会话）',
    path: '/api/v1/mcp',
    keyPrefix: 'oxsk_',
    transport: 'streamable-http',
    clientServerKey: 'ox-skills',
    primaryTool: 'skill_chat',
    tools: [
      { name: 'skills_list', summary: '列出已开通 Skill' },
      { name: 'skill_get', summary: '查看 Skill 详情与工具' },
      { name: 'skill_chat', summary: '主推：会话式调用' },
      { name: 'skill_invoke', summary: '高级：确定式调用' },
      { name: 'skill_confirm', summary: '高级：确认写操作' },
    ],
  },
  {
    id: 'agent-open',
    kind: 'agent',
    name: 'OxAgent MCP',
    description: '知识库问答（与 HTTP Chat 语义一致，结果为完整文本）',
    path: '/api/v1/agents/mcp',
    keyPrefix: 'oxak_',
    transport: 'streamable-http',
    clientServerKey: 'ox-agents',
    primaryTool: 'agent_chat',
    tools: [
      { name: 'agents_list', summary: '列出已开通 OxAgent' },
      { name: 'agent_get', summary: '查看 Agent 详情' },
      { name: 'agent_chat', summary: '主推：会话式问答' },
    ],
  },
] as const;

export function mcpServersForKind(kind: AiCapabilityKind): OpenMcpServerDef[] {
  return OPEN_MCP_SERVERS.filter((s) => s.kind === kind);
}

export function buildMcpClientConfig(
  server: OpenMcpServerDef,
  /**
   * 站点根：须含挂载前缀（如 https://host/onetap）。
   * 可用 `browserPublicSiteBase()` / `publicSiteBase(origin)`。
   */
  siteBase: string,
  options?: { bearerHint?: string | null }
): string {
  const base = siteBase.replace(/\/$/, '');
  const hint =
    (options?.bearerHint || '').trim() || `${server.keyPrefix}你的密钥`;
  return JSON.stringify(
    {
      mcpServers: {
        [server.clientServerKey]: {
          url: `${base}${server.path}`,
          headers: {
            Authorization: `Bearer ${hint}`,
          },
        },
      },
    },
    null,
    2
  );
}
