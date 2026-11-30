/**
 * 连通探测：按目录 adapter 执行。开放平台只检查凭证组合。
 */
import { getConnectorCatalog } from '@/lib/connectors/catalog-store';
import {
  listRemoteMcpTools,
  normalizeRemoteMcpUrl,
} from '@/lib/connectors/mcp-http';
import { listStdioMcpTools } from '@/lib/connectors/mcp-stdio';
import { buildRemoteMcpAuthHeaders } from '@/lib/connectors/remote-mcp-auth';
import {
  readConnectorFields,
  writeConnectorProbe,
} from '@/lib/connectors/store';
import type {
  ConnectorAuthField,
  ConnectorCapability,
} from '@/lib/connectors/types';

export type ConnectorProbeResult = {
  status: 'ready' | 'incomplete' | 'error';
  message: string;
  capabilities: ConnectorCapability[];
};

function clip(error: unknown): string {
  const message = error instanceof Error ? error.message : String(error);
  return message.replace(/\s+/g, ' ').trim().slice(0, 180) || '探测失败';
}

async function probeRemoteMcp(
  ownerUserId: string,
  connectorId: string,
  endpointUrl: string,
  authFields: ConnectorAuthField[]
): Promise<ConnectorProbeResult> {
  const fields = (await readConnectorFields(ownerUserId, connectorId)) || {};
  const auth = buildRemoteMcpAuthHeaders(authFields, fields);
  if (!auth.ok) {
    return {
      status: 'incomplete',
      message: auth.message,
      capabilities: [],
    };
  }
  try {
    const tools = await listRemoteMcpTools({
      url: endpointUrl,
      headers: auth.headers,
    });
    const result: ConnectorProbeResult = {
      status: 'ready',
      message: tools.length
        ? `已连通，获得 ${tools.length} 个工具。`
        : '已连通，对方没有返回工具。',
      capabilities: tools.map((tool) => ({
        name: tool.name,
        description: tool.description,
      })),
    };
    await writeConnectorProbe(ownerUserId, connectorId, result);
    return result;
  } catch (error) {
    const result: ConnectorProbeResult = {
      status: 'error',
      message: clip(error),
      capabilities: [],
    };
    await writeConnectorProbe(ownerUserId, connectorId, {
      status: result.status,
      message: result.message,
    });
    return result;
  }
}

async function probeStdioMcp(
  ownerUserId: string,
  connectorId: string,
  stdio: {
    command: string;
    args: string[];
    env_map: Record<string, string>;
  },
  defaults: ConnectorCapability[]
): Promise<ConnectorProbeResult> {
  const fields = (await readConnectorFields(ownerUserId, connectorId)) || {};
  const env: Record<string, string> = {};
  for (const [envKey, fieldKey] of Object.entries(stdio.env_map)) {
    const value = fields[fieldKey]?.trim() || '';
    if (!value) {
      return {
        status: 'incomplete',
        message: `还缺少字段：${fieldKey}`,
        capabilities: defaults,
      };
    }
    env[envKey] = value;
  }
  const secrets = Object.values(stdio.env_map)
    .map((fieldKey) => fields[fieldKey]?.trim() || '')
    .filter(Boolean);
  try {
    const tools = await listStdioMcpTools({
      command: stdio.command,
      args: stdio.args,
      env,
    });
    const capabilities = tools.length ? tools : defaults;
    const result: ConnectorProbeResult = {
      status: 'ready',
      message: tools.length
        ? `本机 MCP 已拉起，获得 ${tools.length} 个工具。`
        : '进程已拉起，但没有返回工具，先展示默认能力。',
      capabilities,
    };
    await writeConnectorProbe(ownerUserId, connectorId, result);
    return result;
  } catch (error) {
    let message = clip(error);
    for (const secret of secrets) {
      if (secret.length > 8) message = message.split(secret).join('****');
    }
    const result: ConnectorProbeResult = {
      status: 'error',
      message,
      capabilities: defaults,
    };
    await writeConnectorProbe(ownerUserId, connectorId, {
      status: 'error',
      message,
      capabilities: defaults,
    });
    return result;
  }
}

export async function probeConnectorAccount(
  ownerUserId: string,
  connectorId: string
): Promise<ConnectorProbeResult> {
  const catalog = await getConnectorCatalog(connectorId);
  if (!catalog || !catalog.isPublished) {
    throw new Error('连接器不存在或未上架');
  }
  if (catalog.adapter === 'lakala_credentials') {
    throw new Error('开放平台账号在本连接器的凭证页检查，不在这里探测网关');
  }
  if (catalog.adapter === 'remote_mcp') {
    if (!catalog.endpointUrl) throw new Error('目录未配置 MCP 端点');
    return probeRemoteMcp(
      ownerUserId,
      connectorId,
      normalizeRemoteMcpUrl(catalog.endpointUrl),
      catalog.authFields
    );
  }
  if (!catalog.stdio) throw new Error('目录未配置本机 MCP');
  return probeStdioMcp(
    ownerUserId,
    connectorId,
    catalog.stdio,
    catalog.defaultCapabilities
  );
}
