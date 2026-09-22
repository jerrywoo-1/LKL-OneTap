import {
  buildNotifyVerifyString,
  buildResponseVerifyString,
  parseLakalaAuthorizationHeader,
} from '@/lib/lakala-v3-sign-pure';
import { verifyRsaSha256Base64 } from '@/lib/lakala-v3-sign';
import { LAKALA_APIGW_PUBLIC_KEY_PEM } from '@/lib/lakala-apigw-public-key';

export type LakalaVerifyMode = 'notify' | 'gateway' | 'auto';

export type LakalaResponseVerifyResult = {
  mode: LakalaVerifyMode;
  attempted: boolean;
  valid: boolean;
  hint: string;
  verify_string?: string;
  lklapi?: {
    appid: string;
    serial: string;
    timestamp: string;
    nonce: string;
    signature: string;
  };
  authorization?: {
    timestamp?: string;
    nonce_str?: string;
    signature?: string;
    appid?: string;
    serial_no?: string;
  };
};

function getHeaderCaseInsensitive(
  headers: Record<string, string>,
  name: string
): string {
  const target = name.toLowerCase();
  for (const [k, v] of Object.entries(headers)) {
    if (k.toLowerCase() === target) {
      return v;
    }
  }
  return '';
}

export function extractLklapiResponseHeaders(headers: Record<string, string>) {
  return {
    appid: getHeaderCaseInsensitive(headers, 'Lklapi-Appid'),
    serial: getHeaderCaseInsensitive(headers, 'Lklapi-Serial'),
    timestamp: getHeaderCaseInsensitive(headers, 'Lklapi-Timestamp'),
    nonce: getHeaderCaseInsensitive(headers, 'Lklapi-Nonce'),
    signature: getHeaderCaseInsensitive(headers, 'Lklapi-Signature'),
  };
}

function verifyWithPub(
  verifyString: string,
  signature: string,
  publicKeyPem?: string
): boolean {
  const pub = publicKeyPem?.trim() || LAKALA_APIGW_PUBLIC_KEY_PEM;
  return verifyRsaSha256Base64(verifyString, signature, pub);
}

function resolveLklapiFieldsForGatewayVerify(params: {
  headers: Record<string, string>;
  authorization?: string;
}) {
  const fromHeaders = extractLklapiResponseHeaders(params.headers);
  const hasFromHeaders = Object.values(fromHeaders).some(Boolean);
  if (hasFromHeaders) {
    return fromHeaders;
  }

  const authRaw = params.authorization?.trim();
  if (!authRaw) {
    return fromHeaders;
  }

  const parsed = parseLakalaAuthorizationHeader(authRaw);
  if (!parsed) {
    return fromHeaders;
  }

  return {
    appid: parsed.appid ?? '',
    serial: parsed.serial_no ?? '',
    timestamp: parsed.timestamp ?? '',
    nonce: parsed.nonce_str ?? '',
    signature: parsed.signature ?? '',
  };
}

/** 同步 API 响应验签（五行验签串；支持 Lklapi-* 响应头或 Authorization 解析） */
export function verifyLakalaGatewayResponse(params: {
  responseBody: string;
  headers: Record<string, string>;
  authorization?: string;
  publicKeyPem?: string;
}): LakalaResponseVerifyResult {
  const lklapi = resolveLklapiFieldsForGatewayVerify(params);
  const hasAny =
    lklapi.appid ||
    lklapi.serial ||
    lklapi.timestamp ||
    lklapi.nonce ||
    lklapi.signature;

  if (!hasAny) {
    return {
      mode: 'gateway',
      attempted: false,
      valid: false,
      hint: '请提供 Authorization 请求头（LKLAPI-SHA256withRSA，含 appid、serial_no 等字段）或 Lklapi-* 响应头。',
    };
  }

  const missing: string[] = [];
  if (!lklapi.appid) missing.push('Lklapi-Appid');
  if (!lklapi.serial) missing.push('Lklapi-Serial');
  if (!lklapi.timestamp) missing.push('Lklapi-Timestamp');
  if (!lklapi.nonce) missing.push('Lklapi-Nonce');
  if (!lklapi.signature) missing.push('Lklapi-Signature');
  if (!params.responseBody.trim()) missing.push('响应体原文');

  if (missing.length > 0) {
    return {
      mode: 'gateway',
      attempted: true,
      valid: false,
      hint: `同步响应验签字段不完整，缺少：${missing.join('、')}`,
      lklapi,
    };
  }

  const verifyString = buildResponseVerifyString(
    lklapi.appid,
    lklapi.serial,
    lklapi.timestamp,
    lklapi.nonce,
    params.responseBody
  );
  const valid = verifyWithPub(verifyString, lklapi.signature, params.publicKeyPem);

  return {
    mode: 'gateway',
    attempted: true,
    valid,
    verify_string: verifyString,
    lklapi,
    hint: valid
      ? '同步响应验签通过。'
      : '同步响应验签未通过：请核对原始响应体与 Authorization（或 Lklapi-* 头）是否为原始内容（勿重新格式化 JSON）。',
  };
}

