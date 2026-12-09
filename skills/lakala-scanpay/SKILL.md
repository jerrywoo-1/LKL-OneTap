---
name: lakala-scanpay
description: >-
  拉卡拉聚合扫码产品组。经拉卡拉开放平台连接器 完成主扫预下单、被扫付款、交易查询、关单、撤销、退款。
help_suggestions:
  - 帮我下一笔 1 分的支付宝主扫测试单
  - 用付款码被扫收款 1 分
  - 查一下刚才那笔扫码交易
  - 把刚才未支付的主扫单关了
  - 对刚才成功单退 1 分
---

# 聚合扫码 Skill

connector_id: lakala-open
## 定位

产品组 Skill：线下/线上扫码收单（主扫 NATIVE + 被扫付款码）。依赖连接器 **`lakala-open`**（对话按意图选测试/生产凭证）；过渡期经本地签名调开放平台 HTTP。

与收银台（`counter-checkout`）的区别：本 Skill 走 labs 扫码接口族，返回二维码串 / 被扫即时结果；收银台走 ccss counter，返回收银台 URL。

## 何时启用

- 主扫 / 预下单 / 生成收款二维码
- 被扫 / 付款码收款
- 查扫码交易、关单、撤销、退款
- 「跑通聚合扫码」「演示主扫/被扫」

## 工具映射

| 工具 | 能力 | `api_id` | path |
|------|------|----------|------|
| `scanpay_preorder` | 主扫预下单 | `scanpay_preorder` | `/api/v3/labs/trans/preorder` |
| `scanpay_micropay` | 被扫付款 | `scanpay_micropay` | `/api/v3/labs/trans/micropay` |
| `scanpay_tradequery` | 交易查询 | `scanpay_tradequery` | `/api/v3/labs/query/tradequery` |
| `scanpay_close` | 关单（主扫未完成） | `scanpay_close` | `/api/v3/labs/relation/close` |
| `scanpay_revoked` | 撤销（当日被扫成功） | `scanpay_revoked` | `/api/v3/labs/relation/revoked` |
| `scanpay_refund` | 退款 | `scanpay_refund` | `/api/v3/labs/relation/refund` |

## 安全约束

1. 网关环境以用户连接器凭证组合为准（`credentials_source: user_default`），不要改回体验参数。
2. 单笔金额 ≤ `max_amount_fen`（默认 100 分）。
3. 商户号 / 终端号来自对应环境连接器凭证；勿用用户口头商户号覆盖。
4. 写操作（主扫、被扫、关单、撤销、退款）执行前确认关键参数。退款未说明金额时按原单全额；说了金额则用该金额。
5. 不落私钥 / 证书到对话。
6. 主扫通道跟用户原话：微信 → `account_type=WECHAT`，支付宝 → `ALIPAY`，云闪付 → `UQRCODEPAY`。未说明默认支付宝。`trans_type` 未说明时用 `41`（NATIVE）；小程序 `71`，公众号/JSAPI `51`。

## 推荐剧本

### A. 主扫 → 查单（MVP）

1. 确认通道、交易类型和金额后 `scanpay_preorder`
2. 交付必须展示 `qr_code`（可复制的码串），并带上 `out_trade_no`、`trade_no`、`account_type`、金额。下单成功不等于支付成功，主动提示查单
3. `scanpay_tradequery` 解释交易状态

### B. 被扫 → 查单

1. 用户提供 `auth_code`（付款码）
2. 确认后 `scanpay_micropay`
3. 若支付中 → `scanpay_tradequery` 轮询；超时可 `scanpay_revoked`

### C. 主扫未支付 → 关单

1. 确认后 `scanpay_close`（`origin_out_trade_no` ← 会话 `out_trade_no`）

### D. 成功单 → 退款

1. 确认金额后 `scanpay_refund`
2. 再 `scanpay_tradequery`（如需）

## 边界

- 收银台 URL 收单 → `counter-checkout`
- 交易对账 / 下载中心 → `recon-download-center`
- 需已开通「工具 → 连接器 → 拉卡拉开放平台」
