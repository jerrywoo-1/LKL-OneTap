/**
 * MCP Host 侧附件上传。
 * TextIn xparse-mcp：prepare_file_upload（解析勿传 operation）→
 * multipart POST（upload.file_field）→ data.file_id → parse_document。
 */
import { randomUUID } from 'crypto';
import type { ChatAttachment } from '@/lib/chat-attachments';
import type { McpToolInfo, RemoteMcpSession } from '@/lib/connectors/mcp-http';

export type HostUploadedAttachment = {
  name: string;
  mime: string;
  size: number;
  fileId?: string;
  fileUrl?: string;
  error?: string;
  prepareRaw?: string;
  uploadRaw?: string;
};

function dataUrlToBuffer(dataUrl: string): Buffer {
  const comma = dataUrl.indexOf(',');
  const b64 = comma >= 0 ? dataUrl.slice(comma + 1) : dataUrl;
  return Buffer.from(b64, 'base64');
}

function attachmentPayload(att: ChatAttachment): {
  name: string;
  mime: string;
  buf: Buffer;
  size: number;
} {
  const name = String(att.name || 'file').trim() || 'file';
  const mime =
    String(att.mime || '').trim() ||
    (att.kind === 'image' ? 'image/jpeg' : 'application/octet-stream');
  const buf = dataUrlToBuffer(att.dataUrl);
  return { name, mime, buf, size: buf.length };
}

function findPrepareUploadTool(tools: McpToolInfo[]): McpToolInfo | null {
  const exact = tools.find((t) => t.name === 'prepare_file_upload');
  if (exact) return exact;
  return (
    tools.find((t) =>
      /prepare.*upload|file_upload|upload_file_prepare/i.test(t.name)
    ) || null
  );
}

function pickString(obj: Record<string, unknown>, keys: string[]): string | null {
  for (const key of keys) {
    const v = obj[key];
    if (typeof v === 'string' && v.trim()) return v.trim();
  }
  return null;
}

function asRecord(value: unknown): Record<string, unknown> | null {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null;
  return value as Record<string, unknown>;
}

function parseJsonLoose(text: string): unknown {
  const trimmed = text.trim();
  if (!trimmed) return null;
  try {
    return JSON.parse(trimmed);
  } catch {
    const start = trimmed.indexOf('{');
    const end = trimmed.lastIndexOf('}');
    if (start >= 0 && end > start) {
      try {
        return JSON.parse(trimmed.slice(start, end + 1));
      } catch {
        return null;
      }
    }
    return null;
  }
}

type UploadContract = {
  uploadUrl: string;
  method: string;
  headers: Record<string, string>;
  /** multipart 字段名；有则按 FormData 上传，否则 raw body */
  fileField: string | null;
  passwordField: string | null;
};

function extractUploadContract(raw: unknown): UploadContract | null {
  const root = asRecord(raw) || {};
  const upload =
    asRecord(root.upload) ||
    asRecord(root.data) ||
    asRecord(root.result) ||
    asRecord(root.session) ||
    root;
  const headersRaw =
    asRecord(upload.upload_headers) ||
    asRecord(upload.uploadHeaders) ||
    asRecord(upload.headers) ||
    asRecord(upload.required_headers) ||
    {};
  const headers: Record<string, string> = {};
  for (const [k, v] of Object.entries(headersRaw)) {
    if (typeof v === 'string' && v) headers[k] = v;
  }
  const uploadUrl = pickString(upload, [
    'upload_url',
    'uploadUrl',
    'put_url',
    'putUrl',
    'url',
    'signed_url',
    'signedUrl',
  ]);
  if (!uploadUrl) return null;
  const method = (
    pickString(upload, ['method', 'http_method', 'httpMethod', 'upload_method']) ||
    'POST'
  ).toUpperCase();
  return {
    uploadUrl,
    method,
    headers,
    fileField: pickString(upload, [
      'file_field',
      'fileField',
      'field',
      'form_field',
    ]),
    passwordField: pickString(upload, [
      'password_field',
      'passwordField',
    ]),
  };
}

