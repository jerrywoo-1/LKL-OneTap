export interface ParsedApiParam {
  name: string;
  type: string;
  required: boolean;
  description: string;
  example: string;
  group: string;
  children?: ParsedApiParam[];
}

export interface ParsedApiField {
  name: string;
  type: string;
  description: string;
  example: string | number | boolean;
}

export interface ParsedErrorCode {
  code: string;
  message: string;
  solution: string;
}

export interface RuleParsedApiDoc {
  api_id: string;
  name: string;
  description: string;
  method: string;
  path: string;
  request_params: ParsedApiParam[];
  response_fields: ParsedApiField[];
  response_example: Record<string, unknown>;
  error_codes: ParsedErrorCode[];
  notes: string[];
}

type TableData = { headers: string[]; rows: string[][] };

const REQUEST_SECTION_START = /请求参数|请求接口业务参数|请求业务参数|请求报文/i;
const RESPONSE_SECTION_START = /返回参数|响应参数|返回业务参数|响应报文/i;
const ADDRESS_SECTION_START = /调用地址|请求地址/i;
const REQUEST_SAMPLE_START = /请求样例|请求报文参考/i;
const RESPONSE_SAMPLE_START = /响应样例|返回样例|响应报文参考/i;
const ERROR_SECTION_START = /返回码|错误码/i;

function decodeHtmlEntities(text: string): string {
  return text
    .replace(/&nbsp;/g, ' ')
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&apos;/g, "'");
}

function stripTags(html: string): string {
  return decodeHtmlEntities(html.replace(/<[^>]+>/g, ' ')).replace(/\s+/g, ' ').trim();
}

function extractTables(html: string): TableData[] {
  const tables: TableData[] = [];
  const tableHtmls = html.match(/<table[\s\S]*?<\/table>/gi) || [];
  for (const tableHtml of tableHtmls) {
    const rowHtmls = [...tableHtml.matchAll(/<tr[^>]*>([\s\S]*?)<\/tr>/gi)].map((m) => m[1]);
    if (!rowHtmls.length) continue;

    const parseCells = (rowHtml: string) =>
      [...rowHtml.matchAll(/<t[hd][^>]*>([\s\S]*?)<\/t[hd]>/gi)].map((m) => stripTags(m[1]));

    const headers = parseCells(rowHtmls[0]);
    const rows = rowHtmls.slice(1).map(parseCells).filter((r) => r.some((c) => c.trim()));
    if (headers.length && rows.length) {
      tables.push({ headers, rows });
    }
  }
  return tables;
}

function normalizeHeader(header: string): string {
  return header.replace(/\s+/g, '').toLowerCase();
}

function headerIndex(headers: string[], patterns: string[]): number {
  const normalized = headers.map(normalizeHeader);
  for (const pattern of patterns) {
    const idx = normalized.findIndex((h) => h.includes(pattern));
    if (idx >= 0) return idx;
  }
  return -1;
}

function isReferenceTable(headers: string[]): boolean {
  const joined = headers.join(' ');
  return /编码含义|业务种类|拉卡拉业务/.test(joined);
}

function isNestedParamTable(headers: string[]): boolean {
  const joined = headers.join(' ');
  return /中文名称/.test(joined) && /字段名/.test(joined);
}

function isParamFieldTable(headers: string[]): boolean {
  if (isReferenceTable(headers)) return false;
  const hasName = headerIndex(headers, ['字段名', '字段名称']) >= 0;
  const hasType = headerIndex(headers, ['类型', '字段类型']) >= 0;
  return hasName && hasType;
}

function isStandardParamTable(headers: string[]): boolean {
  return isParamFieldTable(headers) && !isNestedParamTable(headers);
}

function isResponseTable(headers: string[]): boolean {
  if (isReferenceTable(headers) || isNestedParamTable(headers)) return false;
  const hasName = headerIndex(headers, ['字段名', '字段名称']) >= 0;
  const hasType = headerIndex(headers, ['类型', '字段类型']) >= 0;
  const hasRequired = headerIndex(headers, ['是否必输', '是否必填']) >= 0;
  return hasName && hasType && !hasRequired;
}

function parseRequired(value: string): boolean {
  const v = value.trim().toLowerCase();
  if (v === 'optional' || v === 'c' || v === '否' || v === 'n' || v === 'false') return false;
  return (
    v === 'm' ||
    v === 'y' ||
    v === '是' ||
    v === '必填' ||
    v === 'true' ||
    v === 'required'
  );
}

