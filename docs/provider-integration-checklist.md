# 第三方接口联调清单

系统最终交付必须接入 6 类核心外部业务接口：POS、CRM、企业微信、TicNote、短信、支付。评价接口只作为预留 provider，不计入核心交付门禁。当前阶段只完成 provider 契约、配置、日志、回调入口和 `NOT_CONFIGURED` 状态，不在前端或后端内置真实厂商密钥。

AI大模型是单独的 AI Provider，不属于 POS/CRM 这类数据同步接口。本项目当前支持阿里云百炼 OpenAI 兼容接口，用于 AI助手、销售建议和销售训练建议。生产环境需要配置 `REAL_LLM_PROVIDER_ENABLED=true`、`AI_PROVIDER=bailian`、`BAILIAN_API_KEY`、`BAILIAN_OPENAI_BASE_URL` 和 `BAILIAN_MODEL`。未配置时系统会使用规则引擎兜底，但不应把规则兜底等同于真实大模型能力。

真实 provider 接入必须同时满足三件事：

- 系统接口配置已启用，并只保存脱敏凭证或后端密钥引用。
- 对应运行时开关已打开，例如 `REAL_POS_PROVIDER_ENABLED=true`。
- 后端注册真实 adapter，例如通过 `registerExternalProviderAdapter(provider, adapter)` 提供连接测试、同步、发送或支付创建能力；也可以先使用统一 HTTP proxy adapter 指向客户侧接口代理。CRM 已内置吴享 `crm7api` 原生 adapter，POS 已内置吴享 `datatransfer` 原生 adapter，可通过 `WUXIANG_CRM_*` / `WUXIANG_POS_*` 后端环境变量直接启用。

只设置 `REAL_*_PROVIDER_ENABLED=true` 不会让系统伪造成真实发送成功；未注册 adapter、未配置 HTTP proxy 或能力不完整时，生产模式仍返回 `NOT_CONFIGURED`。

## 统一 HTTP Proxy Adapter

为降低后续接真实接口的改造成本，后端已内置基于环境变量的 HTTP provider proxy adapter。真实厂商接口仍应由客户侧或后端代理服务保存密钥、签名、重试和验签，本系统只调用代理，不在前端或 Node 主服务中明文保存 Secret。

OpenAPI 契约文件见 `docs/provider-proxy-openapi.yaml`。第三方接口团队可以先用该文件生成服务端 stub 或联调测试，再接真实厂商 SDK/API。

正式交接时先生成接口交接包：

```bash
npm run handoff:provider-pack
```

生成文件为 `reports/provider-handoff-pack.md` 和 `reports/provider-handoff-pack.json`。它们直接来自后端 `ProviderContract` 矩阵，包含 6 个核心接口的环境变量、必需能力、幂等键、证据表和未配置行为，优先以这份交接包作为第三方团队对接清单。

环境变量命名：

- `POS_PROVIDER_PROXY_URL`、`CRM_PROVIDER_PROXY_URL`、`WECOM_PROVIDER_PROXY_URL`
- `TICNOTE_PROVIDER_PROXY_URL`、`SMS_PROVIDER_PROXY_URL`、`PAYMENT_PROVIDER_PROXY_URL`
- 预留：`REVIEW_PROVIDER_PROXY_URL`
- 若 POS 走吴享原生 adapter，可用 `WUXIANG_POS_BASE_URL`、`WUXIANG_POS_APP_ID`、`WUXIANG_POS_ACCESS_ID`、`WUXIANG_POS_CENTER_ID` 替代 `POS_PROVIDER_PROXY_URL`。
- 若 CRM 走吴享原生 adapter，可用 `WUXIANG_CRM_BASE_URL`、`WUXIANG_CRM_PRODUCT_ID`、`WUXIANG_CRM_COMPANY_ID`、`WUXIANG_CRM_PUBLIC_KEY` 替代 `CRM_PROVIDER_PROXY_URL`。
- 可选 token：`*_PROVIDER_PROXY_TOKEN`
- 可选超时：`*_PROVIDER_PROXY_TIMEOUT_MS` 或全局 `PROVIDER_PROXY_TIMEOUT_MS`
- Provider 回调 token：支付用 `PAYMENT_CALLBACK_TOKEN`，短信用 `SMS_CALLBACK_TOKEN`，TicNote/通义听悟对话分析用 `TICNOTE_ANALYSIS_CALLBACK_TOKEN`。这些 token 只放后端环境变量，通过对应回调 header 或 body 校验。

