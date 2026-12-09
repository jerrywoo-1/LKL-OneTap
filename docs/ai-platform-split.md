# AI 开放平台拆仓落地清单

> 目标：把 **AI 开放平台（OneTap）** 从本仓库迁出为独立项目；本仓只保留 **开发者平台** 能力；两边交互一律走 HTTP API。  
> 产品边界见 [`docs/two-platform-architecture.md`](./two-platform-architecture.md)。  
> 更新：2026-09-22

---

## 0. 一句话

```text
本仓 = 开发者平台（API 档案 / 调试 / 场景 / 工具）
       路径：…/VibeCoding/LKL-developer
新仓 = AI 开放平台（Agent / Skill / RAG / MCP / 会话 / 凭证 / 运营）
       路径：…/VibeCoding/ai-open-platform（与本仓同级）
连接 = ① 开发者 → OneTap Open API   ② 开发者 → OneTap「档案发布」Webhook
       ③ OneTap → 开发者「网关调试代理」（Skill 真实调拉卡拉）
```

本地开发端口建议：开发者 `5001`，AI 开放平台 `5002`（避免冲突）。

---

## 1. 迁出清单（从本仓 → 新仓）

### 1.1 路由 / 页面

| 迁出 | 说明 |
|------|------|
| `src/app/ai/**` | AI 工作台入口 |
| `src/components/platform/ai-open-platform-workbench.tsx` | AI 工作台壳 |
| `src/components/platform/onetap-chat.tsx` | OneTap 入口（薄包装，迁新仓） |
| `src/components/platform/platform-*-open*`、`skill-market*`、`platform-mcp*`、`credentials-*`（OneTap 侧） | 开放 / 市场 / 凭证 UI |

**本仓保留：** `src/app/[[...platform]]/**`、`platform-home`、API 文档/调试/场景/验签相关组件。

#### 对话壳：两边都保留（当前同仓复用）

现状是**一套 UI、两套入口/会话域**：

| 层 | 现状 | 拆仓后 |
|----|------|--------|
| UI 壳 | `QuickStartChat` + `src/components/chat/**` + `use-chat-sessions` | **两边都要有**；一期可复制，二期抽 `packages/chat-shell` |
| 开发者入口 | `platform-home` 内嵌 `QuickStartChat`（`workspace=developer`）；另有 `LakalaAiChat` | 本仓保留；后端只调远端 OneTap（契约 A） |
| OneTap 入口 | `OneTapChat` → 同壳 `variant="onetap"` / `workspace="onetap"` | 新仓保留 |
| 会话表 | 开发者：`chat_sessions`；OneTap：`ai_chat_*`（由 workspace 分流） | 表随各库；壳组件参数不变 |
| `smart-chat` | 同进程兼顾两 workspace | **两边各留一份适配层**：本仓瘦客户端 → Open API；新仓完整编排/Skill |

注意：不要把 `src/components/chat/**` / `quick-start-chat.tsx` 标成「只迁出」——迁走后开发者首页助手会空壳。

### 1.2 API（`src/app/api/`）

**→ 新仓（AI）**

| 前缀 | 说明 |
|------|------|
| `v1/` | 对客 Open API（skills / agents / mcp） |
| `skill-apps/`、`skill-entitlements/` | Skill App & Keys |
| `agent-apps/`、`agent-entitlements/` | OxAgent App & Keys |
| `skills/` | Skill 包运营 / 导入 / logo |
| `rag/` | 知识库 |
| `ox-agent/`、`ox-experience-config/` | Ox 质检 / 体验参数 |
| `ai-chat/`、`ai-chat-sessions/` | OneTap 会话持久化 |
| `smart-chat/`（完整编排版） | OneTap 侧主对话入口；含 Skill / Ox 编排 |
| `ai-channel/`、`ai-models/`（运营本体） | 渠道 / 模型运营；本仓只留「选用 ox_open」配置 |
| `credentials/` | 客户凭证资产（OneTap 一级「凭证」） |
| `chat-preview/` | Skill 产物预览（OneTap 作业强绑定；本仓若需预览可薄代理或外链） |

