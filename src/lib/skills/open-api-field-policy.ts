/**
 * 开放平台 API 的通用组参。
 * 字段角色来自接口档案 / 文档「必填」，不按某一个 Skill 写分支。
 * 新封装一个 API 时，只要档案里有请求字段，出站前都会走这里。
 */
import { resolveCredentialParamValue } from '@/lib/credentials/field-schema';
import type { SkillInputField } from '@/lib/skills/types';
import type { ApiParameter } from '@/types/api-docs';

const FIELD_COPY: Record<string, { label: string; description: string }> = {
  orgCode: { label: '机构代码', description: '商户所属机构号' },
  merCupNo: {
    label: '银联商户号',
    description: '822 开头。和内部商户号至少填一个',
  },
  merInnerNo: {
    label: '内部商户号',
    description: '拉卡拉内部商户号，不是 822 银联商户号。和银联商户号至少填一个',
  },
  receiverNo: { label: '接收方编号', description: '分账接收方编号' },
  receiverName: { label: '接收方名称', description: '创建接收方时的名称' },
  contactMobile: { label: '联系手机号', description: '接收方联系手机' },
  acctNo: { label: '结算账号', description: '银行卡号或结算账号' },
  acctName: { label: '结算账户名', description: '开户名' },
  acctTypeCode: { label: '账户类型', description: '对公或对私，按接口枚举填写' },
  acctCertificateType: { label: '证件类型', description: '按接口枚举填写' },
  acctCertificateNo: { label: '证件号', description: '只用于当次申请' },
  acctOpenBankCode: { label: '开户行号', description: '开户行联行号' },
  acctOpenBankName: { label: '开户行名称', description: '开户行名称' },
  acctClearBankCode: { label: '清算行号', description: '清算行号' },
  entrustFileName: { label: '委托书文件名', description: '先上传附件，再填文件名' },
  entrustFilePath: { label: '委托书路径', description: '附件上传后的路径' },
  retUrl: { label: '回调地址', description: '审核结果通知地址' },
  remark: { label: '说明', description: '解绑或申请说明' },
  ruleName: { label: '规则名称', description: '分账规则名称' },
  ruleType: { label: '规则类型', description: '按接口枚举填写' },
  ruleDetails: { label: '规则明细', description: '规则拆分明细，需原样提供' },
  ruleId: { label: '规则编号', description: '已有分账规则编号' },
  applyId: { label: '申请编号', description: '和请求流水号至少填一个' },
  outReqNo: { label: '请求流水号', description: '和申请编号至少填一个' },
};

/** 把缺字段键（含 a|b）收成抽屉表单。 */
export function skillInputFieldsFromKeys(keys: string[]): SkillInputField[] {
  const out: SkillInputField[] = [];
  const seen = new Set<string>();
  for (const raw of keys) {
    const group = raw.includes('|');
    for (const key of raw.split('|')) {
      const name = key.trim();
      if (!name || seen.has(name)) continue;
      seen.add(name);
      const known = FIELD_COPY[name];
      out.push({
        key: name,
        label: known?.label || name,
        description:
          known?.description ||
          (group ? '和同组其他项至少填写一个' : '接口要求填写后才能继续'),
      });
    }
  }
  return out;
}

export type OpenApiCredentialBag = {
  paramMap?: Record<string, string>;
  merchant_no?: string;
  org_no?: string;
  term_no?: string;
};

type FieldInfo = {
  name: string;
  required: boolean;
  description: string;
  example?: string | number;
};

const ENVELOPE = new Set([
  'reqtime',
  'req_time',
  'reqid',
  'req_id',
  'reqdata',
  'req_data',
  'nonce_str',
  'noncestr',
  'timestamp',
  'ver',
  'termextinfo',
  'rnd',
]);

/** 外壳字段。version 是否属于业务体，要看档案里有没有 reqData。 */
function isEnvelopeName(name: string): boolean {
  return ENVELOPE.has(name.toLowerCase());
}

function blank(value: unknown): boolean {
  return value == null || String(value).trim() === '';
}

function nextBizSerial(name: string): string {
  const n = name.toLowerCase();
  const prefix = n.includes('cancel')
    ? 'CAN'
    : n.includes('fallback')
      ? 'FB'
      : n.includes('separate')
        ? 'SEP'
        : 'REQ';
  return `${prefix}${Date.now()}${Math.floor(Math.random() * 900 + 100)}`;
}

function isSerialName(name: string): boolean {
  return /^(orderNo|outReqNo|outOrderNo|out_order_no|out_trade_no|out_refund_no|out_[a-z0-9]+_no)$/i.test(
    name
  );
}