代理服务需要实现的统一端点：

- `GET /health?provider=...`：连接测试，返回 `{ success: true, data: { ok: true, message } }`。
- `POST /sync`：POS、CRM、企微、TicNote 等同步，返回成功/失败数量。
- `POST /wecom/send`：发送企业微信消息，返回 providerMessageId 和发送状态。
- `POST /sms/send`：发送短信，返回 providerMessageId、status、deliveredAt。
- `POST /payment/orders`：创建支付订单，返回 paymentStatus、paymentUrl、qrCodeUrl、transactionNo。
- `POST /payment/status`：查询支付状态，返回 paymentStatus。
- `POST /conversation/analyze`：TicNote/通义听悟 + 对话分析代理入口，VIP系统提交 `audioUrl` 或 `transcript`、客户上下文、`callbackUrl` 和幂等键；代理可同步返回分析结果，也可返回 `pending + taskId` 并回调 `/api/conversation-analysis/callback`。

实施顺序建议：先配置 `EXTERNAL_PROVIDER_MODE=real` 和对应 `REAL_*_PROVIDER_ENABLED=true`，再配置 `*_PROVIDER_PROXY_URL`，通过数据集成页连接测试和 provider 请求日志确认代理可用。未通过前，系统不得把同步、触达或支付显示为真实成功。

实施人员可通过 `GET /api/integrations/provider-contracts` 或数据集成页“接口契约”标签查看同一份后端契约矩阵。每个 provider 必须核对运行开关、必需能力、配置清单、幂等键、证据表和未配置行为；联调完成前不允许把 mock 成功当作真实接口成功。

provider 契约通过只证明接口结构可用，不证明业务闭环已经落地。接口团队交付真实代理后，实施团队还必须按 `docs/data-import-go-live.md` 导入首批 CRM/POS/TicNote/短信/支付样本，抽查客户详情、工作台、任务总账、会员续费、沟通证据链和 AI 销售教练，并执行 `npm run target:data-import-check`。脚本通过后才能记录 `TARGET_DATA_IMPORT_PASSED_AT`。

## 代理契约自检

真实 provider proxy 开发完成后，先执行契约自检，再进入系统 smoke：

```bash
PROVIDER_CONTRACT_STRICT=true \
POS_PROVIDER_PROXY_URL=https://pos-proxy.example.com \
CRM_PROVIDER_PROXY_URL=https://crm-proxy.example.com \
WECOM_PROVIDER_PROXY_URL=https://wecom-proxy.example.com \
TICNOTE_PROVIDER_PROXY_URL=https://ticnote-proxy.example.com \
SMS_PROVIDER_PROXY_URL=https://sms-proxy.example.com \
PAYMENT_PROVIDER_PROXY_URL=https://payment-proxy.example.com \
PROVIDER_CONTRACT_REPORT_FILE=./reports/provider-contract-check.json \
npm run provider:contract-check
```

契约自检会按后端 provider 契约检查 6 个核心代理的 `health`、同步、企微发送、短信发送、支付下单和支付查询结构。发送和支付检查都会传入 `dryRun: true`、`contractCheck: true` 和 `idempotencyKey`，代理服务必须识别 dry-run，不得真实发送短信、企微消息或创建真实收款订单。

正式运行请求同样会带统一契约字段：`dryRun: false`、`contractCheck: false` 和业务幂等键 `idempotencyKey`。企微发送会同时提交 `externalUserId/customerId/taskId/templateId/orderId/content`，短信发送会提交 `phone/customerId/taskId/templateId/orderId/content`，支付和对话分析会按订单或 `sourceType + sourceId` 生成稳定幂等键；代理必须按该键去重并写审计。

本地未配置代理时可以执行非严格检查：

```bash
PROVIDER_CONTRACT_ALLOW_MISSING=true npm run provider:contract-check
```