**← 本仓（开发者）保留**

| 前缀 | 说明 |
|------|------|
| `api-docs/`、`api-config/`、`debug/`、`debug-config/` | 档案与调试 |
| `appid-config/`、`scenarios/`、`tools/` | AppID / 场景 / 验签工具 |
| `auth/`、`users/`、`activity-logs/`、`system-config/`、`platform-menu-config/` | 账号与运营（可共享 SSO 后再议） |
| `chat-sessions/` | 开发者站内助手历史 |
| `smart-chat/`（瘦客户端版）或等价 | 解析 SSE / 会话 CRUD；**上游只打契约 A**，不跑本机 RAG/Skill 编排 |
| `ai-channel/`（仅渠道列表配置） | 扣子 / 拉卡拉 / `ox_open` 连接信息 |

### 1.3 库代码（`src/lib/` 等）

| → 新仓 | ← 本仓保留 |
|--------|------------|
| `src/lib/skills/**`、`src/lib/agents/**`、`src/lib/rag/**`、`src/lib/open-api/**` | `src/lib/api-docs/**`、`api-debug-*`、`lakala-v3-sign*`、`lkl-debug-config` |
| `src/lib/credentials/**` | `onetap-remote-client` **薄客户端**（只调远端 Open API） |
| `src/lib/ai-*`（运营本体）、`ox-experience-config` | `ai-platform-runtime` 外链开关；渠道配置读写 |
| 根目录 `skills/` 包 | — |
| `docs/agent-open-api.md`、`skill-open-api.md`、`oxagent-pipeline.md` | `docs/two-platform-architecture.md`、本清单 |

**两边都要（对话壳，勿单边迁空）：**

| 路径 | 说明 |
|------|------|
| `src/components/quick-start-chat.tsx` | 主对话壳（`variant` / `workspace` 区分入口） |
| `src/components/chat/**` | 气泡、预览布局、头像等 |
| `src/hooks/use-chat-sessions.ts`、`src/lib/chat-session-*.ts`、`coze-stream-status` 等 | 会话列表与 SSE 解析 |

可抽 **共享包（可选二期）**：`chat-shell`、`auth-core`、`ui`、`open-api-contracts`。一期允许**两边各留一份壳代码**，避免阻塞拆仓；以后再合并。

### 1.4 数据库表

| → AI 库（RDS B） | ← 开发者库（RDS A） |
|------------------|---------------------|
| `ai_chat_sessions` / `ai_chat_messages` | `users`、登录安全相关 |
| `rag_documents` / `rag_chunks` | `lkl_api_config`、`lkl_api_product_items`、分类 / 发布字段 |
| `ox_agent_apps` / `_keys` / `_entitlements` / `_open_*` | `lkl_appid` |
| `ox_skill_apps` / `_keys` / `_entitlements` / `_open_*` / `ox_skill_invocations` / confirm tokens | `lkl_business_scenario` |
| `ox_credential_assets` / `_profiles` / `_field_schemas` | `chat_sessions` / `chat_messages`（站内助手） |
| `ox_agent_quality_turns` | `user_activity_logs`、`system_config`（菜单等） |

迁移：按表 `mysqldump` → 新实例；应用改 `DATABASE_*`。**禁止**两应用长期共库。

迁移脚本归属：`scripts/migrations/add-rag*`、`add-ox*`、`add-ai-chat*` → 新仓；`add-api*`、`add-business-scenario*`、`add-lkl-appid*`、`add-user-login*` → 本仓。

### 1.5 部署 / 域名（示例）

