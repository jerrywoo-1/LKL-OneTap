# AI Agent 对内 API 契约（一期）

工作台与管理台共用同一套 **OxAgent**（原自建 RAG / `openai_rag`）核心；未来若开放 Public API，稳定面拟落在 **Chat / Retrieve / Knowledge** 三组。本期仅固化对内边界，不做 API Key / 多租户。

## 模块边界

| 层 | 路径 | 职责 |
|----|------|------|
| 网关 | `POST /api/smart-chat` | 按 `provider` 分流；`openai_rag`（OxAgent）走 Agent Core |
| Facade | `src/lib/rag/agent-facade.ts` | `runRagChat` / `runRagRetrieveDebug` |
| 检索 | `src/lib/rag/run-retrieval.ts` | 双通道检索（精确 + 语义 → 合并 → 重排） |
| 回答 | `src/lib/rag/stream-answer.ts` | 在检索结果上生成（SSE） |
| 知识 | `/api/rag/documents*`、`/api/rag/settings` | 条目 CRUD、向量配置 |

配置边界（设置页左侧 **AI Agent** 二级菜单）：

- **Agent**（`ai_channel_config`）：实例、人设、引用模型、启停/默认、角色可见性
- **模型**：对话模型提供方（OxAgent 引用）
- **知识与检索**：知识条目 + Embedding / Top-K / 改写·重排 / 效果策略
- **Skill**：可对话选择的能力包与发起请求策略
- **质量管控**：OxAgent 回合回放与人工质检
- **健康与诊断**：空库、未向量化、调试检索
- **流水线**：只读查看检索/回复/路由说明（源文件 `docs/oxagent-pipeline.md`，接口 `GET /api/ox-agent/pipeline-doc`）

深链示例：`/settings?menu=self-agent&section=skill`。

---

## 1. Chat（对内）

`POST /api/smart-chat`

- 鉴权：登录用户（与现网一致）；按会话绑定 / 默认 Agent + `allowed_roles`
- 当解析到的 Agent `provider === openai_rag`（展示名 **OxAgent**）时：
  - 调用 `runRagChat({ message, history, channelCode })`
  - 响应：`text/event-stream`

### SSE 事件（JSON，`data: ...`）

| 字段 | 说明 |
|------|------|
| `status.phase` | `understanding` / `tool` / `answering` |
| `status.toolName` | 工具步骤展示名 |
| `meta.steps` | 检索步骤文案列表 |
| `meta.retrievalQuery` | 实际检索句 |
| `meta.anchors` | 路径 / API ID 等锚点 |
| `meta.citations` | 命中摘要（title / apiId / score / documentId） |
| `meta.answerMode` | `locked_polish` / `guide_summarize` / `scenario_locked` / `llm` |
| `content` + `append` | 流式正文 |
| `[DONE]` | 结束 |

响应头：`X-AI-Channel`、`X-AI-Channel-Name`（URI 编码）。

---

## 2. Retrieve-debug（管理侧）

`POST /api/rag/retrieve-debug`（**admin**）

```json
{ "question": "…", "channel_code": "openai_rag_xxx" }
```

- 走与 Chat **相同**的 `runRagRetrieval`，**不**调用回答模型
- 返回：anchors、retrievalQuery、精确/语义命中摘要、steps、预判 `answerMode`
- 限流：约 30 次 / 分钟 / IP

用途：控制台「健康与诊断 → 调试检索」。

---

## 3. Health（管理侧）

`GET /api/rag/health`（**admin**）

返回：

- 知识：总数 / 启用 / 启用但未向量化 / 链接来源 / 抽样
- 默认 OxAgent 是否对话配置完整
- Embedding 是否可用
- `alerts[]`（空库、缺向量、无 Agent 等）

---

## 4. Knowledge（对内，既有）

| 方法 | 路径 | 说明 |
|------|------|------|
| GET/POST | `/api/rag/documents` | 列表 / 创建 / 批量导入 / 重向量 |
| GET/PUT/DELETE | `/api/rag/documents/[id]` | 单条 |
| GET/PUT | `/api/rag/settings` | Embedding 与检索开关 |
| POST | `/api/rag/fetch-url` | 链接拉取预览 |

均需 **admin**。

---

## 5. OxAgent 质量管控（管理侧，与使用记录独立）

| 方法 | 路径 | 说明 |
|------|------|------|
| POST | `/api/ox-agent/quality` | 会话方写入回合轨迹（关联 `chat_messages` + RagTrace） |
| GET | `/api/ox-agent/quality` | admin 列表（pending/reviewed） |
| GET/PATCH | `/api/ox-agent/quality/[id]` | 详情（全文问答）/ 评分·标签·备注 |

表：`ox_agent_quality_turns`。使用记录 `user_activity_logs` **不改产品形态**。

---

## 扩展预留（二期及以后）

- 持久化 `rag_query_logs`（request_id、命中、耗时）
- 金标问句回归
- Public API（已落地一期）：见 `docs/agent-open-api.md`  
  - `POST /api/v1/agents/chat`（`oxak_` + SSE）  
  - `GET /api/v1/agents`  
  - MCP：`/api/v1/agents/mcp`
