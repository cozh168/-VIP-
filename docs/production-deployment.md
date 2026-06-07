# 生产部署说明

本文档描述当前前后端壳层达到试点交付时的启动方式。真实 POS、CRM、企业微信、TicNote、短信、支付厂商仍通过 provider 适配层接入。

## 运行模式

- `APP_MODE=demo`：演示模式，允许角色选择登录、mock provider 和本地试点数据。
- `APP_MODE=production`：生产模式，必须配置正式数据库和会话密钥，禁止使用内存/JSON 仓库，外部 provider 默认按真实模式处理。
- `VITE_APP_MODE=production`：前端生产构建，会走同源 `/api` 或 `VITE_API_BASE_URL`。

## 必填环境变量

项目提供了生产环境变量样例：

```bash
.env.production.example
```

复制后替换占位值，并在部署前执行环境预检：

```bash
npm run env:production-check
```

该命令会检查运行模式、PostgreSQL、启动门禁、`SESSION_SECRET`、支付/短信/TicNote对话分析回调 token、首次初始化临时密码、6 个核心 provider 运行开关和代理地址、任务生成调度。

```bash
APP_MODE=production
VITE_APP_MODE=production
DATABASE_URL=postgres://user:password@host:5432/laoyou_vip
SESSION_SECRET=replace-with-at-least-32-chars-session-secret
SESSION_TTL_SECONDS=28800
PAYMENT_CALLBACK_TOKEN=replace-with-payment-callback-token
SMS_CALLBACK_TOKEN=replace-with-sms-callback-token
TICNOTE_ANALYSIS_CALLBACK_TOKEN=replace-with-ticnote-analysis-callback-token
EXTERNAL_PROVIDER_MODE=real
```

`SESSION_SECRET` 长度必须不少于 32 位；生产模式未配置时后端拒绝启动。

真实 provider 不仅需要 `REAL_POS_PROVIDER_ENABLED=true` 这类运行时开关，还必须在后端注册对应 adapter、配置统一 HTTP provider proxy，或对 POS/CRM 配置吴享 `WUXIANG_POS_*` / `WUXIANG_CRM_*` 原生参数。未注册 adapter、未配置 proxy/原生参数或能力不完整时，生产模式会继续返回 `NOT_CONFIGURED`，不会把 mock 发送、mock 同步或 mock 支付伪装成真实成功。

HTTP proxy 适合正式联调第一阶段：客户侧或后端代理服务负责保存厂商 Secret、签名、重试和验签，本系统只调用统一端点并写 provider 请求日志。统一端点包括 `/health`、`/sync`、`/wecom/send`、`/sms/send`、`/payment/orders` 和 `/payment/status`，具体清单见 `docs/provider-integration-checklist.md`。

## 首次初始化

1. 执行数据库 migration：

```bash
DATABASE_URL=postgres://user:password@host:5432/laoyou_vip npm run db:postgres:migrate
```

2. 首次启动可临时设置 `POSTGRES_BOOTSTRAP_SEED=true` 写入基础门店、员工、权限和演示 seed。
3. 首次管理员密码可临时设置：

```bash
BOOTSTRAP_ADMIN_PASSWORD=temporary-strong-password
```

生产登录必须传 `userId + password`。当老板、管理员或系统管理员账号尚无密码哈希时，系统允许用 `BOOTSTRAP_ADMIN_PASSWORD` 完成首次登录并写入密码哈希；初始化完成后应移除该变量。

## PostgreSQL 一键生产演练

在真实 PostgreSQL 测试库或客户试点库上，优先执行一键演练。该命令会串起 migration、首次业务快照加载、备份导出、备份校验和生产 smoke：

```bash
APP_MODE=production \
VITE_APP_MODE=production \
DATABASE_URL=postgres://user:password@host:5432/laoyou_vip \
SESSION_SECRET=replace-with-at-least-32-chars-session-secret \
BOOTSTRAP_ADMIN_PASSWORD=temporary-strong-password \
npm run db:postgres:rehearsal
```

