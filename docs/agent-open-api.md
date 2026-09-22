# 对客 OxAgent Open API（一期）

主推远程 **OxAgent** 知识问答能力（SSE），与站内 `smart-chat` / `runRagChat` 语义一致。  
Skill 交易型能力仍走 `/api/v1/skills/…`（`oxsk_`）。

前台：侧栏「能力市场」分 Skills / OxAgents；「开放接入」为 APP & Keys / Playground / MCP Servers / 日志。协议仍分域（本能力域为 `oxak_` / `/api/v1/agents/…`），HTTP 与 MCP 共用 APP & Keys。

请求日志记录调用方式（HTTP / MCP / 控制台）与回答阶段 token 用量（依赖模型网关是否返回 usage；拿不到则为空）。

## 主推：会话式 Chat（SSE）

```http
POST /api/v1/agents/chat
Authorization: Bearer oxak_…
Accept: text/event-stream
```

```json
{
  "message": "聚合收银台怎么对接？",
  "session_id": "可选，多轮请带回",
  "agent_id": "可选，OxAgent 的 channel_code",
  "skill_id": "可选，绑定站内 Skill 编排"
}
```

| 字段 | 说明 |
|------|------|
| `message` | 自然语言（必填） |
| `session_id` | 会话 ID；不传则服务端创建，并在首包 `meta` 与响应头返回 |
| `agent_id` | 开通多个 OxAgent 时可限定；不传则自动选择 |
| `skill_id` | 可选；传入则走 Skill 感知对话 |
| `history` | 可选；一般不必传，服务端按 session 记多轮 |

### SSE

与站内一致：`data: <json>\n\n`，结束 `data: [DONE]\n\n`。

首包额外 `meta`：

```json
{ "meta": { "request_id": "agt_…", "session_id": "ags_…", "agent_id": "…" } }
```

后续含 `status` / `meta.steps` / `content`+`append` 等，见 `docs/agent-internal-api.md`。

响应头：`X-Request-Id`、`X-Session-Id`、`X-Agent-Id`。

## 对接步骤

1. 创建 OxAgent Open 应用并保存 `oxak_` Key  
2. 开通至少一个已启用的 OxAgent  
3. `POST /api/v1/agents/chat`，多轮带回 `session_id`  
4. Agent / Cursor 可改用 MCP：`/api/v1/agents/mcp`

## 契约一览

| 方法 | 路径 | 说明 |
|------|------|------|
| POST | `/api/v1/agents/chat` | **主推** SSE 会话 |
| GET | `/api/v1/agents` | 当前 Key 已开通目录 |
| * | `/api/v1/agents/mcp` | MCP（Streamable HTTP） |

鉴权：`Authorization: Bearer oxak_…` 或 `X-Api-Key: oxak_…`（与 Skill 的 `oxsk_` 分离）。

## MCP

```json
{
  "mcpServers": {
    "ox-agents": {
      "url": "https://<host>/api/v1/agents/mcp",
      "headers": {
        "Authorization": "Bearer oxak_你的密钥"
      }
    }
  }
}
```

| Tool | 说明 |
|------|------|
| `agents_list` | 已开通目录 |
| `agent_get` | 详情 |
| `agent_chat` | 主推；返回完整文本 + `session_id` |

## 与 Skill Open API 分工

| | OxAgent Open | Skill Open |
|--|--------------|------------|
| Key | `oxak_` | `oxsk_` |
| 路径 | `/api/v1/agents/…` | `/api/v1/skills/…` |
| 形态 | SSE 知识问答 | JSON 组参/发起请求 |
| MCP | `/api/v1/agents/mcp` | `/api/v1/mcp` |

## 表

见 `scripts/migrations/add-ox-agent-open-api.sql`（运行时也会 ensure）。
