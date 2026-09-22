/**
 * 拉宝对话 Skill：解析当前用户默认凭证组合；无则回退体验参数并给出提示
 */
import { getDefaultCredentialProfileId } from '@/lib/credentials/credential-store';
import type { SkillCredentialBinding } from '@/lib/skills/types';

export const LABAO_EXPERIENCE_FALLBACK_TIP =
  '未配置默认凭证组合，本轮使用平台体验参数。请到「凭证 → 凭证组合」创建并设为默认后再试。';

export const LABAO_GUEST_EXPERIENCE_TIP =
  '当前未登录账号，本轮使用平台体验参数。登录后可在「凭证」中配置并设为默认组合。';

export type LabaoSkillCredentialResolve = SkillCredentialBinding & {
  source: 'profile' | 'experience';
  tip?: string;
};

export async function resolveLabaoSkillCredentialBinding(options: {
  /** 登录用户 id；访客 / 未登录为 null */
  ownerUserId?: string | null;
}): Promise<LabaoSkillCredentialResolve> {
  const ownerUserId = (options.ownerUserId || '').trim();
  if (!ownerUserId) {
    return {
      ownerUserId: 'platform',
      profileId: null,
      source: 'experience',
      tip: LABAO_GUEST_EXPERIENCE_TIP,
    };
  }

  const profileId = await getDefaultCredentialProfileId(ownerUserId);
  if (profileId != null) {
    return {
      ownerUserId,
      profileId,
      source: 'profile',
    };
  }

  return {
    ownerUserId,
    profileId: null,
    source: 'experience',
    tip: LABAO_EXPERIENCE_FALLBACK_TIP,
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