| | 开发者平台 | AI 开放平台 |
|--|------------|-------------|
| 本地路径 | `…/VibeCoding/LKL-developer` | `…/VibeCoding/ai-open-platform`（同级） |
| 子域（示例） | `dev.example.com` | `ai.example.com` |
| 本地端口 | `5001` | `5002` |
| ECS / 进程 | 应用 A | 应用 B |
| 环境变量 | `AI_PUBLIC_ORIGIN`、`OX_AGENT_BASE_URL`、渠道 `ox_open` Key | `DEVELOPER_GATEWAY_BASE_URL`、`DEVELOPER_GATEWAY_TOKEN` |

---

## 2. 双向 API 契约（必须落地）

### 契约 A — 开发者平台 → AI 开放平台（已有，拆仓后强制远程）

**用途：** 站内助手 / OneTap 引流对话、（可选）Skill Playground。

| 项 | 约定 |
|----|------|
| Base | `OX_AGENT_BASE_URL` 或渠道 `base_url`（须含前缀，如 `https://ai.example.com/onetap`） |
| 鉴权 | `Authorization: Bearer oxak_…`（Agent）/ `oxsk_…`（Skill） |
| 主接口 | `POST /api/v1/agents/chat`（SSE）、`GET /api/v1/agents`；Skill 见 `docs/skill-open-api.md` |
| 本仓实现 | `src/lib/onetap-remote-client.ts`；**禁止**空 base 进程内捷径 |
| 运行时 | `FEATURE_AI_MENU_ENTRY=external` + `AI_PUBLIC_ORIGIN` → 顶栏/菜单外链 |

验收：关掉本仓 `/ai` 与 `v1` 路由后，选 `ox_open` 渠道仍能对话。

---

### 契约 B — OneTap ← 开发者：API 档案只读同步（RAG 投影）

**用途：** OneTap 经 Archives Open API（`ark_`）拉取已发布档案 → 索引 `knowledge_domain=api-doc`。

| 项 | 约定 |
|----|------|
| 方向 | OneTap 主动拉取开发者（只读） |
| 当前 | `ARCHIVE_BASE_URL` + `ARCHIVE_APP_KEY`；`src/lib/developer-archives/*`；运营台「同步 API 档案」 |
| 鉴权 | `Authorization: Bearer ark_…`（scope：`rag` + `export`） |
| 冷启动 | `POST /api/v1/archives/export` `view=rag` |
| 增量 | `GET /api/v1/archives?updated_since=…`（后续可挂定时任务） |
| 旧目标（webhook 推送） | 可选后置；不阻塞只读拉取 |

**请求草案（目标态）：**

```http
POST /api/internal/rag/api-doc-sync
Authorization: Bearer <m2m shared secret>
Content-Type: application/json
```

```json
{
  "event": "publish | restore | delete",
  "api_id": "string",
  "payload": { "title": "...", "path": "...", "markdown_or_structured": "..." },
  "knowledge_domain": "api-doc",
  "source_type": "api_config"
}
```

**响应：** `{ "ok": true, "document_id": "..." }`；失败可重试，开发者侧写失败队列/日志。

验收：发布一篇文档 → OneTap RAG 检索到 `api-doc` 条目；开发者库无 `rag_*` 表。

---

### 契约 C — AI → 开发者：网关调试代理（新建，拆仓阻塞项）

**用途：** Skill 执行真实拉卡拉请求时，**签名 + API 档案**仍以开发者平台为真相源；OneTap**不直连** `lkl_api_config`。

| 项 | 约定 |
|----|------|
| Base | `DEVELOPER_GATEWAY_BASE_URL`（如 `https://dev.example.com`） |
| 鉴权 | `Authorization: Bearer <DEVELOPER_GATEWAY_TOKEN>` 或 mTLS（内网） |
| 方法 | `POST /api/internal/gateway/invoke` |

**请求草案：**

```json
{
  "api_id": "nbill_ask_for_task",
  "api_path": "/api/v2/nbill/askForTask",
  "env": "test | prod",
  "body": { },
  "credential_ref": {
    "app_id": "...",
    "serial_no": "...",
    "merchant_no": "...",
    "private_key_pem": "...",
    "sm4_key": "可选"
  }
}
```

