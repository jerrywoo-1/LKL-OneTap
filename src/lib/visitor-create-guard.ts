import type { NextRequest } from 'next/server';
import { checkRateLimit } from '@/lib/rate-limit';

const DEFAULT_HOURLY_LIMIT = 10;
const DEFAULT_DAILY_LIMIT = 30;

const SUSPICIOUS_UA_PATTERNS = [
  /HeadlessChrome/i,
  /Puppeteer/i,
  /Playwright/i,
  /PhantomJS/i,
  /selenium/i,
  /webdriver/i,
];

export type VisitorCreateBlockReason =
  | 'suspicious_ua'
  | 'rate_limit_hourly'
  | 'rate_limit_daily';

function parseLimit(envVal: string | undefined, fallback: number): number {
  const n = parseInt(envVal ?? '', 10);
  return Number.isFinite(n) && n > 0 ? n : fallback;
}

export function getVisitorCreateLimits(): { hourly: number; daily: number } {
  return {
    hourly: parseLimit(process.env.VISITOR_CREATE_LIMIT_HOURLY, DEFAULT_HOURLY_LIMIT),
    daily: parseLimit(process.env.VISITOR_CREATE_LIMIT_DAILY, DEFAULT_DAILY_LIMIT),
  };
}

export function isSuspiciousVisitorUserAgent(userAgent: string | undefined): boolean {
  if (!userAgent?.trim()) return false;
  return SUSPICIOUS_UA_PATTERNS.some((pattern) => pattern.test(userAgent));
}

export function checkVisitorCreateAllowed(request: NextRequest): {
  allowed: boolean;
  reason?: VisitorCreateBlockReason;
  retryAfterSeconds?: number;
} {
  const userAgent = request.headers.get('user-agent') || undefined;
  if (isSuspiciousVisitorUserAgent(userAgent)) {
    return { allowed: false, reason: 'suspicious_ua' };
  }

  const { hourly, daily } = getVisitorCreateLimits();

  const hourlyCheck = checkRateLimit({
    request,
    key: 'visitor:create:hourly',
    limit: hourly,
    windowMs: 60 * 60 * 1000,
  });
  if (!hourlyCheck.allowed) {
    return {
      allowed: false,
      reason: 'rate_limit_hourly',
      retryAfterSeconds: hourlyCheck.retryAfterSeconds,
    };
  }

  const dailyCheck = checkRateLimit({
    request,
    key: 'visitor:create:daily',
    limit: daily,
    windowMs: 24 * 60 * 60 * 1000,
  });
  if (!dailyCheck.allowed) {
    return {
      allowed: false,
      reason: 'rate_limit_daily',
      retryAfterSeconds: dailyCheck.retryAfterSeconds,
    };
  }

  return { allowed: true };
}

export class VisitorCreateBlockedError extends Error {
  readonly reason: VisitorCreateBlockReason;
  readonly retryAfterSeconds?: number;

  constructor(reason: VisitorCreateBlockReason, retryAfterSeconds?: number) {
    super(`访客创建被限制: ${reason}`);
    this.name = 'VisitorCreateBlockedError';
    this.reason = reason;
    this.retryAfterSeconds = retryAfterSeconds;
  }
}

/** 新建访客入库前校验；更新已有访客不调用此函数 */
export function assertVisitorCreateAllowed(request: NextRequest): void {
  const result = checkVisitorCreateAllowed(request);
  if (!result.allowed && result.reason) {
    throw new VisitorCreateBlockedError(result.reason, result.retryAfterSeconds);
  }
}