如果已经初始化正式账号，也可以不用 `BOOTSTRAP_ADMIN_PASSWORD`，改为：

```bash
PRODUCTION_SMOKE_USER_ID=u-boss
PRODUCTION_SMOKE_PASSWORD=real-password
```

默认演练不会执行恢复，避免误覆盖当前库。需要在空白演练库验证恢复链路时，再额外设置：

```bash
POSTGRES_REHEARSAL_RESTORE=true npm run db:postgres:rehearsal
```

## 预生产容器部署包

项目已提供基础容器部署材料：

- `Dockerfile`：构建前端 `dist`，并用当前 Node HTTP 后端同时提供 `/api` 和静态前端。
- `docker-compose.preprod.yml`：包含 PostgreSQL 16 和应用服务。
- `.env.preprod.example`：预生产环境变量样例。

启动预生产环境：

```bash
cp .env.preprod.example .env.preprod
# 编辑 .env.preprod，替换数据库密码、SESSION_SECRET、支付/短信/TicNote回调 token、真实 provider proxy 等。
docker compose --env-file .env.preprod -f docker-compose.preprod.yml up -d --build
```

初始化数据库：

```bash
docker compose --env-file .env.preprod -f docker-compose.preprod.yml exec app npm run db:postgres:migrate
```

查看健康状态：

```bash
curl http://127.0.0.1:8787/api/health
```

正式交付仍应放在 HTTPS 域名后面，再执行 `npm run go-live:target-check`。compose 文件只负责提供可复现的预生产部署骨架，不保存真实第三方 Secret。

## PostgreSQL 当前边界

- PostgreSQL 已可作为生产试点数据库启动、重启恢复和承载完整业务状态。
- 写请求成功后会在同一个事务内写入 `app_snapshots`，并把请求中产生的核心表级 upsert 一并提交；随后同步核心镜像表，互动、支付、短信、TicNote、CRM/POS、权益流水、会员、provider回调和审计等叶子表会先清理旧行再重建，避免残留过期记录。
- 客户、任务、会员、支付、短信、审计和接口证据查询已开始直接读取 PostgreSQL 核心表。
- 客户分配、跟进、会员、支付、短信/企微证据、审计和运营资产维护已开始通过参数化 upsert 写入 PostgreSQL 核心表，并通过请求级写入上下文并入快照持久化的同一事务，失败时统一回滚。
- 系统状态页中 PostgreSQL 数据库适配显示为 `active`；业务读写仓库仍显示为 `contract_only`，表示复杂分页、报表聚合和更多纯表级 DAO 后续还应继续拆分。任务生成调度已使用 PostgreSQL 原子锁防止多实例重复生成。

## PostgreSQL 备份与恢复演练

生产部署后，至少在首次试点前做一次备份、校验和恢复演练：

```bash
DATABASE_URL=postgres://user:password@host:5432/laoyou_vip npm run db:postgres:backup
POSTGRES_BACKUP_FILE=./backups/laoyou-postgres-backup-xxxx.json npm run db:postgres:backup:verify
POSTGRES_RESTORE_CONFIRM=I_UNDERSTAND_OVERWRITE \
POSTGRES_BACKUP_FILE=./backups/laoyou-postgres-backup-xxxx.json \
DATABASE_URL=postgres://user:password@host:5432/laoyou_vip \
npm run db:postgres:restore
```

备份文件包含 `app_snapshots.current`、schema版本、快照更新时间、核心表行数和 checksum。恢复前会校验 checksum，并要求显式设置 `POSTGRES_RESTORE_CONFIRM=I_UNDERSTAND_OVERWRITE`，防止误覆盖生产数据；恢复后会重建核心镜像表，便于继续做客户、任务、支付、短信、审计等表级抽查。

## 生产登录口径

- 生产模式不允许只传角色登录。
- 生产模式拒绝旧的 `dev-token-{userId}`。
- 登录返回 HMAC 签名的 `lvip.<payload>.<signature>` token。
- 连续登录失败达到阈值后账号会临时锁定，返回 `ACCOUNT_LOCKED`，并记录失败和锁定审计。
- 管理员可在门店与人员管理中重置员工密码，重置会清空失败次数和锁定状态，默认要求员工下次登录后改密。
- 员工可调用修改本人密码接口，生产模式会校验当前密码和新密码强度。
- 所有用户 API 响应会移除 `passwordHash`，不会向前端泄露密码哈希。

