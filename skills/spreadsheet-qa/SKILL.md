---
name: spreadsheet-qa
description: >-
  平台标配产物型 Skill：对已落地 xlsx/csv 做画像分析并据此问答。
  禁止编造未在文件中的数字或下载/报告链接。
help_suggestions:
  - 这张表一共多少行、金额合计多少
  - 按支付方式汇总一下
  - 解读一下刚才的对账文件
---

# 表格问答（产物型 Skill）

**类型**：`artifact` — 不调开放平台 API。

## 输入

| 字段 | 必填 | 说明 |
|------|------|------|
| `filePublicUrl` 或 `fileLocalPath` | 是 | 已落地表格 |
| `fileName` | 否 | 展示名 |

## 工具

- `analyze_spreadsheet`：解析表格 → `sheetAnalysisMarkdown` 等

## 回答红线

1. 必须先执行分析工具，再基于返回画像作答
2. 未识别到的字段/区间要明示，禁止编造
3. 不做「假对比报告 / 假下载链接」交付
