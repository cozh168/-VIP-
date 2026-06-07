# 导入接口交接手册

这份文件给客户侧数据、接口和实施人员使用。目标是把首批真实 CRM、POS 和沟通样本导入系统后，能够证明同一客户已经形成“客户主档 -> 消费证据 -> 跟进任务 -> 沟通证据 -> 对话分析 -> AI复盘”的闭环。

更完整的目标环境验收流程见 `docs/data-import-go-live.md`；本文只聚焦接口字段和最小可导入模板。

发布包内可直接填写的模板位于 `fixtures/import-templates/`：

- `crm-members-template.csv`
- `pos-orders-template.csv`
- `ticnote-records-template.csv`
- `wecom-messages-template.csv`
- `sms-records-template.csv`
- `payment-orders-template.csv`
- `crm-upload-payload.example.json`
- `pos-upload-payload.example.json`
- `target-data-import.env.example`

交付包内模板本身可先用 `npm run import:template-check` 验证，报告输出到 `reports/import-template-check-latest.md/json`。该命令会读取上述 CRM/POS 模板，启动隔离后端并真实调用导入接口；它只证明模板和接口契约未漂移，不能替代目标环境真实数据验收。

## 基本约定

- 基础地址：目标环境 HTTPS 地址，例如 `https://vip.example.com`。
- 鉴权：所有业务导入接口都需要 `Authorization: Bearer <token>`。
- 登录：生产模式使用 `POST /api/auth/login`，body 为 `{ "userId": "...", "password": "..." }`。
- 返回结构：所有接口返回 `{ success, data, message?, errorCode?, traceId }`。
- 单次行数：CRM、POS、TicNote、企微、短信、支付导入每次 1-5000 行。
- 字段格式：接口接收 JSON 行数组；CSV/Excel 应由实施工具先转成 `rows: Record<string, unknown>[]`。
- 手机号：系统会去掉空格、短横线等非数字字符后匹配。
- 门店：优先用门店 ID；也支持门店名称精确匹配。
- 幂等：CRM 按 `门店 + 会员编号/手机号` 幂等；POS 按 `门店 + 订单号` 幂等。

## 推荐导入顺序

1. 登录并确认角色权限。
2. 导入 CRM 会员，必要时开启自动建档。
3. 导入 POS 消费订单，让消费挂到已存在客户。
4. 执行任务生成。
5. 通过样本导入或真实 provider 同步 TicNote、企微、短信、支付样本。
6. 执行对话分析和 AI销售教练复盘。
7. 执行 `npm run target:data-import-check` 做目标环境自动验收。

## 登录接口

```http
POST /api/auth/login
Content-Type: application/json
```

请求：

```json
{
  "userId": "boss001",
  "password": "replace-with-real-password"
}
```

返回：

```json
{
  "success": true,
  "data": {
    "token": "lvip.xxx.yyy",
    "user": {
      "id": "u-boss",
      "role": "boss"
    }
  },
  "traceId": "..."
}
```

## CRM会员导入

```http
POST /api/crm/upload
Authorization: Bearer <token>
Content-Type: application/json
```

允许角色：老板、管理员、系统管理员。

请求体：

```json
{
  "fileName": "crm-first-import.csv",
  "createMissingCustomers": true,
  "rows": [
    {
      "姓名": "张三",
      "手机号": "138-0000-0000",
      "会员编号": "CRM001",
      "门店ID": "store-001",
      "会员等级": "金卡",
      "注册时间": "2026-06-01 12:00:00",
      "生日": "1990-01-02",
      "企业客户": "否",
      "公司名称": "",
      "标签": "CRM重点客户;生日关怀",
      "权益": "生日券;会员折扣",
      "储值余额": "1200",
      "积分": "300",
      "券包数量": "2",
      "状态": "正常",
      "历史备注": "偏好薄底披萨"
    }
  ]
}
```

字段字典：

