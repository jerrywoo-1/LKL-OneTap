/**
 * 拉卡拉开放平台出站约束。所有经 executeViaPlatformDebug 的接口都走这里，
 * 不按某一个 Skill 或 path 打补丁。
 *
 * 1. 角色身份只占一个字段，名字以接口档案为准：
 *    v3 常见 merchant_no；v2 下载中心一类是 merIds 或 orgNos。
 *    merchant_no 不能代替 merIds，网关会报「角色权限校验参数不能为空」。
 * 2. merIds 与 orgNos 同时出现会把列表滤空，只留商户号。
 * 3. 档案没写角色字段时仍要补一个：/api/v2/ 补 merIds（无商户号则 orgNos），
 *    其它版本补 merchant_no。档案里的可选角色字段不自动填，避免精查被滤掉。
 * 4. 档案里没有的凭证键（channel_id、term_no 等）不写入报文。
 * 5. userId 不要用登录名，回落到商户号。
 */
import { resolveCredentialParamValue } from '@/lib/credentials/field-schema';

const MERCHANT_FIELDS = ['merchant_no', 'merchantNo', 'merIds', 'mer_ids'] as const;
const ORG_FIELDS = ['org_no', 'orgNo', 'orgNos', 'org_nos'] as const;
const LIST_MERCHANT = ['merIds', 'mer_ids'] as const;
const LIST_ORG = ['orgNos', 'org_nos'] as const;
const TERM_FIELDS = ['term_no', 'termNo'] as const;
/** 凭证组合里常有、但多数接口档案并不接收的键 */
const CREDENTIAL_LEFTOVERS = [
  'merchant_no',
  'merchantNo',
  'term_no',
  'termNo',
  'org_no',
  'orgNo',
  'channel_no',
  'channel_id',
] as const;

const ROLE_AND_TERM = new Set<string>([
  ...MERCHANT_FIELDS,
  ...ORG_FIELDS,
  ...TERM_FIELDS,
]);

export type LakalaSchemaField = { name: string; required?: boolean };

export type LakalaInvokeCredentials = {
  paramMap: Record<string, string>;
  merchant_no: string;
  org_no?: string;
  term_no?: string;
};

function blank(value: unknown): boolean {
  return value == null || String(value).trim() === '';
}

function hasAny(params: Record<string, unknown>, names: readonly string[]): boolean {
  return names.some((name) => !blank(params[name]));
}

/** userId：登录名不能当开放平台用户号，有商户号就用商户号。 */
export function resolveOpenPlatformUserId(credentials: {
  paramMap: Record<string, string>;
  merchant_no: string;
}): string | undefined {
  const fromMap = resolveCredentialParamValue('userId', credentials.paramMap);
  const merchantNo = (credentials.merchant_no || '').trim();
  const candidate = String(fromMap || '').trim();
  const looksLikeLogin =
    candidate.length > 0 &&
    /^[a-zA-Z][a-zA-Z0-9._-]*$/.test(candidate) &&
    !/^822/.test(candidate) &&
    !/^\d{8,}$/.test(candidate);
  if (candidate && !looksLikeLogin) return candidate;
  if (merchantNo) return merchantNo;
  return candidate || undefined;
}

function dropListOrg(params: Record<string, unknown>): void {
  if (!hasAny(params, LIST_MERCHANT) || !hasAny(params, LIST_ORG)) return;
  for (const name of LIST_ORG) delete params[name];
}

export function shapeLakalaBusinessParams(input: {
  params: Record<string, unknown>;
  schema: LakalaSchemaField[];
  credentials: LakalaInvokeCredentials;
  apiPath?: string | null;
}): Record<string, unknown> {
  const params: Record<string, unknown> = { ...input.params };
  delete params.vpos_id;

  const schemaNames = input.schema.map((field) => field.name).filter(Boolean);
  const schema = new Set(schemaNames);
  const required = new Set(
    input.schema.filter((field) => field.required && field.name).map((field) => field.name)
  );

  for (const name of schemaNames) {
    if (!blank(params[name]) || ROLE_AND_TERM.has(name)) continue;
    if (name === 'userId' || name === 'user_id') {
      const userId = resolveOpenPlatformUserId(input.credentials);
      if (userId) params[name] = userId;
      continue;
    }
    const value = resolveCredentialParamValue(name, input.credentials.paramMap);
    if (value !== undefined) params[name] = value;
  }

  dropListOrg(params);

  const injectedRole = new Set<string>();
  if (!hasAny(params, MERCHANT_FIELDS) && !hasAny(params, ORG_FIELDS)) {
    const requiredMerchant = MERCHANT_FIELDS.filter(
      (name) => schema.has(name) && required.has(name)
    );
    const requiredOrg = ORG_FIELDS.filter(
      (name) => schema.has(name) && required.has(name)
    );
    const schemaHasRole =
      MERCHANT_FIELDS.some((name) => schema.has(name)) ||
      ORG_FIELDS.some((name) => schema.has(name));
    if (requiredMerchant[0] && input.credentials.merchant_no) {
      params[requiredMerchant[0]] = input.credentials.merchant_no;
      injectedRole.add(requiredMerchant[0]);
    } else if (requiredOrg[0] && input.credentials.org_no) {
      params[requiredOrg[0]] = input.credentials.org_no;
      injectedRole.add(requiredOrg[0]);
    } else if (!schemaHasRole) {
      const v2 = /\/api\/v2\//i.test(input.apiPath || '');
      if (v2 && input.credentials.merchant_no) {
        params.merIds = input.credentials.merchant_no;
        injectedRole.add('merIds');
      } else if (v2 && input.credentials.org_no) {
        params.orgNos = input.credentials.org_no;
        injectedRole.add('orgNos');
      } else if (input.credentials.merchant_no) {
        params.merchant_no = input.credentials.merchant_no;
        injectedRole.add('merchant_no');
      }
    }
  }

  dropListOrg(params);

  for (const name of TERM_FIELDS) {
    if (!schema.has(name) || !blank(params[name])) continue;
    if (input.credentials.term_no) params[name] = input.credentials.term_no;
  }

  for (const name of ['userId', 'user_id'] as const) {
    if (blank(params[name])) continue;
    const userId = resolveOpenPlatformUserId({
      paramMap: {
        ...input.credentials.paramMap,
        userId: String(params[name]),
        userid: String(params[name]),
      },
      merchant_no: input.credentials.merchant_no,
    });
    if (userId) params[name] = userId;
  }

  for (const name of CREDENTIAL_LEFTOVERS) {
    if (injectedRole.has(name) || schema.has(name)) continue;
    delete params[name];
  }

  return params;
}

/** 同一身份的不同写法已有其一，则档案里另一侧的必填可视为满足。merchant_no 与 merIds 不能互相顶替。 */
export function omitSatisfiedRoleParams(
  missing: string[],
  params: Record<string, unknown>
): string[] {
  const listSatisfied = hasAny(params, LIST_MERCHANT) || hasAny(params, LIST_ORG);
  const merchantSatisfied = hasAny(params, ['merchant_no', 'merchantNo']);
  const orgSatisfied = hasAny(params, ['org_no', 'orgNo']);
  const listNames = new Set<string>([...LIST_MERCHANT, ...LIST_ORG]);
  return missing.filter((name) => {
    if (listSatisfied && listNames.has(name)) return false;
    if (merchantSatisfied && (name === 'merchant_no' || name === 'merchantNo')) {
      return false;
    }
    if (orgSatisfied && (name === 'org_no' || name === 'orgNo')) return false;
    return true;
  });
}
