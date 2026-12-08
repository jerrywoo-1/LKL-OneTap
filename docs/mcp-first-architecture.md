# MCP-first 定位：迁移方案（定稿）

> 更新：2026-11-26  
> 背景：OneTap 从「强耦合拉卡拉开放平台 API 组装」转为「多连接器 MCP 执行面 + 标准 Skill 编排」。  
> 相关：`docs/skill-package-spec-v0.1.md`、`docs/two-platform-architecture.md`、`AGENTS.md`

---

## 1. 一句话

```text
Skill  = 业务剧本（意图 / 步骤 / 校验 / 交付）
连接器 = 执行面（拉卡拉开放平台只是其中一个；未来可换 MCP）
RAG    = 多域知识（api-doc 只是一种语料，不是执行引擎）
```

---

## 2. 拉卡拉尚无 MCP 时怎么做？

**需要保留 API 调用，但不要回到「运营勾选 api_id 组装 Skill」当主路径。**

推荐分层：

| 层 | 是什么 | 现在怎么实现 | 有 MCP 以后 |
|----|--------|--------------|-------------|
| **连接器 `lakala-open`** | 凭证 + 出站通道 | `lakala_credentials` 适配器：本地签名 → 开放平台 HTTP | 换成 `remote_mcp` / 官方 MCP，**Skill 包尽量不动** |
| **平台调用 Skill（薄）** | 研发/调试「按接口调用」 | `lakala-open-invoke`：依赖 `lakala-open`，按 path/api_id 组参调用 | 变为 MCP tool 的薄封装或下线 |
| **API 产品组 Skill（厚）** | 对账 / 收银 / 结算等业务交付 | 标准 Skill 包：`connectors: [lakala-open]` + 包内 tools（过渡期仍写 `api_id`）+ `SKILL.md` 剧本 | tools 名对齐 MCP；剧本与交付门闩保留 |

### 2.1 要不要「开放平台调用 Skill」？

**要，但是薄的、面向研发/排障，不是对客主商品。**

- 职责：已开通 `lakala-open` 时，按自然语言或显式 `api_id`/`path` 发起一次调用、展示结果。  
- 不负责：完整业务交付（对账文件、支付闭环等）。  
- 对客主路径仍是**产品组 Skill**。

### 2.2 要不要「各 API 产品组分装 Skill」？

**要，而且这是主路径。**

按**业务产品组**封装（下载中心对账、收银台、分账…），而不是每个 HTTP 接口一个 Skill：

- 一个产品组 Skill ≈ 一组相关接口 + 编排剧本 + 交付标准  
- 包内可声明多个 `tools[]`（过渡期 `api_id` = 该连接器上的「逻辑 tool」）  
- 禁止：运营台「勾选任意 API → 自动生成 Skill」作为创作主流程  

### 2.3 过渡期 `api_id` / `api_path` 的语义

```text
tools[].api_id    =  「lakala-open 连接器在 MCP 到来前的 tool 投影键」（≠ 平台底座 API 对象）
tools[].api_path  =  「出站 path」；HTTP 适配以此为准，不依赖本地档案上架
runtime.executor=platform_debug  =  「走 lakala-open 的 HTTP 适配」，不是全局唯一出站方式
API 档案 / RAG     =  可选补全（字段提示、SM4 标记）与知识，不是执行硬门槛
```

Skill 清单必须写：

```yaml
connectors:
  - lakala-open
```

有 MCP 后：同一 Skill 改为绑定 MCP tools；`api_id`/`platform_debug` 标记废弃。

---

## 3. 目标架构

```text
用户 / Open API / MCP 对客
        │
        ▼
   OxAgent 会话
        │
   ┌────┴────┐
   │  Skill  │  ← 标准包：指引 + connectors + tools/剧本 + 交付门闩
   └────┬────┘
        │
   ┌────┴─────────────────────────────┐
   │ 连接器目录（一等公民）              │
   │  · lakala-open (HTTP→未来 MCP)    │
   │  · shuidi / textin / yeepay …     │
   └────┬─────────────────────────────┘
        │
   凭证注入 · 确认门闩 · 审计
        │
   ┌────┴────┐
   │  RAG    │  api-doc | onboarding | ops-sop | recon | …（按 Skill 收窄）
   └─────────┘
```

