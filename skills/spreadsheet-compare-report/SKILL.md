---
name: spreadsheet-compare-report
description: >-
  平台标配产物型 Skill：对比两份已落地表格并生成差异 HTML。
  无两份真实文件不得声称已交付报告。
help_suggestions:
  - 对比这两份对账单并生成 HTML
  - 对比 7 月和 8 月的表格
  - 生成双表差异报告
---

# 表格对比报告（产物型 Skill）

**类型**：`artifact`

## 输入

| 字段 | 必填 | 说明 |
|------|------|------|
| `filePublicUrl` / `fileLocalPath` | 是 | 表 A |
| `filePublicUrlB` / `fileLocalPathB` / `compareFilePublicUrl` | 条件 | 表 B；也可从会话 `artifacts` 取最近两份表格 |

## 输出

| 字段 | 说明 |
|------|------|
| `reportPublicUrl` | `/uploads/reports/….html` |
| `compareRowCountA` / `compareRowCountB` | 两侧行数 |

## 红线

缺第二份文件时必须向用户说明如何补齐，禁止编造对比链接。
