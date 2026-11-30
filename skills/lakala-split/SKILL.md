---
name: lakala-split
description: >-
  拉卡拉分账账单产品组。经拉卡拉开放平台连接器 申请/查询下载中心 SEP_* 任务并交付文件预览。
help_suggestions:
  - 帮我生成昨天的分账交易明细并打开预览
  - 申请 SEP_TRAN_SUM 分账汇总
  - 查一下刚才的分账下载任务
---

# 分账账单 Skill

connector_id: lakala-open
## 定位

下载中心**分账**产品组（`SEP_*`）。与交易对账、结算共用同一套申请 → 查询 → OSS → 加载工作流，缺省 `taskType=SEP_TRAN_DETAIL`。

## 常用 taskType

| 枚举 | 说明 |
|------|------|
| `SEP_TRAN_DETAIL` | 分账交易明细（默认） |
| `SEP_TRAN_SUM` | 分账交易汇总 |

## 边界

- 交易对账 → `recon-download-center`
- 结算 → `lakala-settle`
- 需已开通「工具 → 连接器 → 拉卡拉开放平台」
