# WorkBuddy Agent 规范 vs OxAgent 实现对照

> 对照文档：`/Users/wuhongjian/VibeCoding/Agent实现规范.md`  
> 对照实现：拉卡拉开放平台 OxAgent（Skill 编排 / AgentLoop）  
> 目标一致：**交付可验证产物**，而不是「工具调通」。

---

## 1. 一句话结论

我们已有 **Plan-and-Execute + HITL 确认 + 同轮轮询** 骨架，**不是从零重写 Agent**。

WorkBuddy 范式更强调：

> **静态文档约束 × 运行时写死校验 × 错误兜底链路**

当前最大差距在 **验证层**（终态未强制写死）与 **可观测 checkpoint**（无服务端任务级重放），而不是缺整套编排框架。

---

## 2. 架构形态对比

| 维度 | WorkBuddy 范式 | OxAgent 现状 |
|------|----------------|--------------|
| 哲学 | 交付 = 验证 = 产物；文档是约束，执行靠代码写死 | 声明式 Skill + 短 JSON 规划 + 确定性执行器 |
| 运行时 | Task → Step → Action；checkpoint；可重放 | 会话内 `AgentJob` + cursor + `skillContext` 回传 |
| 规划方式 | Plan-then-Act / ReAct；观察可回灌 | LLM 输出一行 JSON `toolId` 序列；非原生 function calling |
| 执行 | 每步校验 + 退避重试 + 人工接管 | `executeSkillTool`；写操作 `require_confirm`；同轮 sleep 轮询 |
| 后台 | 可有独立任务/worker | **无**任务队列 / 子 Agent；未跑完靠「继续」续聊 |
| 入口 | 通用 Agent 运行时 | `smart-chat` → Skill turn → AgentLoop / 组装 Skill / RAG 回退 |

### OxAgent 主路径（简图）

```text
用户消息
 → POST /api/smart-chat
      └─ openai_rag（OxAgent）
            → runSkillAwareChat
                  ├─ skillId=auto → routeSkillForMessage
                  ├─ tryRunAgentLoop（多步：意图 → Memory → 规划 → 执行）
                  ├─ assembled / template（短路径）
                  └─ 未处理 → RAG
```

关键代码：

- `src/lib/skills/agent-loop.ts` — 多步内核
- `src/lib/skills/skill-turn-intent.ts` — 意图分类
- `src/lib/skills/orchestration-plan.ts` — 工具规划
- `src/lib/skills/execute-skill-tool.ts` — 单工具执行
- `docs/oxagent-pipeline.md` — 流水线说明

---

## 3. 六层对照

| 层 | WorkBuddy | OxAgent | 差距 |
|----|-----------|---------|------|
| ① 意图澄清 | 槽位抽取 + 低置信反问 + 必澄清清单 | LLM/启发式意图 + 话术抽槽；关键参数常静默默认（如昨天 / `TRAN_DETAIL`） | **缺低置信反问门闩** |
| ② 规划 | Plan-then-Act / ReAct；计划进状态机 | 短 JSON 规划器 + 启发式管线；观察结果不作为原生 tool-call 回灌 | 规划脆；模型一跑偏就靠启发式兜底 |
| ③ Skill/工具 | When 正反面 + IO schema + `retryable` | yaml/md 三段式雏形；触发词 / capture 较全；凭证注入 | 缺「不适用」反例、`retryable` 契约 |
| ④ 执行与状态 | Task/Step/Action + checkpoint + 退避重试 | 会话 job/cursor；同轮 sleep 轮询；无服务端任务库 | **无持久 checkpoint / 后台 worker** |
| ⑤ 验证 | L1/L2/L3 写死终态（`filePath` + URL + 可读） | 有空列表/轮询逻辑；终态未强制写死为成功条件 | **最大差距：假成功 / 半成品** |
| ⑥ 记忆与知识 | 工作记忆 + 用户长期偏好 + 领域知识 | `skillContext` / `agentMemory` / `artifacts`；领域规则部分在 `instructions` | 缺用户长期偏好库与任务级 trace 库 |

---

## 4. 财务对账链路：能力清单

| 能力 | OxAgent | 规范要求 | 判定 |
|------|---------|----------|------|
| 写操作确认 | `require_confirm` + `pending` | 写前展示参数确认 | 接近 |
| 有 taskId 不重申请 | 启发式 / 规则已加强 | 固化进规划与 replan 约束 | 接近 |
| 自动轮询 | 同轮约 90s sleep 轮询 | 上限 + 退避 + 终态判定 | 部分 |
| 终态产物 | 有 `file_loader` / 卡片，未强制门闩 | `filePath` + `filePublicUrl` + 可读写死 | **不足** |
| 低置信反问 | 常默认昨天 / `TRAN_DETAIL` | 日期 / 类型必澄清 | **不足** |
| Trace | 「任务执行过程」steps 文本 | Step 入出参可重放 | 偏弱 |
| 凭证优先级 | 凭证注入，禁对话覆盖商户号 | 凭证 > 上下文 > 口述 > 默认 | 接近 |
| 100001 限流 | 有复用已有任务逻辑 | 业务错误不重试 + 替代路径 | 部分 |
| 空查询 | 已改进为保留 taskId 并轮询 | 空列表不得当成功 | 接近 / 需固化 |

---

## 5. 规范 Check List 对照（§13）

### 5.1 Skill 设计层

