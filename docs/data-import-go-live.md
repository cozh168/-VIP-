# 首批数据导入与闭环验收手册

这份手册用于客户目标环境。它回答一个问题：接口和真实业务数据接入后，怎样证明系统已经从“可运行”进入“可用来运营 VIP 客户”。

接口字段字典、最小 JSON 请求体和可直接交给数据团队的字段别名说明见 `docs/import-api.md`；发布包内的可填写模板位于 `fixtures/import-templates/`。

## 验收结论口径

只有同时满足以下条件，才能设置：

```bash
TARGET_DATA_IMPORT_PASSED_AT=<ISO时间>
```

- CRM 会员数据已经进入客户主档，缺失客户可自动建档或进入待确认合并池。
- POS 消费数据能通过手机号或会员号挂到客户主档，失败行有原因、有日志、可重试。
- 会员权益、支付、短信、企微、TicNote 和对话分析至少完成目标环境样本验证；未接入的接口必须保持 `NOT_CONFIGURED`，不能伪造成成功。
- 工作台、客户详情、任务总账、会员续费、沟通证据链和 AI 销售教练能消费这些真实数据。
- 至少 1 位客户形成完整证据闭环：同一客户同时具备 CRM 主档、POS 消费、跟进任务、沟通证据、对话分析结果和 AI 销售教练复盘。
- `npm run target:data-import-check` 在目标环境通过，并输出 `reports/target-data-import-check-latest.md/json`。
- 导入后执行 `npm run smoke:production` 和 `npm run load:production`，并归档报告。

## 推荐导入顺序

交付包在接入客户真实数据前，可先本地执行一次接口演练：

```bash
npm run import:api-rehearsal
npm run import:template-check
npm run target:data-import:local
npm run target:data-import-check:local
```

`npm run import:api-rehearsal` 只启动隔离内存服务和假样本，用于证明 `/api/crm/upload`、`/api/pos/upload`、任务生成、客户详情和工作台消费链路可复演。

`npm run import:template-check` 会直接读取 `fixtures/import-templates` 的 CRM、POS、TicNote、企微、短信和支付模板，证明交付模板可解析、可导入、可进入工作台/沟通证据链并可追溯同步日志。

`npm run target:data-import:local` 使用同一个目标导入执行器写入隔离后端，证明实施命令本身可执行。

`npm run target:data-import-check:local` 使用隔离后端复验完整证据闭环，并在本地自动生成一条 TicNote 对话分析和一条 AI销售教练复盘，证明导入后闭环代码路径可执行。

这四个命令都不能替代目标环境的 `npm run target:data-import` 和 `npm run target:data-import-check`。

### 1. 基础字典和账号

先确认门店、员工、角色权限和字段权限已经初始化。销售、店长、财务、前台、老板至少各有一个验收账号。

验收方式：

```bash
PRODUCTION_SMOKE_BASE_URL=https://... PRODUCTION_SMOKE_USER_ID=... PRODUCTION_SMOKE_PASSWORD=... npm run smoke:production
```

### 2. CRM 会员和客户主档

优先导入 CRM，因为它负责客户身份、手机号、会员号、等级、生日、权益、企业标记和历史备注。

接口方式：

```http
POST /api/crm/upload
Authorization: Bearer <boss/admin/system_admin token>
Content-Type: application/json
```

关键参数：

```json
{
  "fileName": "crm-first-import.csv",
  "createMissingCustomers": true,
  "rows": [
    {
      "姓名": "张三",
      "手机号": "13800000000",
      "会员编号": "CRM001",
      "会员等级": "金卡",
      "注册时间": "2026-06-01 12:00:00",
      "门店ID": "store-001",
      "企业客户": "否",
      "权益": "生日券;会员折扣",
      "储值余额": "1200",
      "积分": "300",
      "券包数量": "2",
      "状态": "正常"
    }
  ]
}
```

必须验证：

- 返回 `successCount`、`failedCount`、`createdCustomerCount`、`matchedCustomerCount`、`pendingCustomerCount`。
- 手机号会标准化后匹配，不因空格、短横线、国家码格式导致重复建档。
- 新客户有客户主档、CRM会员记录、VIP等级、储值、积分、券包和标签。
- 重复导入同一会员号不会重复创建客户。
- 失败行有 `reason`，同步日志可在 CRM 导入页和接口日志中查到。

### 3. POS 消费订单

CRM 完成后再导入 POS。POS 应使用手机号或会员号挂接客户主档，形成消费证据和客户价值。

接口方式：

```http
POST /api/pos/upload
Authorization: Bearer <boss/admin/system_admin token>
Content-Type: application/json
```