| 业务字段 | 支持字段名 | 必填 | 说明 |
| --- | --- | --- | --- |
| 姓名 | `name`、`姓名`、`客户姓名`、`会员姓名` | 是 | 缺失会进入错误行。 |
| 手机号 | `phone`、`手机号`、`手机`、`会员手机号` | 与会员编号二选一 | 会标准化后匹配客户。 |
| 会员编号 | `memberNo`、`memberId`、`会员编号`、`会员ID`、`会员号` | 与手机号二选一 | 优先按会员编号匹配。 |
| 门店 | `storeId`、`门店ID`、`门店编号`、`shopId`、`shopCode`、`门店编码`、`storeName`、`门店名称`、`门店`、`所属门店` | 是 | ID优先；名称必须精确匹配。 |
| 会员等级 | `memberLevel`、`会员等级`、`等级` | 否 | 缺省为 `CRM会员`。 |
| 注册时间 | `registeredAt`、`注册时间`、`入会时间` | 否 | 无效日期会进入错误行。 |
| 企业客户 | `isEnterprise`、`企业客户`、`是否企业客户` | 否 | `是/true/1/企业客户` 识别为企业客户。 |
| 公司名称 | `companyName`、`公司名称`、`企业名称` | 否 | 企业客户建议填写。 |
| 标签 | `tags`、`标签`、`客户标签` | 否 | 支持 `; , ， 、 / |` 分隔。 |
| 权益 | `benefits`、`权益`、`会员权益` | 否 | 支持多值分隔。 |
| 生日 | `birthday`、`生日` | 否 | 写入客户档案。 |
| 储值余额 | `storedValueBalance`、`储值余额`、`储值金额`、`余额` | 否 | 自动建档时写入客户价值。 |
| 积分 | `points`、`积分`、`会员积分` | 否 | 自动建档时写入客户价值。 |
| 券包数量 | `couponCount`、`券包数量`、`优惠券数量`、`卡券数量` | 否 | 自动建档时写入客户价值。 |
| 储值信息 | `storedCardInfo`、`储值信息`、`会员卡信息` | 否 | 写入 CRM 会员备注。 |
| 历史备注 | `historyRemark`、`历史备注`、`备注` | 否 | 可进入客户重要备注。 |
| 状态 | `status`、`状态`、`会员状态` | 否 | 包含冻结/黑名单/停用识别为冻结；注销/作废/退卡识别为注销。 |

成功返回重点字段：

```json
{
  "successCount": 1,
  "failedCount": 0,
  "createdCustomerCount": 1,
  "matchedCustomerCount": 1,
  "pendingCustomerCount": 0,
  "errorRows": []
}
```

不允许通过的情况：

- `failedCount > 0` 但没有处理 `errorRows.reason`。
- `pendingCustomerCount` 长期大于 0 却没有合并客户。
- `createMissingCustomers=false` 且大量会员无法匹配客户主档。

## POS消费导入

```http
POST /api/pos/upload
Authorization: Bearer <token>
Content-Type: application/json
```

允许角色：老板、管理员、财务、系统管理员。

请求体：

```json
{
  "fileName": "pos-first-import.csv",
  "rows": [
    {
      "订单号": "POS202606050001",
      "手机号": "138-0000-0000",
      "会员编号": "CRM001",
      "门店ID": "store-001",
      "消费时间": "2026-06-05 19:30:00",
      "订单金额": "268",
      "实付金额": "258",
      "菜品明细": "榴莲披萨*1*158;意面*2*110",
      "支付方式": "微信支付",
      "桌号": "A08",
      "收银员": "李四"
    }
  ]
}
```

字段字典：

