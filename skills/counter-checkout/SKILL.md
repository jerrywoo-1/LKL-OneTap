---
name: counter-checkout
description: >-
  拉卡拉聚合收银台全流程：下单、支付状态查询、关单、退款、退款查询。
  经拉卡拉开放平台连接器 签名调用；对话中「体验收银台」「下一笔测试单」「查支付」「关单」「退款」时启用。
help_suggestions:
  - 帮我下一笔 1 分的收银台测试单
  - 查一下刚才那笔支付状态
  - 把刚才那笔关了
  - 对刚才成功单退 1 分
  - 查退款状态
---

# 聚合收银台全流程 Skill

产品组 Skill：依赖连接器 **`lakala-open`**（对话按意图选测试/生产凭证）。对话体验收银台主路径（下单 / 查支付 / 关单 / 退款）；过渡期经本地签名调开放平台 HTTP。官方 MCP 就绪后改连接器映射，本剧本尽量不动。

connector_id: lakala-open
## 唤起方式（产品）

- 首页对话输入区：选择 Agent = **OxAgent** 后，出现 **Skill** 下拉。
- 选中「聚合收银台全流程」后，本会话绑定本 Skill；切回「无」则仅 RAG 讲解、不发起请求。
- 请求携带 `skillId` + `skillContext`（单号串联）。

## 何时启用

用户意图涉及下列任一场景时启用本 Skill（不要只讲文档不调工具，除非用户明确只要说明）：

- 收银台下单 / 创建订单 / 生成收银台链接
- 查询订单支付状态
- 关闭未支付订单
- 对已支付订单退款 / 查询退款状态
- 「跑通收银台」「演示一下」类请求

## 工具与平台 API 映射

| 工具名 | 开放文档 | 平台 `api_id` | path |
|--------|----------|---------------|------|
| `counter_order_create` | [1200](https://o.lakala.com/open/document/1200) | `counter_order_create` | `/api/v3/ccss/counter/order/special_create` |
| `counter_order_query` | [1201](https://o.lakala.com/open/document/1201) | `counter_order_query` | `/api/v3/ccss/counter/order/query` |
| `counter_order_close` | [1621](https://o.lakala.com/open/document/1621) | `counter_order_close` | `/api/v3/ccss/counter/order/close` |
| `refund_create` | [1826](https://o.lakala.com/open/document/1826) | `refund_create` | `/api/v3/rfd/refund_front/refund` |
| `refund_query` | [1827](https://o.lakala.com/open/document/1827) | `refund_query` | `/api/v3/rfd/refund_front/refund_query` |

执行方式：经拉卡拉开放平台连接器 连接器（过渡期 = `platform_debug` HTTP 适配），**禁止**自行拼生产网关。

参数约定：

- `merchant_no`、`term_no`、`channel_id` 等复用连接器凭证 / 默认调试参数，Skill 不单独维护商户配置。
- **不传** `vpos_id`。
- 文档 1826 固定使用 `refund_create`。

## 安全约束（硬规则）

1. **仅测试环境**（`test.wsmsd.cn`）；默认禁止生产。
2. **金额上限**：单笔下单 / 退款 ≤ `max_amount_fen`（默认 100 分，即 1 元）；超出则拒绝并说明原因。
3. **商户来源**：只用凭证中的商户信息；用户口头给的其它商户号一律拒绝覆盖。
4. **写操作需确认**：下单、关单、退款在执行前向用户复述关键参数并得到明确确认；查询类可直接执行。退款未说明金额时按原单全额；用户说了金额（如「退 1 分」）则用该金额，且不超过原单与上限。
5. **幂等与单号**：`out_order_no` / `out_refund_no` 由 Skill 生成（前缀 `OX` + 时间戳），避免与用户业务单号冲突；回传给用户。
6. **不落敏感信息**：私钥、完整证书、SM4 密钥不进入对话与质检明文；工具结果做脱敏。

## 推荐闭环（剧本）

### A. 下单 → 查支付（MVP 必验）

1. 先确认金额与环境，再 `counter_order_create`（小额、`support_refund=1`）
2. 交付必须给出可点击的 `counter_url`，并带上 `out_order_no`、`pay_order_no`、金额。下单成功不等于支付成功，主动提示查单
3. 说明测试环境微信可能无法完成真实支付（平台文档已注明）
4. `counter_order_query` 解释 `order_status`（0 待支付 / 2 成功 / 7 已关闭等）

### B. 下单 → 关单

1. 创建后未支付
2. 确认后 `counter_order_close`
3. 再 `counter_order_query` 确认状态为 7

### C. 已支付 → 退款 → 查退款（依赖真实支付成功单）

1. 用户提供或会话内已有成功单的 `pay_order_no` / `out_order_no` + 原交易号字段
2. 确认金额后 `refund_create`
3. `refund_query` 直到非处理中或说明异步

字段传递约定：

- 下单成功 → 会话上下文保留 `merchant_no`、`out_order_no`、`pay_order_no`、`total_amount`
- 查询 / 关单优先用 `pay_order_no`，其次 `out_order_no`
- 退款：`origin_out_order_no` ← 下单的 `out_order_no`；金额 ≤ 原单可退余额

## 对话行为

- 先一句话确认用户目标（下单 / 查询 / 关单 / 退款），缺关键参数时只问最少问题。
- 工具失败时：展示平台返回的 `code`/`msg`，给出可操作下一步（改参数 / 换环境 / 去调试面板对照），不要编造成功。
- 讲解参数时可用 RAG；**发起请求只走本 Skill 工具**。
- 结束后用简短「本步结果 + 下一步建议」收尾（例如：打开收银台链接 → 再查单）。

## 边界

- 聚合扫码（主扫/被扫二维码）→ `lakala-scanpay`
- 交易对账 / 下载中心 → `recon-download-center`

## 配置

见同目录 `skill.yaml`。商户号与密钥一律来自对应环境连接器 凭证，Skill 不内嵌、不重复配置。
