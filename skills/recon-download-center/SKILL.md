---
name: recon-download-center
description: >-
  拉卡拉下载中心对账（官方场景 Skill）：申请/查询 → OSS → 拉文件并右侧表格预览。
  成功标准是自动交付产物，而非停在接口成功码。
help_suggestions:
  - 帮我生成昨天的交易汇总对账单并打开预览
  - 帮我生成昨天的交易明细对账单并打开预览
  - 查询对账任务，获取文件后加载文件
  - 查一下刚才的对账下载任务
  - 用当前商户申请 TRAN_SUM_DATE 对账任务
  - 再查一次任务状态
  - 拉取文件并打开预览
  - 打开上次交付
---

# 财务对账（下载中心）Skill

产品组标准包（非运营勾选 API 组装）：依赖连接器 **`lakala-open`**（对话按意图选测试/生产凭证）。过渡期工具以 `api_id` 投影为连接器逻辑 tool，经本地签名调开放平台 HTTP；官方 MCP 就绪后切换连接器适配，本剧本与交付标准尽量保持不变。

与「包内脚本 + 自带私钥」类 Skill 不同：本 Skill **不内嵌签名脚本**；`appId` / 证书 / 私钥 / 商户号由 `lakala-open` 凭证注入。

**成功标准 = 对账文件落地到本平台 + 会话内可预览（spreadsheet）**，不是停在「查询成功」或「仅有 OSS 凭证」。

## 成功标准（自动交付）

用户一句话目标（如「生成昨天的交易汇总对账单并打开预览」）应尽量：

1. 跑完工具链（写操作仅一次确认）
2. 处理中自动再查至终态
3. 拿到 `filePath` 后自动 OSS → `file_loader`
4. 对话给出可点文件卡片；用户点击后在右侧打开表格预览

不要停在「查询成功 / 无摘要 / 请点获取凭证」。

## 输入（会话 / 话术槽位）

规划与组参时关注下列字段。凭证类由平台注入，**勿要求用户在对话里粘贴私钥**。

| 字段 | 必填 | 来源 | 说明 |
|------|------|------|------|
| `taskType` | 申请时建议有 | 话术 / context | 对账单类型，见下方枚举；未提供时默认 `TRAN_DETAIL` |
| `startDate` | 申请时建议有 | 话术 / context | 账单开始日，`yyyyMMdd`；支持「昨天 / 前天 / N月 / 上个月」等 |
| `endDate` | 申请时建议有 | 话术 / context | 账单结束日，格式同上 |
| `merIds` | 与 orgNos **二选一** | **凭证** `merchant_no` | 商户号，**字符串**；有商户号时勿再传 orgNos |
| `orgNos` | 与 merIds **二选一** | **凭证** `org_no` | 机构号；仅无商户号时使用 |
| `userId` | 建议有 | **凭证** `user_id`，可回落商户号 | 下载中心用户 Id；**禁止**用登录名 |
| `systemCode` | 否 | 固定 | 默认 `nbill` |
| `taskId` | 查询/续跑时 | context / 话术 | 已有任务则优先查/续跑，勿无故再申请 |
| `filePath` | OSS/加载时 | 查询结果 | OSS 对象路径；OSS 工具作门闩（不入请求体） |
| `fileName` | 否 | 查询结果 | 展示名 |

### 日期与区间约束

- 账单日：`startDate` / `endDate`，格式 `yyyyMMdd`（话术里的 `yyyy-MM-dd` 应规范化）。
- 区间建议不超过 **31 天**（开放平台常见约束）；超长应提示用户拆分。
- **查询**用的 `dateFrom` / `dateTo` 是任务 **创建日** 维度，不是账单日：通常取「账单日起 ~ 今天」，切勿把账单月误当创建日窗（否则易查空）。

### taskType 枚举

| 枚举值 | 说明 |
|--------|------|
| `TRAN_DETAIL` | 交易明细（缺省） |
| `TRAN_SUM_DATE` | 交易汇总-按日期 |
| `TRAN_SUM_ORG_MER` | 交易汇总-按商户 |
| `TRAN_SUM_SHOP` | 交易汇总-按网点 |
| `TRAN_SUM_TER` | 交易汇总-按终端 |
| `TRAN_SUM_CHANNEL` | 交易汇总-按渠道 |
| `TRAN_PAYMENT_DETAIL` | 单笔代付明细 |
| `STL_DETAIL` | 结算交易明细 |
| `STL_SUM_DATE` | 结算交易汇总-按日期 |
| `STL_SUM_MER` | 结算交易汇总-按商户 |
| `STL_SUM_TERM` | 结算交易汇总-按商终 |
| `BILL_PAY_DETAIL` | 划款明细 |
| `D0_DETAIL` | D0 提款明细 |
| `SEP_TRAN_DETAIL` | 分账交易明细 |
| `SEP_TRAN_SUM` | 分账交易汇总 |
| `ADJ_DETAIL` | 调账明细 |
| `FAV_DETAIL` | 营销优惠明细 |

