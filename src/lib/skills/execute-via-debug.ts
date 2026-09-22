/**
 * Skill 发起请求：与 /api/debug 同等签名链路。
 * 网关环境由凭证组合中的开发参数 `env` 决定（test / prod），真实 fetch，无模拟。
 */
import { spawn } from 'child_process';
import path from 'path';
import type { RowDataPacket } from 'mysql2';
import { staticApiConfigs } from '@/data/static-api-config';
import { validateRequiredApiParams } from '@/lib/api-debug-params';
import { resolveRequestUrlByGatewayEnv } from '@/lib/api-endpoint-resolve';
import { isSm4EncryptedApi } from '@/lib/lakala-encry-api';
import { resolveSkillExecutionCredentials } from '@/lib/credentials/resolve-credentials';
import { resolveCredentialParamValue } from '@/lib/credentials/field-schema';
import { publicErrorMessage } from '@/lib/api-error-response';
import { extractLakalaBizMessage } from '@/lib/lakala-api-response';
import { resolveSignScriptPython } from '@/lib/sign-request-python';
import { getMysqlConnection } from '@/storage/database/mysql-client';
import { ensureSm4EncryptColumn } from '@/storage/repositories/lkl-api-config';
import type { ApiParameter, DebugResponse } from '@/types/api-docs';

type ApiDebugContext = {
  method: string;
  path: string;
  testUrl: string | null;
  prodUrl: string | null;
  notes: string[] | null;
  requestParams: ApiParameter[];
  sm4Encrypt: boolean;
};

interface SignResultData {
  authorization: string;
  request_body: Record<string, unknown>;
  timestamp: string;
  nonce_str: string;
  signature: string;
  body_string?: string;
  body_encrypted?: boolean;
  body_string_for_transit?: string;
}

function parseRequestParamsField(raw: unknown): ApiParameter[] {
  if (!raw) return [];
  if (Array.isArray(raw)) return raw as ApiParameter[];
  if (typeof raw === 'string') {
    try {
      const parsed = JSON.parse(raw) as unknown;
      return Array.isArray(parsed) ? (parsed as ApiParameter[]) : [];
    } catch {
      return [];
    }
  }
  return [];
}

function parseNotesField(raw: unknown): string[] | null {
  if (!raw) return null;
  if (Array.isArray(raw)) return raw.map((x) => String(x));
  if (typeof raw === 'string') {
    try {
      const parsed = JSON.parse(raw) as unknown;
      if (Array.isArray(parsed)) return parsed.map((x) => String(x));
    } catch {
      /* plain text notes unused for endpoint */
    }
  }
  return null;
}

async function resolveApiContext(
  apiId: string,
  apiPath?: string | null
): Promise<ApiDebugContext | null> {
  const tryLoad = async (id: string): Promise<ApiDebugContext | null> => {
    try {
      await ensureSm4EncryptColumn();
      const conn = await getMysqlConnection();
      const [rows] = await conn.execute<RowDataPacket[]>(
        `SELECT method, path, test_url, prod_url, notes, request_params, sm4_encrypt
         FROM lkl_api_config
         WHERE api_id = ? AND is_active = 1
           AND COALESCE(publish_status, 'published') = 'published'
         LIMIT 1`,
        [id]
      );
      conn.release();
      const row = rows[0];
      if (!row) return null;
      return {
        method: String(row.method),
        path: String(row.path),
        testUrl: (row.test_url as string | null) ?? null,
        prodUrl: (row.prod_url as string | null) ?? null,
        notes: parseNotesField(row.notes),
        requestParams: parseRequestParamsField(row.request_params),
        sm4Encrypt:
          row.sm4_encrypt === true ||
          row.sm4_encrypt === 1 ||
          row.sm4_encrypt === '1',
      };
    } catch {
      return null;
    }
  };

  let ctx = await tryLoad(apiId);
  if (ctx) return ctx;

  const pathHint = String(apiPath || '').trim();
  if (pathHint) {
    try {
      await ensureSm4EncryptColumn();
      const conn = await getMysqlConnection();
      const alt = pathHint.startsWith('/') ? pathHint.slice(1) : `/${pathHint}`;
      const [rows] = await conn.execute<RowDataPacket[]>(
        `SELECT api_id, method, path, test_url, prod_url, notes, request_params, sm4_encrypt
         FROM lkl_api_config
         WHERE is_active = 1
           AND COALESCE(publish_status, 'published') = 'published'
           AND (path = ? OR path = ?)
         ORDER BY updated_at DESC
         LIMIT 1`,
        [pathHint, alt]
      );
      conn.release();
      const row = rows[0];
      if (row) {
        return {
          method: String(row.method),
          path: String(row.path),
          testUrl: (row.test_url as string | null) ?? null,
          prodUrl: (row.prod_url as string | null) ?? null,
          notes: parseNotesField(row.notes),
          requestParams: parseRequestParamsField(row.request_params),
          sm4Encrypt:
            row.sm4_encrypt === true ||
            row.sm4_encrypt === 1 ||
            row.sm4_encrypt === '1',
        };
      }
    } catch {
      /* fall through */
    }
  }

  const cfg = staticApiConfigs.find((c) => c.api_id === apiId);
  if (!cfg) return null;
  return {
    method: cfg.method,
    path: cfg.path,
    testUrl: null,
    prodUrl: null,
    notes: Array.isArray(cfg.notes) ? cfg.notes.map(String) : null,
    requestParams: cfg.request_params as ApiParameter[],
    sm4Encrypt: Boolean(cfg.sm4_encrypt),
  };
}

