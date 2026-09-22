/**
 * 限制签名脚本 spawn 并发，避免未认证访客打满进程表。
 * 超额直接拒绝（不排队），防止等待队列被打爆。
 */

const MAX_CONCURRENT =
  Math.max(1, Number(process.env.DEBUG_SIGN_MAX_CONCURRENT || 4)) || 4;

let active = 0;

export function tryAcquireSignSlot(): boolean {
  if (active >= MAX_CONCURRENT) {
    return false;
  }
  active += 1;
  return true;
}

export function releaseSignSlot(): void {
  if (active > 0) {
    active -= 1;
  }
}

export function getSignSlotStats(): { active: number; max: number } {
  return { active, max: MAX_CONCURRENT };
}
