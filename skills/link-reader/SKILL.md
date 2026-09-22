---
name: link-reader
description: >-
  平台标配产物型 Skill：只读抓取网页/拉卡拉开放文档正文，不入库。
help_suggestions:
  - 帮我读一下这个开放文档链接
  - 摘要这个 URL 的内容
  - 解析接口文档页面
---

# 链接读取（产物型 Skill）

**类型**：`artifact`

## 输入

完整 `http(s)` URL（工具参数或用户消息中的链接）。

## 工具

- `fetch_link_content` → `linkTitle` / `linkContent`（截断约 12k 字）

## 边界

- 拉卡拉开放文档路径有专用解析
- 前端渲染 SPA / 需登录页可能失败，需说明原因
- 仅依据抓取正文作答，禁止编造条款
