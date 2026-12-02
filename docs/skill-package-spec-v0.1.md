# Skill Package Spec v0.1

> 运营侧上传与管理**三方 / 外部** Skill 包；对客侧（OneTap 对话、能力市场）与官方 Skill 同一套入口。  
> **MCP-first**：Skill = 业务剧本；连接器 = 执行面；RAG = 多域知识。  
> 支持：**编排类**（绑定连接器 + tools）与 **指导类**（注入 `SKILL.md`；可声明 connector 走远程 MCP）。  
> 短期不支持 coding 运行时 / 包内任意脚本执行。  
> 总览见 [`docs/mcp-first-architecture.md`](./mcp-first-architecture.md)。

## 1. 产品约定

| 维度 | 约定 |
|------|------|
| 运营 | 可上传 zip、预览校验、入库、启用/上架、试跑（有 tools 时）、删除 |
| 对客 | 选择器、开通、对话一致；纯指导类（无 tools、无 MCP 绑定）不支持 Invoke |
| 运行 | 导入后落入 `SkillDefinition`（`kind=assembled`） |
| 来源 | `source=imported_package` |
| 连接器 | 清单 `connectors[]` 声明依赖；执行前须用户已开通 |
| 编排执行 | `tools` 非空 → 经声明的连接器出站（拉卡拉过渡期 = `platform_debug` HTTP 适配） |
| 指导 + MCP | `tools` 空但声明 connector → 远程/stdio MCP tool-calling |
| 纯指导 | 无 tools、无 connector → 注入指引；默认 **按需** RAG（`rag_mode=on_demand`） |

**已下线**「勾选已上架 API 组装」；创作与上架只走标准包（`skill.yaml` + `connectors` + 可选 `SKILL.md`）。拉卡拉开放平台只是连接器之一，不为它单独做一套 Skill 体系。

## 2. 包结构（两种均可）

### 2.1 编排类（可选 SKILL.md）

```
{skill-id}/
├── skill.yaml          # 必选：机读清单（亦接受 skill.json / manifest.yaml）
├── SKILL.md            # 推荐：说明与对话指引
├── logo.png            # 可选
└── references/         # 可选：并入 instructions，不执行
    └── *.md
```

### 2.2 指导类（兼容 agentskills.io）

```
{skill-id}/
├── SKILL.md            # 必选：YAML frontmatter（name/description）+ Markdown 正文
└── references/         # 可选
    └── *.md
```

上传形态：目录打成 zip（顶层单目录或扁平）。

## 3. skill.yaml 字段

### 3.1 根字段

| 字段 | 必填 | 说明 |
|------|------|------|
| `spec_version` | 建议 | `0.1` |
| `id` | 是 | 小写字母数字与 `-_`，≤64 |
| `version` | 建议 | semver |
| `display_name` | 是 | 展示名 |
| `description` | 是 | 简介 |
| `category` | 否 | 默认空；建议用中文产品分类（对账结算、收单收银…） |
| `provider` | 否 | 提供商展示名 |
| `profile` | 否 | `api_orchestration`（默认）或 `agent_guidance` |
| **`connectors`** | **强烈建议** | 依赖的连接器 id 列表，如 `[lakala-open]`、`[textin]` |
| `help_suggestions` | 否 | 字符串数组 |
| `rag_mode` | 否 | 指导类：`off` / `on_demand`（默认）/ `always` |
| `knowledge_domains` | 否 | 触发 RAG 时收窄域，如 `[ops-sop, recon]`；**勿默认只绑 api-doc** |
| `agent` | 否 | 编排策略（见 3.1.1） |
| `tools` | 否 | **可空**：空则指导类（或纯 MCP 绑定） |
| `instructions` | 否 | 额外指引文本 |

#### 3.1.1 `connectors`（连接器绑定）

扁平列表（默认**全部就绪**才可出站）：

```yaml
connectors:
  - lakala-open          # 拉卡拉开放平台（过渡期 HTTP；未来可换 MCP）
  # - textin             # 亦可多连接器（指导类 MCP 已支持）
```

分组策略（`require_all` 全要 + `require_any` 组内至少一个）：

```yaml
connectors:
  require_all:
    - textin
  require_any:
    - shuidi
    - tianyancha
    - qichacha
```

亦可拆成正式字段 `connector_policy` + 扁平 `connectors`。`SKILL.md` 兼容行：`connector_require_all:` / `connector_require_any:`。

- 包内声明为**默认值**；运营台「关联信息」可覆盖连接器绑定（`connectors_override`）。第三方包缺声明时由运营补齐，重传包不会冲掉已覆盖的绑定（可点「恢复包声明」）。  
- 有 `tools[].api_id` 的拉卡拉产品组 Skill：**必须**包含 `lakala-open`。  
- 仅 MCP 的指导类：写连接器 id；亦可在 `SKILL.md` 正文保留 `connector_id:` 行（兼容旧包，正式字段优先）。  
- 平台能力 Skill（如本地表格报告）可不声明连接器。

#### 3.1.2 agent（编排策略）

通用 Agent 内核：**每轮先 LLM 意图分类** → Memory → 规划 → 校验 → 执行 → 再规划。  
关键词/触发词仅在无 pipeline 模型或 JSON 解析失败时降级，**不作主路径**。

意图枚举（`skill-turn-intent`）：`new_delivery` / `replay_artifact` / `continue_job` / `query_status` / `confirm` / `cancel` / `execute_tools` / `help` / `other`。

