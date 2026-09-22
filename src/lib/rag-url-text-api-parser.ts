/**
 * 将 RAG 收录的 O 站纯文本（管道表格）解析为结构化 API 档案字段。
 * 不依赖 HTML；适合 source_type=url 的知识条目。
 */

export type RagTextParsedParam = {
  name: string;
  type: string;
  required: boolean;
  description: string;
  example?: string;
  group?: string;
};

export type RagTextParsedField = {
  name: string;
  type: string;
  description: string;
  example?: string | number;
};

export type RagTextParsedApi = {
  api_id: string;
  name: string;
  description: string;
  method: 'GET' | 'POST' | 'PUT' | 'DELETE';
  path: string;
  request_params: RagTextParsedParam[];
  response_fields: RagTextParsedField[];
  response_example: Record<string, unknown>;
  error_codes: Array<{ code: string; message: string; solution: string }>;
  notes: string[];
  doc_url: string;
  test_url: string;
  prod_url: string;
};

const NON_API_TITLE =
  /^(Demo|SDK|JAVA|PHP|\.NET|Flutter|微信小程序|接入流程|公共参数|返回码|错误码|安装调试|规范|下载|概述|简介|说明)$/i;

function normalizeNewlines(text: string): string {
  return String(text || '')
    .replace(/\r\n/g, '\n')
    .replace(/\\n/g, '\n')
    .trim();
}

export function extractSourceUrl(content: string): string {
  const m = normalizeNewlines(content).match(
    /来源:\s*(https?:\/\/[^\s]+)/i
  );
  return m?.[1]?.trim() || '';
}

function extractEnvUrl(content: string, kind: 'test' | 'prod'): string {
  const text = normalizeNewlines(content);
  const patterns =
    kind === 'test'
      ? [
          /测试环境[^:\n]*[：:]\s*(https?:\/\/\S+)/i,
          /测试[^:\n]*[：:]\s*(https?:\/\/\S+)/i,
        ]
      : [
          /生产环境[^:\n]*[：:]\s*(https?:\/\/\S+)/i,
          /生产[^:\n]*[：:]\s*(https?:\/\/\S+)/i,
        ];
  for (const re of patterns) {
    const m = text.match(re);
    if (m?.[1]) return m[1].replace(/[，,。.；;]+$/, '').trim();
  }
  return '';
}