/** 从 RAG / 文档正文抽出请求字段的必填标记。档案 required 经常丢，以这段为准。 */
export function parseOpenApiDocFields(markdown: string): {
  fields: Map<string, { required: boolean; description: string }>;
  notes: string;
} {
  const fields = new Map<string, { required: boolean; description: string }>();
  const notes: string[] = [];
  let section: 'none' | 'req' | 'notes' = 'none';
  for (const line of String(markdown || '').split('\n')) {
    if (/^##\s*请求参数/.test(line)) {
      section = 'req';
      continue;
    }
    if (/^##\s*注意事项/.test(line)) {
      section = 'notes';
      continue;
    }
    if (/^##\s+/.test(line)) {
      section = 'none';
      continue;
    }
    if (section === 'req' && !line.startsWith('  ')) {
      const matched = line.match(/^- `([^`]+)`.*\[(必填|选填)\]\s*(.*)$/);
      if (matched) {
        fields.set(matched[1], {
          required: matched[2] === '必填',
          description: (matched[3] || '').trim(),
        });
      }
    }
    if (section === 'notes') notes.push(line);
  }
  return { fields, notes: notes.join('\n') };
}

function oneOfGroups(names: string[], notes: string, fields: FieldInfo[]): string[][] {
  const text = [
    notes,
    ...fields.map((field) => `${field.name} ${field.description}`),
  ].join('\n');
  if (!/必须传一个|二选一|至少一个|任选其一/.test(text)) return [];
  const groups: string[][] = [];
  for (const sentence of text.split(/[。\n]/)) {
    if (!/必须传一个|二选一|至少一个|任选其一/.test(sentence)) continue;
    const hit = names.filter((name) => sentence.includes(name));
    if (hit.length >= 2) groups.push(hit);
  }
  return groups;
}

/**
 * 补齐能自动决定的字段。剩下的必填返回给会话去问，不出站。
 * missing 用字段名，同组二选一写成 `a|b`。
 */
export function completeOpenApiParams(input: {
  params: Record<string, unknown>;
  schema?: ApiParameter[] | null;
  docMarkdown?: string | null;
  credentials?: OpenApiCredentialBag | null;
}): {
  params: Record<string, unknown>;
  missing: string[];
  missingFields: SkillInputField[];
} {
  const params: Record<string, unknown> = { ...input.params };
  const doc = parseOpenApiDocFields(input.docMarkdown || '');
  const schema = Array.isArray(input.schema) ? input.schema : [];
  const byName = new Map<string, FieldInfo>();

  for (const field of schema) {
    const name = String(field?.name || '').trim();
    if (!name || field.children?.length) continue;
    byName.set(name, {
      name,
      required: Boolean(field.required),
      description: String(field.description || ''),
      example: field.example,
    });
  }
  for (const [name, fromDoc] of doc.fields) {
    const prev = byName.get(name);
    byName.set(name, {
      name,
      required: fromDoc.required,
      description: fromDoc.description || prev?.description || '',
      example: prev?.example,
    });
  }

  const names = [...byName.keys()];
  const versionIsBusiness =
    byName.has('version') && !byName.has('reqData') && !byName.has('req_data');
  const creds = input.credentials || {};
  const paramMap = creds.paramMap || {};

  for (const field of byName.values()) {
    if (!blank(params[field.name])) continue;
    if (isEnvelopeName(field.name)) continue;
    if (field.name === 'version') {
      if (versionIsBusiness) params.version = String(field.example || '1.0');
      continue;
    }
    if (isSerialName(field.name)) {
      params[field.name] = nextBizSerial(field.name);
      continue;
    }
    const fromCred =
      resolveCredentialParamValue(field.name, paramMap) ||
      (field.name === 'merchant_no' || field.name === 'merchantNo'
        ? creds.merchant_no
        : undefined) ||
      (field.name === 'orgCode' || field.name === 'org_no' || field.name === 'orgNo'
        ? creds.org_no
        : undefined) ||
      (field.name === 'term_no' || field.name === 'termNo' ? creds.term_no : undefined);
    if (
      fromCred &&
      String(fromCred).trim() &&
      (field.required ||
        /^(merchant_no|merchantNo|orgCode|org_no|orgNo|term_no|termNo)$/.test(field.name))
    ) {
      params[field.name] = String(fromCred).trim();
      continue;
    }
    if (
      field.required &&
      /固定/.test(field.description) &&
      field.example != null &&
      String(field.example).trim() &&
      String(field.example).trim().length <= 16 &&
      !/^822/.test(String(field.example))
    ) {
      params[field.name] = field.example;
    }
  }

  const grouped = new Set<string>();
  const missing: string[] = [];
  for (const group of oneOfGroups(names, doc.notes, [...byName.values()])) {
    if (group.some((name) => !blank(params[name]))) {
      group.forEach((name) => grouped.add(name));
      continue;
    }
    const anyRequired = group.some((name) => byName.get(name)?.required);
    if (!anyRequired) continue;
    group.forEach((name) => grouped.add(name));
    missing.push(group.join('|'));
  }

  // 进件类：内部商户号和银联商户号成对出现、又都没标必填时，至少要有一个。
  if (
    byName.has('merInnerNo') &&
    byName.has('merCupNo') &&
    !byName.get('merInnerNo')?.required &&
    !byName.get('merCupNo')?.required &&
    blank(params.merInnerNo) &&
    blank(params.merCupNo) &&
    blank(params.merchant_no) &&
    !grouped.has('merInnerNo') &&
    !grouped.has('merCupNo')
  ) {
    grouped.add('merInnerNo');
    grouped.add('merCupNo');
    missing.push('merCupNo|merInnerNo');
  }

  for (const field of byName.values()) {
    if (!field.required || grouped.has(field.name) || isEnvelopeName(field.name)) continue;
    if (field.name === 'version' && versionIsBusiness) continue;
    if (isSerialName(field.name)) continue;
    if (!blank(params[field.name])) continue;
    missing.push(field.name);
  }

  const missingFields = skillInputFieldsFromKeys(missing).map((field) => {
    const doc = byName.get(field.key);
    const desc = doc?.description?.trim();
    const label =
      desc && /[\u4e00-\u9fff]/.test(desc)
        ? desc.split(/[，,。（(]/)[0]!.trim().slice(0, 16) || field.label
        : field.label;
    return {
      key: field.key,
      label,
      description: desc && desc !== label ? desc : field.description,
    };
  });

  return { params, missing, missingFields };
}