关键参数：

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
      "菜品": "榴莲披萨*1*158;意面*2*110",
      "支付方式": "微信支付",
      "桌号": "A08",
      "收银员": "张三"
    }
  ]
}
```

必须验证：

- 返回成功和失败行数，失败行有原因。
- 同一 `订单号 + 门店` 重复导入不会重复入账。
- 格式化手机号能匹配 CRM 已建客户。
- 客户详情出现 POS 消费摘要、菜品偏好和消费时间线。
- 工作台的客户价值、续费建议、AI 行动建议能引用消费证据。

### 4. 任务生成和责任分配

导入 CRM/POS 后执行任务生成。生产环境应打开调度：

```bash
TASK_GENERATION_SCHEDULER_ENABLED=true
```

人工验收可执行：

```http
POST /api/follow-tasks/generate
Authorization: Bearer <boss/admin/store_manager/sales/system_admin token>
```

必须验证：

- 生日、家人生日、结婚纪念日、会员到期、支付失败、线下支付待确认、TicNote 下次跟进等节点生成任务。
- 任务分配到正确销售或进入店长/老板可督办范围。
- 工作台“今日关注”和“任务分拣”数值口径清楚，任务只进入一个分拣分类。
- 完成跟进后写入互动时间线和审计。

### 5. 支付、短信、企微和 TicNote 样本

真实 provider proxy 接通后，用小批量样本验证外部动作。若客户首批数据先以文件交付，可先使用样本导入接口落库：

```http
POST /api/ticnote/upload
POST /api/wecom/upload
POST /api/sms/upload
POST /api/payments/upload
```

必须验证：

- 支付：真实创建订单、回调验签、线下确认、失败重试、会员权益只在支付成功或财务确认后更新。
- 短信：模板、授权、黑名单、频控、发送回调、失败原因。
- 企微：客户关系同步、发送证据、失败原因、互动时间线。
- TicNote：听记记录、转写文本、对话分析结果、风险/异议/下一步动作、应用为任务/标签/知识/复盘。

## 数据质量抽查

目标环境首批数据导入后，至少抽查以下样本：

| 样本 | 最低数量 | 必看页面 | 通过标准 |
| --- | ---: | --- | --- |
| CRM 正常会员 | 10 | CRM会员导入、客户详情 | 已建客户主档，会员号和手机号可匹配 |
| CRM 企业客户 | 3 | VIP客户池、客户详情 | 企业标签、公司名和权益正确 |
| POS 已匹配订单 | 20 | POS消费导入、客户详情 | 消费金额、菜品、时间线正确 |
| POS 失败行 | 3 | POS导入日志 | 失败原因明确，可修正重试 |
| 会员到期/续费 | 5 | 会员续费、任务总账 | 任务、支付和权益状态一致 |
| 短信或企微触达 | 5 | 短信中心/企微证据、沟通证据链 | 发送证据和状态回调可查 |
| TicNote 对话分析 | 3 | TicNote听记、AI销售教练 | 分析结果能应用为任务/标签/知识/复盘 |
| 完整证据闭环客户 | 1 | 客户详情、工作台、沟通证据链、AI销售教练 | 同一客户同时有 CRM、POS、任务、沟通、对话分析和 AI 复盘证据 |

## 通过后必须执行

导入目标规模数据时先执行首批完整 CSV 导入：

```bash
TARGET_DATA_IMPORT_BASE_URL=https://... \
TARGET_DATA_IMPORT_USER_ID=... \
TARGET_DATA_IMPORT_PASSWORD=... \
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

`target:data-import` 会输出 `reports/target-data-import-latest.md/json`。它证明首批 CSV 已经写入目标系统并可被工作台/沟通证据链消费，不能替代完整闭环验收。

抽查通过后执行首批数据自动验收：

```bash
TARGET_DATA_IMPORT_BASE_URL=https://... \
TARGET_DATA_IMPORT_USER_ID=... \
TARGET_DATA_IMPORT_PASSWORD=... \
npm run target:data-import-check
```

如果首批样本数量与默认阈值不同，必须由项目负责人确认后显式调整 `TARGET_DATA_MIN_*` 阈值，不能直接设置通过标记。
生产严格模式默认要求 `TARGET_DATA_MIN_FULL_LOOP_CUSTOMERS=1`，即至少一个完整证据闭环客户。除非客户试点阶段书面确认暂缓对话分析或 AI 复盘，否则不要下调这个阈值。

然后执行：

```bash
PRODUCTION_SMOKE_BASE_URL=https://... \
PRODUCTION_SMOKE_USER_ID=... \
PRODUCTION_SMOKE_PASSWORD=... \
npm run smoke:production

PRODUCTION_LOAD_BASE_URL=https://... \
PRODUCTION_LOAD_USER_ID=... \
PRODUCTION_LOAD_PASSWORD=... \
LOAD_CONCURRENCY=8 \
LOAD_ROUNDS=5 \
npm run load:production
```

通过后在目标环境设置：

```bash
TARGET_DATA_IMPORT_PASSED_AT=<ISO时间>
PRODUCTION_SMOKE_PASSED_AT=<ISO时间>
LOAD_TEST_PASSED_AT=<ISO时间>
```

最后执行：

```bash
npm run go-live:target-check
npm run target:evidence-pack
```

## 不允许通过的情况

- 只导入 CRM，没有 POS 消费或客户证据样本。
- 只接 provider health，不验证同步、发送、支付或回调。
- 导入失败行没有原因，或无法在日志中追溯。
- 用 mock 支付成功、mock 短信成功、mock 企微成功替代真实 provider。
- 客户详情、工作台、任务总账、沟通证据链无法消费导入数据。
