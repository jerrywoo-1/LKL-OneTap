/**
 * 本机 stdio MCP。命令和参数由调用方写死，环境变量只注入预置键。
 */
import { spawn } from 'child_process';

export type StdioToolInfo = {
  name: string;
  description: string;
};

type JsonRpc = {
  id?: number;
  result?: { tools?: Array<{ name?: string; description?: string }> };
  error?: { message?: string };
};

function encodeFrame(message: unknown): Buffer {
  const json = JSON.stringify(message);
  const header = `Content-Length: ${Buffer.byteLength(json, 'utf8')}\r\n\r\n`;
  return Buffer.concat([Buffer.from(header, 'utf8'), Buffer.from(json, 'utf8')]);
}

function takeFrames(state: { buf: Buffer }): JsonRpc[] {
  const out: JsonRpc[] = [];
  while (true) {
    const sep = state.buf.indexOf('\r\n\r\n');
    if (sep < 0) break;
    const header = state.buf.slice(0, sep).toString('utf8');
    const match = header.match(/Content-Length:\s*(\d+)/i);
    if (!match) {
      state.buf = state.buf.slice(sep + 4);
      continue;
    }
    const length = Number(match[1]);
    const start = sep + 4;
    if (state.buf.length < start + length) break;
    const body = state.buf.slice(start, start + length).toString('utf8');
    state.buf = state.buf.slice(start + length);
    try {
      out.push(JSON.parse(body) as JsonRpc);
    } catch {
      /* 忽略非 JSON 帧 */
    }
  }
  return out;
}

export async function listStdioMcpTools(options: {
  command: string;
  args: string[];
  env: Record<string, string>;
  timeoutMs?: number;
}): Promise<StdioToolInfo[]> {
  const timeoutMs = options.timeoutMs ?? 20_000;
  const child = spawn(options.command, options.args, {
    env: { ...process.env, ...options.env },
    stdio: ['pipe', 'pipe', 'pipe'],
  });

  const state = { buf: Buffer.alloc(0) };
  let stderr = '';
  let settled = false;
  let listed = false;

  const done = new Promise<StdioToolInfo[]>((resolve, reject) => {
    const timer = setTimeout(() => {
      if (settled) return;
      settled = true;
      child.kill('SIGTERM');
      reject(new Error('本机 MCP 超时'));
    }, timeoutMs);

    const fail = (error: Error) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      child.kill('SIGTERM');
      reject(error);
    };

    const succeed = (tools: StdioToolInfo[]) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      child.kill('SIGTERM');
      resolve(tools);
    };

    child.stdout?.on('data', (chunk: Buffer) => {
      state.buf = Buffer.concat([state.buf, chunk]);
      for (const message of takeFrames(state)) {
        if (message.error?.message && (message.id === 1 || message.id === 2)) {
          fail(new Error(message.error.message));
          return;
        }
        if (message.id === 1 && message.result && !listed) {
          listed = true;
          child.stdin?.write(
            encodeFrame({ jsonrpc: '2.0', method: 'notifications/initialized' })
          );
          child.stdin?.write(
            encodeFrame({ jsonrpc: '2.0', id: 2, method: 'tools/list', params: {} })
          );
        }
        if (message.id === 2 && message.result) {
          const tools = (message.result.tools || [])
            .map((tool) => ({
              name: String(tool.name || '').trim(),
              description: String(tool.description || '').trim(),
            }))
            .filter((tool) => tool.name);
          succeed(tools);
        }
      }
    });

    child.stderr?.on('data', (chunk: Buffer) => {
      stderr = (stderr + chunk.toString('utf8')).slice(-800);
    });

    child.on('error', (error: NodeJS.ErrnoException) => {
      if (error.code === 'ENOENT') {
        fail(new Error('未找到 uvx，无法拉起 MOSS MCP'));
        return;
      }
      fail(error);
    });

    child.on('exit', () => {
      if (settled) return;
      const hint = stderr.replace(/\s+/g, ' ').trim().slice(0, 180);
      fail(new Error(hint || 'MOSS MCP 在返回工具列表前退出'));
    });
  });

  child.stdin?.write(
    encodeFrame({
      jsonrpc: '2.0',
      id: 1,
      method: 'initialize',
      params: {
        protocolVersion: '2024-11-05',
        capabilities: {},
        clientInfo: { name: 'onetap', version: '1.0.0' },
      },
    })
  );

  try {
    return await done;
  } finally {
    if (!child.killed) child.kill('SIGTERM');
  }
}
