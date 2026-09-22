/**
 * 对客可开通 / 可调用的 OxAgent 目录（仅 openai_rag 且已启用）。
 * 谁能调哪个 Agent：由 APP & Keys 的 entitlement 决定，不按写死能力包过滤。
 */
import { listAiChannels, type AiChannelRow } from '@/lib/ai-channel-db';

export type OpenAgentCatalogItem = {
  id: string;
  name: string;
  description: string;
  channel_type: string;
  is_default: boolean;
  /** 管理端配置的 Agent 头像；空则前端兜底 */
  avatar_url?: string;
};

function toCatalogItem(row: AiChannelRow): OpenAgentCatalogItem {
  return {
    id: row.channel_code,
    name: row.channel_name,
    description: String(row.remark || '').trim() || row.channel_name,
    channel_type: row.channel_type,
    is_default: Boolean(row.is_default),
    avatar_url: row.avatar_url || '',
  };
}

export async function listPublishedOxAgents(): Promise<OpenAgentCatalogItem[]> {
  const all = await listAiChannels('home_ai');
  return all
    .filter((r) => r.provider === 'openai_rag' && r.is_enabled)
    .map(toCatalogItem)
    .sort((a, b) => {
      if (a.is_default !== b.is_default) return a.is_default ? -1 : 1;
      return a.name.localeCompare(b.name, 'zh-CN');
    });
}

export async function getPublishedOxAgent(
  channelCode: string
): Promise<OpenAgentCatalogItem | null> {
  const all = await listPublishedOxAgents();
  return all.find((a) => a.id === channelCode) || null;
}
