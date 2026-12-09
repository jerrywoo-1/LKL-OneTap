# 开发者平台 × OneTap（AI 开放平台）：两项目边界与演进

> 状态：架构定稿（验证期同仓路径共存；目标独立部署 / 独立域名）  
> 更新：2026-09-22  
> 相关：`docs/oxagent-pipeline.md`、`docs/agent-open-api.md`、`docs/skill-open-api.md`  
> **拆仓执行清单（迁出目录/表 + 双向 API）：** [`docs/ai-platform-split.md`](./ai-platform-split.md)

---

## 1. 一句话定位

| 项目 | 定位 |
|------|------|
| **开发者平台** | API 档案 / 调试 / 场景 / 工具的**真相源与工作台**；智能能力为**调用方**（嵌入或 Open API 调用 OneTap） |
| **OneTap（AI 开放平台）** | Agent / Skill / RAG / MCP / 会话 / 作业 / 运营的**产品本体**；对客作业台与专家能力 |

开发者平台 **不拥有** OxAgent 运营配置；OneTap **不拥有** API 档案编辑权（只读投影）。

---

## 2. 产品关系

```text
┌────────────────────────────────┐            ┌──────────────────────────────────┐
│ 开发者平台（独立项目）            │   调用     │ OneTap / AI 开放平台（独立项目）       │
│ · API 档案 / 调试 / 场景 / 验签   │ ────────► │ · Agent / Skill / RAG / MCP         │
│ · 渠道：扣子 / 拉卡拉 / ox_open（oxak_）│  Open API │ · 会话（ai_chat_*）/ 作业 / 审计       │
│ · 不部署 Ox 本体运营台            │  / 嵌入   │ · Sub Agent 只在此运营与 entitlement │
└────────────────────────────────┘            └──────────────────────────────────┘
         │ 发布 API 档案（单向同步）
         └──────────────────────────────────────────────► OneTap RAG 域 api-doc
```

验证期：同仓、路径 `/` vs `/ai`、共用登录。目标期：独立域名、独立部署单元，契约以 Open API / MCP / SSO 为准。

---

## 3. 职责硬边界

| 能力 | 开发者平台 | OneTap |
|------|------------|------|
| API 文档、在线调试、验签 | ✅ 真相源 | ❌ 只读同步 |
| 扣子 / 拉卡拉渠道凭证 | ✅ Agent 渠道 | ❌ |
| OxAgent 实例、人设、模型、Skill | ❌ | ✅ |
| 查账 / 对账 / 提款 / 分账作业 | ❌ | ✅ Skill Pack |
| **开发调试 / 接入方案 Agent** | ❌ 不部署 | ✅ **托管**；开发者平台**调用** |
| API / 接入类知识 | ✅ **产出与发布** | ✅ **索引与检索**（域 `api-doc` / `onboarding`） |
| 运营 / 对账 / 商户 SOP 知识 | ❌ | ✅（域 `ops-sop` / `recon` 等） |
| 作业会话历史 | ❌ | ✅ `ai_chat_sessions` |
| 开发者站内助手会话 | 可薄客户端 / 本地渠道会话 | Ox 会话数据宜在 OneTap（目标态） |

---

## 4. 边界靠 entitlement，不靠写死「能力包」

**Sub Agent 只在 OneTap 内拆分与运营。** 开发者平台不运营 Ox 本体，只通过 Open API 调用被授权的实例。

| 机制 | 作用 |
|------|------|
| **工具版块 · 用户开通** | 登录用户在「工具 → 专家 / 技能 / 连接器」开通；站内作业台按账号门禁 |
| **开放 · APP & Keys + entitlement** | 某个 `oxak_` / `oxsk_` 能调哪些 OxAgent / Skill（Open API / MCP 对客边界）；授权前须已完成用户开通 |
| **独立 OxAgent 实例** | 人设 / 模型 / Skill / 知识策略不同时拆实例 |
| **`knowledge_domain` 文档标签** | 知识条目逻辑分区（api-doc 等），便于运营与同步；**不是**代码写死的 Pack |

不要用枚举「developer / merchant-ops …」能力包当产品配置。站内可用性看「用户开了哪些」；对外调用看「App 被授权了哪些」。

### 何时升格为独立 Sub Agent

