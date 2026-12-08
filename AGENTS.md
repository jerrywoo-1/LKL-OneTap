# OneTap（AGENTS）

## 定位

本仓负责 **Agent / Skill / RAG / MCP 连接器 / 会话 / 凭证 / 运营**。

一句话：

```text
Skill = 业务剧本　　连接器 = 执行面　　RAG = 多域知识
拉卡拉开放平台 = 连接器之一（目前 HTTP 签名调用；官方 MCP 就绪后切换）
```

完整迁移说明见 [`docs/mcp-first-architecture.md`](./docs/mcp-first-architecture.md)。

## 本地

```bash
pnpm install
pnpm dev   # http://localhost:5002 → /ai/onetap
```

环境变量见 `.env.example`。

- **连接器**：用户在「工具 → 连接器」开通；拉卡拉密钥配在 `lakala-open`。  
- **Skill**：全平台统一标准包（`skill.yaml` + `connectors` + 可选 `SKILL.md`）；运营台只上传包 / 同步仓库包，已下线「勾选 API 组装」。拉卡拉只是连接器之一，不为它单独做 Skill 体系。  
- **RAG**：API 档案等经开发者平台 Archives Open API（`ARCHIVE_APP_KEY=ark_…`）同步为 `knowledge_domain=api-doc`，**只是知识类型之一**，不是执行引擎。

## 边界

详见 `docs/ai-platform-split.md`、`docs/two-platform-architecture.md`、`docs/mcp-first-architecture.md`。

## 出站调用

- **优先**：Skill 绑定的 MCP 连接器（remote / stdio）。  
- **拉卡拉过渡期**：经连接器 `lakala-open`（`lakala_credentials`）本地签名调开放平台 HTTP；出站以 Skill `tools.api_path` + 凭证为准，**API 档案仅可选补全，不上架也不阻断**；业务请求在 `executeViaPlatformDebug` 出站前仍统一 `shapeLakalaBusinessParams`，响应统一 `parseLakalaResponseJson`（规则见 `docs/lakala-invoke-contract.md`）。  
- 新业务不要再假设「全局只有拉卡拉」；专用整形留在拉卡拉适配层，其它连接器走各自 MCP/鉴权。
