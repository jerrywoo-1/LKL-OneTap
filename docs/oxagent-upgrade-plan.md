# OxAgent 升级执行计划（本仓落地版）

> 参考：WorkBuddy《财务对账_OxAgent改造执行单》+ `docs/workbuddy-vs-oxagent.md`  
> 原则：**结合 Ox 现有 AgentJob / skillContext / 同轮轮询**，吸收 WorkBuddy「交付=验证=产物」思想，不引入 LangGraph / 全量 ReAct。

---

## 与 WorkBuddy 执行单的差异（刻意）

| WorkBuddy 草案 | 本仓做法 |
|----------------|----------|
| `pending_replay` 新状态 | **保持 `running`**，用户点「继续」续跑（与现有 HITL 一致） |
| 终态看 `lastStep.result` | 看 **`skillContext` 槽位**（`filePublicUrl` / `reportPublicUrl`） |
| 独立 `pollUntilTerminal` 框架 | 在现有 `agent-loop` 同轮 sleep 上加 **退避 + 时长上限** |
| 引入 `xlsx`/sheetjs | 复用 **`jszip` + `chat-preview-spreadsheet`** |
| Prisma / BIGSERIAL | 后续 checkpoint 用现有 **MySQL + `scripts/migrations`** |
| 全 Skill 一把切 | **`agent.required_artifact_keys` 灰度**；对账 / HTML 报告默认开启 |

---

## 进度

| # | 标题 | 状态 |
|---|------|------|
| T01 | L3 终态完成门闩 | ✅ `terminal-gate.ts` + `agent-loop.sealOrExtendJob` |
| T02 | 轮询退避数值化 | ✅ `agent.poll` + 同轮退避循环 |
| T03 | 文件落地可读性校验 | ✅ `validate-file-artifact.ts` → `execute-file-loader` |
| T04 | 低置信反问门闩 | ✅ `recon-clarify.ts`（对账灰度） |
| T05 | taskId 存活与 replan 硬规则 | ✅ 改为**意图路由** `preflightCheckForReconciliation`（GENERATE 强制 ask，非一律禁 ask） |
| T06 | Step checkpoint 持久化 | 待做 |
| T07 | 轻量观察回灌 | 待做 |
| T08 | When 不适用 + retryable | 待做 |
| T09 | 度量指标 schema | 待做 |

---

## 已落地要点

### T01 — L3 门闩

- 配置：`SkillDefinition.agent.required_artifact_keys`
- 对账默认 / 兜底：`filePublicUrl`；HTML 报告：`reportPublicUrl`
- `job.cursor` 跑完后调用 `evaluateTerminalGate`：
  - 通过 → `completed`
  - 未通过 → 尝试 `trimFilePipelineByContext` **续接** OSS/加载；仍缺则 **保持 `running`** 并提示，日志 `L3 gate failed`

### T02 — 轮询

默认（可在 skill.yaml `agent.poll` 覆盖）：

- `maxDurationMs: 180000`
- `baseIntervalMs: 2000`，`backoffFactor: 1.5`，`maxIntervalMs: 15000`
- 空列表继续轮询（≠ 成功）；FAIL 立刻停；超时保持 `running`

### T03 — 文件校验

落地后：`size ≥ 2KB` + 可解析（xlsx/csv）+ 至少 1 行。失败抛 `FILE_VALIDATION_FAILED` 并删除空壳文件。

### T04 — 低置信澄清

- `detectReconClarifyNeed`：仅 `recon-download-center`
- 「6 月对账单」无年份 → 反问；裸「对账单」→ 反问；「昨天交易明细」放行

### T05 — taskId / 意图路由

- **前置**：`intentForReconciliation()` + `INTENT_FIRST_TOOL`（`skill-turn-intent.ts`）
- `preflightCheckForReconciliation`：GENERATE 首步强制 `askForTask`；QUERY 才禁 ask / 精查
- 澄清挂起 `pendingClarify`，补「2026年8月的」拼回原目标再 GENERATE
- 100001 复用失败时错误文案引导精查

---

## 建议回归（对账）

1. 完整交付：昨天明细 → 预览卡片（须 `completed` + `filePublicUrl`）
2. 仅查询成功无文件：不得 `completed`
3. 轮询超时：`running` +「继续」
4. 损坏/过小文件：加载失败，不进入交付完成

---

## 修订

| 日期 | 说明 |
|------|------|
| 2026-09-08 | 初版：P0（T01–T03）按本仓落地 |