function emptyDebugError(error: string, method = 'POST'): DebugResponse {
  return {
    success: false,
    status: 0,
    statusText: 'Error',
    headers: {},
    data: null,
    duration: 0,
    request: { url: '', method, headers: {}, body: '' },
    error,
  };
}

/**
 * 执行与调试面板等价的真实开放平台调用。
 * 环境由凭证 `env` 决定；自动注入商户号等；不传 vpos_id。
 */
export async function executeViaPlatformDebug(params: {
  apiId: string;
  /** 档案 api_id 对不上时，按 path 回退查找已上架接口 */
  apiPath?: string | null;
  bodyParams?: Record<string, unknown>;
  /** 试跑：体验参数配置 id；缺省用平台默认 */
  configId?: number | null;
  /** 对客：凭证组合 id */
  profileId?: number | null;
  ownerUserId?: string;
}): Promise<DebugResponse> {
  const { apiId } = params;
  const apiDoc = await resolveApiContext(apiId, params.apiPath);
  if (!apiDoc) {
    const pathHint = params.apiPath?.trim();
    let draftHint = '';
    if (pathHint) {
      try {
        const conn = await getMysqlConnection();
        const [rows] = await conn.execute<RowDataPacket[]>(
          `SELECT api_id, publish_status FROM lkl_api_config
           WHERE is_active = 1 AND (path = ? OR api_id = ?)
           LIMIT 1`,
          [pathHint, apiId]
        );
        conn.release();
        const row = rows[0];
        if (row && String(row.publish_status || '') !== 'published') {
          draftHint = `；档案 \`${row.api_id}\` 当前为「${row.publish_status || '未发布'}」，请在 API 管理中上架后再试`;
        }
      } catch {
        /* ignore */
      }
    }
    return emptyDebugError(
      pathHint
        ? `未找到已上架 API：\`${apiId}\`（path \`${pathHint}\`）${draftHint}`
        : `未找到已上架 API：\`${apiId}\`${draftHint}`
    );
  }

  const { credentials, error: credError } = await resolveSkillExecutionCredentials({
    ownerUserId: params.ownerUserId || 'platform',
    profileId: params.profileId ?? null,
    experienceConfigId: params.configId ?? null,
  });
  if (credError || !credentials) {
    return emptyDebugError(credError || '凭证不可用');
  }

  if (
    !credentials.appid ||
    !credentials.serial_no ||
    !credentials.merchant_no ||
    !credentials.private_key
  ) {
    return emptyDebugError('凭证不完整，请检查 AppID、序列号、商户号和私钥');
  }

  const needsSm4 = isSm4EncryptedApi({ sm4Encrypt: apiDoc.sm4Encrypt });
  if (needsSm4 && !credentials.sm4_key?.trim()) {
    return emptyDebugError('该接口需要 SM4 密钥，请在开发参数 / 体验参数中配置');
  }

  const requestParams: Record<string, unknown> = { ...(params.bodyParams || {}) };
  delete requestParams.vpos_id;

  const apiParamNames = Array.isArray(apiDoc.requestParams)
    ? apiDoc.requestParams.map((p) => p.name).filter(Boolean)
    : Object.keys(apiDoc.requestParams || {});
  const leanByTaskId =
    requestParams.taskId != null && String(requestParams.taskId).trim() !== '';
  for (const name of apiParamNames) {
    if (requestParams[name] != null && requestParams[name] !== '') continue;
    if (leanByTaskId && (name === 'merIds' || name === 'orgNos')) continue;
    const val = resolveCredentialParamValue(name, credentials.paramMap);
    if (val !== undefined) requestParams[name] = val;
  }
  for (const name of [
    'merchant_no',
    'term_no',
    'org_no',
    'channel_no',
    'channel_id',
    'merIds',
    'orgNos',
    'userId',
  ]) {
    if (requestParams[name] != null && requestParams[name] !== '') continue;
    // 已按 taskId 精查时不要回填 merIds/orgNos，否则易滤空
    if (leanByTaskId && (name === 'merIds' || name === 'orgNos')) {
      continue;
    }
    const val = resolveCredentialParamValue(name, credentials.paramMap);
    if (val !== undefined) requestParams[name] = val;
  }

  // askForTask：档案必填 taskType/账单日；Skill 未组入时兜底，避免空参卡死
  const isAskForTask =
    /askForTask/i.test(params.apiPath || '') || /ask_for_task/i.test(apiId);
  if (isAskForTask) {
    const y = new Date();
    y.setDate(y.getDate() - 1);
    const pad = (n: number) => String(n).padStart(2, '0');
    const yesterday = `${y.getFullYear()}${pad(y.getMonth() + 1)}${pad(y.getDate())}`;
    if (requestParams.taskType == null || requestParams.taskType === '') {
      requestParams.taskType = 'TRAN_DETAIL';
    }
    if (requestParams.startDate == null || requestParams.startDate === '') {
      requestParams.startDate = yesterday;
    }
    if (requestParams.endDate == null || requestParams.endDate === '') {
      requestParams.endDate = requestParams.startDate || yesterday;
    }
    // 申请：merIds|orgNos 二选一（凭证回填可能同时带上）
    const hasMer =
      requestParams.merIds != null && String(requestParams.merIds).trim() !== '';
    const hasOrg =
      requestParams.orgNos != null && String(requestParams.orgNos).trim() !== '';
    if (hasMer && hasOrg) {
      delete requestParams.orgNos;
      delete requestParams.org_nos;
    }
  }

  const paramCheck = validateRequiredApiParams(
    apiDoc.requestParams,
    requestParams
  );
  if (!paramCheck.valid) {
    // 按 taskId 精查时，档案里标必填的 taskType/日期可不传
    const leanSkip = new Set([
      'taskType',
      'task_type',
      'startDate',
      'endDate',
      'dateFrom',
      'dateTo',
      'merIds',
      'orgNos',
    ]);
    const missing0 = leanByTaskId
      ? paramCheck.missing.filter((name) => !leanSkip.has(name))
      : paramCheck.missing;
    // 申请：档案可能把 merIds/orgNos 都标必填，实际二选一即可
    const hasMer =
      requestParams.merIds != null && String(requestParams.merIds).trim() !== '';
    const hasOrg =
      requestParams.orgNos != null && String(requestParams.orgNos).trim() !== '';
    const missing =
      isAskForTask && (hasMer || hasOrg)
        ? missing0.filter((name) => name !== 'merIds' && name !== 'orgNos')
        : missing0;
    if (missing.length) {
      const hints = missing.map((name) => {
        if (name === 'userId' || name === 'user_id') {
          return `${name}（请在凭证「商户信息」或「开发参数」填写 user_id）`;
        }
        if (name === 'merIds') return `${name}（凭证商户号 merchant_no）`;
        if (name === 'orgNos') return `${name}（凭证渠道号 org_no）`;
        return name;
      });
      return emptyDebugError(
        `请填写必填参数：${hints.join('；')}`,
        apiDoc.method
      );
    }
  }

  // 契约 C：优先走开发者网关（签名 + 档案真相源）
  const gatewayBase = String(process.env.DEVELOPER_GATEWAY_BASE_URL || '')
    .trim()
    .replace(/\/$/, '');
  const gatewayToken = String(process.env.DEVELOPER_GATEWAY_TOKEN || '').trim();
  if (gatewayBase && gatewayToken) {
    try {
      const res = await fetch(`${gatewayBase}/api/internal/gateway/invoke`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${gatewayToken}`,
        },
        body: JSON.stringify({
          api_id: apiId,
          api_path: params.apiPath || apiDoc.path,
          env: credentials.env === 'prod' ? 'prod' : 'test',
          body: requestParams,
          credential_ref: {
            appid: credentials.appid,
            serial_no: credentials.serial_no,
            merchant_no: credentials.merchant_no,
            term_no: credentials.term_no || '',
            private_key: credentials.private_key,
            ...(credentials.sm4_key?.trim()
              ? { sm4_key: credentials.sm4_key.trim() }
              : {}),
          },
        }),
      });
      const json = (await res.json()) as {
        ok?: boolean;
        error?: string | null;
        debug?: DebugResponse;
      };
      if (json.debug && typeof json.debug === 'object') {
        return json.debug;
      }
      if (!res.ok) {
        return emptyDebugError(
          json.error || `开发者网关 HTTP ${res.status}`,
          apiDoc.method
        );
      }
      return emptyDebugError(
        json.error || '开发者网关返回异常',
        apiDoc.method
      );
    } catch (err) {
      return emptyDebugError(
        publicErrorMessage(err, '调用开发者网关失败'),
        apiDoc.method
      );
    }
  }

  const urlPick = resolveRequestUrlByGatewayEnv({
    env: credentials.env,
    apiId,
    path: apiDoc.path,
    testUrl: apiDoc.testUrl,
    prodUrl: apiDoc.prodUrl,
    notes: apiDoc.notes,
  });
  if ('error' in urlPick) {
    return emptyDebugError(urlPick.error, apiDoc.method);
  }
  const realApiUrl = urlPick.url;
  const envLabel = urlPick.env === 'prod' ? '生产' : '测试';

  const signCredentials = {
    appid: credentials.appid,
    serial_no: credentials.serial_no,
    merchant_no: credentials.merchant_no,
    term_no: credentials.term_no,
    private_key: credentials.private_key,
    ...(credentials.sm4_key?.trim()
      ? { sm4_key: credentials.sm4_key.trim() }
      : {}),
  };

  const startTime = Date.now();
  const scriptPath = path.join(process.cwd(), 'scripts', 'sign_request.py');

  let signResult: { success: boolean; data?: SignResultData; error?: string };
  try {
    signResult = await new Promise((resolve, reject) => {
      const childProcess = spawn(
        resolveSignScriptPython(),
        [
          scriptPath,
          '--credentials',
          JSON.stringify(signCredentials),
          '--params',
          JSON.stringify(requestParams),
          '--api-path',
          apiDoc.path || '',
          ...(needsSm4 ? ['--encrypt-body'] : []),
        ],
        {
          cwd: process.cwd(),
          env: {
            ...process.env,
            PYTHONPATH: path.join(process.cwd(), 'scripts'),
          },
        }
      );

      let stdout = '';
      let stderr = '';
      childProcess.stdout.on('data', (d) => {
        stdout += d.toString();
      });
      childProcess.stderr.on('data', (d) => {
        stderr += d.toString();
      });
      childProcess.on('close', (code) => {
        if (code !== 0 || !stdout) {
          reject(new Error(stderr || '签名脚本执行失败'));
          return;
        }
        try {
          resolve(JSON.parse(stdout));
        } catch {
          reject(new Error('签名脚本返回无效 JSON'));
        }
      });
      childProcess.on('error', (err) => reject(err));
    });
  } catch (error) {
    return {
      ...emptyDebugError(publicErrorMessage(error, '签名生成失败'), apiDoc.method),
      duration: Date.now() - startTime,
    };
  }

  if (!signResult.success || !signResult.data) {
    return {
      ...emptyDebugError(signResult.error || '签名生成失败', apiDoc.method),
      duration: Date.now() - startTime,
    };
  }

  const {
    authorization,
    request_body,
    timestamp,
    nonce_str,
    signature,
    body_string_for_transit,
    body_string,
    body_encrypted,
  } = signResult.data;

  const transitBody =
    body_string_for_transit ??
    body_string ??
    JSON.stringify(request_body, null, 0).replace(/\s/g, '');
  const displayBody = body_encrypted
    ? transitBody
    : JSON.stringify(request_body, null, 2);

  try {
    const response = await fetch(realApiUrl, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: authorization,
      },
      body: transitBody,
    });
    const responseText = await response.text();
    let responseData: unknown;
    try {
      responseData = JSON.parse(responseText);
    } catch {
      responseData = { raw: responseText };
    }

    const debugResponse: DebugResponse = {
      success: response.ok,
      status: response.status,
      statusText: response.statusText,
      headers: Object.fromEntries(response.headers.entries()),
      data: responseData,
      duration: Date.now() - startTime,
      request: {
        url: realApiUrl,
        method: apiDoc.method,
        headers: {
          'Content-Type': 'application/json',
          Authorization: '***',
        },
        body:
          displayBody.length > 2000
            ? `${displayBody.slice(0, 2000)}…`
            : displayBody,
      },
      signature: {
        timestamp,
        nonce_str,
        signature: signature ? `***${signature.slice(-8)}` : '',
        authorization: '***',
      },
    };

    if (!response.ok) {
      const biz = extractLakalaBizMessage(responseData);
      if (biz) {
        debugResponse.error = `[${envLabel}] ${biz}`;
      } else {
        const raw =
          typeof responseData === 'string'
            ? responseData
            : responseText || JSON.stringify(responseData ?? '');
        const snippet = String(raw || '').trim().slice(0, 400);
        debugResponse.error = snippet
          ? `[${envLabel}] HTTP ${response.status}: ${snippet}`
          : `[${envLabel}] HTTP ${response.status}`;
      }
    }
    return debugResponse;
  } catch (fetchError) {
    return {
      success: false,
      status: 0,
      statusText: 'Network Error',
      headers: {},
      data: null,
      duration: Date.now() - startTime,
      request: {
        url: realApiUrl,
        method: apiDoc.method,
        headers: {},
        body:
          displayBody.length > 2000
            ? `${displayBody.slice(0, 2000)}…`
            : displayBody,
      },
      error: publicErrorMessage(
        fetchError,
        `调用拉卡拉${envLabel}环境失败`
      ),
    };
  }
}

function asRecord(v: unknown): Record<string, unknown> | null {
  return v != null && typeof v === 'object' && !Array.isArray(v)
    ? (v as Record<string, unknown>)
    : null;
}

/** 下载中心等接口字段别名 → Skill capture 约定名 */
const BIZ_FIELD_ALIASES: Record<string, string> = {
  file_path: 'filePath',
  filepath: 'filePath',
  file_name: 'fileName',
  filename: 'fileName',
  file_url: 'fileUrl',
  download_url: 'downloadUrl',
  task_id: 'taskId',
  task_status: 'status',
  taskStatus: 'status',
  state: 'status',
  statusDesc: 'message',
  status_desc: 'message',
  statusMessage: 'message',
  errMsg: 'message',
  errorMsg: 'message',
};

/** 下载中心 taskId 多为 10+ 位数字串 */
export function looksLikeNbillTaskId(v: unknown): string {
  if (v === undefined || v === null) return '';
  const s = String(v).trim();
  return /^\d{10,}$/.test(s) ? s : '';
}

function normalizeBizRow(
  row: Record<string, unknown>
): Record<string, unknown> {
  const out: Record<string, unknown> = { ...row };
  for (const [from, to] of Object.entries(BIZ_FIELD_ALIASES)) {
    if (out[to] === undefined && out[from] !== undefined) {
      out[to] = out[from];
    }
  }
  // data 有时是嵌套任务对象
  const nested = asRecord(out.data);
  if (nested) {
    for (const [k, v] of Object.entries(normalizeBizRow(nested))) {
      if (out[k] === undefined) out[k] = v;
    }
  } else if (!looksLikeNbillTaskId(out.taskId)) {
    // askForTask 常见：resp_data = { data: "<taskId>" }，无 taskId 字段
    const fromData = looksLikeNbillTaskId(out.data);
    if (fromData) out.taskId = fromData;
  }
  if (!looksLikeNbillTaskId(out.taskId)) {
    const fromId = looksLikeNbillTaskId(out.id);
    if (fromId) out.taskId = fromId;
  }
  return out;
}

/**
 * 归一业务体：标量 taskId、任务数组、分页 { list } 都展平到「可 capture 的顶层字段」。
 * preferTaskId 存在时优先匹配对应行。
 */
export function flattenBizRespData(
  rawResp: unknown,
  preferTaskId?: string | null
): Record<string, unknown> | undefined {
  if (rawResp == null) return undefined;

  if (typeof rawResp === 'number') {
    const id = String(rawResp);
    // 网关业务成功码等短数字不是 taskId
    if (!looksLikeNbillTaskId(id)) return { data: id };
    return { taskId: id, data: id };
  }

  if (typeof rawResp === 'string') {
    const trimmed = rawResp.trim();
    if (
      (trimmed.startsWith('{') && trimmed.endsWith('}')) ||
      (trimmed.startsWith('[') && trimmed.endsWith(']'))
    ) {
      try {
        return flattenBizRespData(JSON.parse(trimmed), preferTaskId);
      } catch {
        // 非 JSON 则按任务 Id 标量处理
      }
    }
    // 仅接受像下载中心 taskId 的数字串；网关码 000000 等勿当成 taskId
    if (looksLikeNbillTaskId(trimmed)) {
      return { taskId: trimmed, data: trimmed };
    }
    return { data: trimmed };
  }

  const prefer = preferTaskId?.trim() || '';

  const pickRow = (
    rows: Record<string, unknown>[]
  ): Record<string, unknown> | undefined => {
    if (!rows.length) return undefined;
    if (prefer) {
      const hit = rows.find((r) => {
        const id = r.taskId ?? r.task_id ?? r.data;
        return id != null && String(id) === prefer;
      });
      if (hit) return normalizeBizRow(hit);
      return undefined;
    }
    return normalizeBizRow(rows[0]!);
  };

  if (Array.isArray(rawResp)) {
    const rows = rawResp
      .map(asRecord)
      .filter((x): x is Record<string, unknown> => Boolean(x));
    const row = pickRow(rows);
    if (!row) {
      return {
        list: rawResp,
        message: '未查到任务记录（返回列表为空）',
      };
    }
    return { ...row, list: rawResp };
  }

  const obj = asRecord(rawResp);
  if (!obj) return undefined;

  // 网关壳再包一层：{ retCode, respData: { list } } → 继续展平内层
  const innerBiz = obj.resp_data ?? obj.respData ?? obj.rsp_data ?? obj.rspData;
  if (
    innerBiz != null &&
    (obj.retCode != null ||
      obj.code != null ||
      obj.retMsg != null ||
      obj.msg != null) &&
    obj.list == null &&
    obj.records == null &&
    obj.rows == null &&
    obj.items == null &&
    obj.taskList == null &&
    obj.dataList == null
  ) {
    return flattenBizRespData(innerBiz, preferTaskId);
  }

  const nestedList =
    obj.list ?? obj.records ?? obj.rows ?? obj.items ?? obj.taskList ?? obj.dataList;
  if (Array.isArray(nestedList)) {
    if (nestedList.length === 0) {
      return {
        ...normalizeBizRow(obj),
        list: nestedList,
        message: '未查到任务记录（返回列表为空）',
      };
    }
    const rows = nestedList
      .map(asRecord)
      .filter((x): x is Record<string, unknown> => Boolean(x));
    const row = pickRow(rows);
    if (row) {
      // 行字段顶层展开，便于 capture；分页元数据保留
      return { ...normalizeBizRow(obj), ...row };
    }
    return {
      ...normalizeBizRow(obj),
      list: nestedList,
      message: prefer
        ? `列表中未找到任务 Id ${prefer}`
        : '未解析到任务明细',
    };
  }

  return normalizeBizRow(obj);
}

export function extractBizPayload(
  data: unknown,
  opts?: { preferTaskId?: string | null }
): {
  code?: string;
  msg?: string;
  /** 对象业务体；若网关返回标量（如下载中心 taskId 字符串）则归一到 { taskId, data } */
  resp_data?: Record<string, unknown>;
} {
  if (!data || typeof data !== 'object') return {};
  const o = data as Record<string, unknown>;
  const code =
    typeof o.code === 'string'
      ? o.code
      : typeof o.retCode === 'string'
        ? o.retCode
        : undefined;
  const msg =
    typeof o.msg === 'string'
      ? o.msg
      : typeof o.retMsg === 'string'
        ? o.retMsg
        : typeof o.message === 'string'
          ? o.message
          : undefined;

  const rawResp =
    o.resp_data ?? o.respData ?? o.rsp_data ?? o.rspData ?? o.data ?? o.result;
  // 若顶层已是任务行（无包装），直接展平
  const resp_data =
    flattenBizRespData(rawResp, opts?.preferTaskId) ??
    (o.filePath != null || o.status != null || o.taskId != null
      ? flattenBizRespData(o, opts?.preferTaskId)
      : undefined);
  return { code, msg, ...(resp_data ? { resp_data } : {}) };
}
