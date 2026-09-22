import crypto from 'crypto';

/**
 * 生成UUID（小写带连字符）
 */
export function generateUUID(): string {
  return 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, (c) => {
    const r = (Math.random() * 16) | 0;
    const v = c === 'x' ? r : (r & 0x3) | 0x8;
    return v.toString(16);
  });
}

/**
 * 生成时间戳 yyyyMMddHHmmss（北京时间 UTC+8）
 * 注意：拉卡拉接口要求使用北京时间
 */
export function generateTimestamp(): string {
  const now = new Date();
  // 获取北京时间（UTC+8）
  const beijingTime = new Date(now.getTime() + (now.getTimezoneOffset() * 60000) + (8 * 3600000));
  const year = beijingTime.getFullYear();
  const month = String(beijingTime.getMonth() + 1).padStart(2, '0');
  const day = String(beijingTime.getDate()).padStart(2, '0');
  const hours = String(beijingTime.getHours()).padStart(2, '0');
  const minutes = String(beijingTime.getMinutes()).padStart(2, '0');
  const seconds = String(beijingTime.getSeconds()).padStart(2, '0');
  return `${year}${month}${day}${hours}${minutes}${seconds}`;
}

/**
 * 对JSON对象的key进行排序（递归）
 */
function sortObjectKeys(obj: Record<string, unknown>): Record<string, unknown> {
  const sorted: Record<string, unknown> = {};
  const keys = Object.keys(obj).sort();
  for (const key of keys) {
    const value = obj[key];
    if (value !== null && typeof value === 'object' && !Array.isArray(value)) {
      sorted[key] = sortObjectKeys(value as Record<string, unknown>);
    } else {
      sorted[key] = value;
    }
  }
  return sorted;
}

/**
 * MD5签名
 * 根据成功示例：所有字段都参与签名，null值显示为"null"
 * 
 * @param params 请求参数对象（包含所有字段，包括null值）
 * @param appSecret 应用密钥
 * @param debug 是否输出调试日志
 * @returns 32位大写MD5字符串
 */
export function generateSign(params: Record<string, unknown>, appSecret: string, debug = false): string {
  // 按key升序排序
  const sortedKeys = Object.keys(params).sort();
  
  // 拼接格式：字段名 + 字段值（null值也要参与签名，显示为"null"）
  const signStr = sortedKeys.map(key => {
    const value = params[key];
    if (value === undefined || value === null || value === '') {
      return `${key}null`; // 空值显示为"null"
    }
    if (typeof value === 'object') {
      // JSON对象，转成字符串（内部排序）
      const sortedObj = sortObjectKeys(value as Record<string, unknown>);
      return `${key}${JSON.stringify(sortedObj)}`;
    }
    return `${key}${value}`;
  }).join('') + appSecret;
  
  if (debug) {
    console.log('[Sign Debug] Sorted keys:', sortedKeys);
    console.log('[Sign Debug] Sign string:', signStr);
    console.log('[Sign Debug] Sign string length:', signStr.length);
  }
  
  // MD5加密，返回32位大写
  return crypto.createHash('md5').update(signStr, 'utf8').digest('hex').toUpperCase();
}

/**
 * 构建请求参数
 * 根据成功示例：data是JSON字符串，sid是小写带连字符
 */
export function buildRequest(
  service: string,
  data: Record<string, unknown>,
  appid: string,
  appSecret: string,
  channel: string = 'PC',
  bizid?: string,
  debug: boolean = false
): Record<string, unknown> {
  const timestamp = generateTimestamp();
  const sid = generateUUID(); // 小写带连字符
  
  // data字段先排序，然后序列化为JSON字符串
  const sortedData = sortObjectKeys(data);
  const dataStr = JSON.stringify(sortedData);
  
  // 构建签名参数（包含所有字段，bizid即使是undefined/null也参与签名）
  const signParams: Record<string, unknown> = {
    appid,
    channel,
    sid,
    timestamp,
    service,
    data: dataStr,
    bizid: bizid || null, // 确保bizid参与签名
  };
  
  const sign = generateSign(signParams, appSecret, debug);
  
  // 返回请求参数
  return {
    appid,
    channel,
    sid,
    timestamp,
    service,
    data: dataStr,
    sign,
    ...(bizid && { bizid }),
  };
}