function extractPathFromUrls(content: string): string {
  const text = normalizeNewlines(content);
  const urls = [
    ...text.matchAll(/https?:\/\/[^\s]+\/(api\/[vV]\d+\/[^\s?#]+)/g),
  ].map((m) => `/${m[1].replace(/\/+$/, '')}`);
  if (urls.length > 0) {
    // 优先生产路径形态
    const prod = urls.find((u) => /\/api\/v\d+\//i.test(u));
    return prod || urls[0];
  }
  const bare = text.match(/(?:^|\s)(\/api\/v\d+\/[^\s]+)/i);
  if (bare?.[1]) return bare[1].replace(/[，,。.；;]+$/, '').trim();
  return '';
}

function detectMethod(content: string): 'GET' | 'POST' | 'PUT' | 'DELETE' {
  const text = normalizeNewlines(content);
  if (/\bGET\b/.test(text) && !/\bPOST\b/.test(text)) return 'GET';
  if (/\bPUT\b/.test(text) && !/\bPOST\b/.test(text)) return 'PUT';
  if (/\bDELETE\b/.test(text) && !/\bPOST\b/.test(text)) return 'DELETE';
  return 'POST';
}

function isRequiredCell(raw: string): boolean {
  const v = raw.replace(/\s+/g, '').toUpperCase();
  if (!v) return false;
  if (/^(M|Y|YES|必填|必输|是|TRUE)$/.test(v)) return true;
  if (/^(C|O|N|NO|选填|否|FALSE|可选)$/.test(v)) return false;
  if (v.includes('必')) return true;
  return false;
}

function looksLikeHeader(cells: string[]): boolean {
  // 数据行首列多为英文字段名（owner_id / file_type），勿把「文件类型」等中文说明误判为表头
  const first = (cells[0] || '').trim();
  if (/^[A-Za-z_][\w.]*$/.test(first)) return false;
  const joined = cells.join('|');
  if (/字段名|字段名称|参数名|参数名称/.test(joined)) return true;
  return /必填|必输/.test(joined) && /类型|长度|说明|备注|内容|中文/.test(joined);
}

function parsePipeRow(line: string): string[] | null {
  const trimmed = line.trim();
  if (!trimmed.includes('|')) return null;
  const raw = trimmed.split('|').map((c) => c.trim());
  while (raw.length && raw[0] === '') raw.shift();
  while (raw.length && raw[raw.length - 1] === '') raw.pop();
  if (raw.length < 2) return null;
  return raw;
}

type SectionKind = 'request' | 'response' | 'other';

function classifySectionHeader(line: string): SectionKind | null {
  const t = line.replace(/\s+/g, '');
  if (!t) return null;
  if (/请求报文|请求参数|请求接口|reqData|req_data|请求业务/i.test(t)) return 'request';
  if (/响应报文|返回参数|响应参数|respData|resp_data|返回业务|响应\(/i.test(t))
    return 'response';
  if (/调用地址|接口地址|请求示例|响应示例|返回示例|注意事项|错误码|返回码/i.test(t))
    return 'other';
  return null;
}

function mapParamCells(
  headers: string[],
  cells: string[]
): RagTextParsedParam | null {
  const h = headers.map((x) => x.replace(/\s+/g, ''));
  const find = (...keys: string[]) => {
    const idx = h.findIndex((x) => keys.some((k) => x.includes(k)));
    return idx >= 0 ? cells[idx] || '' : '';
  };

  let name = find('字段名', '字段名称', '参数名', '参数名称');
  let desc = find('中文名称', '内容', '说明', '备注', '描述');
  let requiredRaw = find('是否必填', '是否必输', '必填', '必输');
  let type = find('类型', '最大长度');

  // 无表头：常见 5 列 字段|中文|必填|类型|说明
  if (!name && cells.length >= 2 && /^[A-Za-z_][\w.]*$/.test(cells[0])) {
    name = cells[0];
    desc = cells[1] || '';
    if (cells.length >= 3) requiredRaw = cells[2];
    if (cells.length >= 4 && /string|long|int|number|object|array|bool/i.test(cells[3])) {
      type = cells[3];
    } else if (cells.length >= 4 && /string|long|int/i.test(cells[2])) {
      type = cells[2];
      requiredRaw = '';
    }
    if (cells.length >= 5) {
      const last = cells.slice(4).join(' ').trim();
      if (last) desc = desc ? `${desc}；${last}` : last;
    }
  }

  name = name.trim();
  if (!name || !/^[A-Za-z_][\w.]*$/.test(name)) return null;
  if (/^(字段名|字段名称|参数名)$/i.test(name)) return null;

  return {
    name,
    type: type.trim() || 'String',
    required: isRequiredCell(requiredRaw),
    description: desc.trim(),
    group: 'basic',
  };
}

function mapFieldCells(
  headers: string[],
  cells: string[]
): RagTextParsedField | null {
  const p = mapParamCells(headers, cells);
  if (!p) return null;
  return {
    name: p.name,
    type: p.type,
    description: p.description,
  };
}

function extractJsonBlocks(content: string): Record<string, unknown>[] {
  const text = normalizeNewlines(content);
  const blocks: Record<string, unknown>[] = [];
  const re = /\{[\s\S]*?\}/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(text)) !== null) {
    const raw = m[0];
    if (raw.length < 20 || raw.length > 20000) continue;
    try {
      const parsed = JSON.parse(raw) as unknown;
      if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
        blocks.push(parsed as Record<string, unknown>);
      }
    } catch {
      // 宽松：替换中文引号失败则跳过
    }
  }
  return blocks;
}

function pickResponseExample(
  blocks: Record<string, unknown>[]
): Record<string, unknown> {
  const withResp = blocks.find(
    (b) =>
      'respData' in b ||
      'resp_data' in b ||
      'retCode' in b ||
      'code' in b
  );
  return withResp || blocks[blocks.length - 1] || {};
}

export function pathToApiId(path: string, categoryPrefix = 'full'): string {
  const cleaned = path
    .replace(/^\/+/, '')
    .replace(/^api\/v\d+\//i, '')
    .replace(/[^a-zA-Z0-9_/]+/g, '_')
    .replace(/\/+/g, '_')
    .replace(/_+/g, '_')
    .replace(/^_|_$/g, '')
    .toLowerCase();
  const base = cleaned || 'unknown';
  const id = `${categoryPrefix}_${base}`.slice(0, 120);
  return id;
}

export function looksLikeApiEndpointDoc(title: string, content: string): boolean {
  const t = String(title || '').trim();
  if (!t) return false;
  if (NON_API_TITLE.test(t)) return false;
  // 仅拦截「整篇是下载/概述类」标题；勿用「下载」子串（会误杀「下载中心任务请求」「文件下载」等接口）
  if (
    /^(SDK|接入指南|接入流程|Demo|公共参数|返回码|错误码汇总|概述|简介|说明|资料下载|安装包下载)$/i.test(
      t
    )
  ) {
    return false;
  }
  const text = normalizeNewlines(content);
  const path = extractPathFromUrls(text);
  if (!path.startsWith('/api/')) return false;
  const hasParamHint =
    /请求报文|请求参数|请求接口|请求URL|响应报文|返回参数|字段名|字段名称/.test(text) ||
    /\|/.test(text);
  return hasParamHint;
}

/**
 * 从 RAG url 正文解析结构化 API；失败返回 null。
 */
export function parseRagUrlTextToApi(input: {
  title: string;
  content: string;
  categoryPrefix?: string;
}): RagTextParsedApi | null {
  const title = String(input.title || '').trim();
  const content = normalizeNewlines(input.content);
  if (!looksLikeApiEndpointDoc(title, content)) return null;

  const path = extractPathFromUrls(content);
  if (!path) return null;

  const lines = content.split('\n').map((l) => l.trimEnd());
  let section: SectionKind = 'other';
  let headers: string[] = [];
  const request_params: RagTextParsedParam[] = [];
  const response_fields: RagTextParsedField[] = [];
  const seenReq = new Set<string>();
  const seenResp = new Set<string>();

  for (const line of lines) {
    const trimmed = line.trim();
    if (!trimmed) continue;

    const sectionHit = classifySectionHeader(trimmed);
    if (sectionHit) {
      section = sectionHit;
      headers = [];
      continue;
    }

    const cells = parsePipeRow(trimmed);
    if (!cells) continue;

    if (looksLikeHeader(cells)) {
      headers = cells;
      continue;
    }

    if (section === 'request') {
      const p = mapParamCells(headers, cells);
      if (p && !seenReq.has(p.name)) {
        seenReq.add(p.name);
        request_params.push(p);
      }
    } else if (section === 'response') {
      const f = mapFieldCells(headers, cells);
      if (f && !seenResp.has(f.name)) {
        seenResp.add(f.name);
        response_fields.push(f);
      }
    }
  }

  // 无明确分区时：尝试把所有字段表当请求
  if (request_params.length === 0 && response_fields.length === 0) {
    headers = [];
    section = 'request';
    for (const line of lines) {
      const cells = parsePipeRow(line.trim());
      if (!cells) continue;
      if (looksLikeHeader(cells)) {
        headers = cells;
        continue;
      }
      const p = mapParamCells(headers, cells);
      if (p && !seenReq.has(p.name)) {
        seenReq.add(p.name);
        request_params.push(p);
      }
    }
  }

  if (request_params.length === 0 && response_fields.length === 0) {
    return null;
  }

  const descLine =
    content
      .split('\n')
      .map((l) => l.trim())
      .find(
        (l) =>
          l.includes('：') &&
          !l.startsWith('来源') &&
          !/https?:\/\//.test(l) &&
          l.length < 200
      ) || '';
  const description =
    descLine.replace(/^[^：:]+[：:]/, '').trim() ||
    `${title}（由 RAG 文档自动结构化）`;

  const prefix = input.categoryPrefix || 'full';
  return {
    api_id: pathToApiId(path, prefix),
    name: title.slice(0, 120),
    description: description.slice(0, 500),
    method: detectMethod(content),
    path,
    request_params,
    response_fields,
    response_example: pickResponseExample(extractJsonBlocks(content)),
    error_codes: [],
    notes: ['由 RAG URL 知识条目自动导入，请人工复核字段与必填性'],
    doc_url: extractSourceUrl(content),
    test_url: extractEnvUrl(content, 'test'),
    prod_url: extractEnvUrl(content, 'prod'),
  };
}