function buildFieldType(type: string, length: string): string {
  const rawType = type.trim().replace(/<>/g, '');
  const len = length.trim();
  if (!rawType) return '';
  if (rawType.includes('(')) return rawType;
  if (/^(list|array)$/i.test(rawType)) return 'List';
  if (/^object$/i.test(rawType)) return 'Object';
  if (len && !rawType.includes('(') && /^(string|long|integer|int|boolean|number|strin)$/i.test(rawType)) {
    const normalized = rawType.toLowerCase() === 'strin' ? 'String' : `${rawType.charAt(0).toUpperCase()}${rawType.slice(1)}`;
    return len ? `${normalized}(${len})` : normalized;
  }
  if (/string\(\d+\)/i.test(rawType)) return rawType;
  if (/^string\(\d+\)$/i.test(`${rawType}(${len})`) && len) return `${rawType}(${len})`;
  return rawType;
}

function pickDescriptionAndExample(description: string, example: string): { description: string; example: string } {
  const desc = description.trim();
  const ex = example.trim();
  if (!desc && ex && /[\u4e00-\u9fa5]/.test(ex) && !/^[\[{]/.test(ex)) {
    return { description: ex, example: '' };
  }
  return { description: desc, example: ex };
}

function parseParamRows(table: TableData, group: string): ParsedApiParam[] {
  const nameIdx = headerIndex(table.headers, ['字段名', '字段名称']);
  const requiredIdx = headerIndex(table.headers, ['是否必输', '是否必填', '约束']);
  const typeIdx = headerIndex(table.headers, ['类型', '字段类型']);
  const lengthIdx = headerIndex(table.headers, ['长度']);
  const descIdx = headerIndex(table.headers, ['字段描述', '说明']);
  const exampleIdx = headerIndex(table.headers, ['示例', '取值说明']);
  const cnNameIdx = headerIndex(table.headers, ['中文名称']);

  return table.rows
    .map((row) => {
      const name = (row[nameIdx] || '').trim();
      if (!name || name.startsWith('->')) return null;

      const required = requiredIdx >= 0 ? parseRequired(row[requiredIdx] || '') : false;
      const type = buildFieldType(row[typeIdx] || '', lengthIdx >= 0 ? row[lengthIdx] || '' : '');
      let description = descIdx >= 0 ? row[descIdx] || '' : '';
      let example = exampleIdx >= 0 ? row[exampleIdx] || '' : '';
      if (cnNameIdx >= 0) {
        const cnName = row[cnNameIdx] || '';
        if (!description && cnName) description = cnName;
        else if (description && cnName && !description.includes(cnName)) {
          description = `${cnName}：${description}`;
        }
      }
      const picked = pickDescriptionAndExample(description, example);
      description = picked.description;
      example = picked.example;

      return {
        name,
        type,
        required,
        description,
        example,
        group,
      } satisfies ParsedApiParam;
    })
    .filter((p): p is ParsedApiParam => Boolean(p));
}

function parseNestedParamRows(table: TableData): ParsedApiParam[] {
  return parseParamRows(table, 'other').map((p) => ({
    ...p,
    group: 'other',
  }));
}

function inferGroup(name: string): string {
  const basic = ['merchant_no', 'term_no', 'vpos_id', 'channel_id', 'out_order_no', 'total_amount'];
  const order = ['notify_url', 'callback_url', 'order_info', 'order_efficient_time', 'out_user_id'];
  const payment = ['counter_param', 'pay_mode', 'busi_type_param'];
  const split = ['split_mark', 'out_split_info', 'settle_type'];
  const goods = ['goods_mark', 'goods_field'];
  if (basic.includes(name)) return 'basic';
  if (order.some((k) => name.includes(k) || k.includes(name))) return 'order';
  if (payment.includes(name)) return 'payment';
  if (split.includes(name)) return 'split';
  if (goods.includes(name)) return 'goods';
  return 'other';
}

function assignNestedChildren(params: ParsedApiParam[], nestedTables: TableData[]): void {
  const parentNames: string[] = [];
  for (const param of params) {
    const refMatch =
      param.description.match(/见\s*([\w]+)\s*字段说明/) ||
      param.description.match(/参见[^a-zA-Z0-9_]*([\w]+)\s*字段(?:详细)?说明/);
    if (refMatch?.[1]) {
      parentNames.push(refMatch[1]);
    }
  }

  nestedTables.forEach((table, index) => {
    const parentName = parentNames[index];
    if (!parentName) return;
    const parent = params.find((p) => p.name === parentName);
    if (!parent) return;
    parent.children = parseNestedParamRows(table);
    if (/^(List|Object)$/i.test(parent.type) || /list|object/i.test(parent.type)) {
      // 保持与静态配置一致的复合类型标识
      if (/list/i.test(parent.type)) parent.type = 'List';
      if (/object/i.test(parent.type)) parent.type = 'Object';
    }
  });
}

function sliceSection(html: string, startPattern: RegExp, endPatterns: RegExp[]): string {
  const startMatch = html.match(startPattern);
  if (!startMatch || startMatch.index === undefined) return '';
  const start = startMatch.index;
  let end = html.length;
  for (const pattern of endPatterns) {
    const rest = html.slice(start + 1);
    const match = rest.match(pattern);
    if (match?.index !== undefined) {
      end = Math.min(end, start + 1 + match.index);
    }
  }
  return html.slice(start, end);
}

function extractMethod(html: string): string {
  const addressSection = sliceSection(html, ADDRESS_SECTION_START, [
    REQUEST_SECTION_START,
    RESPONSE_SECTION_START,
    REQUEST_SAMPLE_START,
  ]);
  const text = stripTags(addressSection || html.slice(0, 4000));
  if (/GET\s*方式|method\s*[:：]\s*GET/i.test(text)) return 'GET';
  if (/PUT\s*方式|method\s*[:：]\s*PUT/i.test(text)) return 'PUT';
  if (/DELETE\s*方式|method\s*[:：]\s*DELETE/i.test(text)) return 'DELETE';
  if (/POST\s*方式|method\s*[:：]\s*POST/i.test(text)) return 'POST';
  return 'POST';
}

function extractPath(html: string): string {
  const addressSection = sliceSection(html, ADDRESS_SECTION_START, [
    REQUEST_SECTION_START,
    RESPONSE_SECTION_START,
    REQUEST_SAMPLE_START,
  ]);
  const scope = addressSection || html;
  const hrefPaths = [...scope.matchAll(/href="[^"]*?(\/api\/v\d+\/[a-zA-Z0-9_/.-]+)"/gi)].map((m) => m[1]);
  const textPaths = scope.match(/\/api\/v\d+\/[a-zA-Z0-9_/.-]+/g) || [];
  const candidates = [...hrefPaths, ...textPaths]
    .map((p) => p.split('?')[0].replace(/\/+$/, ''))
    .filter(Boolean);

  const prod = candidates.find((p) => {
    const idx = scope.indexOf(p);
    const context = scope.slice(Math.max(0, idx - 80), idx + p.length);
    return /生产|s2\.lakala\.com/i.test(context);
  });
  if (prod) return prod;

  const unique = Array.from(new Set(candidates));
  return unique[0] || '';
}

function extractNotes(html: string): string[] {
  const addressSection = sliceSection(html, ADDRESS_SECTION_START, [
    REQUEST_SECTION_START,
    RESPONSE_SECTION_START,
    REQUEST_SAMPLE_START,
  ]);
  if (!addressSection) return [];

  const notes: string[] = [];
  const paragraphs = addressSection.match(/<p[^>]*>[\s\S]*?<\/p>/gi) || [];
  for (const p of paragraphs) {
    const text = stripTags(p);
    if (!text || text.length < 8) continue;
    if (/^注[:：]/.test(text) || /环境|域名|配置|说明/.test(text)) {
      notes.push(text.slice(0, 120));
    }
  }
  return notes.slice(0, 3);
}

function extractDescription(html: string, officialName: string): string {
  const addressSection = sliceSection(html, ADDRESS_SECTION_START, [
    REQUEST_SECTION_START,
    RESPONSE_SECTION_START,
    REQUEST_SAMPLE_START,
  ]);
  const text = stripTags(addressSection);
  const cleaned = text
    .replace(/调用地址|请求地址/g, '')
    .replace(/URL\(.*?\)/gi, '')
    .replace(/https?:\/\/\S+/g, '')
    .replace(/\s+/g, ' ')
    .trim();
  if (cleaned.length >= 12) {
    return cleaned.slice(0, 100);
  }
  return officialName ? `${officialName}接口` : '拉卡拉开放平台 API';
}

function extractResponseExample(html: string): Record<string, unknown> {
  const sampleSection = sliceSection(html, RESPONSE_SAMPLE_START, [ERROR_SECTION_START]);
  if (!sampleSection) return {};

  const text = decodeHtmlEntities(sampleSection.replace(/<br\s*\/?>/gi, '\n'));
  const jsonMatch = text.match(/\{[\s\S]*\}/);
  if (!jsonMatch) return {};

  try {
    const normalized = jsonMatch[0]
      .replace(/\u00a0/g, ' ')
      .replace(/,\s*}/g, '}')
      .replace(/,\s*]/g, ']');
    return JSON.parse(normalized) as Record<string, unknown>;
  } catch {
    return {};
  }
}

function parseErrorCodes(html: string): ParsedErrorCode[] {
  const errorSection = sliceSection(html, ERROR_SECTION_START, []);
  if (!errorSection) return [];

  const tables = extractTables(errorSection).filter((t) => !isReferenceTable(t.headers));
  for (const table of tables) {
    const headers = table.headers.map((h) => h.toLowerCase());
    const codeIdx = headers.findIndex((h) => h === 'code' || h.includes('码'));
    const msgIdx = headers.findIndex((h) => h === 'msg' || h.includes('消息') || h.includes('描述'));

    if (codeIdx < 0 && msgIdx < 0) continue;

    return table.rows.slice(0, 3).map((row) => ({
      code: row[codeIdx >= 0 ? codeIdx : 1] || '',
      message: row[msgIdx >= 0 ? msgIdx : 0] || '',
      solution: '请参考文档说明',
    }));
  }
  return [];
}

function inferApiId(path: string): string {
  if (!path) return '';
  const parts = path.split('/').filter(Boolean);
  const versionIdx = parts.findIndex((p) => /^v\d+$/i.test(p));
  if (versionIdx < 0) return '';
  const segments = parts.slice(versionIdx + 1);
  if (!segments.length) return '';
  return segments.slice(-3).join('_').toLowerCase().replace(/-/g, '_');
}

/**
 * 从拉卡拉 typedetails 返回的 HTML 规则解析 API 档案（不依赖 LLM）。
 */
export function parseLakalaDocHtml(
  html: string,
  options?: { officialName?: string }
): RuleParsedApiDoc | null {
  if (!html?.trim()) return null;

  const officialName = options?.officialName?.trim() || '';
  const method = extractMethod(html);
  const path = extractPath(html);

  const requestSection = sliceSection(html, REQUEST_SECTION_START, [
    RESPONSE_SECTION_START,
    REQUEST_SAMPLE_START,
    RESPONSE_SAMPLE_START,
  ]);
  const responseSection = sliceSection(html, RESPONSE_SECTION_START, [
    RESPONSE_SAMPLE_START,
    ERROR_SECTION_START,
    REQUEST_SAMPLE_START,
  ]);

  const requestTables = extractTables(requestSection);
  const paramTables = requestTables.filter((t) => isParamFieldTable(t.headers));
  const mainRequestTable = paramTables[0];
  const nestedRequestTables = paramTables.slice(1);

  let request_params: ParsedApiParam[] = [];
  if (mainRequestTable) {
    request_params = parseParamRows(mainRequestTable, 'basic').map((p) => ({
      ...p,
      group: inferGroup(p.name),
    }));
    assignNestedChildren(request_params, nestedRequestTables);
  } else if (requestTables.length) {
    const fallback = requestTables.find((t) => !isReferenceTable(t.headers));
    if (fallback) {
      request_params = parseParamRows(fallback, 'basic');
    }
  }

  const responseTables = extractTables(responseSection);
  const responseParamTables = responseTables.filter((t) => isParamFieldTable(t.headers));
  const responseTable =
    responseTables.find((t) => isResponseTable(t.headers)) || responseParamTables[0];

  let response_fields: ParsedApiField[] = [];
  if (responseTable) {
    response_fields = parseParamRows(responseTable, 'other').map((p) => ({
      name: p.name,
      type: p.type,
      description: p.description,
      example: p.example,
    }));
  }

  const hasCoreData = Boolean(path && method && (request_params.length > 0 || response_fields.length > 0));
  if (!hasCoreData) return null;

  return {
    api_id: inferApiId(path),
    name: officialName,
    description: extractDescription(html, officialName),
    method,
    path,
    request_params,
    response_fields,
    response_example: extractResponseExample(html),
    error_codes: parseErrorCodes(html),
    notes: extractNotes(html),
  };
}

/** 规则解析结果是否足够跳过 LLM */
export function isRuleParseSufficient(doc: RuleParsedApiDoc): boolean {
  const hasPath = Boolean(doc.path && doc.path.startsWith('/api/'));
  const hasParams = doc.request_params.length >= 2 || doc.response_fields.length >= 2;
  return hasPath && hasParams;
}
