/**
 * API 环境地址配置
 * 包含测试环境和生产环境的完整请求地址
 */

export interface ApiEndpoint {
  test: string;
  production: string;
}

// API URL映射
export const API_ENDPOINTS: Record<string, ApiEndpoint> = {
  // 聚合收银台
  'counter_order_create': {
    test: 'https://test.wsmsd.cn/sit/api/v3/ccss/counter/order/special_create',
    production: 'https://s2.lakala.com/api/v3/ccss/counter/order/special_create',
  },
  'counter_order_create_encry': {
    test: 'https://test.wsmsd.cn/sit/api/v3/ccss/counter/order/special_create_encry',
    production: 'https://s2.lakala.com/api/v3/ccss/counter/order/special_create_encry',
  },
  'counter_order_query': {
    test: 'https://test.wsmsd.cn/sit/api/v3/ccss/counter/order/query',
    production: 'https://s2.lakala.com/api/v3/ccss/counter/order/query',
  },
  'counter_order_notify': {
    test: 'https://test.wsmsd.cn/sit/api/v3/ccss/counter/order/notify',
    production: 'https://s2.lakala.com/api/v3/ccss/counter/order/notify',
  },
  'counter_order_close': {
    test: 'https://test.wsmsd.cn/sit/api/v3/ccss/counter/order/close',
    production: 'https://s2.lakala.com/api/v3/ccss/counter/order/close',
  },
  // 退货相关
  'refund_create': {
    test: 'https://test.wsmsd.cn/sit/api/v3/rfd/refund_front/refund',
    production: 'https://s2.lakala.com/api/v3/rfd/refund_front/refund',
  },
  'refund_query': {
    test: 'https://test.wsmsd.cn/sit/api/v3/rfd/refund_front/refund_query',
    production: 'https://s2.lakala.com/api/v3/rfd/refund_front/refund_query',
  },
  'refund_balance_query': {
    test: 'https://test.wsmsd.cn/sit/api/v2/mrssQuery/queryRefundAvailableBalance',
    production: 'https://s2.lakala.com/api/v2/mrssQuery/queryRefundAvailableBalance',
  },
  'refund_fee_calculate': {
    test: 'https://test.wsmsd.cn/sit/api/v3/rfd/refund_front/refund_fee',
    production: 'https://s2.lakala.com/api/v3/rfd/refund_front/refund_fee',
  },
  'refund_merge': {
    test: 'https://test.wsmsd.cn/sit/api/v3/rfd/refund_front/merge_refund',
    production: 'https://s2.lakala.com/api/v3/rfd/refund_front/merge_refund',
  },
  // 聚合扫码接口
  'scanpay_preorder': {
    test: 'https://test.wsmsd.cn/sit/api/v3/labs/trans/preorder',
    production: 'https://s2.lakala.com/api/v3/labs/trans/preorder',
  },
  'scanpay_preorder_encry': {
    test: 'https://test.wsmsd.cn/sit/api/v3/labs/trans/preorder_encry',
    production: 'https://s2.lakala.com/api/v3/labs/trans/preorder_encry',
  },
  'scanpay_micropay': {
    test: 'https://test.wsmsd.cn/sit/api/v3/labs/trans/micropay',
    production: 'https://s2.lakala.com/api/v3/labs/trans/micropay',
  },
  'scanpay_tradequery': {
    test: 'https://test.wsmsd.cn/sit/api/v3/labs/query/tradequery',
    production: 'https://s2.lakala.com/api/v3/labs/query/tradequery',
  },
  'scanpay_close': {
    test: 'https://test.wsmsd.cn/sit/api/v3/labs/relation/close',
    production: 'https://s2.lakala.com/api/v3/labs/relation/close',
  },
  'scanpay_revoked': {
    test: 'https://test.wsmsd.cn/sit/api/v3/labs/relation/revoked',
    production: 'https://s2.lakala.com/api/v3/labs/relation/revoked',
  },
  'scanpay_refund': {
    test: 'https://test.wsmsd.cn/sit/api/v3/labs/relation/refund',
    production: 'https://s2.lakala.com/api/v3/labs/relation/refund',
  },
  // 订单分账接口
  'ledger_separate': {
    test: 'https://test.wsmsd.cn/sit/api/v3/sacs/separate',
    production: 'https://s2.lakala.com/api/v3/sacs/separate',
  },
  'ledger_cancel': {
    test: 'https://test.wsmsd.cn/sit/api/v3/sacs/cancel',
    production: 'https://s2.lakala.com/api/v3/sacs/cancel',
  },
  'ledger_fallback': {
    test: 'https://test.wsmsd.cn/sit/api/v3/sacs/fallback',
    production: 'https://s2.lakala.com/api/v3/sacs/fallback',
  },
  'ledger_query': {
    test: 'https://test.wsmsd.cn/sit/api/v3/sacs/query',
    production: 'https://s2.lakala.com/api/v3/sacs/query',
  },
  'ledger_query_trans': {
    test: 'https://test.wsmsd.cn/sit/api/v3/sacs/query/trans',
    production: 'https://s2.lakala.com/api/v3/sacs/query/trans',
  },
  'ledger_query_balance': {
    test: 'https://test.wsmsd.cn/sit/api/v3/sacs/query/balance',
    production: 'https://s2.lakala.com/api/v3/sacs/query/balance',
  },
  'ledger_rule_add': {
    test: 'https://test.wsmsd.cn/sit/api/v3/srfs/pointRule/add',
    production: 'https://s2.lakala.com/api/v3/srfs/pointRule/add',
  },
  'ledger_rule_query': {
    test: 'https://test.wsmsd.cn/sit/api/v3/srfs/pointRuleQuery/query',
    production: 'https://s2.lakala.com/api/v3/srfs/pointRuleQuery/query',
  },
  'ledger_rule_separate': {
    test: 'https://test.wsmsd.cn/sit/api/v3/srfs/separate/pointRuleSep',
    production: 'https://s2.lakala.com/api/v3/srfs/separate/pointRuleSep',
  },
  'ledger_pending_query': {
    test: 'https://test.wsmsd.cn/sit/api/v3/sacs/queryTobeSeparate',
    production: 'https://s2.lakala.com/api/v3/sacs/queryTobeSeparate',
  },
};

/**
 * 获取 API 的环境地址
 * @param apiId API标识
 * @returns 环境地址对象，如果不存在返回 null
 */
export function getApiEndpoint(apiId: string): ApiEndpoint | null {
  return API_ENDPOINTS[apiId] || null;
}

/**
 * 获取指定环境的 API 地址
 * @param apiId API标识
 * @param env 环境：test | production
 * @returns 完整请求地址，如果不存在返回 null
 */
export function getApiUrl(apiId: string, env: 'test' | 'production'): string | null {
  const endpoint = API_ENDPOINTS[apiId];
  return endpoint ? endpoint[env] : null;
}
