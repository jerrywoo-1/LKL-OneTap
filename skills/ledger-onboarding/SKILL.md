---
name: ledger-onboarding
description: >-
  分账开通与规则：查商户和接收方，创建接收方，绑定或解绑，维护规则，试算，并按规则分账。
help_suggestions:
  - 查一下这个商户开通了分账没有
  - 查这个分账接收方的详情
  - 创建一个分账接收方
  - 把接收方绑到这个商户
  - 用这个规则试算 100 分怎么分
  - 按指定规则把这笔订单分出去
---

# 分账开通与规则

connector_id: lakala-open

## 定位

处理分账**能不能做、分给谁、按什么规则**。真正按订单分用 `ledger-order-split`，按余额分用 `ledger-balance-split`，看账单用 `lakala-split`。

## 约束

进件接口（`/api/v2/mms/`）的 `version` 固定 `1.0`，写在业务体里，不要问用户。`orderNo` / `outReqNo` 由系统生成。

缺下列字段就先追问，不要用空值出站：

- 查商户：`orgCode`，以及 `merCupNo` 或 `merInnerNo` 至少一个
- 查接收方：`orgCode`、`receiverNo`
- 创建接收方：`orgCode`、`receiverName`、`contactMobile`、`acctNo`、`acctName`、`acctTypeCode`、`acctCertificateType`、`acctCertificateNo`、`acctOpenBankCode`、`acctOpenBankName`、`acctClearBankCode`
- 绑定 / 解绑：`orgCode`、`merInnerNo`、`merCupNo`、`receiverNo`、`entrustFileName`、`entrustFilePath`、`retUrl`；解绑还要 `remark`
- 新增规则：`orgCode`、`merCupNo`、`ruleName`、`ruleType`、`ruleDetails`、`retUrl`
- 更新规则：`ruleId`、`orgCode`、`ruleDetails`
- 查规则申请：`orgCode`，以及 `applyId` 或 `outReqNo` 至少一个

## 规则

1. 查询可以直接做。创建接收方、绑定、解绑、改规则、按规则分账必须先确认。
2. 卡号、证件号、手机号只用于当次申请，不要写进普通说明，也不要回显完整证件号。缺了就追问，不要编造。
3. 委托书和规则细则必须由用户提供。没有附件路径时说明要先走进件附件上传，不要假装已经绑定成功。
4. 试算不是分账。试算结果只能说明规则会怎么拆，不能说资金已经划转。
5. 「商户分账业务开通申请」如果本地档案还没有可出站的接口，只按知识库说明，不要假装已经提交开通。