| 项 | 现状 |
|----|------|
| When 是否写正反两面（适用 + 不适用）？ | 部分有适用场景；**不适用 / 边界**不足 |
| Output 是否定义 `retryable`？ | **无**统一契约 |
| 凭证是否明确禁止对话覆盖？ | **有**（商户/机构凭证注入） |

### 5.2 编排策略层

| 项 | 现状 |
|----|------|
| 每轮可重规划是否配套 taskId 存活？ | 有加强，仍需与 replan **硬绑定** |
| 写操作是否有确认？ | **有** |
| 流式降级是否允许假装成功？ | 风险仍在：缺终态门闩时可能「查询成功」收尾 |

### 5.3 执行与状态层

| 项 | 现状 |
|----|------|
| Task ID 体系？ | 有业务 `taskId` + 会话 `job.id`；非完整 Task/Step/Action 树 |
| 每 Step 写 checkpoint？ | **无**服务端持久化；主要靠前端回传 context |
| 轮询上限与退避？ | 有上限；退避策略偏弱 |
| 失败断点续传？ | 有「继续」；依赖会话 context 完整性 |

### 5.4 验证层

| 项 | 现状 |
|----|------|
| L1/L2/L3 三级校验？ | **基本缺失**（规范亦标为最大差距） |
| 终态校验是否写死强制？ | **否** |
| 失败后自动重试 / 兜底？ | 部分（空列表重试、100001 复用）；未体系化 |

### 5.5 记忆层

| 项 | 现状 |
|----|------|
| 工作记忆含完整 Step 列表？ | job.steps 有；入出参快照不全 |
| 用户记忆被 Skill 利用？ | **基本无**长期偏好 |
| 领域知识注入？ | `instructions` / SKILL.md 部分注入 |

### 5.6 可观测性

| 项 | 现状 |
|----|------|
| 完整 trace？ | 气泡「任务执行过程」偏日志文案 |
| 成功率 / 时长 / 接管率？ | 有调用日志雏形；**缺**交付级指标看板 |
| 错误定位到 Step/Action？ | 部分可看；缺结构化存储 |

---

## 6. 改造路线（对齐同等交付效果）

### P0 — 立刻抬交付率（建议先做）

| # | 改造项 | 预期效果 | 主要落点 |
|---|--------|----------|----------|
| 1 | 写死 L3 终态：无 `filePublicUrl`（或约定终态字段）不得 `job=completed` | 消灭「查询成功即交付」 | `agent-loop.ts` |
| 2 | 轮询：上限 + 退避；空列表 ≠ 成功；超时保持可续跑 | 消灭半途返回 | `agent-loop.ts` / `execute-skill-tool.ts` |
| 3 | 文件落地后可读性校验（xlsx 可解析 / 最小 size） | 消灭空壳文件 | `execute-file-loader.ts` |

### P1 — 稳定与少返工

| # | 改造项 | 预期效果 | 主要落点 |
|---|--------|----------|----------|
| 4 | 日期 / `taskType` 低置信强制反问，禁止静默默认关键参数 | 减少错账单 | `skill-turn-intent.ts` / AgentLoop 澄清态 |
| 5 | `taskId` 存活与 `replan_every_turn` 硬规则（有 Id 禁重复 ask） | 降 100001 / 乱申请 | `orchestration-plan.ts` / `agent-loop.ts` |
| 6 | Step checkpoint 持久化（DB）+ 可重放 trace | 断点续传与排障 | 新表 + 会话「继续」读服务端 |

### P2 — 规范对齐与可量化

| # | 改造项 | 预期效果 |
|---|--------|----------|
| 7 | Skill When 补「不适用」；Output 补 `retryable` | 命中率与错误分流 |
| 8 | 可选：原生 function calling 或观察回灌轻量 ReAct | 规划更稳（成本更高） |
| 9 | 任务成功率 / 时长 / 人工接管率指标看板 | 可量化对齐 WorkBuddy |

### 建议落地顺序

1. **agent-loop 完成门**：缺终态产物 → 禁止 `completed`（✅ 见 `docs/oxagent-upgrade-plan.md` T01）
2. **轮询退避 + file_loader 可读性校验**（✅ T02 / T03）
3. **意图层**：低置信日期/类型进入「澄清」态，不直接申请（T04）
4. **可选**：`ox_agent_step_checkpoints` 表存 Step，前端「继续」读服务端（T06）

详细任务拆解与本仓差异说明：**[docs/oxagent-upgrade-plan.md](./oxagent-upgrade-plan.md)**。

---

## 7. 短期不必做的

- 整框架替换为 LangGraph / 通用 ReAct 运行时  
- 全面原生 function calling  
- 子 Agent 体系  

以上投入大，对「对账交付成功率」的边际收益 **低于先补验证层**。

---

## 8. 规范原文要点（便于对照）

WorkBuddy 文档强调的四条原则：

1. **交付 = 验证 = 产物**
2. **静态设计 + 动态校验双轨制**（文档 ≠ 运行时会遵守）
3. **防御性优先**（写操作确认；读操作也要校验空结果）
4. **失败可见**（可追踪、可重放、可定位）

以及六层：意图澄清 → 规划 → Skill/工具 → 执行与状态 → **验证** → 记忆与知识。

其一句话总结：

> Agent 的交付能力 = 静态文档约束 × 动态运行时校验 × 错误兜底链路。三者缺一，交付就不可靠。先把验证层补齐，交付成功率会有立竿见影的提升。

---

## 9. 修订记录

| 日期 | 说明 |
|------|------|
| 2026-09-08 | 初版：基于 WorkBuddy《Agent实现规范.md》与 OxAgent 代码/流水线文档对照输出 |
