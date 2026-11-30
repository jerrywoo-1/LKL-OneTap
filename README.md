# LKL-OneTap

独立 AI 产品仓（Agent / Skill / RAG / MCP / 凭证 / 作业台）。

- 本地端口：`5002`
- 边界说明：`docs/two-platform-architecture.md`、`docs/ai-platform-split.md`

## 部署与运维

编译、运行环境要求、启动、校验与日常运维见 **[`docs/deployment.md`](./docs/deployment.md)**；环境变量模板见 `.env.example`。

## 开发

```bash
pnpm install
pnpm dev
```

打开 http://localhost:5002/onetap （默认挂在 `/onetap` 下，`/onetap` 重定向到 `/onetap/ai/onetap`）。

Skill 用本仓凭证本地签名后直连拉卡拉。

## 与 API 档案的连接

| 方向 | 契约 |
|------|------|
| 档案同步 | api-doc 同步进本仓 RAG |
| 真实请求 | 本仓签名后直连拉卡拉 |
