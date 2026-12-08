/**
 * 将凭证 Profile（商户 + 渠道 + 开发参数）解析为 Skill / API 执行凭证
 */
import {
  getCredentialAssetRaw,
  getCredentialFieldSchema,
  getCredentialProfileById,
} from '@/lib/credentials/credential-store';
import {
  buildCredentialParamMap,
  normalizeFieldsBySchema,
  validateFieldsBySchema,
} from '@/lib/credentials/field-schema';
import { resolveExperienceCredentials } from '@/lib/ox-experience-config';
import {
  normalizeCredentialGatewayEnv,
  type SkillExecutionCredentials,
} from '@/lib/credentials/types';
import { normalizePemPrivateKey } from '@/lib/pem-private-key';

function buildExecutionCredentials(
  merchantFields: Record<string, string>,
  orgFields: Record<string, string>,
  developerFields: Record<string, string>,
  merchantSchema: Awaited<ReturnType<typeof getCredentialFieldSchema>>,
  orgSchema: Awaited<ReturnType<typeof getCredentialFieldSchema>>,
  developerSchema: Awaited<ReturnType<typeof getCredentialFieldSchema>>
): SkillExecutionCredentials {
  const paramMap = {
    ...buildCredentialParamMap(merchantFields, merchantSchema),
    ...buildCredentialParamMap(orgFields, orgSchema),
    ...buildCredentialParamMap(developerFields, developerSchema),
  };
  return {
    paramMap,
    env: normalizeCredentialGatewayEnv(developerFields.env),
    merchant_no: merchantFields.merchant_no || '',
    org_no: orgFields.org_no || '',
    term_no: merchantFields.term_no || '',
    appid: developerFields.appid || '',
    serial_no: developerFields.serial_no || '',
    private_key: normalizePemPrivateKey(developerFields.private_key || ''),
    sm4_key: developerFields.sm4_key?.trim() || null,
  };
}

export async function resolveSkillExecutionCredentials(options: {
  ownerUserId: string;
  profileId?: number | null;
  experienceConfigId?: number | null;
}): Promise<{
  credentials: SkillExecutionCredentials | null;
  error?: string;
  source?: 'profile' | 'experience';
}> {
  const profileId = options.profileId ?? null;
  const [merchantSchema, orgSchema, developerSchema] = await Promise.all([
    getCredentialFieldSchema('merchant'),
    getCredentialFieldSchema('org'),
    getCredentialFieldSchema('developer'),
  ]);

  if (profileId != null && Number.isFinite(profileId)) {
    const profile = await getCredentialProfileById(profileId, options.ownerUserId);
    if (!profile || !profile.is_enabled) {
      return { credentials: null, error: '凭证组合不存在或已禁用' };
    }
    if (!profile.merchant_asset_id || !profile.developer_asset_id) {
      return {
        credentials: null,
        error: '凭证组合须绑定商户信息与开发参数',
      };
    }

    const loads: Promise<
      { category: string; fields: Record<string, string> } | null
    >[] = [
      getCredentialAssetRaw(profile.merchant_asset_id, options.ownerUserId),
      getCredentialAssetRaw(profile.developer_asset_id, options.ownerUserId),
    ];
    if (profile.org_asset_id) {
      loads.splice(
        1,
        0,
        getCredentialAssetRaw(profile.org_asset_id, options.ownerUserId)
      );
    }

    const results = await Promise.all(loads);
    const merchantRaw = results[0];
    const orgRaw = profile.org_asset_id ? results[1] : null;
    const developerRaw = profile.org_asset_id ? results[2] : results[1];

    if (!merchantRaw || merchantRaw.category !== 'merchant') {
      return { credentials: null, error: '商户信息无效' };
    }
    if (profile.org_asset_id && (!orgRaw || orgRaw.category !== 'org')) {
      return { credentials: null, error: '渠道信息无效' };
    }
    if (!developerRaw || developerRaw.category !== 'developer') {
      return { credentials: null, error: '开发参数无效' };
    }

    const merchantFields = normalizeFieldsBySchema(merchantRaw.fields, merchantSchema);
    const orgFields = orgRaw
      ? normalizeFieldsBySchema(orgRaw.fields, orgSchema)
      : {};
    const developerFields = normalizeFieldsBySchema(
      developerRaw.fields,
      developerSchema
    );

    const merchantErr = validateFieldsBySchema(merchantFields, merchantSchema);
    if (merchantErr) return { credentials: null, error: merchantErr };
    if (profile.org_asset_id) {
      const orgErr = validateFieldsBySchema(orgFields, orgSchema);
      if (orgErr) return { credentials: null, error: orgErr };
    }
    const developerErr = validateFieldsBySchema(developerFields, developerSchema);
    if (developerErr) return { credentials: null, error: developerErr };

    return {
      source: 'profile',
      credentials: buildExecutionCredentials(
        merchantFields,
        orgFields,
        developerFields,
        merchantSchema,
        orgSchema,
        developerSchema
      ),
    };
  }

  const exp = await resolveExperienceCredentials({
    configId: options.experienceConfigId ?? null,
  });
  if (exp.error || !exp.credentials) {
    return {
      credentials: null,
      error:
        exp.error ||
        '未配置凭证组合，且平台体验参数不可用。请在「工具 → 连接器 → 拉卡拉开放平台 → 凭证组合」创建组合。',
    };
  }

  const c = exp.credentials;
  const merchantFields = normalizeFieldsBySchema(
    { merchant_no: c.merchant_no, term_no: c.term_no || '' },
    merchantSchema
  );
  const developerFields = normalizeFieldsBySchema(
    {
      appid: c.appid,
      serial_no: c.serial_no,
      private_key: c.private_key,
      sm4_key: c.sm4_key || '',
      // 体验参数固定打测试网关
      env: 'test',
    },
    developerSchema
  );

  const credentials = buildExecutionCredentials(
    merchantFields,
    {},
    developerFields,
    merchantSchema,
    orgSchema,
    developerSchema
  );
  // 双保险：体验参数集不允许落到 prod
  credentials.env = 'test';

  return {
    source: 'experience',
    credentials,
  };
}
