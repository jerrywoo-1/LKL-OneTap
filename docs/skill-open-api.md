# 对客 Skill Open API（一期）

主推远程 **Skill** 能力，不下载 Skill 文件。站内 OxAgent 会话能力不变。

路径按**能力域**划分（`/api/v1/skills/…`），并提供 **MCP 通道**（`/api/v1/mcp`）。  
OxAgent 知识问答见独立能力域：`docs/agent-open-api.md`（`oxak_` / `/api/v1/agents/…`）。

前台：「工具 → 技能」为登录用户开通；「开放」里 APP & Keys / Playground / MCP（`/ai/open/{skill|agent}/…`）把已开通技能**授权给应用**。HTTP 与 MCP 契约仍分域，共用「APP & Keys」（`oxsk_` / `oxak_`）。

请求日志记录调用方式（HTTP / MCP / 控制台）。当前对客 Skill 路径主要为规则组参、不调用大模型，Tokens 列通常为空（字段已预留）。

## 主推：会话式 Chat（简单）

对齐站内「说话 → 执行」体验：客户主要传一句话，平台负责选工具、组参、记多轮上下文。

```http
POST /api/v1/skills/chat
Authorization: Bearer oxsk_…
```

```json
{
  "message": "帮我下一笔 0.55 元的测试单",
  "session_id": "可选，多轮请带回",
  "skill_id": "可选，开通多个时可限定",
  "dry_run": true
}
```

| 字段 | 说明 |
|------|------|
| `message` | 自然语言（必填） |
| `session_id` | 会话 ID；不传则服务端创建并在响应中返回 |
| `skill_id` | 可选限定；不传则在已开通范围内自动路由 |
| `dry_run` | `true` 时只组参不真正调用开放平台 |

写操作若返回 `needs_confirm`：对**同一 session** 再发 `message: "确认"` 即可，无需客户管理 `confirm_token`。

金额等会从自然语言解析（如「0.55元」「55分」）；显式业务覆盖见下方高级 Invoke。

## 对接步骤（摘要）

1. 管理员对客上架 Skill  
2. 创建 API Key 应用并开通 Skill  
3. `POST /api/v1/skills/chat` + `dry_run: true` 核对 `request_params`  
4. 去掉 dry_run 正式调用；待确认时回复「确认」  
5. 多轮带回同一 `session_id`  

## 契约一览

| 方法 | 路径 | 说明 |
|------|------|------|
| POST | `/api/v1/skills/chat` | **主推**会话式调用 |
| GET | `/api/v1/skills` | 目录 |
| GET | `/api/v1/skills/{skill_id}` | 详情（可选） |
| POST | `/api/v1/skills/invoke` | 高级：自行传 tool_id / params |
| POST | `/api/v1/skills/confirm` | 高级：显式 confirm_token |
| * | `/api/v1/mcp` | **MCP 通道**（Streamable HTTP，见下） |

鉴权：`Authorization: Bearer oxsk_…` 或 `X-Api-Key: oxsk_…`

## MCP 通道

与 Open API **共用同一套 Skill 编排与 API Key**，额外提供标准 MCP Tools，供兼容 Streamable HTTP 的 MCP 客户端发现并调用。

端点（根地址须含挂载前缀，默认 `/onetap`）：

```text
https://<host>/onetap/api/v1/mcp
```

客户端配置示例：

```json
{
  "mcpServers": {
    "ox-skills": {
      "url": "https://<host>/onetap/api/v1/mcp",
      "headers": {
        "Authorization": "Bearer oxsk_你的密钥"
      }
    }
  }
}
```

仅支持 stdio 的客户端可用桥接：

```bash
npx -y mcp-remote https://<host>/onetap/api/v1/mcp --header "Authorization: Bearer oxsk_…"
```

| MCP Tool | 映射 | 说明 |
|----------|------|------|
| `skills_list` | 已开通目录 | 发现能力 |
| `skill_get` | Skill 详情 | 工具 / 触发词 |
| `skill_chat` | `POST /api/v1/skills/chat` | **主推** |
| `skill_invoke` | `POST /api/v1/skills/invoke` | 确定式 |
| `skill_confirm` | `POST /api/v1/skills/confirm` | 显式确认 |

工具返回 JSON 文本，字段与 Open API 一致（含 `status` / `session_id` / `pending` / `request_params`）。

## 高级 Invoke（确定式）

适合强集成、必须指定工具与字段时：

```json
POST /api/v1/skills/invoke
{
  "skill_id": "counter-checkout",
  "tool_id": "counter_order_create",
  "input": "帮我下一笔 1 分的收银台测试单",
  "params": { "total_amount": 1 },
  "dry_run": false,
  "context": {}
}
```

兼容别名：`/api/v1/invoke`、`/api/v1/skills/{id}/invoke|confirm`（不推荐新接入）。

## 响应 status

| status | 含义 |
|--------|------|
| `ok` | 执行完成 |
| `dry_run` | 仅组参 |
| `needs_confirm` | 回复「确认」（chat）或调 confirm |
| `error` | 失败 |

## 常见 code

`UNAUTHORIZED` / `SKILL_NOT_FOUND` / `SKILL_NOT_ENABLED` / `SKILL_REQUIRED` / `TOOL_REQUIRED` / `PARAM_ERROR` / `CONFIRM_INVALID`；业务成功常见 `000000`。

## 表

见 `scripts/migrations/add-ox-skill-open-api.sql`（含 entitlements、sessions；运行时也会 ensure）。