1. Skill 白名单几乎不重叠  
2. 安全策略不同（金额频率、双人确认）  
3. 人设 / 话术固定且差异大  
4. 面向不同用户群或需独立质检 / 上下架  

一期建议：OneTap 少数 OxAgent；站内按用户开通；对开发者平台只授权调试/接入类实例。

---

## 5. 知识库策略

- **不建议** 多套物理库（同步成本高）。  
- **一套** `rag_documents` + **`knowledge_domain` 逻辑分区**（见 `src/lib/rag-knowledge-domains.ts`）。  
- **api-doc 只是语料类型之一**，不是 Skill 执行面；真实调用走连接器（见 [`mcp-first-architecture.md`](./mcp-first-architecture.md)）。  
- API 档案：开发者平台发布 → `syncApiConfigToRag` → `source_type=api_config` 且 **`knowledge_domain=api-doc`**（单向，供「问文档」）。  
- 运营 / 对账文档：仅在 OneTap 运营台录入，域为 `ops-sop` / `recon` 等；**不同步回**开发者平台。  

| Domain | 含义 | 主要来源 |
|--------|------|----------|
| `api-doc` | 接口档案投影（知识，非执行） | 开发者平台发布 |
| `onboarding` | 接入 / 场景说明 | OneTap 运营或开发者发布子集 |
| `ops-sop` | 商户运营 SOP | OneTap |
| `recon` | 对账口径 / FAQ | OneTap |
| `general` | 未分类手工 / URL | OneTap |

检索默认不过滤域；业务 Skill 应用 `knowledge_domains` 收窄（如对账用 `recon`），避免全局先搜 api-doc。

---

## 6. 会话与数据隔离

| 表 / 域 | 归属 |
|---------|------|
| `chat_sessions` / `chat_messages` | 开发者平台站内助手（扣子等 / 历史） |
| `ai_chat_sessions` / `ai_chat_messages` | **OneTap 作业会话**（物理隔离） |
| `ox_skill_*` / `ox_agent_*` Open | OneTap |
| `rag_documents` | OneTap 资产（含开发者投影的 api-doc） |
| `lkl_api_config` | 开发者平台真相源 |

目标态：开发者站内若需 Ox，应调 OneTap Open API，会话落 OneTap（或约定 `workspace=developer_embed`）。

---

## 7. 开发者如何调用 OneTap Ox

1. **OneTap**：开放 → OxAgents → APP & Keys，新建应用（如「开发者平台」），保存 `oxak_`；**entitlement 只开通应对开发者暴露的 OxAgent**。  
2. **开发者平台**：系统设置 → Agent 渠道 → 新建 **「OneTap Ox（Open API）」**（`ox_open`），填入 `oxak_`；**必须**填写 OneTap API 根地址（或环境变量 `OX_AGENT_BASE_URL`），**须含挂载前缀**（如 `http://localhost:5002/onetap` / `https://host/onetap`），**不再支持**空 base 进程内捷径。  
3. **对话**：站内助手选该渠道 → `smart-chat` 走 HTTP `/api/v1/agents/chat`（Key + entitlement）；也可直接 HTTP / MCP。  
4. **调试执行**：走 OneTap Skill；试跑凭证与对客凭证均在 OneTap 维护（见 §7.1），**不读**开发者平台调试参数。  
5. **文档更新**：开发者发布 API → OneTap `api-doc` 重索引。  

> 开发者平台助手列表**不再**直接挂本地 `openai_rag`；Ox 本体仅在 OneTap 运营台与「OneTap」作业台使用。

环境变量（可选）：`OX_AGENT_BASE_URL`（ox_open 必填回退）、`FEATURE_AI_PLATFORM` / `AI_PUBLIC_ORIGIN`（配置后顶栏 OneTap 外链）/ `FEATURE_AI_MENU_ENTRY`。`OX_AGENT_RUNTIME_MODE` 已弱化，以渠道 `ox_open` + HTTP 为准。

### 7.1 凭证资产（独立一级「凭证」）

凭证是**客户账号级**的数据连接资产：OneTap 作业台内 Skill/Ox 调用要用，开放对接（`oxsk_` / MCP）也要用，因此**不放在「开放」下**（开放只负责 Key、开通、Playground、日志等对接能力）。

#### 一级导航