## 生产 smoke 验收

生产服务器完成 migration、启动后，先对真实 provider proxy 做契约自检：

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

该脚本会以 dry-run 方式检查 `/health`、`/sync`、`/wecom/send`、`/sms/send`、`/payment/orders`、`/payment/status` 等代理端点返回结构。代理服务必须识别 `dryRun: true` 和 `contractCheck: true`，不得真实发送消息或创建收款订单。
正式业务请求也会发送统一契约字段：`dryRun: false`、`contractCheck: false`、`idempotencyKey`。代理必须在真实流量中继续按幂等键去重，并对企微 `externalUserId`、短信 `phone`、支付 `orderId`、对话分析 `sourceType/sourceId` 做业务校验。

接入客户真实数据前，交付包可先本地复演导入接口：

```bash
npm run import:api-rehearsal
npm run import:template-check
npm run target:data-import:local
npm run target:data-import-check:local
```

`npm run import:api-rehearsal` 只使用隔离内存服务和假样本，证明 CRM 上传、POS 上传、重复导入幂等、错误行、客户详情、任务生成、TicNote 绑定、对话分析、沟通证据链和 AI 销售教练复盘链路可执行。

`npm run import:template-check` 直接读取 `fixtures/import-templates` 下的 CRM、POS、TicNote、企微、短信和支付模板，证明交付模板能真实导入、建档、挂接消费、进入工作台/沟通证据链并留下同步日志。

`npm run target:data-import:local` 使用正式目标导入执行器写入隔离后端，证明实施命令本身可执行。

`npm run target:data-import-check:local` 在隔离后端复验完整证据闭环，本地至少 1 位客户必须同时具备 CRM、POS、任务、沟通、对话分析和 AI 复盘证据。目标环境真实数据仍必须执行 `npm run target:data-import` 和 `npm run target:data-import-check`。

真实 provider 和 PostgreSQL 演练通过后，先按 `docs/import-api.md` 和 `docs/data-import-go-live.md` 导入首批 CRM、POS、TicNote、短信、企微和支付样本，并完成页面抽查。然后执行：

```bash
TARGET_DATA_IMPORT_BASE_URL=https://your-domain.example.com \
TARGET_DATA_IMPORT_USER_ID=<验收账号> \
TARGET_DATA_IMPORT_PASSWORD=<验收账号密码> \
TARGET_DATA_IMPORT_CONFIRM=import \
TARGET_CRM_CSV_FILE=/secure/import/crm-members.csv \
TARGET_POS_CSV_FILE=/secure/import/pos-orders.csv \
TARGET_TICNOTE_CSV_FILE=/secure/import/ticnote-records.csv \
TARGET_WECOM_CSV_FILE=/secure/import/wecom-messages.csv \
TARGET_SMS_CSV_FILE=/secure/import/sms-records.csv \
TARGET_PAYMENT_CSV_FILE=/secure/import/payment-orders.csv \
TARGET_DATA_IMPORT_RUN_EVIDENCE_ACTIONS=true \
npm run target:data-import

TARGET_DATA_IMPORT_BASE_URL=https://your-domain.example.com \
TARGET_DATA_IMPORT_USER_ID=<验收账号> \
TARGET_DATA_IMPORT_PASSWORD=<验收账号密码> \
npm run target:data-import-check
```

通过后记录：

```bash
TARGET_DATA_IMPORT_PASSED_AT=<ISO时间>
```

这一步用于证明系统不是只完成接口健康检查，而是客户主档、消费证据、任务、沟通证据链、会员权益和 AI 销售教练都能消费真实业务数据。

provider 契约通过后，再执行 smoke 验收：

