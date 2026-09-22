# 拉宝 · AI 开放平台

独立于开发者平台的 AI 产品仓（Agent / Skill / RAG / MCP / 凭证 / 作业台）。

- 本地路径：与 `LKL-developer` 同级
- 本地端口：`5002`（开发者平台 `5001`）
- 边界文档：`docs/two-platform-architecture.md`、`docs/ai-platform-split.md`

## 开发

```bash
pnpm install
pnpm dev
```

打开 http://localhost:5002 （根路径重定向到 `/ai/labao`）。

过渡期可与开发者平台共用同一 MySQL；拆库后改本仓 `MYSQL_*`。  
Skill 真实调拉卡拉走契约 C：`DEVELOPER_GATEWAY_BASE_URL` → 开发者 `POST /api/internal/gateway/invoke`。

## 与开发者平台的连接

| 方向 | 契约 |
|------|------|
| 开发者 → 本仓 | A：`oxak_` / Open API；B：api-doc RAG sync |
| 本仓 → 开发者 | C：gateway/invoke |