| 业务字段 | 支持字段名 | 必填 | 说明 |
| --- | --- | --- | --- |
| 订单号 | `orderNo`、`订单号`、`流水号`、`账单号` | 是 | 与门店组成幂等键。 |
| 手机号 | `phone`、`手机号`、`手机`、`会员手机号` | 与会员编号二选一 | 会标准化后匹配客户。 |
| 会员编号 | `memberId`、`memberNo`、`会员编号`、`会员ID`、`会员号` | 与手机号二选一 | 可直接匹配客户会员号。 |
| 门店 | `storeId`、`门店ID`、`门店编号`、`shopId`、`shopCode`、`门店编码`、`storeName`、`门店名称`、`门店`、`所属门店` | 是 | ID优先；名称必须精确匹配。 |
| 消费时间 | `consumedAt`、`消费时间`、`结账时间`、`营业时间` | 否 | 无效日期会进入错误行；缺省为导入时间。 |
| 订单金额 | `amount`、`消费金额`、`订单金额`、`应收金额` | 否 | 无实付金额时作为实付金额。 |
| 实付金额 | `paidAmount`、`实付金额`、`支付金额`、`收款金额` | 是 | 必须大于 0。 |
| 菜品明细 | `dishes`、`菜品明细`、`菜品`、`明细` | 否 | 格式建议 `菜名*数量*金额;菜名*数量*金额`。 |
| 客单价 | `guestUnitPrice`、`客单价` | 否 | 缺省为实付金额。 |
| 支付方式 | `paymentMethod`、`支付方式` | 否 | 缺省为 `未知`。 |
| 桌台 | `tableNo`、`桌台`、`桌号` | 否 | 缺省为 `-`。 |
| 收银员 | `cashier`、`收银员` | 否 | 缺省为 `-`。 |

成功返回重点字段：

```json
{
  "successCount": 1,
  "failedCount": 0,
  "errorRows": []
}
```

常见失败原因：

- `缺少订单号`：补齐订单号后重导。
- `手机号与会员编号至少填一项`：补身份字段。
- `门店无法匹配`：核对门店 ID 或名称。
- `消费金额无效`：实付金额必须大于 0。
- `客户无法匹配，请先创建客户或导入CRM会员`：先导入 CRM 或创建客户。

## 沟通和支付样本导入

这些接口用于目标环境首批真实数据验收。长期生产同步仍建议走企业微信、TicNote、短信、支付 provider proxy；样本导入只负责把客户确认提供的首批数据落进同一套业务表、审计和沟通证据链。

通用规则：

- 允许角色：老板、管理员、系统管理员；支付样本额外允许财务。
- 请求结构均为 `{ "fileName": "...csv", "rows": [...] }`。
- 行级错误通过 `errorRows` 返回；正式导入要求 `failedCount=0`。
- 每行必须能通过 `customerId`、手机号或会员编号匹配到已存在客户。
- 如果填写门店，门店必须能匹配，且必须与客户所属门店一致。

### TicNote听记导入

```http
POST /api/ticnote/upload
Authorization: Bearer <token>
Content-Type: application/json
```

模板：`fixtures/import-templates/ticnote-records-template.csv`。

关键字段：

| 业务字段 | 支持字段名 | 必填 | 说明 |
| --- | --- | --- | --- |
| 听记ID | `recordId`、`听记ID`、`听记编号`、`通话ID`、`callId` | 是 | 与系统生成幂等 ID。 |
| 客户身份 | `customerId`、`手机号`、`会员编号` | 是 | 必须匹配已导入客户。 |
| 通话时间 | `callTime`、`通话时间`、`拨打时间`、`记录时间` | 否 | 缺省为导入时间。 |
| 通话时长 | `duration`、`通话时长`、`时长秒` | 否 | 单位秒。 |
| 逐字稿/摘要 | `transcript`、`逐字稿`、`转写文本`、`summary`、`摘要` | 至少一项 | 用于后续对话分析。 |
| 情绪 | `sentiment`、`情绪`、`情感` | 否 | 识别为 `积极/中性/消极`。 |
| 下一步动作 | `nextAction`、`下一步动作`、`建议动作` | 否 | AI行动建议和复盘会引用。 |
| 录音URL | `audioUrl`、`录音URL`、`音频地址` | 否 | 有音频时对话分析优先走音频。 |

### 企微消息导入

```http
POST /api/wecom/upload
Authorization: Bearer <token>
Content-Type: application/json
```

模板：`fixtures/import-templates/wecom-messages-template.csv`。