```bash
PRODUCTION_SMOKE_BASE_URL=https://your-domain.example.com \
PRODUCTION_SMOKE_USER_ID=u-boss \
PRODUCTION_SMOKE_PASSWORD=replace-with-real-password \
npm run smoke:production
```

如果在服务器本机执行，也可以不设置 `PRODUCTION_SMOKE_BASE_URL`，脚本会按当前环境变量临时启动本地 API 进程并检查：

- `/api/health`、生产账号密码登录、`/api/auth/me`。
- `/api/system/status` 中的 `APP_MODE=production`、PostgreSQL、业务读写仓库、生产就绪报告。
- 字段权限矩阵、角色权限矩阵。
- `coreWorkflowControls` 中任务、支付、会员权益、VIP客户分配 4 条主链路的后端状态机、审计动作和持久化边界。
- `GET /api/integrations/provider-contracts` 中 6 个核心 provider 的运行开关、必需能力、幂等键、证据表和 `NOT_CONFIGURED` 行为。
- POS、CRM、企业微信、TicNote、短信、支付 6 个核心 provider 的真实模式边界和连接测试请求日志。真实接口未接入时允许 `NOT_CONFIGURED` 警告，但不能伪造成 mock 成功，也不能只靠 `REAL_*_PROVIDER_ENABLED=true` 冒充真实 adapter。

默认会把生产就绪警告作为 warning；如需把 warning 也作为失败处理，设置 `SMOKE_STRICT=true`。

## 生产负载冒烟

生产 smoke 通过后，再执行一次核心 API 负载冒烟。该脚本不是完整压测平台，但会并发访问系统状态、今日工作台、客户、跟进任务、会员权益、支付订单、短信记录、老板报表、AI助手概览和接口请求证据，检查错误率和 p95 响应时间：

```bash
PRODUCTION_LOAD_BASE_URL=https://your-domain.example.com \
PRODUCTION_LOAD_USER_ID=u-boss \
PRODUCTION_LOAD_PASSWORD=replace-with-real-password \
LOAD_CONCURRENCY=8 \
LOAD_ROUNDS=5 \
LOAD_REPORT_FILE=./reports/production-load-check.json \
npm run load:production
```

默认 p95 阈值为 `1500ms`，可通过 `LOAD_P95_THRESHOLD_MS` 调整；默认不允许错误，可通过 `LOAD_MAX_ERROR_RATE` 设置临时容忍比例。目标环境通过后，将报告文件归档，并在部署环境标记：

```bash
LOAD_TEST_PASSED_AT=2026-05-31T00:00:00.000Z
```

该变量会反映到系统配置页的“交付验收清单”。如果没有导入目标规模客户、订单、互动、TicNote、短信和支付样本，不应把这项视为正式通过。

## 验收命令

```bash
npm run typecheck:server
npm run server:test
npm run test
npm run scan:formal
npm run env:production-check
npm run db:postgres:plan
npm run db:postgres:rehearsal
npm run build
VITE_APP_MODE=production npm run build
npm run test:e2e
npm run provider:contract-check
npm run smoke:production
npm run load:production
```

本地提交或交付前可执行一键门禁：

```bash
npm run go-live:check
```

该命令会串行执行后端类型检查、后端测试、正式化扫描、CI工作流校验、预生产部署包校验、接口交接包生成、目标环境执行包生成、发布包清单/完整性/独立烟测、生产环境预检、本地 provider stub 严格契约检查、本地 provider 契约 dry-run、前端单元测试、PostgreSQL migration plan、普通构建、生产构建、E2E、核心 API 负载 dry-run，并在最后自动执行 `go-live:finalize`，生成 `reports/go-live-check-latest.json`、刷新 `reports/release-evidence.md/json`、把最新证据写回发布包，再对最终压缩包执行 `release:verify`、`release:smoke` 和 `release:attest`。`go-live-check-latest.json` 中 `startedAt` 是开始时间，`completedAt` / `passedAt` 才是最终封包、复验和包外证明全部完成后的通过时间；中途失败只能留下 `partial` 状态。真实部署环境还需要额外执行严格的 `npm run env:production-check`、`npm run provider:contract-check`、`npm run smoke:production`、`npm run load:production` 和 `npm run db:postgres:rehearsal`。

