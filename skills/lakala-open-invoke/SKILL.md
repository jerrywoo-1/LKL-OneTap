---
name: lakala-open-invoke
description: >-
  拉卡拉开放平台薄调用 / 联调指引。依赖连接器 lakala-open；用于解释如何出站、排障与选择产品组 Skill。
  完整业务交付（对账、收银等）请改用对应产品组 Skill，不要把本 Skill 当业务闭环。
help_suggestions:
  - 我已开通 lakala-open，怎么发一笔测试调用？
  - 开放平台报签名错误该怎么查？
  - 对账和收银台分别该用哪个 Skill？
---

# 开放平台调用（拉卡拉）

connector_id: lakala-open
## 定位

本 Skill 是 **薄层**：帮助理解 / 排障「经拉卡拉开放平台连接器 连接器调用拉卡拉开放平台」。

- **执行面**：连接器 `lakala-open`（当前 = 本地签名 HTTP；官方 MCP 上线后切换适配）
- **业务交付**：请用产品组 Skill（如 `recon-download-center`、`counter-checkout`），它们在包内封装接口组与交付门闩

## 何时使用本 Skill

- 用户问「怎么调开放平台」「凭证配好了怎么测」「签名失败」
- 用户贴异步通知报文要验签 → `lakala-notify-verify`（本 Skill 不代收通知、不回显密钥）
- 需要对照接口文档（RAG 域 `api-doc` / `onboarding`）讲解字段
- 帮用户判断该切换到哪个**产品组 Skill**

## 何时不要用

- 「生成昨天对账单并预览」→ `recon-download-center`
- 「下一笔测试收银单」→ `counter-checkout`
- 其它业务闭环 → 对应产品组 Skill

## 出站约定（过渡期）

1. 用户须在「工具 → 连接器 → 拉卡拉开放平台」开通并配置凭证组合  
2. 产品组 Skill 的 `tools[].api_id` 是连接器上的逻辑 tool 键，不是「平台底座对象」  
3. 组参 / 角色字段 / 长整数规则见平台 `lakala-invoke-contract`；不要在对话里让用户粘贴私钥  

## 有官方 MCP 之后

本包可改为 MCP 工具的薄封装，或下线；产品组 Skill 的剧本与交付标准应尽量保持不变。