该命令只证明脚本和契约清单存在，不代表真实接口可用。

如果接口团队还没有代理服务，可先启动本地契约 stub 做返回结构联调：

```bash
npm run provider:stub
```

另开一个终端执行：

```bash
POS_PROVIDER_PROXY_URL=http://127.0.0.1:9091 \
CRM_PROVIDER_PROXY_URL=http://127.0.0.1:9091 \
WECOM_PROVIDER_PROXY_URL=http://127.0.0.1:9091 \
TICNOTE_PROVIDER_PROXY_URL=http://127.0.0.1:9091 \
SMS_PROVIDER_PROXY_URL=http://127.0.0.1:9091 \
PAYMENT_PROVIDER_PROXY_URL=http://127.0.0.1:9091 \
npm run provider:contract-check
```

这个 stub 默认只接受 `dryRun: true` 请求，用于验证代理返回结构，不允许真实触达客户或真实创建支付订单，不能作为生产 provider。

## 1. POS 收银接口

- 配置项：接口地址、门店映射、字段映射版本、同步频率、后端保存的密钥引用。
- Adapter能力：`testConnection`、`sync`。
- 入站数据：订单号、门店、消费时间、金额、菜品、储值、积分、券包、收银员。
- 必须写入：同步日志、请求日志、字段映射版本、失败原因。
- 幂等键：`provider + orderNo + storeId`。

## 2. CRM / 会员接口

- 配置项：会员系统地址、会员 ID 字段、手机号字段、客户合并规则。
- Adapter能力：`testConnection`、`sync`。
- 入站数据：会员编号、姓名、手机号、等级、生日、权益、企业客户标记、历史备注。
- 必须写入：客户主档案、CRM会员记录、待确认客户池、客户合并审计。
- 幂等键：`provider + memberId`，无会员编号时使用手机号匹配。

## 3. 企业微信接口

- 配置项：CorpID、AgentID、Secret 后端密钥引用、回调 token、回调 aes key。
- Adapter能力：`testConnection`、`sync`、`sendWecomMessage`。
- 能力：客户好友同步、消息同步、单发消息、支付链接发送、发送状态同步。
- 必须写入：企微消息、客户互动时间线、发送失败原因、敏感字段审计。
- 幂等键：`provider + external_userid + msgId`。

## 4. TicNote 听记接口

- 配置项：项目 ID、API Key 后端密钥引用、同步频率、回调地址。
- Adapter能力：`testConnection`、`sync`。
- 能力：通话记录同步、转写文本、摘要、情绪、关键词、下一次跟进时间。
- 必须写入：TicNote记录、客户互动时间线、跟进任务、AI知识库沉淀候选。
- 幂等键：`provider + recordId`。

## 5. 短信接口

- 配置项：服务商、短信签名、模板编码、AccessKey 后端密钥引用、回调地址。
- Adapter能力：`testConnection`、`sendSmsMessage`。
- 能力：模板同步、单发、批量发送、状态查询、退订/黑名单、失败回调。
- 必须校验：短信授权、退订、黑名单、单客户频控、夜间发送、敏感词。
- 幂等键：`provider + providerMessageId`；未返回前使用 `taskId + customerId + templateId + date`。

## 6. 支付接口

- 配置项：微信/支付宝/企微支付链接 provider、商户号、证书密钥引用、回调 token。
- Adapter能力：`testConnection`、`createPaymentOrder`，可选 `queryPaymentStatus`。
- 能力：创建支付订单、查询支付状态、关闭订单、退款、回调处理、线下支付财务确认。
- 生产限制：线上支付不能由前端模拟成功，支付成功后才能更新会员权益。
- 幂等键：`provider + paymentOrderId`，回调使用 `transactionNo` 去重。

## 统一返回

未配置真实 provider 时，生产模式必须返回：

```json
{
  "success": false,
  "data": null,
  "message": "接口未配置",
  "errorCode": "NOT_CONFIGURED",
  "traceId": "trace-..."
}
```

其他错误码：`PROVIDER_ERROR`、`PROVIDER_TIMEOUT`、`SIGNATURE_INVALID`、`IDEMPOTENCY_CONFLICT`。