| 字段 | 默认 | 说明 |
|------|------|------|
| `replan_every_turn` | `true` | 每轮非确认/取消/继续话术时打断旧 job 并重规划 |
| `prefer_llm_plan` | `true` | 意图与工具规划均优先 pipeline 模型 |
| `allow_heuristic_fallback` | `true` | LLM 失败/无凭证时回退启发式 |

Memory 槽位键来自工具 `params` 的 `context` 与 `capture`；规划器读 `needs_context` / `produces`。

### 3.2 runtime（有 tools 时）

| 字段 | 必填 | 说明 |
|------|------|------|
| `env` | 是 | 清单声明常用 `test`；**真实网关环境以凭证组合「开发参数.env」为准**（test/prod） |
| `credentials_source` | 否 | `user_default`（默认，对话任务走连接器凭证组合）；`experience` 仅用于「开放」模块模拟，产品组 Skill 勿默认强制 |
| `executor` | 是 | 见下表 |
| `max_amount_fen` | 是 | 正整数 |

**执行器分层：**

| 值 | 说明 |
|------|------|
| `platform_debug` | **过渡期**：经 `lakala-open` 连接器签名调用开放平台 HTTP（语义 = 该连接器的 HTTP 适配，不是全局底座） |
| `file_loader` | 会话 OSS STS + `filePath` 拉对象（平台能力，与支付通道解耦） |
| `mcp`（规划） | 经声明连接器的 MCP tools 出站 |
| `local_transform`（规划） | 平台白名单本地变换；**不执行**包内任意脚本 |

指导类可省略 runtime，或 `executor: none`。

### 3.3 tools[]（可空）

有 tools 时每项需 `id`、以及：

- **拉卡拉过渡期**：`api_id`（开放平台档案 id）或 `api_path` — 视为 `lakala-open` 上的逻辑 tool 键  
- 或平台能力 `executor`（如 `file_loader`）

参数约定要点：

- `asArray`：需要数组形态时显式打开；**下载中心 `merIds`/`orgNos` 宜为字符串**，勿滥用 asArray。  
- `capture`：成功后写入会话；可含 `filePublicUrl` / 预览相关字段。  
- `omit_fields`：门闩字段（如 OSS 的 `filePath`）不入请求体。

### 3.4 SKILL.md

- **agentskills.io**：frontmatter 至少 `name`、`description`；正文为执行指引。  
- 导入时写入 `SkillDefinition.instructions`（可合并 `references/*.md`）。  
- **快捷建议**仅来自 frontmatter / `## 快捷建议` 等专用章节（见既有规则）。  
- **RAG 策略**（指导类）：`on_demand`（默认）/ `off` / `always`；用 `knowledge_domains` 收窄。  
- **包内 HTML 体验页**：`skill://…` 预览约定不变。  
- **不执行**包内 `scripts/`。

## 4. 导入与上架规则

1. 有 `skill.yaml` → 按清单解析；`tools` 空或 `profile=agent_guidance` → 指导类。  
2. 仅有 `SKILL.md` → 按 Agent Skills 解析为指导类（`id` 来自 `name`）。  
3. 有 `api_id` 的 tools：档案须已发布（过渡期校验）；并建议 `connectors` 含 `lakala-open`。  
4. 入库：`kind=assembled`，`source=imported_package`，写入 `connectors`，默认未启用、未上架。  
5. 同 `id` 再导入覆盖定义（保留开通关系与运营开关）。  
6. 启用 + 上架后：对话可选；纯指导类 Chat 可用，Invoke 返回 `SKILL_GUIDANCE_ONLY`。

## 5. 与官方 Skill / 市面规范

| | 产品组编排包 | 薄调用包 | 指导 / MCP 包 |
|--|--------------|----------|----------------|
| 典型 | `recon-download-center` | `lakala-open-invoke` | 天眼查 / 合合指引 |
| 连接器 | `lakala-open` 等 | `lakala-open` | remote/stdio MCP |
| tools | 产品相关接口组 | 通用/示例调用 | 可空（MCP 动态工具） |
| 对客 | 主路径 | 研发/排障 | 查询类能力 |

市面主流格式：[Agent Skills](https://agentskills.io/specification)。本平台发现层兼容；拉卡拉执行层过渡期仍走签名 HTTP。

## 6. 非目标（明确不做）

- coding / **任意**包内脚本沙箱  
- 对客下载 Skill 源包（运营侧可下载已落盘 zip，用于环境间覆盖上传）  
- 生产环境默认执行（须凭证 `env=prod` 且用户确认写操作）  
- 每个 HTTP 路径自动生成一个对客 Skill  
- 把 RAG api-doc 当执行引擎  

## 7. 包浏览与详情页

- 导入 commit 时 zip 落盘至 `uploads/skill-packages/{skillId}/package.zip`
- 上传预览 / 详情页：`GET /api/skills/{id}/package`、文件预览 API
- 运营下载源包：`GET /api/skills/{id}/package?download=1`（管理员；用于测→产覆盖上传）
- 运营编辑迁到 `/ai/admin/skill/{id}` 二级页

## 8. 实现锚点

- 导入：`src/lib/skills/skill-package-import.ts`  
- 定义：`src/lib/skills/skill-definition.ts`（含 `connectors`）  
- 连接器解析：`resolveSkillConnectors`  
- 架构：`docs/mcp-first-architecture.md`  