单独校验预生产部署包：

```bash
npm run preprod:check
```

该命令不依赖 Docker，会检查 `Dockerfile`、`docker-compose.preprod.yml`、`.env.preprod.example`、`docs/provider-proxy-openapi.yaml`、provider stub 和部署文档是否完整。通过后可用 `PREPROD_DEPLOYMENT_CHECK_PASSED_AT` 写入交付证据包。

单独校验 CI 和目标环境验收工作流：

```bash
npm run ci:check
```

该命令会检查 `.github/workflows/quality-gates.yml` 和 `.github/workflows/target-go-live.yml`。前者用于研发侧每次提交自动执行 `go-live:check` 并上传报告/发布包；后者用于实施人员在客户目标环境手动触发 `go-live:target-check`，通过 GitHub Secrets 注入 PostgreSQL、回调密钥、验收账号和六类 provider proxy 地址。

生成第三方接口交接包：

```bash
npm run handoff:provider-pack
```

该命令从后端同一份 provider 契约矩阵生成 `reports/provider-handoff-pack.md` 和 `reports/provider-handoff-pack.json`，列出 POS、CRM、企业微信、TicNote、短信、支付 6 个核心 provider 的环境变量、代理端点、必需能力、幂等键、证据表和未配置行为。给后端或第三方接口团队交接时以这份报告为准。

生成目标环境执行包：

```bash
npm run handoff:target-pack
```

该命令生成 `reports/target-readiness-pack.md` 和 `reports/target-readiness-pack.json`，列出目标环境必须配置的生产变量、真实 provider proxy、PostgreSQL、smoke/load账号、通过标记和执行顺序。实施人员部署前先看这份执行包，部署后仍必须跑 `npm run go-live:target-check`。

本地严格验证 6 个核心 provider proxy 契约：

```bash
npm run provider:contract-stub-check
```

该命令会自动启动 `scripts/provider-proxy-stub.ts`，把 POS、CRM、企业微信、TicNote、短信、支付 6 个 proxy 地址都指向本地 stub，并以 `PROVIDER_CONTRACT_STRICT=true` 执行 `provider:contract-check`。它不代表真实接口已经接入，只证明系统对 provider proxy 的请求路径、dry-run、幂等键和返回结构契约可以被严格验证，报告输出到 `reports/provider-contract-stub-check-latest.json`。

单独校验发布清单：

```bash
npm run release:check
```

该命令读取 `docs/release-manifest.json`，检查交付包必需文件、目录、npm 命令、禁止进入发布包的本地密钥文件、Docker 排除规则和样例文件密钥扫描。通过后可用 `RELEASE_PACKAGE_CHECK_PASSED_AT` 写入交付证据包。

按发布清单生成白名单交付包：

```bash
npm run release:bundle
```

默认输出到：

```bash
release/<release-name>-<timestamp>/
release/<release-name>-<timestamp>.tar.gz
reports/release-bundle-latest.json
```

发布目录和压缩包内会自动生成 `DELIVERY_INDEX.md/json`，列出交付边界、包内关键文档、目标环境必须补齐项、执行顺序和禁止事项。客户或实施团队拿到 `release/*.tar.gz` 后，先阅读包内 `DELIVERY_INDEX.md`，再按 `reports/target-readiness-pack.md` 配置目标环境。

如果已经重新生成了 `reports/release-evidence.md/json`，需要把最新证据写回现有发布包并重新签校验和：

```bash
npm run release:finalize
```

`go-live:check` 会自动执行这一步；手工单独跑 `release:evidence` 后再交付压缩包时，也要执行 `release:finalize && release:verify && release:smoke && release:attest`。

校验发布目录、压缩包和 SHA256 完整性：

```bash
npm run release:verify
```

该命令会读取 `reports/release-bundle-latest.json`，检查发布目录、tar.gz 压缩包、必需文件、必需目录、禁止项和 `RELEASE_CHECKSUMS.sha256`，并输出 `reports/release-bundle-verify-latest.json`。

