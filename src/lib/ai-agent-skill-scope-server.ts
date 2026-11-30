/**
 * 服务端：按专家 channel 解析 Skill 能力范围（依赖 DB，勿被 Client 引用）
 */
import { getAiChannelByCode } from '@/lib/ai-channel-db';
import {
  parseAgentSkillScope,
  type AgentSkillScope,
} from '@/lib/ai-agent-skill-scope';

/** 按专家 channel_code 解析 Skill 范围；缺省继承全局 */
export async function resolveAgentSkillScopeForChannel(
  channelCode?: string | null
): Promise<AgentSkillScope> {
  const code = String(channelCode || '').trim();
  if (!code) {
    return { mode: 'inherit_global', allowlist: null };
  }
  const row = await getAiChannelByCode(code);
  return parseAgentSkillScope(row?.config_values);
}