说明：`credential_ref` 一期可由 OneTap 凭证 Profile 展开后传入；二期改为开发者侧只收 `profile_token` / 短期 ticket，避免私钥过网（Credential Broker）。

**响应草案（对齐现 debug 结果）：**

```json
{
  "ok": true,
  "http_status": 200,
  "gateway_env": "test",
  "request_url": "https://...",
  "biz": { "code": "000000", "msg": "...", "resp_data": {} },
  "error": null
}
```

**本仓改动：** 从现有 `/api/debug` + `execute-via-debug` 抽出 internal 路由，校验 m2m Token，**不**对公网开放（Nginx 仅内网 / IP 白名单）。

**新仓改动：** `execute-via-debug`（或等价）改为 HTTP 客户端调本契约，删除对 `getMysqlConnection` / `lkl_api_config` 的依赖。

验收：OneTap Skill「申请对账单」在独立库上成功；开发者库无 Skill 表；抓包可见走 `gateway/invoke`。

---

## 3. 账号（建议一并约定）

| 方案 | 说明 |
|------|------|
| **推荐** | 同一 `JWT_SECRET` + Cookie `Domain=.example.com`，或统一 OIDC；用户表可在开发者库，OneTap 只存 `user_id` |
| 过渡 | 两套登录；运营账号手工对齐（仅测试） |

---

## 4. 执行顺序（检查清单）

- [x] **冻结边界**：评审本文 §1 / §2；与 `two-platform-architecture.md` 一致  
- [x] **新仓脚手架**：`…/ai-open-platform` 已迁入 `/ai`、`v1`、Skill/RAG/凭证等；本地 `5002`；本仓 `OX_AGENT_BASE_URL` / `AI_PUBLIC_ORIGIN` → 新仓  
- [ ] **契约 A**：验证 `ox_open` 全远程（渠道 Key 指新仓 Origin）  
- [x] **契约 C**：本仓 `POST /api/internal/gateway/invoke`；新仓 `execute-via-debug` 在配置 `DEVELOPER_GATEWAY_*` 时走远程  
- [ ] **契约 B**：`api-doc-sync` 替换同进程 `syncApiConfigToRag`  
- [ ] **拆库**：表按 §1.4 迁 RDS B；双 `.env`（当前过渡期仍可共库）  
- [ ] **DNS / Nginx**：子域分流；本仓删 `/ai`、`v1`、ox/rag 路由（本仓 `/ai` 已在配置 `AI_PUBLIC_ORIGIN` 时 redirect）  
- [x] **清理（本地）**：本仓菜单 `FEATURE_AI_MENU_ENTRY=external` + `AI_PUBLIC_ORIGIN=http://localhost:5002`  

---

## 5. 相关文档

| 文档 | 用途 |
|------|------|
| [`two-platform-architecture.md`](./two-platform-architecture.md) | 产品硬边界与演进 |
| [`agent-open-api.md`](./agent-open-api.md) | 契约 A（Agent） |
| [`skill-open-api.md`](./skill-open-api.md) | 契约 A（Skill） |
| [`deploy/DEPLOYMENT.md`](../deploy/DEPLOYMENT.md) | 部署基线（拆仓后复制为两套） |

---

## 6. 修订记录

| 日期 | 说明 |
|------|------|
| 2026-09-22 | 初版：迁出目录/表清单 + 契约 A/B/C |
| 2026-09-22 | 明确对话壳两边保留：`QuickStartChat` / `chat/**` 同仓复用，拆仓后勿单边迁空 |
| 2026-09-22 | 新仓路径定为同级 `…/VibeCoding/ai-open-platform`；本地端口建议 5002 |
| 2026-09-22 | 代码迁入新仓可启动；契约 C 落地；本仓顶栏/菜单外链 localhost:5002；共库过渡 |
