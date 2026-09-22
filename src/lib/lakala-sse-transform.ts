/**
 * 拉卡拉 realtime 上游每帧 content 为独立增量片段（非累积全文），
 * 需转换为前端可识别的「累积全文 + replace」格式，避免 extractStreamDelta 误判为全文覆盖。
 */
export function transformLakalaRealtimeSseStream(
  upstream: ReadableStream<Uint8Array>
): ReadableStream<Uint8Array> {
  const decoder = new TextDecoder();
  const encoder = new TextEncoder();

  return new ReadableStream({
    async start(controller) {
      const reader = upstream.getReader();
      let buffer = '';
      let accumulated = '';
      let doneSent = false;

      const emitDone = () => {
        if (!doneSent) {
          doneSent = true;
          controller.enqueue(encoder.encode('data: [DONE]\n\n'));
        }
      };

      try {
        while (true) {
          const { done, value } = await reader.read();
          if (done) break;

          buffer += decoder.decode(value, { stream: true });
          const lines = buffer.split('\n');
          buffer = lines.pop() || '';

          for (const line of lines) {
            if (!line.startsWith('data:')) continue;
            const data = line.slice(5).trim();
            if (!data) continue;
            if (data === '[DONE]') {
              emitDone();
              continue;
            }

            try {
              const parsed = JSON.parse(data) as {
                content?: string;
                finishReason?: string;
              };
              if (typeof parsed.content === 'string' && parsed.content) {
                accumulated += parsed.content;
                controller.enqueue(
                  encoder.encode(
                    `data: ${JSON.stringify({ content: accumulated, replace: true })}\n\n`
                  )
                );
              }
              if (parsed.finishReason === 'stop') {
                emitDone();
              }
            } catch {
              // ignore malformed lines
            }
          }
        }

        emitDone();
        controller.close();
      } catch (error) {
        controller.error(error);
      } finally {
        reader.releaseLock();
      }
    },
  });
}
