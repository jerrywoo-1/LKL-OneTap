/**
 * OneTap「凭证」：客户账号级资产，按类别维护；Profile 组合后供 OneTap / Open 引用。
 */

export const CREDENTIAL_CATEGORIES = [
  'merchant',
  'org',
  'developer',
  'split',
  'wallet',
  'enterprise',
] as const;

export type CredentialCategory = (typeof CREDENTIAL_CATEGORIES)[number];

/** 已实现、可维护资产的凭证类别 */
export const CREDENTIAL_ASSET_CATEGORIES = ['merchant', 'org', 'developer'] as const;
export type CredentialAssetCategory = (typeof CREDENTIAL_ASSET_CATEGORIES)[number];

export const CREDENTIAL_SECTION_KEYS = [
  'merchant',
  'org',
  'developer',
  'profiles',
] as const;

export type CredentialSectionKey = (typeof CREDENTIAL_SECTION_KEYS)[number];

export const CREDENTIAL_CATEGORY_META: Record<
  CredentialCategory,
  { label: string; description: string; implemented: boolean }
> = {
  merchant: {
    label: '商户信息',
    description: '商户号、终端号等业务主体标识',
    implemented: true,
  },
  org: {
    label: '渠道信息',
    description: '渠道号（org_no）等机构接入标识',
    implemented: true,
  },
  developer: {
    label: '开发参数',
    description:
      'AppID、证书序列号、私钥、SM4，以及环境（测试/生产）——决定 Skill 调用哪套开放平台网关',
    implemented: true,
  },
  split: {
    label: '分账信息',
    description: '分账接收方、比例与规则（待开放）',
    implemented: false,
  },
  wallet: {
    label: '钱包账户',
    description: '钱包与结算账户标识（待开放）',
    implemented: false,
  },
  enterprise: {
    label: '企业基本信息',
    description: '企业主体、证照信息（待开放）',
    implemented: false,
  },
};

export const CREDENTIAL_SECTIONS = CREDENTIAL_SECTION_KEYS.map((key) => {
  if (key === 'profiles') {
    return {
      key,
      label: '凭证组合',
      description: '引用商户、渠道与开发参数，供 OneTap 与开放应用复用',
    };
  }
  const meta = CREDENTIAL_CATEGORY_META[key];
  return {
    key,
    label: meta.label,
    description: meta.description,
  };
});

export type MerchantCredentialFields = {
  merchant_no: string;
  term_no: string;
};

export type OrgCredentialFields = {
  org_no: string;
};

export type DeveloperCredentialFields = {
  appid: string;
  serial_no: string;
  private_key: string;
  sm4_key: string;
  env: string;
};

export type CredentialAssetPublic = {
  id: number;
  category: CredentialCategory;
  name: string;
  fields: Record<string, string>;
  is_enabled: boolean;
  remark: string | null;
  created_at?: string;
  updated_at?: string;
  has_private_key?: boolean;
  has_sm4_key?: boolean;
};

export type CredentialProfilePublic = {
  id: number;
  name: string;
  merchant_asset_id: number | null;
  org_asset_id: number | null;
  developer_asset_id: number | null;
  merchant_asset_name?: string | null;
  org_asset_name?: string | null;
  developer_asset_name?: string | null;
  /**
   * 由绑定的开发参数资产 `env` 推导；决定 Skill 打测试还是生产网关。
   * 未绑定或未填时按 test。
   */
  gateway_env: 'test' | 'prod';
  is_default: boolean;
  is_enabled: boolean;
  remark: string | null;
  created_at?: string;
  updated_at?: string;
};

export function isCredentialCategory(v: string): v is CredentialCategory {
  return (CREDENTIAL_CATEGORIES as readonly string[]).includes(v);
}

export function isCredentialSectionKey(
  v: string | null | undefined
): v is CredentialSectionKey {
  return CREDENTIAL_SECTION_KEYS.includes(v as CredentialSectionKey);
}

export function normalizeCredentialSection(
  raw: string | null | undefined
): CredentialSectionKey {
  if (isCredentialSectionKey(raw)) return raw;
  return 'profiles';
}

export function buildCredentialsHref(
  section: CredentialSectionKey = 'profiles'
): string {
  return `/ai/credentials/${section}`;
}

export function credentialSectionFromPath(pathname: string): CredentialSectionKey {
  const parts = pathname.split('/').filter(Boolean);
  if (parts[0] !== 'ai' || parts[1] !== 'credentials') {
    return 'profiles';
  }
  return normalizeCredentialSection(parts[2]);
}

export function isCredentialsPath(pathname: string): boolean {
  const parts = pathname.split('/').filter(Boolean);
  return parts[0] === 'ai' && parts[1] === 'credentials';
}

export function isCredentialAssetCategory(v: string): v is CredentialAssetCategory {
  return (CREDENTIAL_ASSET_CATEGORIES as readonly string[]).includes(v);
}

export type SkillExecutionCredentials = {
  /** 主字段名 + 别名 → 值，供 API 参数注入 */
  paramMap: Record<string, string>;
  /**
   * 网关环境：由开发参数资产字段 `env` 决定（凭证组合绑定）。
   * test → 档案 test_url；prod → 档案 prod_url。
   */
  env: 'test' | 'prod';
  merchant_no: string;
  org_no: string;
  term_no: string;
  appid: string;
  serial_no: string;
  private_key: string;
  sm4_key: string | null;
};

/** 将开发参数中的 env 规范为网关环境；未识别则安全回落 test */
export function normalizeCredentialGatewayEnv(
  raw: unknown
): 'test' | 'prod' {
  const s = String(raw ?? '')
    .trim()
    .toLowerCase();
  if (
    s === 'prod' ||
    s === 'production' ||
    s === 'prd' ||
    s === 'live' ||
    s === '正式' ||
    s === '生产'
  ) {
    return 'prod';
  }
  return 'test';
}
