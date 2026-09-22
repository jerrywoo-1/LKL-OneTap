/**
 * 无 Node crypto 依赖，可在浏览器与 API 路由共用（请求报文组装 / Authorization 拼接）
 */

/** 与 scripts/sign_request.py 中 generate_timestamp 一致：yyyyMMddHHmmss，本地时区 */
export function generateLakalaReqTime(date = new Date()): string {
  const p = (n: number) => n.toString().padStart(2, '0');
  return (
    '' +
    date.getFullYear() +
    p(date.getMonth() + 1) +
    p(date.getDate()) +
    p(date.getHours()) +
    p(date.getMinutes()) +
    p(date.getSeconds())
  );
}

/** 与 Python camel_to_snake 一致 */
export function camelToSnakeKey(name: string): string {
  const result: string[] = [];
  for (let i = 0; i < name.length; i++) {
    const c = name[i]!;
    if (c >= 'A' && c <= 'Z' && i > 0) {
      result.push('_');
    }
    result.push(c.toLowerCase());
  }
  return result.join('');
}

export function businessParamsToSnakeCase(
  params: Record<string, unknown>
): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(params)) {
    out[camelToSnakeKey(k)] = v;
  }
  return out;
}

export function buildV3RequestBody(
  businessParams: Record<string, unknown>,
  cred: { merchant_no: string; term_no: string },
  reqTime: string
): { version: string; req_time: string; req_data: Record<string, unknown> } {
  // 与 scripts/sign_request.py 一致：保留档案字段名，不强制 camel→snake
  const business = { ...businessParams };
  delete business.req_time;
  delete business.reqTime;
  delete business.version;
  delete business.nonce_str;
  delete business.nonceStr;

  const req_data: Record<string, unknown> = { ...business };
  const looksLikeCounter = [
    'merchant_no',
    'out_order_no',
    'out_trade_no',
    'pay_order_no',
    'out_refund_no',
    'refund_amount',
    'total_amount',
  ].some((k) => k in req_data);
  if (looksLikeCounter || Object.keys(req_data).length === 0) {
    if (
      !('merchant_no' in req_data) &&
      !('merchantNo' in req_data) &&
      !('merIds' in req_data) &&
      !('mer_ids' in req_data)
    ) {
      if (cred.merchant_no) req_data.merchant_no = cred.merchant_no;
    }
    if (
      !('term_no' in req_data) &&
      !('termNo' in req_data) &&
      !('vpos_id' in req_data)
    ) {
      if (cred.term_no) req_data.term_no = cred.term_no;
    }
  }

  return {
    version: '3.0',
    req_time: reqTime,
    req_data,
  };
}

export function v3BodyJsonString(requestBody: unknown): string {
  return JSON.stringify(requestBody);
}

export function buildSignatureString(
  appid: string,
  serialNo: string,
  timestamp: string,
  nonceStr: string,
  bodyString: string
): string {
  return `${appid}\n${serialNo}\n${timestamp}\n${nonceStr}\n${bodyString}\n`;
}

export function buildAuthorizationHeader(
  appid: string,
  serialNo: string,
  timestamp: string,
  nonceStr: string,
  signature: string
): string {
  return `LKLAPI-SHA256withRSA appid="${appid}",serial_no="${serialNo}",timestamp="${timestamp}",nonce_str="${nonceStr}",signature="${signature}"`;
}

/** 浏览器侧生成与网关一致的 32 位十六进制 nonce（等价 token_hex(16)） */
export function generateNonce32Hex(): string {
  if (typeof crypto !== 'undefined' && crypto.getRandomValues) {
    const arr = new Uint8Array(16);
    crypto.getRandomValues(arr);
    return Array.from(arr, (b) => b.toString(16).padStart(2, '0')).join('');
  }
  let s = '';
  for (let i = 0; i < 16; i++) {
    s += Math.floor(Math.random() * 256)
      .toString(16)
      .padStart(2, '0');
  }
  return s;
}

export function buildResponseVerifyString(
  appid: string,
  serial: string,
  timestamp: string,
  nonce: string,
  responseBody: string
): string {
  return buildSignatureString(appid, serial, timestamp, nonce, responseBody);
}

/** 异步通知验签串（开放平台通知规范：timestamp + nonce_str + body，共 3 行） */
export function buildNotifyVerifyString(
  timestamp: string,
  nonceStr: string,
  bodyString: string
): string {
  return `${timestamp}\n${nonceStr}\n${bodyString}\n`;
}

export type ParsedLakalaAuthorization = {
  appid?: string;
  serial_no?: string;
  timestamp?: string;
  nonce_str?: string;
  signature?: string;
};

/** 解析 Authorization: LKLAPI-SHA256withRSA key="value",... */
export function parseLakalaAuthorizationHeader(
  authorization: string
): ParsedLakalaAuthorization | null {
  const trimmed = authorization.trim();
  const schemeMatch = trimmed.match(/^LKLAPI-SHA256withRSA\s+(.+)$/i);
  if (!schemeMatch) {
    return null;
  }
  const params: ParsedLakalaAuthorization = {};
  const part = schemeMatch[1]!;
  const re = /([a-z_]+)=("([^"]*)"|([^,]+))/gi;
  let m: RegExpExecArray | null;
  while ((m = re.exec(part)) !== null) {
    const key = m[1]!.toLowerCase();
    const val = (m[3] ?? m[4] ?? '').trim();
    if (key === 'appid') params.appid = val;
    else if (key === 'serial_no') params.serial_no = val;
    else if (key === 'timestamp') params.timestamp = val;
    else if (key === 'nonce_str') params.nonce_str = val;
    else if (key === 'signature') params.signature = val;
  }
  if (!params.signature && !params.timestamp && !params.nonce_str) {
    return null;
  }
  return params;
}
