/**
 * 生产环境不向客户端返回内部异常详情；开发环境可返回便于调试。
 */
export function publicErrorMessage(error: unknown, fallback: string): string {
  if (process.env.NODE_ENV === 'development') {
    if (error && typeof error === 'object' && 'message' in error) {
      const m = (error as { message?: unknown }).message;
      if (typeof m === 'string' && m.length > 0) return m;
    }
    if (error instanceof Error && error.message) return error.message;
  }
  return fallback;
}