话术「交易汇总 / 按日汇总」→ 优先 `TRAN_SUM_DATE`；「交易明细」→ `TRAN_DETAIL`。

## 输出产物

1. **对账单文件**：落盘 `public/uploads/recon/`，会话写入 `filePublicUrl` / `fileName` / `fileSize`。
2. **会话交付**：气泡内文件卡片；用户点击后右侧表格预览。

成功标准：文件落地 + 会话文件卡片/预览；不是停在接口成功码。

会话会把每次交付写入 **产物登记**（`artifacts`，按 `startDate/endDate` 索引）。之后「打开6月账单 / 6月账单数据给我」从登记取回，而不是只认「最近一份」工作槽位。新申请只清当前工作槽位，不清登记。

HTML 可视化报告：本 Skill 通过 `composes` **引用**独立产物型 Skill `spreadsheet-html-report`（话术命中「报告/可视化」时 handoff，传递 `filePublicUrl` 等）；不嵌报告工具。

## 前置条件

1. 已导入并发布开放文档 [1624](https://o.lakala.com/open/document/1624)、[1625](https://o.lakala.com/open/document/1625)、[1626](https://o.lakala.com/open/document/1626)。
2. 工具带 `api_path`；占位 `api_id` 可按 path 对齐已上架档案。
3. 凭证组合含商户号等字段；开发参数 `env` 决定测试/生产网关。
4. 管理端启用本 Skill 后再在对话中选用。

## 工具映射

| 工具 | 开放文档 | 平台 path / 执行器 | 说明 |
|------|----------|-------------------|------|
| `nbill_ask_for_task` | 1624 | `/api/v2/nbill/askForTask` | 写；需确认 |
| `nbill_query_task_list` | 1625 | `/api/v2/nbill/queryTaskList` | 读；至 SUCCESS 取 filePath |
| `nbill_oss_token_request` | 1626 | `/api/v2/nbill/ossTokenRequest` | 读；STS |
| `recon_load_file` | — | `executor: file_loader` | 平台能力：STS 拉 OSS → 本地 uploads |

## 流程（交付管线）

```text
1. askForTask       申请任务 → taskId（写，确认）
2. queryTaskList    轮询 WAIT/EXECUTE → SUCCESS/FAIL，取 filePath
3. ossTokenRequest  STS 临时凭证
4. recon_load_file  下载 xlsx → filePublicUrl
5. 对话交付         文件卡片；点击后右侧预览
```

推荐话术路径：

1. 「生成昨天/某月汇总对账单并打开预览」→ 解析日期与 taskType → 申请 → 查询/轮询 → OSS → 加载 → 卡片
2. 「查一下刚才的任务 / 带 taskId 查询并加载」→ 精查 → OSS → 加载
3. 「打开上次交付」→ 回放已有 `filePublicUrl`（不重新申请）
4. 「生成 HTML / 可视化报告」→ `composes` handoff 至 `spreadsheet-html-report`（需会话已有文件；目标 Skill 须已启用）
5. 失败可「继续」重试失败步；新账单区间 / 新交付意图应清掉旧产物槽位后重规划

## 已知业务约束（规划时必读）

1. **100001**：同一对账条件约 30 分钟内不可重复申请；应复用已有 `taskId`，不要死磕再申请。
2. **创建日 ≠ 账单日**：`queryTaskList` 的 `dateFrom`/`dateTo` 按任务创建日过滤。
3. **有 taskId 精查**：勿盲目默认塞 `TRAN_DETAIL`；**不传** `merIds`/`orgNos`（申请为二选一，查询双传易空）；仍带合理创建日窗。
4. **merIds / orgNos**：字符串；申请/无 Id 列表时二选一（优先 merIds）。
5. **userId**：勿用控制台登录名；缺省可回落商户号。
6. 列表空时：检查创建日窗、商户号、taskType 是否与申请一致，再决定是否换条件重申请。

## 安全

1. 网关环境由凭证「开发参数.env」决定；真实调用、无模拟。
2. 生产须使用生产 AppID / 证书 / 商户号。
3. 商户/机构只来自凭证，拒绝对话口述覆盖。
4. 对话摘要勿回显完整 `securityToken` / `accessKeySecret` / 私钥。
5. 签名算法与证书拼装由**平台网关**完成，本 Skill 指引不重复实现签名步骤。
