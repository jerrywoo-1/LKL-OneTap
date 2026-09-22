/**
 * 业务场景配置数据
 * 按常见业务流程组织API调用顺序，帮助开发者理解完整业务流程
 */

export interface ScenarioStep {
  step_id: string;
  name: string;
  description: string;
  api_id: string; // 关联的API ID
  api_name: string; // API名称（用于显示）
  api_path: string; // API路径
  method: string; // HTTP方法
  is_required: boolean; // 是否必选步骤
  tips?: string[]; // 操作提示
  next_step_condition?: string; // 进入下一步的条件说明
}

export interface BusinessScenario {
  id: string;
  name: string;
  icon: string; // emoji 或 /uploads/scenarios/… 图片路径
  description: string;
  use_case: string; // 适用场景
  steps: ScenarioStep[];
  flow_diagram?: string; // 流程图描述
  prerequisites?: string[]; // 前置条件
  common_issues?: { question: string; answer: string }[];
  // 所属分类
  category: 'business' | 'platform' | 'settlement';
  /** 同分类内排序，越小越靠前 */
  sortOrder?: number;
  /** 仅数据库场景有值；draft 时管理员可见 */
  publishStatus?: 'draft' | 'published';
}

// 场景分类定义
export interface ScenarioCategory {
  id: string;
  name: string;
  type: 'business' | 'platform' | 'settlement';
}

export const scenarioCategories: ScenarioCategory[] = [
  { id: 'business', name: '按支付场景', type: 'business' },
  { id: 'platform', name: '按支付载体', type: 'platform' },
  { id: 'settlement', name: '按结算方式', type: 'settlement' },
];

