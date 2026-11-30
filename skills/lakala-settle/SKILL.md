---
name: lakala-settle
description: >-
  拉卡拉结算账单产品组。经拉卡拉开放平台连接器 申请/查询下载中心 STL_* 任务并交付文件预览。
help_suggestions:
  - 帮我生成昨天的结算明细并打开预览
  - 申请 STL_SUM_DATE 结算汇总对账单
  - 查一下刚才的结算下载任务
---

# 结算账单 Skill

connector_id: lakala-open
## 定位

下载中心**结算**产品组（`STL_*`）。与交易对账（`TRAN_*`）、分账（`SEP_*`）共用同一套申请 → 查询 → OSS → 加载工作流，缺省 `taskType=STL_DETAIL`。

## 常用 taskType

| 枚举 | 说明 |
|------|------|
| `STL_DETAIL` | 结算交易明细（默认） |
| `STL_SUM_DATE` | 结算汇总-按日 |
| `STL_SUM_MER` | 结算汇总-按商户 |
| `STL_SUM_TERM` | 结算汇总-按商终 |

## 边界

- 交易对账 → `recon-download-center`
- 分账 → `lakala-split`
- 需已开通「工具 → 连接器 → 拉卡拉开放平台」
