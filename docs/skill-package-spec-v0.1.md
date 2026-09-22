# Skill Package Spec v0.1

> 运营侧上传与管理**三方 / 外部** Skill 包；对客侧（拉宝对话、能力市场）与官方 Skill 同一套入口。  
> 支持两类包：**编排类**（调已上架 API）与 **指导类**（无 API，注入 `SKILL.md` 指引对话）。  
> 短期不支持 coding 运行时 / 包内脚本执行。

## 1. 产品约定

| 维度 | 约定 |
|------|------|
| 运营 | 可上传 zip、预览校验、入库、启用/上架、试跑（有 tools 时）、删除 |
| 对客 | 选择器、开通、对话一致；指导类不支持 Invoke / MCP 工具调用 |
| 运行 | 导入后落入 `SkillDefinition`（`kind=assembled`） |
| 来源 | `source=imported_package` |
| 编排执行 | `tools` 非空 → `platform_debug` |
| 指导执行 | `tools` 为空 → 将 `instructions`（SKILL.md）注入 LLM；默认 **按需** 检索知识库（`rag_mode=on_demand`） |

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

## 3. skill.yaml 字段（编排类 / 可选指导清单）

### 3.1 根字段

| 字段 | 必填 | 说明 |
|------|------|------|
| `spec_version` | 建议 | `0.1` |
| `id` | 是 | 小写字母数字与 `-_`，≤64 |
| `version` | 建议 | semver |
| `display_name` | 是 | 展示名 |
| `description` | 是 | 简介 |
| `category` | 否 | 默认 `custom` |
| `profile` | 否 | `api_orchestration`（默认）或 `agent_guidance` |
| `help_suggestions` | 否 | 字符串数组 |
| `rag_mode` | 否 | 指导类：`off` / `on_demand`（默认）/ `always` |
| `knowledge_domains` | 否 | 触发 RAG 时收窄域，如 `[onboarding, api-doc]` |
| `agent` | 否 | 编排策略（见 3.1.1）；场景差异写在 `instructions` |
| `tools` | 否 | **可空**：空则视为指导类 |
| `instructions` | 否 | 额外指引文本（含规划策略，供 LLM 规划器阅读） |

#### 3.1.1 agent（编排策略）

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
| `executor` | 是 | 包级默认 `platform_debug`；工具级可覆盖 |
| `max_amount_fen` | 是 | 正整数 |

**工具级 `executor`（官方 / 编排类扩展）：**

| 值 | 说明 |
|------|------|
| `platform_debug`（默认） | 走平台调试网关签名调用已上架 API |
| `file_loader` | 用会话 OSS STS + `filePath` 拉对象并落地预览（非开放平台 HTTP） |
| `local_transform`（规划中） | 平台白名单本地变换（如 xlsx→HTML 报告）；**不执行**包内任意脚本 |

指导类可省略 runtime，或 `executor: none`（忽略）。

### 3.3 tools[]（可空）

有 tools 时每项需 `id`、`api_id`（已上架）或平台能力 `executor`、`params` 等。

参数约定要点：

- `asArray`：需要数组形态时显式打开；**下载中心 `merIds`/`orgNos` 宜为字符串**，勿滥用 asArray。
- `capture`：成功后写入会话；可含 `filePublicUrl` / 预览相关字段，供右侧 spreadsheet 或后续 HTML 预览。
- `omit_fields`：门闩字段（如 OSS 的 `filePath`）不入请求体。

### 3.4 SKILL.md

- **agentskills.io**：frontmatter 至少 `name`、`description`；正文为执行指引。
- 导入时写入 `SkillDefinition.instructions`（可合并 `references/*.md`）。
- **快捷建议**（对话下方可点话术）仅来自：
  - frontmatter 的 `help_suggestions` / `suggestions`（或 `metadata` 内同名字段）
  - 正文专用章节标题：`## 快捷建议`、`## Help suggestions` 等下的列表项
  - 未配置时默认为一条「按「{displayName}」的指引协助我」
- **不会**从正文任意 `-` 列表自动抽取（避免 Agent 规则误当快捷选项）。
- **RAG 策略**（指导类）：
  - `rag_mode: on_demand`（默认）：仅 Skill 包内指引；用户问 API/文档/字段时才检索知识库
  - `rag_mode: off`：永不检索；`always`：每轮都检索（旧行为）
  - `knowledge_domains`：检索时收窄分区（如 `onboarding`）
- **包内 HTML 体验页**：`flow_lab.html` 等可在对话中点击，于右侧 iframe 预览（须 Skill 已启用且包已落盘）。Skill 作者可写 `[体验页](skill://flow_lab.html)` 或让模型输出 `` `flow_lab.html` ``。
- **不执行**包内 `scripts/`；忽略证书与可执行入口。

## 4. 导入与上架规则

1. 有 `skill.yaml` → 按清单解析；`tools` 空或 `profile=agent_guidance` → 指导类。  
2. 仅有 `SKILL.md` → 按 Agent Skills 解析为指导类（`id` 来自 `name`）。  
3. 有 tools 时每个 `api_id` 必须已发布。  
4. 入库：`kind=assembled`，`source=imported_package`，默认未启用、未上架。  
5. 同 `id` 再导入覆盖定义（保留开通关系与运营开关）。  
6. 启用 + 上架后：对话可选；指导类 Chat 可用，Invoke 返回 `SKILL_GUIDANCE_ONLY`。

## 5. 与官方 Skill / 市面规范

| | 官方组装 | 三方编排包 | 三方指导包 |
|--|----------|------------|------------|
| 创建 | 运营勾选 API | skill.yaml + tools | SKILL.md（或空 tools） |
| 存储 | 同一 `SkillDefinition` | 同左 | 同左 + `instructions` |
| 对话 | 编排 | 编排 | 注入指引 + RAG |
| Invoke | 有 | 有 | 无 |

市面主流格式：[Agent Skills](https://agentskills.io/specification)（`SKILL.md`）。本平台发现层兼容；执行层仅在有 `tools`/`api_id` 时走平台调试链路。

## 6. 非目标（明确不做）

- coding / OpenCode / **任意**包内脚本沙箱（`scripts/` 不执行；报告类能力走平台白名单 executor）  
- 对客下载 Skill 源包  
- 生产环境默认执行（须凭证 `env=prod` 且用户确认写操作）  
- 把指导类伪装成可 Invoke 的 API Skill  

## 7. 包浏览与详情页

- 导入 commit 时 zip 落盘至 `uploads/skill-packages/{skillId}/package.zip`
- 上传预览 / 详情页：`GET /api/skills/{id}/package`、文件预览 API
- 运营编辑迁到 `/ai/admin/skill/{id}` 二级页（概览 / 定义 / 指引 / 包内容）

## 8. 实现锚点

- `src/lib/skills/skill-package-import.ts`  
- `POST /api/skills/import`  
- `SkillDefinition.instructions` + `isGuidanceSkill()`  
- `run-skill-turn` → `agent-loop`（Memory + LLM 规划）  
- `GET /api/ox-agent/planner-health?probe=1`（规划模型健康检查）  
- `run-skill-turn`：指导类注入 `system_prompt_extra`  
