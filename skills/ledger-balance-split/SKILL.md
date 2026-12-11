---
name: ledger-balance-split
description: >-
  按账户余额做分账：分账、查结果、撤销、回退、结果列表和明细。
help_suggestions:
  - 按余额分 1 分给指定接收方
  - 查一下刚才那笔余额分账
  - 撤销刚才那笔余额分账
  - 把刚才的余额分账退回 1 分
  - 查这个接收方的分账明细
  - 列出最近的分账结果
---

# 余额分账

connector_id: lakala-open

## 定位

处理**账户余额**上的分账，不绑定某一笔原交易。按订单分用 `ledger-order-split`，开通和规则用 `ledger-onboarding`，下载账单用 `lakala-split`。

## 规则

1. 出站走用户已开通的 `lakala-open`。`total_amt` 单位是分，不超过 `max_amount_fen`（默认 100）。用户没说金额就追问，不要默认整笔余额。
2. 分账、撤销、回退先确认商户、金额、接收方。撤销金额必须与原分账金额一致。
3. `recv_datas` 由用户给出接收方商户号或接收方编号，以及各自金额。未给出就先问。回退同样要有 `origin_recv_datas`。
4. 流水号系统生成。受理成功后主动查结果，不要把「已受理」说成分账完成。
5. 不回显密钥。字段以知识库原文为准。
