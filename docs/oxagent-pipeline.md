# OxAgent 检索 / 回复 / 路由流水线

面向管理端联调与验收：说明自建 **OxAgent**（`provider = openai_rag`）在一次对话中如何分流、检索与生成。  
扣子 / 拉卡拉 AI 走对方 Agent API，**不走**本文流水线。

---

## 1. 总览

```text
用户消息
  → POST /api/smart-chat（按 Agent provider 分流）
      ├─ coze / lakala → 调用对方 Agent API
      └─ openai_rag（OxAgent）
            → 若绑定 skillId 且 Skill 已启用
            │     → Skill 编排（向开放平台 API 发起请求）
            │     → 未处理则回退 RAG
            └─ 否则 RAG
                  → 检索（改写 → 精确 + 语义 → 合并 → 重排）
                  → 选择回答模式 → 对话模型流式输出
```

| 层 | 主要代码 | 职责 |
|----|----------|------|
| 网关 | `src/app/api/smart-chat/route.ts` | 鉴权、选 Agent、按 provider 分流 |
| Agent 门面 | `src/lib/rag/agent-facade.ts` | `runRagChat`；有 Skill 时先走 Skill |
| Skill | `src/lib/skills/run-skill-turn.ts` 等 | 意图/触发词 → 工具调用 → 上下文串联 |
| 检索 | `src/lib/rag/run-retrieval.ts` | 双通道检索与步骤 `meta.steps` |
| 回答 | `src/lib/rag/stream-answer.ts` | 按模式生成 SSE 正文 |
| 配置合并 | `src/lib/rag/resolve-config.ts` | Agent 话术 + **会话模型**提供方 + 向量/检索设置 |

配置入口（设置 → 左侧 **AI Agent** 二级菜单）：

- **Agent**：OxAgent / 扣子 / 拉卡拉实例、人设、引用会话模型
- **会话模型**：对话模型连接（DeepSeek / 千问等）；向量不在此配置
- **知识与检索**：知识条目、Embedding、Top-K、改写/重排、效果策略
- **Skill**：可对话选择的能力包与发起请求策略
- **质量管控**：回合回放与人工质检
- **健康与诊断**：空库/缺向量告警、**调试检索**（不生成回答）
- **流水线**：只读实现说明（本文）

> **两项目边界**：开发者平台与 OneTap（AI 开放平台）的职责划分、能力包与知识域见  
> [`docs/two-platform-architecture.md`](./two-platform-architecture.md)。

---

## 2. 路由逻辑

### 2.1 Provider 分流

`smart-chat` 解析当前会话 Agent：

- `coze` / `lakala`：转发对方平台，本站不做知识检索与 Skill。
- `openai_rag`：进入 OxAgent 核心。

### 2.2 Skill 优先

当请求携带 `skillId`：

1. 进入 `runSkillAwareChat`。
2. **`skillId=auto`（Auto 模式）**：先 `routeSkillForMessage`（触发词 → 待确认动作 / 进行中 Job → **编排计划**短 JSON 校验，置信不足则不进 Skill），再进入对应 Skill 或回退 RAG。meta 含 `skillRoute` / `routedSkillId` / `skillRouteReason`。
3. 指定具体 Skill：强制走该 Skill 通道。
4. **AgentLoop（多步）**：若用户话命中 ≥2 个工具、或含「然后/接着」等串联词、或会话中有进行中的 `job`，则进入 `tryRunAgentLoop`：`orchestration-plan`（触发词优先 → LLM 短 JSON 计划 → 校验 toolId → 失败回退启发式）→ 同轮连续执行 → 写操作 `require_confirm` 时挂起（HITL）→ 确认后 resume。单步短指令仍走原模板/组装 Skill。
5. 模板 Skill（如收银台闭环）按意图/触发词编排工具；写操作可要求确认。
6. 组装 Skill 按工具标签/触发词匹配后调用对应 `api_id`。
7. Skill **未处理**（如纯讲解）时，回退同一套 RAG 检索回答。
8. 讲解类问句（「怎么用 / 参数说明…」）对模板 Skill 可直接走 RAG，避免误发起请求。

编排计划 schema（`src/lib/skills/orchestration-plan.ts`）：

```json
{"intent":"execute|skill_help|multi_step|none","skillId":"<id|null>","steps":[{"toolId":"..."}],"confidence":0~1}
```

对话输入区仅在选中 **OxAgent** 时展示 Skill 下拉（无 / Auto / 具体 Skill）；`skillContext`（含 `pending` / `job`）用于单号串联与长任务续跑。

### 2.3 无 Skill：纯 RAG

未选 Skill（`skillId` 为空）时，直接 `streamRagAnswer`：先检索再生成。

---

## 3. 检索流水线

实现：`runRagRetrieval`（健康诊断「调试检索」与 Chat **共用**）。

典型步骤（会出现在 `meta.steps` / 调试结果中）：

1. **确定检索句**  
   - 可开关：查询改写（保锚点，如路径、api_id）。  
   - 关闭则用原问句。
2. **精确召回**  
   - 路径 / API ID / 关键词等硬匹配，保底下限受「知识与检索」中 `exact_floor` 等影响。
3. **语义召回**  
   - Embedding 相似度；候选规模受 `top_k`、`candidate_multiplier` 影响。
4. **合并去重**  
   - 精确与语义结果合并。
5. **重排（可选）**  
   - 对话模型 listwise 排序；失败则回退启发式。
6. **预判回答模式**  
   - 根据命中形态选择后续生成策略（见下一节）。

历史多轮：受 `history_turns`、`history_isolation` 控制，避免串题。

---

## 4. 回答模式与生成

实现：`stream-answer.ts`。在检索结果上选择模式（`meta.answerMode`），再调用对话模型流式输出。

| 模式（示意） | 含义 |
|--------------|------|
| `locked_polish` | 强锁定知识库字段/路径，少发挥 |
| `guide_summarize` | 手册类提炼讲解（可开关） |
| `scenario_locked` | 方案附录式锁定（可开关） |
| `llm` | 常规带资料生成 |

人设 / 补充提示词 / 回答策略（均衡、严谨、讲解）来自 **Agent** 配置；  
对话 `api_key` / `base_url` / `chat_model` 来自 **会话模型** 提供方（旧版内联字段仍兼容）。

SSE 中常见字段：

- `status.phase`：`understanding` / `tool` / `answering`
- `meta.steps`：流水线步骤文案
- `meta.retrievalQuery`：实际检索句
- `meta.citations`：命中摘要
- `content`：流式正文

---

## 5. 如何验证（建议路径）

| 目的 | 做法 |
|------|------|
| 检索是否命中 | **健康与诊断 → 调试检索**（不消耗完整回答） |
| 端到端话术 | 工作台选 OxAgent，看回复与「本轮过程」steps |
| Skill 发起请求 | 选中 Skill 后下发口语指令；**Skill → 调用记录** |
| 效果回归 | **质量管控** 查看回合轨迹与人工评分 |
| 配置是否齐全 | 健康告警：无知识、缺向量、模型未配等 |

契约级 API 说明见仓库 `docs/agent-internal-api.md`。

---

## 6. 边界与安全（摘要）

- Skill 发起请求默认**仅测试环境**，金额上限与写操作确认在 Skill 定义中配置。
- 知识库事实（字段名、URL、错误码）以检索锁定为准，人设不能覆盖硬规则。
- 管理端本页为**只读说明**，改行为请到对应 Tab（模型 / 知识 / Skill / Agent）。