```text
OneTap  |  凭证  |  开放  |  运营（管理员）
        ↑
   客户维护凭证库；多 App / 多场景复用同一套
```

| 一级 | 受众 | 职责 |
|------|------|------|
| **OneTap** | 登录客户 | 对话、Skill 作业（消费凭证） |
| **凭证** | 登录客户 | **独立维护**各类凭证；可组合、可复用 |
| **开放** | 对接方 | APP & Keys、Playground、MCP、日志（**引用**凭证，不内嵌） |
| **运营** | 管理员 | Ox/Skill/RAG；**体验参数**（平台沙箱，非客户凭证） |

#### 凭证类别（一期枚举，可扩展）

> **商户 vs 开发参数**：商户信息只放**业务主体标识**（商户号、渠道号、终端号等）；AppID、证书序列号、私钥、SM4、环境地址等属于**对接/签名用的开发参数**。开发者平台曾把二者合在「调试参数」里，是因为多数接口请求体都要带商户号，并不代表它们同属「商户信息」。

| 类别 ID | 名称 | 典型字段（示例） |
|---------|------|------------------|
| `merchant` | 商户信息 | **商户号**、**渠道号**、**终端号**（及同类业务侧标识；不含 AppID/私钥） |
| `developer` | 开发参数 | AppID、证书序列号、签名私钥、SM4、环境（测试/生产）、回调地址等——调开放平台 API 的**接入与签名**配置 |
| `split` | 分账信息 | 分账接收方、比例、规则引用等 |
| `wallet` | 钱包账户信息 | 钱包账户、结算相关标识 |
| `enterprise` | 企业基本信息 | 企业名称、证照、主体标识（供 Skill/审核场景引用） |

Skill 组参时通常**同时引用** Profile 内的 `merchant` + `developer`（请求体用商户号/终端号，签名用 AppID/私钥）。这与开发者平台「调试参数一条配置里全填」的交互可以并存为 Profile 组合，但数据模型上应分表/分类存储。

实现上建议两层：

1. **凭证条目**（`ox_credential_assets`）：按 `owner_user_id` + `category` + `name` 存一类数据的一份实例（如「华东生产商户」）。  
2. **凭证组合 / Profile**（`ox_credential_profiles`）：客户命名的组合，按类别**引用**上述条目（如：商户= A，分账= B，钱包= C）。Skill / App **只绑定 Profile ID**，多 App 可共用同一 Profile。

```text
凭证（一级）
  ├── 商户信息        → 多条 merchant asset
  ├── 开发参数        → 多条 developer asset
  ├── 分账信息        → …
  ├── 钱包账户信息    → …
  ├── 企业基本信息    → …
  └── 凭证组合（Profile）→ 跨类别引用，供 OneTap / App 选用
```

#### 消费方如何引用（不重复配置）

| 消费方 | 行为 |
|--------|------|
| **OneTap 作业台** | 会话或 Skill 执行前选择/记忆 `credential_profile_id`（默认用账号默认 Profile） |
| **开放 · Skill App** | 创建/编辑 App 时「默认凭证组合」下拉，指向 Profile；**不**在 App 内重复填商户号 |
| **Open API / MCP** | `oxsk_` 鉴权 → App → `default_credential_profile_id`（可选请求级 `credential_profile_id` 覆盖） |

校验：Profile 与 Asset 均须属于同一 `owner_user_id`；禁止跨客户引用。

#### 与「体验参数配置」的边界

| | 运营 · 体验参数配置 | 凭证 · 客户资产 |
|--|---------------------|-----------------|
| 菜单 | 运营 → 配置 | **凭证**（一级） |
| 归属 | 平台 | 客户账号 |
| 用途 | 平台 Playground / 未登录试跑 | OneTap 真实作业 + 对客 Open 调用 |
| App | 不应对客绑定 | App **引用** Profile |

原则：

1. Skill 组参：`credential` 类型字段解析为 Profile → 按类别取 Asset 字段；不再读开发者平台 `lkl_appid`。  
2. 废弃「每个 App 内嵌一套商户参数」；`bound_debug_config_id` 仅作试跑过渡，对客改 `default_credential_profile_id`。  
3. 二期：某类别支持「外部系统授权」代替明文密钥（Credential Broker）。

---

## 8. 落地顺序（执行清单）

