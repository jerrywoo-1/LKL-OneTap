# 拉宝 · AI 开放平台（AGENTS）

## 定位

与 `LKL-developer`（开发者平台，本地 5001）同级的独立产品仓。本仓负责 Agent / Skill / RAG / MCP / 会话 / 凭证 / 运营。

## 本地

```bash
pnpm install
pnpm dev   # http://localhost:5002 → /ai/labao
```

环境变量见 `.env.example`。过渡期可与开发者共用 MySQL；Skill 真实调拉卡拉走契约 C（`DEVELOPER_GATEWAY_*`）。

## 边界

详见 `docs/ai-platform-split.md`、`docs/two-platform-architecture.md`。
