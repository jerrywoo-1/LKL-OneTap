/**
 * 任务可恢复交互：fill / choose / upload 的判定与组参。
 */
import { skillInputFieldsFromKeys } from '@/lib/skills/open-api-field-policy';
import type {
  SkillInputField,
  SkillUploadSlot,
  SkillUserRequest,
} from '@/lib/skills/types';

/** 缺项里属于「用户上传文件」的键（非整段对账 OSS filePath） */
export function isUploadContextKey(key: string): boolean {
  const name = key.trim();
  if (!name || name === 'filePath') return false;
  return /filePublicUrl|fileLocalPath|fileName|fileSize|entrustFile|compareFile/i.test(
    name
  );
}

export function isUploadMissingGroup(raw: string): boolean {
  return raw
    .split('|')
    .map((item) => item.trim())
    .filter(Boolean)
    .some(isUploadContextKey);
}

export function partitionMissingInputKeys(keys: string[]): {
  uploadKeys: string[];
  fillKeys: string[];
} {
  const uploadKeys: string[] = [];
  const fillKeys: string[] = [];
  for (const key of keys) {
    if (isUploadMissingGroup(key)) uploadKeys.push(key);
    else fillKeys.push(key);
  }
  return { uploadKeys, fillKeys };
}

export function acceptForUploadKeys(keys: string[]): string {
  const joined = keys.join(' ');
  if (/entrustFile|license|idCard|id_card|bankCard|门店|执照|身份证|银行卡/i.test(joined)) {
    return '.pdf,.png,.jpg,.jpeg,.webp,application/pdf,image/*';
  }
  if (/filePublicUrl|fileLocalPath|fileName|compareFile/i.test(joined)) {
    return '.xlsx,.xls,.csv,.tsv,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet,text/csv';
  }
  return [
    '.pdf',
    '.png',
    '.jpg',
    '.jpeg',
    '.xlsx',
    '.csv',
    '.docx',
    'image/*',
    'application/pdf',
  ].join(',');
}

type SlotBucket =
  | 'primary_sheet'
  | 'compare_sheet'
  | 'entrust'
  | 'business_license'
  | 'store_photo'
  | 'bank_card'
  | 'id_front'
  | 'id_back'
  | 'other';

function bucketForKey(key: string): SlotBucket {
  const k = key.trim();
  if (/entrustFile/i.test(k)) return 'entrust';
  if (/businessLicense|营业执照|licenseFile/i.test(k)) return 'business_license';
  if (/storePhoto|门店|shopPhoto/i.test(k)) return 'store_photo';
  if (/bankCard|银行卡|acctPhoto/i.test(k)) return 'bank_card';
  if (/idCardFront|身份证正|idFront/i.test(k)) return 'id_front';
  if (/idCardBack|身份证反|idBack/i.test(k)) return 'id_back';
  if (/filePublicUrlB|fileLocalPathB|compareFile|fileNameB/i.test(k)) {
    return 'compare_sheet';
  }
  if (/filePublicUrl|fileLocalPath|^fileName$|^fileSize$/i.test(k)) {
    return 'primary_sheet';
  }
  return 'other';
}

const BUCKET_META: Record<
  Exclude<SlotBucket, 'other'>,
  { id: string; label: string; description: string }
> = {
  primary_sheet: {
    id: 'primary_sheet',
    label: '表格文件',
    description: '主表 / 分析用表格',
  },
  compare_sheet: {
    id: 'compare_sheet',
    label: '对比表格',
    description: '对比用的第二份表格',
  },
  entrust: {
    id: 'entrust',
    label: '委托书',
    description: '分账委托书附件',
  },
  business_license: {
    id: 'business_license',
    label: '营业执照',
    description: '商户营业执照照片或扫描件',
  },
  store_photo: {
    id: 'store_photo',
    label: '门店照',
    description: '门店门头或内景照片',
  },
  bank_card: {
    id: 'bank_card',
    label: '银行卡',
    description: '结算银行卡照片',
  },
  id_front: {
    id: 'id_front',
    label: '身份证正面',
    description: '身份证人像面',
  },
  id_back: {
    id: 'id_back',
    label: '身份证反面',
    description: '身份证国徽面',
  },
};