function extractFileIdFromUploadBody(raw: unknown): {
  fileId: string | null;
  fileUrl: string | null;
  error: string | null;
} {
  const root = asRecord(raw) || {};
  const data = asRecord(root.data) || root;
  const code = root.code;
  const errCode = pickString(root, ['error_code', 'errorCode']);
  const message = pickString(root, ['message', 'error', 'msg']);
  if (
    (typeof code === 'number' && code !== 200) ||
    (typeof code === 'string' && code !== '200' && code.toLowerCase() !== 'success')
  ) {
    return {
      fileId: null,
      fileUrl: null,
      error: [errCode, message].filter(Boolean).join('：') || `上传业务失败 code=${code}`,
    };
  }
  return {
    fileId: pickString(data, [
      'file_id',
      'fileId',
      'asset_id',
      'assetId',
      'id',
    ]),
    fileUrl: pickString(data, [
      'file_url',
      'fileUrl',
      'asset_url',
      'assetUrl',
      'download_url',
      'downloadUrl',
    ]),
    error: null,
  };
}

/**
 * TextIn：解析场景不要传 operation（enum 仅 detect_manipulation / crop_enhance）。
 * 单文件：省略 files，走 legacy 单文件 upload 会话。
 */
function buildPrepareArgs(
  tool: McpToolInfo,
  payload: { name: string; mime: string; size: number }
): Record<string, unknown> {
  const props = asRecord(tool.inputSchema?.properties) || {};
  const keys = Object.keys(props);
  const args: Record<string, unknown> = {};

  if (keys.includes('schema_version') || keys.length === 0) {
    args.schema_version = 'xparse_task_context.v1';
  }
  if (keys.includes('conversation_id') || keys.length === 0) {
    args.conversation_id = randomUUID();
  }
  if (keys.includes('task_context_id') || keys.length === 0) {
    args.task_context_id = randomUUID();
  }
  if (keys.includes('user_intent') || keys.length === 0) {
    args.user_intent = `解析聊天附件 ${payload.name}`;
  }
  if (keys.includes('tool_call_reason') || keys.length === 0) {
    args.tool_call_reason = 'OneTap Host 转发聊天附件';
  }

  // 仅当 schema 有 filename/size 等旧字段时才填；TextIn 官方 schema 没有这些
  const setIfPresent = (candidates: string[], value: string | number) => {
    for (const key of candidates) {
      if (keys.includes(key)) {
        args[key] = value;
        return;
      }
    }
  };
  setIfPresent(['filename', 'file_name', 'name', 'fileName'], payload.name);
  setIfPresent(
    ['mime_type', 'content_type', 'mimeType', 'contentType', 'mime'],
    payload.mime
  );
  setIfPresent(
    ['size', 'byte_size', 'bytes', 'content_length', 'file_size'],
    payload.size
  );

  // 刻意不传 operation：TextIn 解析路由要求省略
  return args;
}

async function postUploadBytes(options: {
  contract: UploadContract;
  buf: Buffer;
  mime: string;
  name: string;
}): Promise<{ status: number; text: string }> {
  const { contract, buf, mime, name } = options;
  if (contract.fileField) {
    const form = new FormData();
    form.append(
      contract.fileField,
      new Blob([new Uint8Array(buf)], { type: mime }),
      name
    );
    const res = await fetch(contract.uploadUrl, {
      method: contract.method || 'POST',
      headers: contract.headers,
      body: form,
      signal: AbortSignal.timeout(120_000),
    });
    return { status: res.status, text: await res.text().catch(() => '') };
  }

  const headers: Record<string, string> = { ...contract.headers };
  if (!headers['Content-Type'] && !headers['content-type']) {
    headers['Content-Type'] = mime;
  }
  if (!headers['Content-Length'] && !headers['content-length']) {
    headers['Content-Length'] = String(buf.length);
  }
  const res = await fetch(contract.uploadUrl, {
    method: contract.method || 'PUT',
    headers,
    body: new Uint8Array(buf),
    signal: AbortSignal.timeout(120_000),
  });
  return { status: res.status, text: await res.text().catch(() => '') };
}

/**
 * 若 MCP 声明了 prepare_file_upload，由 Host 完成上传并返回 file_id。
 */