关键字段：`消息ID`、`手机号/会员编号/customerId`、`销售ID`、`消息内容`、`状态`、`客户回复`、`发送时间`、`已读时间`、`回复时间`、`失败原因`。状态支持 `已发送/已读/已回复/失败`。

导入成功后会同时写入企微消息和对应互动记录，沟通证据中心可直接展示。

### 短信记录导入

```http
POST /api/sms/upload
Authorization: Bearer <token>
Content-Type: application/json
```

模板：`fixtures/import-templates/sms-records-template.csv`。

关键字段：`短信ID`、`手机号/会员编号/customerId`、`发送人ID`、`短信内容`、`状态`、`发送时间`、`送达时间`、`服务商消息ID`、`失败原因`。状态支持 `sent/delivered/failed/rejected/unsubscribed/blocked/expired` 等系统短信状态。

导入成功后会同时写入短信记录和对应互动记录。

### 支付订单导入

```http
POST /api/payments/upload
Authorization: Bearer <token>
Content-Type: application/json
```

模板：`fixtures/import-templates/payment-orders-template.csv`。

关键字段：`支付订单ID`、`手机号/会员编号/customerId`、`订单类型`、`商品名称`、`订单金额`、`优惠金额`、`实付金额`、`支付渠道`、`支付状态`、`交易号`、`创建时间`、`支付时间`、`过期时间`、`支付链接`、`备注`。

支付状态必须是系统状态之一：`pending/processing/success/failed/cancelled/closed/refunded/partial_refunded/offline_pending_confirm`。导入成功后会写入支付订单和支付互动记录。

## 任务生成

CRM/POS 导入后执行任务生成，验证客户能进入销售闭环。

```http
POST /api/follow-tasks/generate
Authorization: Bearer <token>
Content-Type: application/json
```

允许角色：老板、管理员、系统管理员、店长、销售。批量服务节点生成仍按角色数据范围限制。

生产环境建议开启后端调度：

```bash
TASK_GENERATION_SCHEDULER_ENABLED=true
TASK_GENERATION_SCHEDULER_INTERVAL_MS=300000
```

## TicNote和对话分析接入

TicNote 听记来源可以是真实 provider 同步，也可以先由实施样本进入系统。导入客户完成后至少要验证以下链路：

```http
POST /api/ticnote/records/:id/link
POST /api/ticnote/records/:id/follow-record
POST /api/ticnote/records/:id/analyze
GET  /api/conversation-analysis/results
POST /api/conversation-analysis/results/:id/apply
```

对话分析真实回调入口：

```http
POST /api/conversation-analysis/callback
x-conversation-analysis-callback-token: <TICNOTE_ANALYSIS_CALLBACK_TOKEN>
Content-Type: application/json
```

生产模式未配置 `TICNOTE_ANALYSIS_CALLBACK_TOKEN` 或 token 不匹配时，回调必须被拒绝并写入 provider callback 事件，不能伪造成成功。

## 目标环境自动验收

先在目标环境导入首批真实 CRM、POS、TicNote、企微、短信和支付 CSV：

```bash
TARGET_DATA_IMPORT_BASE_URL=https://vip.example.com \
TARGET_DATA_IMPORT_USER_ID=admin001 \
TARGET_DATA_IMPORT_PASSWORD='<real-password>' \
TARGET_DATA_IMPORT_CONFIRM=import \
TARGET_CRM_CSV_FILE=/secure/import/crm-members.csv \
TARGET_POS_CSV_FILE=/secure/import/pos-orders.csv \
TARGET_TICNOTE_CSV_FILE=/secure/import/ticnote-records.csv \
TARGET_WECOM_CSV_FILE=/secure/import/wecom-messages.csv \
TARGET_SMS_CSV_FILE=/secure/import/sms-records.csv \
TARGET_PAYMENT_CSV_FILE=/secure/import/payment-orders.csv \
TARGET_DATA_IMPORT_RUN_EVIDENCE_ACTIONS=true \
npm run target:data-import
```