---

## 4. 改造清单

### P0 — 定位与契约（本迭代）

- [x] 本文档 + `AGENTS.md` / Skill 包规范改 MCP-first  
- [x] `SkillDefinition.connectors[]` + 包导入解析  
- [x] `resolveSkillConnectors(def)`：正式字段优先，instructions / api_id 回退  
- [x] 存量产品 Skill 声明 `connectors: [lakala-open]`（对账 / 收银）  
- [x] 种子：`lakala-open-invoke`（薄调用 / 联调指引）  
- [x] RAG / 市场文案：api-doc 降为知识类型之一；Skill 目录带 connectors  

### P1 — 运行时统一

- [x] 编排执行前检查连接器已开通；缺失则引导开通而非裸调网关（`skill-connector-gate`）  
- [x] `platform_debug` 仅允许 `lakala-open` HTTP 投影 tool + 用户侧连接器就绪  
- [x] 指导类种子补全 `connectors`；对话输入区缺连接器提示「去开通」  
- [x] 指导类 MCP 与编排共用 `assertSkillConnectorsReady` 门闩  
- [x] 结算 / 分账产品组：`lakala-settle` / `lakala-split`（下载中心 STL_* / SEP_*）  

### P2 — 创作与治理

- [x] 「勾选 API 组装」已下线；运营台仅上传标准包 / 仓库包同步  
- [x] 产品组目录：对账、收银、结算、分账（入网仍以指导+MCP 为主）  
- [ ] 拉卡拉官方 MCP 就绪：连接器 adapter 切换 + 工具名映射表  

### P3 — 知识与对客

- [x] Agent / Skill 默认 `knowledge_domains` 按场景配置（`defaultKnowledgeDomainsForSkill`）  
- [x] 开放市场卡片：连接器 / 交付形态；工具表弱化 api_id  
- [x] 轨迹 / 质检：`connectors` + `toolsUsed` 写入 RagTrace 与 quality API  

---

## 5. 产品组 Skill 建议目录（拉卡拉）

| Skill id（建议） | 产品组 | 依赖连接器 | 备注 |
|------------------|--------|------------|------|
| `lakala-open-invoke` | 平台调用（薄） | `lakala-open` | 研发/排障 |
| `recon-download-center` | 下载中心对账 | `lakala-open` | 标准产品包 |
| `counter-checkout` | 聚合收银台全流程 | `lakala-open` | 标准产品包 |
| `lakala-scanpay` | 聚合扫码 | `lakala-open` | 主扫/被扫 |
| `lakala-settle` | 结算账单 | `lakala-open` | 下载中心 STL_* |
| `lakala-split` | 分账账单 | `lakala-open` | 下载中心 SEP_* |
| `merchant-due-diligence` 等 | 入网尽调 | 水滴/天眼查… | 指导 + MCP |

非拉卡拉：继续用 remote/stdio MCP 连接器 + 标准/指导 Skill（天眼查、合合、易宝等）。

---

## 6. 明确不做

- 把 SkillHub / IDE Agent Skill 商店当作本平台对客 Skill 市场上架物  
- 包内任意脚本沙箱当执行面  
- 用 RAG 检索结果直接当「已调通接口」  
- 每个开放平台 HTTP 路径自动生成一个对客 Skill  

---

## 7. 成功标准

1. 新建业务能力时，作者第一反应是「写 Skill 包 + 声明连接器」，不是「去组装 API」。  
2. 拉卡拉 MCP 上线时，产品组 Skill 以改连接器映射为主，不重写业务剧本。  
3. 对话交付物与 trace 能看出用了哪个连接器；api-doc 检索只出现在「问文档」场景。  