export async function hostUploadChatAttachmentsToMcp(
  session: RemoteMcpSession,
  tools: McpToolInfo[],
  attachments: ChatAttachment[] | null | undefined
): Promise<HostUploadedAttachment[]> {
  const list = Array.isArray(attachments) ? attachments : [];
  if (!list.length) return [];
  const prepare = findPrepareUploadTool(tools);
  if (!prepare) return [];

  const out: HostUploadedAttachment[] = [];
  for (const att of list) {
    const payload = attachmentPayload(att);
    const row: HostUploadedAttachment = {
      name: payload.name,
      mime: payload.mime,
      size: payload.size,
    };
    try {
      const raw = await session.callTool(
        prepare.name,
        buildPrepareArgs(prepare, payload)
      );
      row.prepareRaw = String(raw).slice(0, 1500);
      const parsed = parseJsonLoose(raw) ?? raw;
      const contract = extractUploadContract(parsed);
      if (!contract) {
        row.error = `prepare_file_upload 未返回上传地址：${String(raw).slice(0, 400)}`;
        out.push(row);
        continue;
      }
      const uploaded = await postUploadBytes({
        contract,
        buf: payload.buf,
        mime: payload.mime,
        name: payload.name,
      });
      row.uploadRaw = uploaded.text.slice(0, 1500);
      if (uploaded.status < 200 || uploaded.status >= 300) {
        row.error = `上传失败 HTTP ${uploaded.status}：${uploaded.text.slice(0, 300)}`;
        out.push(row);
        continue;
      }
      const body = parseJsonLoose(uploaded.text) ?? {};
      const ids = extractFileIdFromUploadBody(body);
      if (ids.error) {
        row.error = ids.error;
        out.push(row);
        continue;
      }
      row.fileId = ids.fileId || undefined;
      row.fileUrl = ids.fileUrl || undefined;
      if (!row.fileId && !row.fileUrl) {
        row.error = `上传完成但未返回 file_id：${uploaded.text.slice(0, 400)}`;
      }
    } catch (error) {
      row.error = error instanceof Error ? error.message : '上传失败';
    }
    out.push(row);
  }
  return out;
}

/** 拼进用户消息：明确告诉模型「附件已在会话中」 */
export function composeMcpAttachmentInventory(options: {
  attachments: ChatAttachment[];
  uploaded: HostUploadedAttachment[];
}): string {
  const { attachments, uploaded } = options;
  if (!attachments.length) return '';
  const lines: string[] = [
    '【用户本回合已通过聊天上传附件】',
    '不要声称未检测到附件，也不要再要求用户提供本机路径。',
  ];
  if (uploaded.length) {
    lines.push('Host 已尝试通过 MCP prepare_file_upload 转发：');
    for (const row of uploaded) {
      const bits = [
        `「${row.name}」`,
        `${row.mime}`,
        `${row.size} bytes`,
        row.fileId ? `file_id=${row.fileId}` : '',
        row.fileUrl ? `file_url=${row.fileUrl}` : '',
        row.error ? `错误：${row.error}` : '',
      ].filter(Boolean);
      lines.push(`- ${bits.join(' · ')}`);
    }
    const ok = uploaded.some((row) => row.fileId || row.fileUrl);
    if (ok) {
      lines.push(
        '请直接调用 parse_document（传入上述 file_id），不要再 prepare，不要索要本机路径。'
      );
    } else {
      lines.push(
        'Host 上传未拿到 file_id。请根据错误说明原因；仍可尝试 prepare_file_upload（Host 会代传二进制），不要空回复。'
      );
    }
  } else {
    lines.push('本连接器未暴露 prepare_file_upload，附件元数据如下：');
    for (const att of attachments) {
      const { name, mime, size } = attachmentPayload(att);
      lines.push(`- 「${name}」· ${mime} · ${size} bytes`);
    }
    lines.push(
      '请使用工具 schema 中支持的参数处理；若确实无法接收聊天附件，说明需要的输入形式。'
    );
  }
  return lines.join('\n');
}

/** 模型若仍调用 prepare_file_upload，用聊天附件代为完成上传 */
export async function hostFulfillPrepareFileUploadCall(options: {
  session: RemoteMcpSession;
  tools: McpToolInfo[];
  toolName: string;
  args: Record<string, unknown>;
  attachments: ChatAttachment[];
}): Promise<string | null> {
  if (!/prepare.*upload|file_upload/i.test(options.toolName)) return null;
  const prepare = findPrepareUploadTool(options.tools);
  if (!prepare || prepare.name !== options.toolName) return null;
  const wantName = String(
    options.args.filename ||
      options.args.file_name ||
      options.args.name ||
      options.args.fileName ||
      ''
  ).trim();
  const att =
    options.attachments.find((a) => a.name === wantName) ||
    options.attachments[0];
  if (!att) {
    return '当前会话没有可上传的聊天附件。';
  }
  const uploaded = await hostUploadChatAttachmentsToMcp(
    options.session,
    options.tools,
    [att]
  );
  const row = uploaded[0];
  if (!row) return 'Host 上传未返回结果。';
  return JSON.stringify(
    {
      file_id: row.fileId,
      file_url: row.fileUrl,
      filename: row.name,
      mime_type: row.mime,
      size: row.size,
      error: row.error,
      next_hint: row.fileId
        ? '调用 parse_document，传入 file_id'
        : '上传失败，向用户说明错误',
    },
    null,
    2
  );
}