/**
 * 异步通知验签（开放平台通知规范）
 * - 常见：Authorization 仅含 timestamp、nonce_str、signature，验签串 3 行
 * - 部分 V3 通知：Authorization 含 appid/serial_no，验签串 5 行（与请求签名一致）
 */
export function verifyLakalaNotifyRequest(params: {
  body: string;
  authorization?: string;
  headers?: Record<string, string>;
  publicKeyPem?: string;
}): LakalaResponseVerifyResult {
  const authRaw =
    params.authorization?.trim() ||
    getHeaderCaseInsensitive(params.headers ?? {}, 'Authorization');
  const parsed = authRaw ? parseLakalaAuthorizationHeader(authRaw) : null;

  if (!parsed?.signature) {
    return {
      mode: 'notify',
      attempted: false,
      valid: false,
      hint: '请提供 HTTP 请求头 Authorization（LKLAPI-SHA256withRSA ...）。',
    };
  }

  if (!params.body.trim()) {
    return {
      mode: 'notify',
      attempted: true,
      valid: false,
      hint: '请填写通知报文原文（POST Body 原始字符串）。',
      authorization: parsed,
    };
  }

  const ts = parsed.timestamp ?? '';
  const nonce = parsed.nonce_str ?? '';
  const signature = parsed.signature;

  if (!ts || !nonce) {
    return {
      mode: 'notify',
      attempted: true,
      valid: false,
      hint: 'Authorization 中缺少 timestamp 或 nonce_str。',
      authorization: parsed,
    };
  }

  // V3 部分通知带 appid + serial_no，走五行验签
  if (parsed.appid && parsed.serial_no) {
    const verifyString = buildResponseVerifyString(
      parsed.appid,
      parsed.serial_no,
      ts,
      nonce,
      params.body
    );
    const valid = verifyWithPub(verifyString, signature, params.publicKeyPem);
    return {
      mode: 'notify',
      attempted: true,
      valid,
      verify_string: verifyString,
      authorization: parsed,
      lklapi: {
        appid: parsed.appid,
        serial: parsed.serial_no,
        timestamp: ts,
        nonce,
        signature,
      },
      hint: valid
        ? '通知验签通过（五行格式，含 appid/serial_no）。'
        : '通知验签未通过：请核对 Authorization 与 Body 是否为拉卡拉 POST 的原始内容。',
    };
  }

  const verifyString = buildNotifyVerifyString(ts, nonce, params.body);
  const valid = verifyWithPub(verifyString, signature, params.publicKeyPem);

  return {
    mode: 'notify',
    attempted: true,
    valid,
    verify_string: verifyString,
    authorization: parsed,
    hint: valid
      ? '通知验签通过（三行格式：timestamp + nonce_str + body）。'
      : '通知验签未通过：请核对通知 Body 与 Authorization 是否为原始内容（最后一行 body 后须有 \\n）。',
  };
}

/** @deprecated 使用 verifyLakalaGatewayResponse */
export function verifyLakalaHttpResponse(params: {
  responseBody: string;
  headers: Record<string, string>;
  publicKeyPem?: string;
}): LakalaResponseVerifyResult {
  return verifyLakalaGatewayResponse(params);
}

export function verifyLakalaMessage(params: {
  mode?: LakalaVerifyMode;
  body: string;
  authorization?: string;
  headers?: Record<string, string>;
  publicKeyPem?: string;
}): LakalaResponseVerifyResult {
  const mode = params.mode ?? 'auto';

  if (mode === 'notify') {
    return verifyLakalaNotifyRequest({
      body: params.body,
      authorization: params.authorization,
      headers: params.headers,
      publicKeyPem: params.publicKeyPem,
    });
  }

  if (mode === 'gateway') {
    return verifyLakalaGatewayResponse({
      responseBody: params.body,
      headers: params.headers ?? {},
      authorization: params.authorization,
      publicKeyPem: params.publicKeyPem,
    });
  }

  // auto：优先 Lklapi-* 头（网关响应），否则按通知 Authorization 验签
  const gateway = verifyLakalaGatewayResponse({
    responseBody: params.body,
    headers: params.headers ?? {},
    publicKeyPem: params.publicKeyPem,
  });
  if (gateway.attempted) {
    return gateway;
  }

  return verifyLakalaNotifyRequest({
    body: params.body,
    authorization: params.authorization,
    headers: params.headers,
    publicKeyPem: params.publicKeyPem,
  });
}
