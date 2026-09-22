/**
 * 拉卡拉AI客服配置
 */

// 生产环境默认配置（凭证应由数据库或环境变量提供，不应硬编码）
export const lakalaAiConfig = {
  production: {
    appid: process.env.LAKALA_AI_APP_ID || '',
    appSecret: process.env.LAKALA_AI_APP_SECRET || '',
    baseUrl: process.env.LAKALA_AI_BASE_URL || 'https://aiagent.lakala.com',
  },
};

// 默认智能体ID（待确认）
export const DEFAULT_ASSIST_ID = 'lakala_dev_support';

// 渠道类型
export const CHANNEL = {
  PC: 'PC',
  APP: 'APP',
  WXAPP: 'WXAPP',
} as const;

// 服务名
export const SERVICE = {
  REALTIME_CHAT: 'openplatform.realtimeChat',
  QUERY_CHAT_RECORD: 'openplatform.queryChatRecord',
  QUERY_SESSION_LIST: 'openplatform.querySessionList',
  CLEAR_CONTEXT: 'openplatform.clearContext',
  CHAT_EVALUATE: 'openplatform.chatEvaluate',
  STOP_STREAM: 'openplatform.stopStream',
} as const;
