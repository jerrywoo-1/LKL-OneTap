---
name: spreadsheet-html-report
description: >-
  产物型系统预置 Skill：将会话中已落地的表格（xlsx/csv）生成可视化 HTML 报告。
  与对账编排解耦；先由对账等 Skill 拉取文件，再选用本 Skill 出报告。
help_suggestions:
  - 根据刚才的对账文件生成 HTML 报告
  - 生成可视化报告
  - 把表格做成汇总报告
---

# 表格 HTML 报告（产物型 Skill）

**类型**：`artifact`（产物型）— 不调开放平台 API，基于会话已有文件生成交付物。

## 输入（会话 context）

| 字段 | 必填 | 说明 |
|------|------|------|
| `filePublicUrl` 或 `fileLocalPath` | 是 | 已落地的表格路径（通常由对账 Skill 写入） |
| `fileName` | 否 | 展示名 |
| `taskType` | 否 | 仅用于报告副标题 |

## 输出

| 字段 | 说明 |
|------|------|
| `reportPublicUrl` | `/uploads/reports/….html` |
| `reportTitle` / `reportFileName` / `reportRowCount` | 元数据 |

报告含：汇总卡、按日趋势、类型分布、可搜索明细表（列名启发式识别）。

## 工具

- `render_html_report`：读取表格 → 写 HTML

## 与对账 Skill 的关系

1. **财务对账（下载中心）**：申请 → 查询 → OSS → 拉文件（`filePublicUrl`）
2. **本 Skill**：对已有文件生成 HTML 报告

对账 Skill 通过 `composes` 声明引用本 Skill：用户在对账会话中说「生成可视化报告」时会 handoff 过来（本 Skill 须已启用）。不要把本能力嵌回对账编排。
