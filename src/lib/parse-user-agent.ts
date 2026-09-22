export type ClientDeviceType = 'desktop' | 'mobile' | 'tablet' | 'bot' | 'unknown';

export interface ParsedClientEnv {
  browser: string;
  browserVersion: string | null;
  os: string;
  device: ClientDeviceType;
  isWechat: boolean;
  isBot: boolean;
  summary: string;
}

const DEVICE_LABELS: Record<ClientDeviceType, string> = {
  desktop: '桌面',
  mobile: '手机',
  tablet: '平板',
  bot: '爬虫/脚本',
  unknown: '未知终端',
};

function majorVersion(version: string | null | undefined): string | null {
  if (!version) return null;
  const major = version.split('.')[0];
  return major || null;
}

/** 从 User-Agent 字符串解析客户端环境（纯规则，无第三方依赖） */
export function parseUserAgent(ua: string | null | undefined): ParsedClientEnv {
  const raw = (ua || '').trim();
  if (!raw) {
    return {
      browser: '未知',
      browserVersion: null,
      os: '未知',
      device: 'unknown',
      isWechat: false,
      isBot: false,
      summary: '未知环境',
    };
  }

  const isBot =
    /bot|crawler|spider|slurp|headless|curl\/|wget\/|python-requests|go-http|java\/|scrapy|postman/i.test(
      raw
    );
  const isWechat = /micromessenger/i.test(raw);

  let device: ClientDeviceType = 'desktop';
  if (isBot) {
    device = 'bot';
  } else if (/ipad|tablet|playbook|silk|(android(?!.*mobile))/i.test(raw)) {
    device = 'tablet';
  } else if (/mobile|iphone|ipod|windows phone|android.*mobile/i.test(raw)) {
    device = 'mobile';
  }

  let os = '未知系统';
  if (/windows nt 10|windows nt 11/i.test(raw)) os = 'Windows 10+';
  else if (/windows/i.test(raw)) os = 'Windows';
  else if (/mac os x|macintosh/i.test(raw)) os = 'macOS';
  else if (/iphone|ipad|ipod/i.test(raw)) os = 'iOS';
  else if (/android/i.test(raw)) os = 'Android';
  else if (/linux/i.test(raw)) os = 'Linux';
  else if (/cros/i.test(raw)) os = 'ChromeOS';

  let browser = '未知浏览器';
  let browserVersion: string | null = null;

  if (isWechat) {
    browser = '微信';
    browserVersion = majorVersion(raw.match(/MicroMessenger\/([\d.]+)/i)?.[1]);
  } else if (/edg\//i.test(raw)) {
    browser = 'Edge';
    browserVersion = majorVersion(raw.match(/Edg\/([\d.]+)/i)?.[1]);
  } else if (/opr\/|opera/i.test(raw)) {
    browser = 'Opera';
    browserVersion = majorVersion(raw.match(/(?:OPR|Opera)\/([\d.]+)/i)?.[1]);
  } else if (/firefox\//i.test(raw)) {
    browser = 'Firefox';
    browserVersion = majorVersion(raw.match(/Firefox\/([\d.]+)/i)?.[1]);
  } else if (/chrome\//i.test(raw) && !/chromium/i.test(raw)) {
    browser = 'Chrome';
    browserVersion = majorVersion(raw.match(/Chrome\/([\d.]+)/i)?.[1]);
  } else if (/version\/.*safari/i.test(raw) || (/safari\//i.test(raw) && !/chrome/i.test(raw))) {
    browser = 'Safari';
    browserVersion = majorVersion(raw.match(/Version\/([\d.]+)/i)?.[1]);
  }

  const browserPart = browserVersion ? `${browser} ${browserVersion}` : browser;
  const summary = `${browserPart} · ${os} · ${DEVICE_LABELS[device]}`;

  return {
    browser,
    browserVersion,
    os,
    device,
    isWechat,
    isBot,
    summary,
  };
}

export function formatClientEnvSummary(parsed: ParsedClientEnv): string {
  return parsed.summary;
}

/** 列表/导出：优先用库内解析字段，否则现场解析 user_agent */
export function resolveClientEnvFromLog(row: {
  user_agent?: string | null;
  client_browser?: string | null;
  client_os?: string | null;
  client_device?: string | null;
  is_wechat?: number | boolean | null;
}): ParsedClientEnv {
  if (row.client_browser && row.client_os && row.client_device) {
    const device = (row.client_device as ClientDeviceType) || 'unknown';
    const isWechat = row.is_wechat === 1 || row.is_wechat === true;
    const browser = row.client_browser;
    const os = row.client_os;
    const browserVersion = null;
    const browserPart = browser;
    return {
      browser,
      browserVersion,
      os,
      device,
      isWechat,
      isBot: device === 'bot',
      summary: `${browserPart} · ${os} · ${DEVICE_LABELS[device] || DEVICE_LABELS.unknown}`,
    };
  }
  return parseUserAgent(row.user_agent);
}

export function clientEnvToDbFields(parsed: ParsedClientEnv): {
  client_browser: string;
  client_os: string;
  client_device: string;
  is_wechat: number;
} {
  return {
    client_browser: parsed.browser.slice(0, 80),
    client_os: parsed.os.slice(0, 80),
    client_device: parsed.device,
    is_wechat: parsed.isWechat ? 1 : 0,
  };
}