从 tar.gz 解压到干净临时目录做独立烟测：

```bash
npm run release:smoke
```

该命令会读取最新发布包报告，解压 `release/*.tar.gz` 到系统临时目录，在解压后的目录执行 `npm ci`、服务端类型检查、正式扫描、CI配置检查、后端测试、前端单元测试和构建，并输出 `reports/release-bundle-smoke-latest.json`。这一步用于证明客户拿到的交付包本身可以安装、测试和构建。

生成最终发布包外证明：

```bash
npm run release:attest
```

该命令会绑定 `reports/release-bundle-latest.json` 中的当前 tar.gz、`release:verify` 报告和 `release:smoke` 报告，计算最终压缩包 SHA256，并输出 `reports/release-final-attestation-latest.json/md`。这个证明必须和 tar.gz 一起归档，但不写回同一个 tar.gz，避免写入证明后再次改变压缩包内容。

`release:bundle` 只复制 `docs/release-manifest.json` 声明的必需文件和目录，并检查禁止发布项，避免把 `node_modules`、`test-results`、真实 `.env` 或其他本地缓存误交付给客户；`release:finalize` 用于把最新证据写回当前发布包并重新生成 `RELEASE_CHECKSUMS.sha256`；`release:verify` 用于交付前复验包没有被手工污染或损坏；`release:smoke` 用于验证交付包在干净目录中可独立使用；`release:attest` 用于证明最终 tar.gz、verify、smoke 和 checksum 是同一个发布对象。

预生产或客户目标环境使用严格验收入口：

```bash
GO_LIVE_CHECK_PASSED_AT=2026-05-31T00:00:00.000Z \
APP_MODE=production \
VITE_APP_MODE=production \
DATABASE_URL=postgres://user:password@host:5432/laoyou_vip \
SESSION_SECRET=replace-with-at-least-32-chars-session-secret \
PAYMENT_CALLBACK_TOKEN=replace-with-payment-callback-token \
SMS_CALLBACK_TOKEN=replace-with-sms-callback-token \
TICNOTE_ANALYSIS_CALLBACK_TOKEN=replace-with-ticnote-analysis-callback-token \
EXTERNAL_PROVIDER_MODE=real \
REAL_POS_PROVIDER_ENABLED=true \
REAL_CRM_PROVIDER_ENABLED=true \
REAL_WECOM_PROVIDER_ENABLED=true \
REAL_TICNOTE_PROVIDER_ENABLED=true \
REAL_SMS_PROVIDER_ENABLED=true \
REAL_PAYMENT_PROVIDER_ENABLED=true \
POS_PROVIDER_PROXY_URL=https://pos-proxy.example.com \
CRM_PROVIDER_PROXY_URL=https://crm-proxy.example.com \
WECOM_PROVIDER_PROXY_URL=https://wecom-proxy.example.com \
TICNOTE_PROVIDER_PROXY_URL=https://ticnote-proxy.example.com \
SMS_PROVIDER_PROXY_URL=https://sms-proxy.example.com \
PAYMENT_PROVIDER_PROXY_URL=https://payment-proxy.example.com \
PRODUCTION_SMOKE_BASE_URL=https://your-domain.example.com \
PRODUCTION_SMOKE_USER_ID=u-boss \
PRODUCTION_SMOKE_PASSWORD=replace-with-real-password \
npm run go-live:target-check
```

`go-live:target-check` 会强制执行生产环境变量预检、真实 provider 契约检查、PostgreSQL rehearsal、首批真实数据导入自动验收、production smoke、核心 API 负载冒烟，并在全部通过后重新生成 `reports/release-evidence.md/json`。无论前置项失败还是中途失败，都会输出 `reports/target-go-live-check-latest.md/json`，实施人员按报告里的“下一步”补齐。该命令不会允许本地 mock、缺失 provider、本地 dry-run 数据或本地临时服务冒充目标环境验收。