`target:data-import` 会把 CSV 转成接口 rows，按 CRM -> POS -> TicNote/企微/短信/支付 -> 任务生成 -> 可选对话分析/AI复盘的顺序写入目标系统，并输出 `reports/target-data-import-latest.md/json`。该报告证明首批导入动作可追溯，但最终是否达到上线口径仍以 `target:data-import-check` 为准。

然后执行首批真实数据闭环验收：

```bash
TARGET_DATA_IMPORT_BASE_URL=https://vip.example.com \
TARGET_DATA_IMPORT_USER_ID=admin001 \
TARGET_DATA_IMPORT_PASSWORD='<real-password>' \
npm run target:data-import-check
```

生产默认最低要求：

| 指标 | 默认最低值 |
| --- | ---: |
| 客户主档 | 10 |
| CRM会员 | 10 |
| POS订单 | 20 |
| 跟进任务 | 5 |
| 会员权益 | 5 |
| 支付订单 | 1 |
| 沟通证据 | 5 |
| TicNote听记 | 3 |
| 短信或企微触达 | 5 |
| 对话分析结果 | 3 |
| AI销售教练复盘 | 1 |
| CRM+POS+任务同客闭环 | 1 |
| 完整证据闭环客户 | 1 |

如果客户试点阶段暂时没有某类真实数据，必须由项目负责人书面确认后显式设置 `TARGET_DATA_MIN_*` 阈值；不能直接写 `TARGET_DATA_IMPORT_PASSED_AT` 跳过验收。
完整证据闭环客户的阈值变量是 `TARGET_DATA_MIN_FULL_LOOP_CUSTOMERS`，生产默认值为 1；除非试点书面确认暂缓对话分析或 AI复盘，否则不要下调。

通过后脚本会输出：

```bash
TARGET_DATA_IMPORT_PASSED_AT=<ISO时间>
```

该时间只能来自目标环境 `npm run target:data-import-check` 通过结果，本地 `npm run import:api-rehearsal`、`npm run import:template-check` 或 `npm run target:data-import:local` 不能替代。

## 最小闭环验收样本

至少准备 1 位客户满足：

- CRM 会员已导入并能在客户主档查询。
- POS 订单能通过手机号或会员编号挂到同一客户。
- 至少 1 个跟进任务由节点或会员/支付状态生成。
- 至少 1 条沟通证据来自短信、企微、TicNote 或手动补录。
- 至少 1 条对话分析结果关联该客户。
- 至少 1 条 AI销售教练复盘关联该客户任务。
- 工作台、客户详情、沟通证据链和 AI销售教练页面都能消费上述证据。

## 本地演练

交付包自带隔离演练：

```bash
npm run import:api-rehearsal
npm run import:template-check
npm run target:data-import:local
npm run target:data-import-check:local
```

`npm run import:api-rehearsal` 会用假样本自动执行 CRM 导入、POS 导入、任务生成、TicNote 绑定、对话分析和 AI复盘，并生成：

- `reports/import-api-rehearsal-latest.json`
- `reports/import-api-rehearsal-latest.md`

`npm run import:template-check` 会直接读取 `fixtures/import-templates` 的 CRM/POS CSV 和 JSON 样例，验证模板能真实导入、自动建档、挂接POS消费、进入工作台并留下同步日志，并生成：

- `reports/import-template-check-latest.json`
- `reports/import-template-check-latest.md`

`npm run target:data-import:local` 会用同一个目标导入执行器读取 CRM/POS CSV，并写入隔离后端，证明客户目标环境导入命令本身可执行，并生成：

- `reports/target-data-import-latest.json`
- `reports/target-data-import-latest.md`

`npm run target:data-import-check:local` 会在隔离后端里复验导入后的完整证据闭环，并自动生成一条 TicNote 对话分析和一条 AI销售教练复盘；本地最低要求是至少 1 位客户同时具备 CRM、POS、任务、沟通、对话分析和 AI复盘证据，并生成：

- `reports/target-data-import-check-latest.json`
- `reports/target-data-import-check-latest.md`

这四个本地演练只证明代码、接口链路、交付模板、目标导入执行器和完整证据闭环可执行，不证明客户目标环境数据已经可用。
