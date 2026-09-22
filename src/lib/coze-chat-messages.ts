/** 扣子 Chat v3 additional_messages 构造（含图片多模态 object_string） */

export type CozeEnterMessage = {
  role: 'user';
  content: string;
  content_type: 'text' | 'object_string';
};

const DEFAULT_IMAGE_PROMPT = '请分析我上传的图片，并结合拉卡拉开放平台 API 文档给出建议。';

/** 单条用户消息：纯文本或多模态（文本 + 图片 file_id） */
export function buildCozeUserEnterMessage(
  message: string,
  imageFileIds: string[]
): CozeEnterMessage {
  if (imageFileIds.length === 0) {
    return { role: 'user', content: message, content_type: 'text' };
  }

  const text = message.trim() || DEFAULT_IMAGE_PROMPT;
  const parts: Array<{ type: string; text?: string; file_id?: string }> = [
    { type: 'text', text },
    ...imageFileIds.map((file_id) => ({ type: 'image', file_id })),
  ];

  return {
    role: 'user',
    content: JSON.stringify(parts),
    content_type: 'object_string',
  };
}

/**
 * 无 conversation_id 时用历史 user 文本 + 当前条（可含图）
 * additional_messages 仅支持 role=user
 */
export function buildCozeAdditionalMessages(
  message: string,
  bootstrapHistory: Array<{ role: string; content: string }>,
  imageFileIds: string[] = []
): CozeEnterMessage[] {
  const out: CozeEnterMessage[] = [];
  for (const msg of bootstrapHistory.slice(-10)) {
    if (msg.role === 'user' && msg.content.trim()) {
      out.push({ role: 'user', content: msg.content, content_type: 'text' });
    }
  }

  const current = buildCozeUserEnterMessage(message, imageFileIds);
  const last = out[out.length - 1];
  if (imageFileIds.length === 0) {
    if (!last || last.content !== message) {
      out.push(current);
    }
    return out;
  }

  if (last && last.content_type === 'text' && last.content === (message.trim() || DEFAULT_IMAGE_PROMPT)) {
    out[out.length - 1] = current;
  } else if (!last || last.content !== current.content) {
    out.push(current);
  }
  return out;
}