`npm run env:production-check` 在生产模式下会把缺失的正式数据库、会话密钥、回调 token、provider 开关和代理地址视为 blocker；首次初始化时如确实需要保留 `BOOTSTRAP_ADMIN_PASSWORD`，临时设置 `PRODUCTION_ENV_ALLOW_BOOTSTRAP=true`，初始化完成后必须移除。
`npm run db:postgres:migrate` 和 `npm run db:postgres:rehearsal` 需要真实 `DATABASE_URL`，本地未配置 PostgreSQL 时不执行。
`npm run db:postgres:backup`、`npm run db:postgres:backup:verify` 和 `npm run db:postgres:restore` 属于真实 PostgreSQL 环境的上线演练命令，需要按“PostgreSQL 备份与恢复演练”章节传入数据库地址和备份文件后单独执行。
`npm run db:postgres:rehearsal` 会生成 `reports/postgres-rehearsal-latest.md/json`，只记录备份路径、checksum、schema版本、核心表行数和步骤结果；原始 `backups/*.json` 可能包含客户资料和业务数据，不应上传到 CI artifact、群聊或普通交付附件。
`npm run provider:contract-check` 在生产交付时应设置 `PROVIDER_CONTRACT_STRICT=true` 和 6 个核心 `*_PROVIDER_PROXY_URL`；本地只检查脚本存在时可以设置 `PROVIDER_CONTRACT_ALLOW_MISSING=true`。
`npm run smoke:production` 需要已启动的生产服务，或当前 shell 已配置生产数据库、会话密钥和生产账号密码；执行后会生成 `reports/production-smoke-latest.json`。
`npm run load:production` 需要已启动的生产服务和生产账号；本地只做脚本自检时可以临时设置 `LOAD_EXPECT_PRODUCTION=false LOAD_CONCURRENCY=1 LOAD_ROUNDS=1 npm run load:production`。

## 交付证据包

交付前生成证据包，方便实施、客户和研发一起确认“哪些已经完成，哪些仍需目标环境执行”：

```bash
npm run release:evidence
```

默认输出：

```bash
reports/release-evidence.json
reports/release-evidence.md
```

证据包不会替代实际验收命令，它只汇总当前证据。本地 `go-live:check` 会自动记录通过时间并刷新证据；目标环境真实通过后，再设置这些目标环境标记生成最终版：

```bash
GO_LIVE_CHECK_PASSED_AT=2026-05-31T00:00:00.000Z
PREPROD_DEPLOYMENT_CHECK_PASSED_AT=2026-05-31T00:00:00.000Z
RELEASE_PACKAGE_CHECK_PASSED_AT=2026-05-31T00:00:00.000Z
TARGET_GO_LIVE_CHECK_PASSED_AT=2026-05-31T00:00:00.000Z
POSTGRES_REHEARSAL_PASSED_AT=2026-05-31T00:00:00.000Z
PROVIDER_CONTRACT_PASSED_AT=2026-05-31T00:00:00.000Z
PRODUCTION_SMOKE_PASSED_AT=2026-05-31T00:00:00.000Z
LOAD_TEST_PASSED_AT=2026-05-31T00:00:00.000Z
npm run release:evidence
npm run release:finalize
npm run release:verify
npm run release:smoke
npm run release:attest
```

目标环境跑完严格验收后，还应生成只包含脱敏报告和 checksum 的安全证据包：

```bash
npm run target:evidence-pack
```

默认输出：

```bash
reports/target-evidence-pack-latest.md
reports/target-evidence-pack-latest.json
reports/target-evidence-pack-latest.tar.gz
reports/target-evidence-pack-latest.sha256
```

该包只归档 `reports/**` 中的验收报告，不归档 `backups/**` 原始 PostgreSQL 备份；如果报告中疑似出现明文数据库连接串、Bearer token 或生产密钥，脚本会阻止打包。GitHub 目标环境验收工作流会自动执行这一步，artifact 只上传报告和安全证据包。

如果证据包状态是 `target_verification_required`，表示本地正式前后端壳层和工具链已具备，但还不能对客户承诺“已经上线就绪”；必须完成 PostgreSQL 目标环境演练、真实 provider dry-run、生产 smoke 和目标规模负载冒烟。