export const businessScenarios: BusinessScenario[] = [
  {
    id: 'online_mall',
    name: '互联网钱包支付',
    description: '适用于通过微信、支付宝等互联网钱包完成支付的场景',
    icon: '🛒',
    use_case: '电商、生活服务、线上交易等需唤起钱包支付的场景',
    category: 'business',
    prerequisites: [
      '已完成商户入驻',
      '已完成终端入网',
      '已配置回调地址',
      '微信/支付宝开发者账号（如需JSAPI支付）',
    ],
    flow_diagram: `
用户下单 → 商户创建订单 → 调用预下单接口 → 返回支付参数
                                              ↓
                                        前端调起支付
                                              ↓
                                        支付结果通知
                                              ↓
                                        商户更新订单
    `,
    steps: [
      {
        step_id: 'online_1',
        name: '调用预下单接口',
        description: '根据支付方式调用对应的预下单接口',
        api_id: 'scanpay_preorder',
        api_name: '聚合主扫',
        api_path: '/api/v3/labs/trans/preorder',
        method: 'POST',
        is_required: true,
        tips: [
          'trans_type 根据场景选择：41-NATIVE扫码、51-JSAPI公众号、71-小程序、61-APP',
          'account_type 指定支付方式：WECHAT、ALIPAY、UQRCODEPAY等',
          'location_info 风控必传，需获取用户真实IP',
        ],
        next_step_condition: '获取预下单返回的支付参数',
      },
      {
        step_id: 'online_2',
        name: '前端调起支付',
        description: '使用返回参数调起微信/支付宝支付',
        api_id: '',
        api_name: '前端调起',
        api_path: '',
        method: '',
        is_required: true,
        tips: [
          '微信小程序：使用 wx.requestPayment',
          '支付宝小程序：使用 my.tradePay',
          'H5：跳转到返回的支付URL',
          'APP：使用各平台SDK调起',
        ],
        next_step_condition: '用户完成支付',
      },
      {
        step_id: 'online_3',
        name: '接收支付通知',
        description: '支付完成后接收异步通知',
        api_id: '',
        api_name: '支付结果通知',
        api_path: '/api/v3/labs/trans/notify',
        method: 'POST',
        is_required: true,
        tips: [
          '必须验签后处理业务逻辑',
          '返回SUCCESS终止通知',
        ],
      },
      {
        step_id: 'online_4',
        name: '查询交易状态',
        description: '主动查询交易结果',
        api_id: 'scanpay_query',
        api_name: '交易查询',
        api_path: '/api/v3/labs/trans/query',
        method: 'POST',
        is_required: false,
        tips: [
          '建议支付页面前端轮询查询',
          '用于对账和状态同步',
        ],
      },
    ],
    common_issues: [
      {
        question: 'JSAPI支付提示"sub mch id与sub appid不匹配"',
        answer: '需要在微信商户后台关联小程序/公众号APPID，并在拉卡拉商户后台配置。',
      },
      {
        question: 'H5支付如何处理？',
        answer: 'trans_type=41，返回的二维码URL可直接在前端展示或跳转。',
      },
    ],
  },
  {
    id: 'refund_process',
    name: '退款售后处理',
    description: '对已完成的支付订单发起退货，支持全额与部分退货',
    icon: '🔄',
    use_case: '订单取消、售后退款、多退少补等场景',
    category: 'business',
    prerequisites: [
      '已有支付成功的原交易',
      '已获取原商户订单号或拉卡拉交易流水号',
      '退货金额不超过可退余额',
    ],
    flow_diagram: `
用户申请退款 → 查询可退余额 → 调用退货接口 → 返回受理结果
                                        ↓
                                  退货结果通知（如已配置）
                                        ↓
                                  查询退货状态 / 更新订单
    `,
    steps: [
      {
        step_id: 'refund_1',
        name: '查询可退货余额',
        description: '根据原交易信息查询当前订单的可退货金额',
        api_id: 'refund_balance_query',
        api_name: '退货可用余额查询',
        api_path: '/api/v2/mrssQuery/queryRefundAvailableBalance',
        method: 'POST',
        is_required: true,
        tips: [
          'origin_out_order_no 与 origin_trade_no 至少填写一项',
          'available_balance 为当前可退金额，单位分',
          '发起退货前建议先确认可退余额是否充足',
        ],
        next_step_condition: '确认可退余额满足本次退货金额',
      },
      {
        step_id: 'refund_2',
        name: '发起退货',
        description: '调用退货接口提交退款请求',
        api_id: 'refund_create',
        api_name: '退货',
        api_path: '/api/v3/rfd/refund_front/refund',
        method: 'POST',
        is_required: true,
        tips: [
          'out_refund_no 商户退货单号需唯一',
          'refund_amount 不超过可退余额，单位分',
          'origin_out_order_no、origin_trade_no、origin_log_no 至少填一项',
          'notify_url 可选，用于接收异步退货结果通知',
        ],
        next_step_condition: '接口受理成功，获得 refund_no 或处理中状态',
      },
      {
        step_id: 'refund_3',
        name: '查询退货状态',
        description: '查询退货订单的处理进度与最终结果',
        api_id: 'refund_query',
        api_name: '退货查询',
        api_path: '/api/v3/rfd/refund_front/refund_query',
        method: 'POST',
        is_required: false,
        tips: [
          'out_refund_no 与 refund_no 至少填一项',
          'refund_status：00-处理中，01-成功，02-失败',
          '未收到通知时可定时轮询查询',
        ],
      },
    ],
    common_issues: [
      {
        question: '退货提示"可退金额不足"？',
        answer: '请先调用「退货可用余额查询」确认 available_balance；该订单可能已全额退货或申请金额超过可退余额。',
      },
      {
        question: '退货多久到账？',
        answer: '微信/支付宝等互联网钱包一般实时原路退回；银行卡类交易可能需要 1–3 个工作日，以渠道为准。',
      },
      {
        question: '合单订单如何退货？',
        answer: '合单支付请使用「退货管理」下的合单退货接口，按子订单维度提交退货信息。',
      },
    ],
  },
  {
    id: 'ledger_split',
    name: '分账结算',
    description: '将订单金额按规则分账给多个参与方',
    icon: '💰',
    use_case: '平台型商户、代理模式、多商户分账等',
    category: 'settlement',
    prerequisites: [
      '已完成分账商户入网',
      '已配置分账规则',
      '分账商户已绑定结算账户',
    ],
    flow_diagram: `
支付成功 → 等待结算 → 调用分账接口 → 分账到各商户
                                    ↓
                              分账结果通知
                                    ↓
                              各商户结算到账
    `,
    steps: [
      {
        step_id: 'ledger_1',
        name: '创建分账订单',
        description: '下单时标记需要分账',
        api_id: 'counter_order_create',
        api_name: '收银台订单创建',
        api_path: '/api/v3/ccss/counter/order/special_create',
        method: 'POST',
        is_required: true,
        tips: [
          'settle_type 设置分账类型',
          'split_mark=1 标识合单',
          'out_split_info 配置分账信息',
        ],
        next_step_condition: '订单创建成功并支付完成',
      },
      {
        step_id: 'ledger_2',
        name: '执行分账',
        description: '支付成功后执行分账',
        api_id: 'ledger_split',
        api_name: '分账',
        api_path: '/api/v3/ccss/ledger/split',
        method: 'POST',
        is_required: true,
        tips: [
          '分账金额总和不能超过订单金额',
          '分账前需确认订单已结算',
          '支持多次分账（需订单支持）',
        ],
        next_step_condition: '分账执行成功',
      },
      {
        step_id: 'ledger_3',
        name: '查询分账结果',
        description: '查询分账执行状态',
        api_id: 'ledger_query',
        api_name: '分账查询',
        api_path: '/api/v3/ccss/ledger/query',
        method: 'POST',
        is_required: false,
        tips: [
          '分账可能需要一定时间处理',
          '分账失败需调用回退接口',
        ],
      },
      {
        step_id: 'ledger_4',
        name: '分账回退（异常处理）',
        description: '分账异常时回退资金',
        api_id: 'ledger_return',
        api_name: '分账回退',
        api_path: '/api/v3/ccss/ledger/return',
        method: 'POST',
        is_required: false,
        tips: [
          '仅分账失败时可调用',
          '回退金额不能超过已分账金额',
        ],
      },
    ],
    common_issues: [
      {
        question: '分账失败资金如何处理？',
        answer: '分账失败的资金会退回到原商户账户，可重新发起分账或退回给付款方。',
      },
      {
        question: '分账比例有限制吗？',
        answer: '根据商户类型和行业不同，分账比例限制不同，请联系运营确认。',
      },
    ],
  },
  {
    id: 'micropay',
    name: '付款码支付',
    description: '商户扫描顾客付款码完成支付，适合高频快收银场景',
    icon: '📱',
    use_case: '商超收银、便利店、快餐店等需要快速收银的场景',
    category: 'business',
    prerequisites: [
      '已配置扫码设备',
      '商户系统可接收扫码输入',
      '网络环境稳定',
    ],
    flow_diagram: `
顾客出示付款码 → 收银员扫码 → 调用被扫接口 → 支付处理
                                          ↓
                                    返回支付结果
                                          ↓
                                    打印小票/语音播报
    `,
    steps: [
      {
        step_id: 'micropay_1',
        name: '扫描付款码',
        description: '通过扫码设备获取顾客付款码',
        api_id: '',
        api_name: '扫码设备',
        api_path: '',
        method: '',
        is_required: true,
        tips: [
          '微信付款码：10-15开头',
          '支付宝付款码：25-30开头',
          '银联付款码：62开头',
          '数字人民币：01开头',
        ],
        next_step_condition: '获取到付款码auth_code',
      },
      {
        step_id: 'micropay_2',
        name: '发起支付',
        description: '调用被扫接口完成支付',
        api_id: 'scanpay_micropay',
        api_name: '聚合被扫',
        api_path: '/api/v3/labs/trans/micropay',
        method: 'POST',
        is_required: true,
        tips: [
          'auth_code 不能包含空格',
          '建议设置5分钟超时',
          '支付处理中需轮询查询结果',
        ],
        next_step_condition: '支付处理中或成功',
      },
      {
        step_id: 'micropay_3',
        name: '轮询查询结果',
        description: '支付处理中时轮询查询',
        api_id: 'scanpay_query',
        api_name: '交易查询',
        api_path: '/api/v3/labs/trans/query',
        method: 'POST',
        is_required: true,
        tips: [
          '建议间隔5秒查询一次',
          '最多查询5分钟',
          '超时后建议撤销订单',
        ],
      },
      {
        step_id: 'micropay_4',
        name: '撤销订单（超时处理）',
        description: '支付超时时撤销订单',
        api_id: 'scanpay_cancel',
        api_name: '撤销',
        api_path: '/api/v3/labs/trans/cancel',
        method: 'POST',
        is_required: false,
        tips: [
          '仅支付处理中时可撤销',
          '撤销后资金原路退回',
          '建议在5分钟后撤销',
        ],
      },
    ],
    common_issues: [
      {
        question: '支付一直处理中怎么办？',
        answer: '建议轮询查询5分钟，仍未成功则撤销订单，让顾客重新支付。',
      },
      {
        question: '付款码过期提示？',
        answer: '付款码每分钟更新，请让顾客刷新后重新扫码。',
      },
    ],
  },
  // 按支付载体分类的场景
  {
    id: 'wechat_mini_program',
    name: '微信小程序',
    icon: '🌎',
    description: '在微信小程序中集成拉卡拉支付，支持微信支付',
    use_case: '微信小程序电商、点餐、预约等场景',
    category: 'platform',
    prerequisites: [
      '已完成商户入驻',
      '已完成终端入网',
      '已注册微信小程序并完成认证',
      '微信商户后台已关联小程序APPID',
    ],
    flow_diagram: `
用户下单 → 创建订单 → 调用预下单 → 返回支付参数
                                      ↓
                                小程序调起支付
                                      ↓
                                支付结果通知
    `,
    steps: [
      {
        step_id: 'mini_1',
        name: '创建订单并预下单',
        description: '商户后端创建订单，调用聚合主扫预下单接口',
        api_id: 'scanpay_preorder',
        api_name: '聚合主扫',
        api_path: '/api/v3/labs/trans/preorder',
        method: 'POST',
        is_required: true,
        tips: [
          'trans_type 设置为 71（小程序支付）',
          'account_type 设置为 WECHAT',
          'sub_appid 填写小程序APPID',
        ],
        next_step_condition: '获取预下单返回的支付参数',
      },
      {
        step_id: 'mini_2',
        name: '小程序调起支付',
        description: '使用返回参数在小程序中调起微信支付',
        api_id: '',
        api_name: '前端调起',
        api_path: '',
        method: '',
        is_required: true,
        tips: [
          '使用 wx.requestPayment 调起支付',
          '需传递 appId、timeStamp、nonceStr、package、signType、paySign',
        ],
        next_step_condition: '用户完成支付',
      },
      {
        step_id: 'mini_3',
        name: '接收支付通知',
        description: '支付完成后接收异步通知',
        api_id: '',
        api_name: '支付结果通知',
        api_path: '/api/v3/labs/trans/notify',
        method: 'POST',
        is_required: true,
        tips: [
          '必须验签后处理业务逻辑',
          '返回SUCCESS终止通知',
        ],
      },
      {
        step_id: 'mini_4',
        name: '查询交易状态',
        description: '主动查询交易结果',
        api_id: 'scanpay_query',
        api_name: '交易查询',
        api_path: '/api/v3/labs/trans/query',
        method: 'POST',
        is_required: false,
        tips: [
          '建议支付页面前端轮询查询',
          '用于对账和状态同步',
        ],
      },
    ],
    common_issues: [
      {
        question: '提示"sub mch id与sub appid不匹配"？',
        answer: '需要在微信商户后台关联小程序APPID，并在拉卡拉商户后台配置。',
      },
      {
        question: '小程序支付报错"商户号未开通JSAPI支付"？',
        answer: '请联系运营开通微信JSAPI支付权限，并完成APPID关联。',
      },
    ],
  },
  {
    id: 'wechat_official',
    name: '微信公众号',
    icon: '📖',
    description: '在微信公众号网页中集成拉卡拉支付，支持微信JSAPI支付',
    use_case: '微信公众号商城、H5页面支付等场景',
    category: 'platform',
    prerequisites: [
      '已完成商户入驻',
      '已完成终端入网',
      '已注册微信公众号并完成认证',
      '微信商户后台已关联公众号APPID',
      '已配置JS接口安全域名',
    ],
    flow_diagram: `
用户下单 → 创建订单 → 调用预下单 → 返回支付参数
                                      ↓
                                JSAPI调起支付
                                      ↓
                                支付结果通知
    `,
    steps: [
      {
        step_id: 'official_1',
        name: '创建订单并预下单',
        description: '商户后端创建订单，调用聚合主扫预下单接口',
        api_id: 'scanpay_preorder',
        api_name: '聚合主扫',
        api_path: '/api/v3/labs/trans/preorder',
        method: 'POST',
        is_required: true,
        tips: [
          'trans_type 设置为 51（JSAPI支付）',
          'account_type 设置为 WECHAT',
          'sub_appid 填写公众号APPID',
          '需获取用户openid',
        ],
        next_step_condition: '获取预下单返回的支付参数',
      },
      {
        step_id: 'official_2',
        name: '公众号调起支付',
        description: '使用返回参数在公众号H5页面中调起微信支付',
        api_id: '',
        api_name: '前端调起',
        api_path: '',
        method: '',
        is_required: true,
        tips: [
          '使用 WeixinJSBridge.invoke 或 JSSDK 调起支付',
          '需传递 appId、timeStamp、nonceStr、package、signType、paySign',
        ],
        next_step_condition: '用户完成支付',
      },
      {
        step_id: 'official_3',
        name: '接收支付通知',
        description: '支付完成后接收异步通知',
        api_id: '',
        api_name: '支付结果通知',
        api_path: '/api/v3/labs/trans/notify',
        method: 'POST',
        is_required: true,
        tips: [
          '必须验签后处理业务逻辑',
          '返回SUCCESS终止通知',
        ],
      },
    ],
    common_issues: [
      {
        question: '如何获取用户openid？',
        answer: '通过微信公众号网页授权接口获取，需要在公众号后台配置授权回调域名。',
      },
      {
        question: 'JSAPI支付提示"当前页面的URL未注册"？',
        answer: '请在微信商户后台配置JSAPI支付授权目录，确保页面URL在授权范围内。',
      },
    ],
  },
  {
    id: 'mobile_app',
    name: '移动APP',
    icon: '📲',
    description: '在移动APP中集成拉卡拉支付，支持微信、支付宝等支付方式',
    use_case: '原生APP电商、O2O应用、会员系统等场景',
    category: 'platform',
    prerequisites: [
      '已完成商户入驻',
      '已完成终端入网',
      '已集成微信/支付宝SDK',
      '已在开放平台注册APP并获取APPID',
    ],
    flow_diagram: `
用户下单 → 创建订单 → 调用预下单 → 返回支付参数
                                      ↓
                                  APP调起支付
                                      ↓
                                  支付结果通知
    `,
    steps: [
      {
        step_id: 'app_1',
        name: '创建订单并预下单',
        description: '商户后端创建订单，调用聚合主扫预下单接口',
        api_id: 'scanpay_preorder',
        api_name: '聚合主扫',
        api_path: '/api/v3/labs/trans/preorder',
        method: 'POST',
        is_required: true,
        tips: [
          'trans_type 设置为 61（APP支付）',
          'account_type 设置为 WECHAT 或 ALIPAY',
          'sub_appid 填写APP在开放平台注册的APPID',
        ],
        next_step_condition: '获取预下单返回的支付参数',
      },
      {
        step_id: 'app_2',
        name: 'APP调起支付',
        description: '使用返回参数在APP中调起微信或支付宝支付',
        api_id: '',
        api_name: 'SDK调起',
        api_path: '',
        method: '',
        is_required: true,
        tips: [
          'iOS需配置URL Scheme和Universal Link',
          'Android需配置应用签名和包名',
          '使用各平台SDK调起支付',
        ],
        next_step_condition: '用户完成支付',
      },
      {
        step_id: 'app_3',
        name: '接收支付通知',
        description: '支付完成后接收异步通知',
        api_id: '',
        api_name: '支付结果通知',
        api_path: '/api/v3/labs/trans/notify',
        method: 'POST',
        is_required: true,
        tips: [
          '必须验签后处理业务逻辑',
          '返回SUCCESS终止通知',
        ],
      },
    ],
    common_issues: [
      {
        question: 'APP支付提示"应用未注册"？',
        answer: '请在微信开放平台或支付宝开放平台注册APP，并完成商户关联。',
      },
      {
        question: 'iOS跳转微信/支付宝失败？',
        answer: '请检查URL Scheme配置和Universal Link配置是否正确。',
      },
    ],
  },
  {
    id: 'h5_web',
    name: '网页H5',
    icon: '🌐',
    description: '在移动端网页中集成拉卡拉支付，支持微信、支付宝等支付方式',
    use_case: 'H5商城、活动页面、推广页面等场景',
    category: 'platform',
    prerequisites: [
      '已完成商户入驻',
      '已完成终端入网',
      '已配置支付回调域名',
    ],
    flow_diagram: `
用户下单 → 创建订单 → 调用预下单 → 返回支付链接
                                      ↓
                                  跳转支付页面
                                      ↓
                                  支付结果通知
    `,
    steps: [
      {
        step_id: 'h5_1',
        name: '创建订单并预下单',
        description: '商户后端创建订单，调用聚合主扫预下单接口',
        api_id: 'scanpay_preorder',
        api_name: '聚合主扫',
        api_path: '/api/v3/labs/trans/preorder',
        method: 'POST',
        is_required: true,
        tips: [
          'trans_type 设置为 41（NATIVE扫码）',
          'account_type 设置为 WECHAT 或 ALIPAY',
          '返回的二维码URL可直接跳转或展示',
        ],
        next_step_condition: '获取支付链接或二维码',
      },
      {
        step_id: 'h5_2',
        name: '跳转支付页面',
        description: '引导用户跳转到支付页面完成支付',
        api_id: '',
        api_name: '页面跳转',
        api_path: '',
        method: '',
        is_required: true,
        tips: [
          '微信H5支付需在微信环境内打开',
          '支付宝H5可在任意浏览器打开',
          '支付完成后跳转回商户页面',
        ],
        next_step_condition: '用户完成支付',
      },
      {
        step_id: 'h5_3',
        name: '接收支付通知',
        description: '支付完成后接收异步通知',
        api_id: '',
        api_name: '支付结果通知',
        api_path: '/api/v3/labs/trans/notify',
        method: 'POST',
        is_required: true,
        tips: [
          '必须验签后处理业务逻辑',
          '返回SUCCESS终止通知',
        ],
      },
    ],
    common_issues: [
      {
        question: '微信H5支付提示"商户环境异常"？',
        answer: '微信H5支付需要在微信客户端内打开，或使用微信H5支付专用接口。',
      },
      {
        question: '支付后如何返回商户页面？',
        answer: '在预下单时设置 return_url 参数，支付完成后会自动跳转。',
      },
    ],
  },
  {
    id: 'self_service_device',
    name: '自助设备',
    icon: '🤖',
    description: '在自助设备上集成拉卡拉支付，支持主扫或被扫模式',
    use_case: '自动售货机、自助点餐机、自助缴费机等场景',
    category: 'platform',
    prerequisites: [
      '已完成商户入驻',
      '已完成终端入网',
      '设备已联网并可展示二维码或扫描付款码',
      '设备系统支持HTTP请求',
    ],
    flow_diagram: `
用户操作 → 设备创建订单 → 调用支付接口 → 展示二维码/扫描付款码
                                            ↓
                                        支付结果通知
                                            ↓
                                        设备出货/服务
    `,
    steps: [
      {
        step_id: 'device_1',
        name: '选择支付方式',
        description: '根据设备能力选择主扫或被扫模式',
        api_id: '',
        api_name: '设备配置',
        api_path: '',
        method: '',
        is_required: true,
        tips: [
          '主扫模式：设备展示二维码，用户扫码支付',
          '被扫模式：设备扫描用户付款码',
          '根据设备硬件能力选择',
        ],
        next_step_condition: '确定支付模式',
      },
      {
        step_id: 'device_2',
        name: '创建订单（主扫模式）',
        description: '调用聚合主扫接口，获取支付二维码',
        api_id: 'scanpay_preorder',
        api_name: '聚合主扫',
        api_path: '/api/v3/labs/trans/preorder',
        method: 'POST',
        is_required: false,
        tips: [
          'trans_type 设置为 41（NATIVE扫码）',
          'account_type 可指定支付方式或不指定',
          '返回的二维码URL转换成图片展示',
        ],
        next_step_condition: '获取支付二维码并展示',
      },
      {
        step_id: 'device_3',
        name: '发起支付（被扫模式）',
        description: '设备扫描用户付款码后发起支付',
        api_id: 'scanpay_micropay',
        api_name: '聚合被扫',
        api_path: '/api/v3/labs/trans/micropay',
        method: 'POST',
        is_required: false,
        tips: [
          'auth_code 为扫描到的付款码',
          '建议设置5分钟超时',
          '支付处理中需轮询查询结果',
        ],
        next_step_condition: '支付成功或失败',
      },
      {
        step_id: 'device_4',
        name: '接收支付通知',
        description: '支付完成后接收异步通知',
        api_id: '',
        api_name: '支付结果通知',
        api_path: '/api/v3/labs/trans/notify',
        method: 'POST',
        is_required: true,
        tips: [
          '必须验签后处理业务逻辑',
          '返回SUCCESS终止通知',
          '收到通知后控制设备出货/服务',
        ],
      },
      {
        step_id: 'device_5',
        name: '查询交易状态',
        description: '主动查询交易结果',
        api_id: 'scanpay_query',
        api_name: '交易查询',
        api_path: '/api/v3/labs/trans/query',
        method: 'POST',
        is_required: false,
        tips: [
          '建议设备前端轮询查询',
          '用于状态同步和超时处理',
        ],
      },
    ],
    common_issues: [
      {
        question: '设备网络不稳定怎么办？',
        answer: '建议实现离线队列机制，网络恢复后同步订单状态。同时可增加轮询查询确保订单状态准确。',
      },
      {
        question: '支付成功但设备未出货？',
        answer: '请确保支付通知处理正确，建议增加主动查询和设备状态监控，异常情况可人工补单。',
      },
    ],
  },
];

