# 拉卡拉开放平台调用约束

所有 Skill / 调试走 `executeViaPlatformDebug`：本仓凭证本地签名，直连拉卡拉。不要按某一个接口在 Skill 里重写下面这些规则。实现在 `src/lib/lakala-invoke-contract.ts` 和 `src/lib/lakala-json.ts`。

## 角色身份只写一个，名字以档案为准

网关报 `OP90001`「角色权限校验参数不能为空」时，缺的是**这个接口自己的身份字段**，不是随便一个商户号键。

| 接口形态 | 身份字段 | 不要拿来顶替 |
| --- | --- | --- |
| v3 交易、退货等 | 档案里的 `merchant_no` / `merchantNo` | `merIds` |
| v2 下载中心一类 | `merIds`（无商户号时用 `orgNos`） | `merchant_no` |

`merIds` 和 `orgNos` 一起传会把查询滤成空列表。有商户号就只留 `merIds`。

档案把两侧都标成必填时，有其一即可。档案里的**可选**身份字段不要自动补，按任务号精查时多出来的过滤条件会把结果滤掉。

档案完全没写身份字段时，出站层仍补一个：`/api/v2/` 补 `merIds`，其它版本补 `merchant_no`。获取 OSS 临时凭证就是这种：档案只有 `userId`、`systemCode`，不带 `merIds` 会被网关拒绝。

## 不要把凭证别名塞进报文

凭证里的 `channel_no`、`channel_id`、`term_no`、`org_no` 只在**档案有同名字段**时写入。签名脚本对 v2 报文也不会再自动塞 `merchant_no`。

`userId` 不用平台登录名。凭证里若是登录名，出站时改用商户号。

## 16 位以上的业务号按字符串解析

`taskId` 这类号码超过 JavaScript 安全整数。直接 `JSON.parse` 会改掉末尾，随后按这个号去查会一直是空列表。开放平台响应一律经 `parseLakalaResponseJson`。

账单区间、创建日窗口、任务类型默认值仍由对应 Skill 决定，不属于这条出站约束。
