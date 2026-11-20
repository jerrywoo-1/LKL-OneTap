# OneTap（AGENTS）

## 定位

本仓负责 Agent / Skill / RAG / MCP / 会话 / 凭证 / 运营。

## 本地

```bash
pnpm install
pnpm dev   # http://localhost:5002 → /ai/labao
```

环境变量见 `.env.example`。Skill 用本仓凭证本地签名后直连拉卡拉。API 档案同步进 RAG。

## 边界

详见 `docs/ai-platform-split.md`、`docs/two-platform-architecture.md`。

## 开放平台调用

业务请求在 `executeViaPlatformDebug` 出站前统一经过 `shapeLakalaBusinessParams`，响应统一经过 `parseLakalaResponseJson`。角色字段、长整数、凭证别名注入的规则见 `docs/lakala-invoke-contract.md`。新接口不要在 Skill 里另写一套补商户号或解析报文。
