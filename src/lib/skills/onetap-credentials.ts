/**
 * OneTap 对话 Skill：解析出站凭证。
 * - Skill 声明 lakala-open
 * - 环境：用户话术意图 > 连接器详情页切换并保存的偏好 > 默认测试
 * - credentials_source=experience：平台体验参数（仅「开放」模拟）
 */
import { getCredentialProfileIdForGatewayEnv } from '@/lib/credentials/credential-store';
import {
  detectLakalaEnvIntent,
  pickLakalaOpenConnectorForTurn,
  type LakalaGatewayEnv,
} from '@/lib/connectors/lakala-open';
import { getLakalaPreferredGatewayEnv } from '@/lib/connectors/store';
import type { SkillCredentialBinding } from '@/lib/skills/types';

export const ONETAP_EXPERIENCE_FALLBACK_TIP =
  '未配置对应环境的凭证组合，本轮使用平台体验参数。请到「工具 → 连接器 → 拉卡拉开放平台」切换到目标环境并配置凭证组合。';

export const ONETAP_GUEST_EXPERIENCE_TIP =
  '当前未登录账号，本轮使用平台体验参数。登录后可在「工具 → 连接器」配置拉卡拉开放平台凭证。';

export type OneTapSkillCredentialResolve = SkillCredentialBinding & {
  source: 'profile' | 'experience';
  tip?: string;
  lakalaConnectorId?: string | null;
  gatewayEnv?: 'test' | 'prod' | null;
};

export async function resolveOneTapSkillCredentialBinding(options: {
  ownerUserId?: string | null;
  credentialsSource?: 'user_default' | 'experience' | null;
  skillConnectors?: string[] | null;
  message?: string | null;
}): Promise<OneTapSkillCredentialResolve> {
  const forceExperience = options.credentialsSource === 'experience';
  const ownerUserId = (options.ownerUserId || '').trim();
  const pick = pickLakalaOpenConnectorForTurn({
    skillConnectors: options.skillConnectors,
    message: options.message,
  });
  const lakalaConnectorId = pick?.connectorId ?? null;

  const intent = detectLakalaEnvIntent(options.message);
  let gatewayEnv: LakalaGatewayEnv | null = intent;
  if (!gatewayEnv && ownerUserId && lakalaConnectorId) {
    gatewayEnv = await getLakalaPreferredGatewayEnv(ownerUserId);
  }
  if (!gatewayEnv && pick) {
    gatewayEnv = pick.gatewayEnv;
  }

  if (forceExperience) {
    return {
      ownerUserId: ownerUserId || 'platform',
      profileId: null,
      source: 'experience',
      lakalaConnectorId,
      gatewayEnv: gatewayEnv || 'test',
    };
  }

  if (!ownerUserId) {
    return {
      ownerUserId: 'platform',
      profileId: null,
      source: 'experience',
      tip: ONETAP_GUEST_EXPERIENCE_TIP,
      lakalaConnectorId,
      gatewayEnv: gatewayEnv || 'test',
    };
  }

  let profileId: number | null = null;
  if (gatewayEnv) {
    profileId = await getCredentialProfileIdForGatewayEnv(
      ownerUserId,
      gatewayEnv
    );
  }

  if (profileId != null) {
    return {
      ownerUserId,
      profileId,
      source: 'profile',
      lakalaConnectorId,
      gatewayEnv,
    };
  }

  return {
    ownerUserId,
    profileId: null,
    source: 'experience',
    tip: ONETAP_EXPERIENCE_FALLBACK_TIP,
    lakalaConnectorId,
    gatewayEnv: gatewayEnv || 'test',
  };
}

export function prependCredentialTip(
  content: string | undefined,
  tip?: string
): string | undefined {
  if (!tip) return content;
  const notice = `> ⚠️ ${tip}\n\n`;
  return `${notice}${content || ''}`;
}
