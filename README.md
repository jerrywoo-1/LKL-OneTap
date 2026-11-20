# OneTap

独立 AI 产品仓（Agent / Skill / RAG / MCP / 凭证 / 作业台）。

- 本地端口：`5002`
- 边界说明：`docs/two-platform-architecture.md`、`docs/ai-platform-split.md`

## 开发

```bash
pnpm install
pnpm dev
```

打开 http://localhost:5002 （根路径重定向到 `/ai/labao`）。

Skill 用本仓凭证本地签名后直连拉卡拉。

## 与 API 档案的连接

| 方向 | 契约 |
|------|------|
| 档案同步 | api-doc 同步进本仓 RAG |
| 真实请求 | 本仓签名后直连拉卡拉 |
