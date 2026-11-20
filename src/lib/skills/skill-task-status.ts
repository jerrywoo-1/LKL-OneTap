/** 下载中心等任务状态归类（查询轮询 / 交付判定共用） */

export function classifyTaskStatus(
  status: unknown
): 'progress' | 'done' | 'fail' | 'unknown' {
  const s = String(status ?? '').trim();
  if (!s) return 'unknown';
  const u = s.toUpperCase();
  if (
    /^(SUCCESS|SUCC|DONE|COMPLETE|COMPLETED|OK|FINISH|FINISHED|READY)$/.test(u) ||
    /成功|完成|就绪|已生成/.test(s)
  ) {
    return 'done';
  }
  if (
    /^(FAIL|FAILED|ERROR|CANCEL|CANCELLED|CANCELED)$/.test(u) ||
    /失败|错误|取消/.test(s)
  ) {
    return 'fail';
  }
  if (
    // EXECUTE/EXECUTING 是下载中心实际返回的“执行中”（实测 2026-11，勿删）
    /^(INIT|NEW|WAIT|WAITING|PENDING|RUNNING|PROCESSING|PROCESS|DOING|QUEUE|QUEUED|EXECUTE|EXECUTING|EXEC)$/.test(
      u
    ) ||
    /处理中|进行中|排队|等待|生成中|执行中/.test(s)
  ) {
    return 'progress';
  }
  return 'unknown';
}
