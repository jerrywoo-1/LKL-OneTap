/** 扣子会话 API：清除上下文（新 Section，模型不再引用旧消息） */

export async function clearCozeConversationContext(
  accessToken: string,
  baseUrl: string,
  conversationId: string
): Promise<void> {
  const host = baseUrl.replace(/\/$/, '');
  const url = `${host}/v1/conversations/${encodeURIComponent(conversationId)}/clear`;

  const response = await fetch(url, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${accessToken}`,
      'Content-Type': 'application/json',
    },
    body: '{}',
  });

  if (!response.ok) {
    let errorMsg = `清除扣子会话上下文失败: ${response.status}`;
    try {
      const data = (await response.json()) as { msg?: string; message?: string };
      errorMsg = data.msg || data.message || errorMsg;
    } catch {
      /* ignore */
    }
    throw new Error(errorMsg);
  }
}