### Phase 1 — OneTap Ox 本体 + 知识域标签

- [x] 架构文档（本文）  
- [x] `rag_documents.knowledge_domain` + API 同步打标 `api-doc`  
- [x] 去掉写死能力包；边界改 entitlement  
- [ ] 预置「开发调试」等 OxAgent 实例（运营配置）  

### Phase 2 — 开发者平台：Key 调用 OneTap

- [x] 渠道类型 `ox_open`（api_key / base_url / agent_id）  
- [x] `smart-chat` 经 `oxak_` 调 Open API（同仓进程内或远程 HTTP）  
- [x] 系统设置仅 `coze` / `lakala` / `ox_open`；Ox 本体在 `/ai/admin`  
- [x] 顶栏「OneTap」快捷入口  
- [x] 生产环境拆仓后默认填 `OX_AGENT_BASE_URL`（进程内 ox_open 捷径已关闭；同仓验证可填本机 Origin）  
- [x] 配置 `AI_PUBLIC_ORIGIN` 时顶栏「OneTap」走外链 

### Phase 3 — API → api-doc 单向管道强化

- [x] 发布 / 恢复即 `syncApiConfigToRagSafe`  
- [x] 投影条目固定 `knowledge_domain=api-doc`  
- [ ] 管理端「仅 api-doc 健康检查」与失败告警  
- [ ]（目标）跨服务 webhook 替代同进程调用  

### Phase 4 — 凭证（一级菜单）与客户 Profile

- [x] 运营侧「体验参数配置」（平台沙箱，与开发者调试隔离）  
- [ ] **一级「凭证」**：按类别维护 Asset + Profile 组合  
- [ ] OneTap / Skill / Open：引用 `credential_profile_id`，App 不内嵌商户参数  
- [ ] 迁移 `bound_debug_config_id` → `default_credential_profile_id`（对客路径）  
- [ ]（二期）外部系统数据授权 / Credential Broker  

### Phase 5 — merchant Skill 与 entitlement 强化

- [ ] App entitlement 按 Agent / Skill 白名单强制  
- [ ] 对账等 Skill 与 confirm 策略  
- [ ] 独立域名后关闭同仓 feature 开关的耦合  

---

## 9. 与「同仓两入口」方案的差别（勿回退）

| 错误假设 | 正确边界 |
|----------|----------|
| 开发者 / OneTap = 同产品两菜单 | 两个部署单元、两套产品 |
| Sub Agent 按入口随便挂两边 | Sub Agent **只在 OneTap**；开发者是 **消费者** |
| RAG 主要是 UI 过滤 | RAG **归属 OneTap**；开发者 **发布 + 调用** |
| OneTap 复用开发者对话壳即可 | 开发者复用 **OneTap Agent API**；作业会话在 OneTap |

---

## 10. 关键代码索引

| 主题 | 路径 |
|------|------|
| 知识域标签 | `src/lib/rag-knowledge-domains.ts` |
| OneTap Ox Open 调用 | `src/lib/onetap-remote-client.ts`（`ox_open` / `oxak_`） |
| OneTap 运行时开关 | `src/lib/ai-platform-runtime.ts` |
| OneTap 会话表 | `src/storage/repositories/ai-chat-session.ts` |
| API→RAG 投影 | `src/lib/rag/documents-service.ts` → `syncApiConfigToRag` |
| Ox 流水线 | `docs/oxagent-pipeline.md` |
| Agent Open | `docs/agent-open-api.md` |
| Skill Open | `docs/skill-open-api.md` |
| OneTap 工作台 | `src/components/platform/ai-open-platform-workbench.tsx` |
| 开发者引流 | `src/components/platform/platform-ai-intro-panel.tsx` |

---

## 11. 修订记录

| 日期 | 说明 |
|------|------|
| 2026-08-26 | 初版：两项目硬边界、知识域、落地顺序 |
| 2026-08-26 | 去掉写死能力包；开发者侧 `ox_open` + oxak_ 调用 Open API |
| 2026-08-27 | 凭证分类修正：商户信息仅商户号/渠道号/终端号；AppID/私钥等归开发参数 |
| 2026-09-22 | 补充拆仓落地清单链接：`docs/ai-platform-split.md`（迁出清单 + 契约 A/B/C） |