/** 把缺的文件键收成多个上传槽位（同伴键合并，避免 fileName 单独一格） */
export function buildUploadSlotsFromKeys(uploadKeys: string[]): SkillUploadSlot[] {
  const buckets = new Map<string, string[]>();
  const otherKeys: string[] = [];

  for (const raw of uploadKeys) {
    const parts = raw
      .split('|')
      .map((item) => item.trim())
      .filter(Boolean);
    const sample = parts[0] || raw;
    const bucket = bucketForKey(sample);
    if (bucket === 'other') {
      otherKeys.push(raw);
      continue;
    }
    const list = buckets.get(bucket) || [];
    list.push(raw);
    buckets.set(bucket, list);
  }

  const slots: SkillUploadSlot[] = [];
  for (const [bucket, keys] of buckets) {
    const meta = BUCKET_META[bucket as Exclude<SlotBucket, 'other'>];
    if (!meta) continue;
    slots.push({
      id: meta.id,
      label: meta.label,
      description: meta.description,
      keys,
      accept: acceptForUploadKeys(keys),
      required: true,
    });
  }

  for (const raw of otherKeys) {
    const fields = skillInputFieldsFromKeys([raw]);
    const first = fields[0];
    slots.push({
      id: first?.key || raw,
      label: first?.label || raw,
      description: first?.description,
      keys: [raw],
      accept: acceptForUploadKeys([raw]),
      required: true,
    });
  }

  return slots;
}

/** 上传成功后写入会话上下文的键值（按槽位 keys 映射，避免 B 表写进 A） */
export function valuesFromUploadedFile(params: {
  keys: string[];
  url: string;
  fileName: string;
  fileSize?: number;
}): Record<string, string> {
  const flat = params.keys
    .flatMap((raw) => raw.split('|'))
    .map((item) => item.trim())
    .filter(Boolean);
  const values: Record<string, string> = {};
  const size =
    params.fileSize != null && Number.isFinite(params.fileSize)
      ? String(params.fileSize)
      : '';
  const bucket = bucketForKey(flat[0] || '');

  for (const key of flat) {
    if (/fileName|entrustFileName/i.test(key) && !/filePublicUrl|fileLocalPath|Path$/i.test(key)) {
      values[key] = params.fileName;
    } else if (/fileSize/i.test(key)) {
      if (size) values[key] = size;
    } else {
      values[key] = params.url;
    }
  }

  if (bucket === 'compare_sheet') {
    values.filePublicUrlB = params.url;
    values.compareFilePublicUrl = params.url;
    values.fileNameB = params.fileName;
    if (size) values.fileSizeB = size;
  } else if (bucket === 'primary_sheet') {
    values.filePublicUrl = params.url;
    values.fileName = params.fileName;
    if (size) values.fileSize = size;
  } else if (bucket === 'entrust') {
    values.entrustFilePath = params.url;
    values.entrustFileName = params.fileName;
  }

  return values;
}

export function buildUploadInputRequest(params: {
  toolId: string;
  toolLabel: string;
  uploadKeys: string[];
  /** 显式槽位（进件专家等）；优先于按 key 推断 */
  slots?: SkillUploadSlot[];
  title?: string;
  description?: string;
}): SkillUserRequest {
  const slots =
    params.slots?.length
      ? params.slots
      : buildUploadSlotsFromKeys(params.uploadKeys);
  const fields = skillInputFieldsFromKeys(
    slots.flatMap((slot) => slot.keys)
  );
  return {
    kind: 'upload',
    title: params.title || '请上传文件后继续',
    description:
      params.description ||
      (slots.length > 1
        ? `${params.toolLabel} 还缺 ${slots.length} 类附件，请按槽位上传后继续。`
        : `${params.toolLabel} 还缺文件类参数，上传后会在本任务上续跑。`),
    toolId: params.toolId,
    toolLabel: params.toolLabel,
    fields,
    slots,
    accept: acceptForUploadKeys(slots.flatMap((slot) => slot.keys)),
    maxFiles: Math.max(1, slots.length),
  };
}

export function buildFillInputRequest(params: {
  toolId: string;
  toolLabel: string;
  fillKeys: string[];
  fields?: SkillInputField[];
  title?: string;
}): SkillUserRequest {
  const fields =
    params.fields?.length
      ? params.fields
      : skillInputFieldsFromKeys(params.fillKeys);
  return {
    kind: 'fill',
    title: params.title || '补齐参数后继续',
    toolId: params.toolId,
    toolLabel: params.toolLabel,
    fields,
  };
}

/** 解析/兼容：无 slots 时用 fields 各成一槽 */
export function resolveUploadSlots(
  request: SkillUserRequest | null | undefined
): SkillUploadSlot[] {
  if (!request || request.kind !== 'upload') return [];
  if (request.slots?.length) return request.slots;
  if (request.fields?.length) {
    return buildUploadSlotsFromKeys(request.fields.map((field) => field.key));
  }
  return [];
}
