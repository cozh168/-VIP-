# 后端开发蓝图

目标：把现有前端从 mock 演示升级为可联调、可试点交付的全栈系统。后端先实现主闭环，再接外部系统。

## 一期范围

一期只做“客户运营主闭环”：

1. 登录、会话、角色和门店权限。
2. 客户主档案查询。
3. VIP客户分配和销售转交。
4. 跟进任务查询、完成、需再跟进。
5. 客户互动时间线。
6. 操作审计。
7. 集团基础报表。

暂不真实直连 POS、CRM、企微、TicNote、短信、支付；先保留 provider 接口和 mock adapter。

试点部署可以先使用同一个 Node 后端进程承载前后端：`/api/*` 保持统一 JSON 接口，非 API 页面和静态资源由后端服务 `dist` 构建产物。后续如果客户现场有 Nginx、CDN 或容器网关，可以设置 `SERVE_STATIC_FRONTEND=false`，只保留 API 服务。

前端构建已补充图表依赖分包：`@ant-design/charts/@antv` 依赖拆为独立 vendor chunk，避免报表页业务 chunk 过大；后续应继续用性能预算约束新增重依赖。

## 后端模块

| 模块 | 职责 |
| --- | --- |
| auth | 登录、token、当前用户、会话审计 |
| rbac | 角色权限、门店范围、字段脱敏 |
| customer | 客户主档案、客户详情、时间线 |
| assignment | VIP分配、销售转交、承接任务 |
| follow-task | 任务状态机、写跟进、后续提醒 |
| membership | 会员权益、到期状态、续费任务 |
| payment | 支付订单、线下确认、支付回调预留 |
| sms | 短信模板、发送记录、退订黑名单预留 |
| report | 老板、店长、销售、财务报表 |
| audit | 所有关键动作审计 |
| integration | POS/CRM/企微/TicNote/短信/支付适配层 |

## 开发顺序

1. 数据库 schema 和种子数据。
2. auth + rbac。
3. customer + timeline。
4. follow-task + interaction + audit。
5. assignment。
6. report。
7. membership/payment/sms。
8. integration provider。
9. 前端逐页切真实接口。

## 当前实现状态

已新增轻量 TypeScript 后端骨架：

- `server/index.ts`
- `server/app.ts`
- `server/db/schema.sql`

当前后端使用内存仓库和前端 mock 数据种子，便于先联调接口契约。下一步可把 `server/repository.ts` 替换为真实数据库 repository。

当前已补充 SQLite 试点仓库：

- `SERVER_SQLITE_FILE=/absolute/path/laoyou-vip.sqlite` 或 `DATABASE_URL=sqlite:/absolute/path/laoyou-vip.sqlite` 启用 SQLite。
- `npm run db:init -- ./data/laoyou-vip.sqlite` 初始化本地数据库文件。
- `server/db/businessReadRepository.ts` 和 `server/db/businessWriteRepository.ts` 已作为业务读写端口接入。HTTP 路由不再直接调用 SQLite read model 或 upsert/append 函数，而是通过业务读取仓库加载核心运营证据，通过 `persistBusinessWriteBatch`、`persistFollowNodeRecord`、`persistScriptTemplateRecord`、`persistKnowledgeItemRecord` 和 `appendOperationAuditRecord` 写入；当前默认实现仍落 SQLite，后续替换 PostgreSQL/Prisma 时优先替换这两个端口实现。
- SQLite 启动时执行 `server/db/schema.sql`，业务状态写入 `app_snapshots`，并同步客户、CRM会员、POS订单、券包、积分流水、储值流水、话术模板、AI知识库、任务、互动、企微联系人、企微消息、TicNote听记、销售转交、会员、支付、短信记录、短信配置、短信模板、短信授权、客户标签、AI训练场景、销售能力画像、AI销售质检、接口同步配置/日志、外部请求日志、回调事件、字段映射版本和审计等核心业务表。
- SQLite 读取时以快照恢复完整系统形状，再用核心业务表覆盖客户、CRM会员、POS订单、券包、积分流水、储值流水、话术模板、AI知识库、任务、互动、企微联系人、企微消息、TicNote听记、销售转交、会员、支付、短信记录、短信配置、短信模板、短信授权、客户标签、AI训练场景、销售能力画像、AI销售质检、接口同步配置/日志、外部请求日志、回调事件、字段映射版本、审计、门店、员工和服务节点数据。核心运营闭环已经参与服务重启恢复，不再只是旁路镜像。
- SQLite 模式下 `/api/system/status` 会返回数据库健康报告：schema版本、`integrity_check`、外键异常数、核心表行数和快照更新时间；系统配置页同步展示，便于试点交付时做数据库验收。
- SQLite 模式下审计中心和接口联调证据已开始使用表级读模型：`GET /api/audits`、`GET /api/integrations/provider-requests`、`GET /api/integrations/callback-events`、`GET /api/integrations/mapping-versions` 会优先读取 SQLite 业务表，而不是只读服务启动时的内存快照。这样外部补偿任务或实施工具写入业务表后，前端能直接查询到追溯证据。
- SQLite 模式下核心运营列表和客户证据接口也已开始使用表级读模型：`GET /api/customers`、`GET /api/customers/:id`、`GET /api/customers/:id/timeline`、`GET /api/customers/:id/financial-ledger`、`GET /api/customers/:id/follow-up-context`、`GET /api/follow-tasks`、`GET /api/memberships`、`GET /api/customers/:id/membership`、`GET /api/payments`、`GET /api/payments/:id`、`GET /api/sms/records`、`GET /api/sms/status/:id`、`GET /api/pos/orders`、`GET /api/crm/members`、`GET /api/wecom/messages`、`GET /api/wecom/timeline/:customerId`、`GET /api/wecom/messages/:id/status`、`GET /api/ticnote/records`、`GET /api/ticnote/records/:id`、`GET /api/follow-nodes`、`GET /api/script-templates`、`GET /api/script-templates/:id/preview`、`GET /api/knowledge-items`、`GET /api/knowledge-items/retrieve`、`GET /api/sms/templates` 会优先读取客户、任务、互动、POS、CRM、企微、TicNote、会员、支付、短信、权益流水、服务节点、话术模板、AI知识库和短信模板等业务表。实施脚本、补偿任务或后端任务直接写入这些表后，前端核心页面和运营资产页面可以直接查到结果。
- SQLite 持久化前会先对比上一版快照、当前内存事务和当前数据库业务表，把外部直写的新增行，以及本次 API 未修改但数据库表已更新的同 ID 行补入当前状态，再写入快照和重建业务表。这样实施工具、外部同步任务或 provider 回调直写的新增/更新，不会在下一次普通 POST 请求后被旧内存快照覆盖；本次 API 请求已经修改的同 ID 行仍以内存事务结果为准。
- SQLite 模式下，运营资产写操作已开始通过业务写仓库端口执行表级 upsert：`POST/PATCH /api/follow-nodes`、`POST/PATCH/disable /api/script-templates`、`POST/PATCH/disable /api/knowledge-items` 在 domain 校验和审计通过后，会先写入 `follow_nodes`、`script_templates`、`knowledge_items` 业务表，再由快照同步兜底。这是从“表级读模型”推进到“可替换读写仓库”的第一批配置类落点。
- SQLite 模式下，主闭环写操作也开始通过业务写仓库端口进入表级 upsert：客户分配/确认会写 `customers`、`customer_transfers`、承接 `follow_tasks` 和分配 `interactions`；任务创建、修改、延期、督办、完成会写 `follow_tasks`、`interactions`、必要时写短信/企微证据和客户风险；支付创建、取消、退款、线下确认、provider 回调会写 `payment_orders`、`memberships`、支付/续费 `interactions` 和回调事件；短信发送、支付短信、短信回调、黑名单维护会写 `sms_send_records`、`sms_consents`、短信 `interactions` 和回调事件。
- SQLite 模式下读接口产生的“查看敏感字段”审计会只追加 `operation_audits`，不会再触发完整快照重写，避免把实施脚本或补偿任务直接写入的业务表数据覆盖掉。

后续正式数据库工作应继续把 `assignment`、任务/互动、会员支付、短信、报表聚合和更多写操作拆成独立表级 DAO 与事务服务；客户、任务、互动、POS、CRM、企微、TicNote、会员、支付、短信、服务节点、话术模板、AI知识库、短信模板、审计和接口证据已经先行落入业务读取仓库，配置维护和主闭环动作已通过业务写仓库端口表级写入，逐步减少对 `app_snapshots` 的完整形状依赖。

当前已开始生产数据库化：

- `server/db/databaseConfig.ts` 统一解析 `memory/json/sqlite/postgres` 后端类型、脱敏数据库地址、适配状态和生产启动校验。
- `server/index.ts` 在服务启动前执行生产数据库安全校验：`APP_MODE=production` 下禁止误用内存/JSON仓库；SQLite 仅允许设置 `ALLOW_TRIAL_DATABASE_IN_PRODUCTION=true` 作为受控试点；配置 `DATABASE_URL=postgres://...` 后使用 PostgreSQL 生产仓库启动。
- `npm run db:postgres:plan` 输出 PostgreSQL migration 计划、schema 文件和 checksum；`npm run db:postgres:migrate` 预留真实 PostgreSQL migration 执行入口。
- `server/db/postgres/postgresSqlBuilders.ts` 已把门店、员工、服务节点、话术模板、AI知识库、客户、CRM会员、POS订单、券包、积分、储值、任务、互动、TicNote、转交、会员、支付、短信、企微、provider 回调和审计等核心写入批次转换为参数化 PostgreSQL upsert 语句，避免后续 DAO 再从页面或 domain 里拼 SQL。
- `server/db/postgres/postgresExecutor.ts` 已预留 PostgreSQL 事务执行入口：缺少 `DATABASE_URL=postgres://...` 或 `pg` 驱动时会明确报错；传入真实 client 后会按 `begin -> statement -> commit/rollback` 执行。
- `server/db/postgres/postgresSnapshotRepository.ts` 已接入 PostgreSQL 生产壳层：服务启动异步加载 `app_snapshots`，写请求成功后在同一个事务内写回完整快照；请求级表级写入上下文会先把客户、任务、会员、支付、短信/企微证据、provider回调、审计和运营资产维护等参数化 upsert 合并进同一个事务；随后清理叶子镜像表旧行并同步门店、员工、节点、话术、知识库、客户、CRM/POS、券包、积分、储值、会员、任务、互动、TicNote、转交、支付、短信、企微、provider回调和审计等核心业务表；系统状态页显示 PostgreSQL 数据库适配 `active` 和最近健康检查。
- `server/db/postgres/postgresReadRepository.ts` 已接入第一批 PostgreSQL 表级读取：客户、CRM/POS、券包、积分、储值、服务节点、话术、知识库、任务、互动、TicNote、转交、会员、支付、短信、审计和接口证据可以直接从 PostgreSQL 核心表读取；`GET /api/customers`、`GET /api/follow-tasks`、`GET /api/memberships`、`GET /api/payments`、`GET /api/sms/records`、`GET /api/audits` 和接口证据查询已优先使用异步表级读模型。
- `server/db/postgres/postgresWriteRepository.ts` 已接入第一批 PostgreSQL 表级写入：客户分配、跟进任务、会员权益、支付订单、短信/企微证据、provider回调、审计、服务节点、话术模板和AI知识库维护会通过业务写仓库执行参数化 upsert；没有测试 client 时这些语句会进入请求级写入上下文，并在 `persistPostgresSnapshot` 的同一事务内提交或回滚。
- `server/db/postgres/postgresSchedulerLock.ts` 已接入 PostgreSQL 任务生成原子锁：手动调度和 interval 调度会先对 `scheduler_locks.key=task_generation` 执行带过期判断的 `insert ... on conflict do update`，锁未释放或未过期时返回 `409 CONFLICT`，避免多实例重复生成会员到期、生日、TicNote后续跟进和支付提醒任务。
- `server/db/postgres/postgresBackup.ts` 已提供 PostgreSQL 备份、校验和恢复演练入口：备份读取 `app_snapshots.current` 并记录 schema版本、核心表行数和 checksum；恢复必须显式设置 `POSTGRES_RESTORE_CONFIRM=I_UNDERSTAND_OVERWRITE`，并会重建核心镜像表。
- 系统状态页已新增 `productionReadiness`，把 PostgreSQL 快照壳层、表级读写DAO缺口、SESSION_SECRET、首次初始化密码、外部provider配置和审计权限矩阵拆成可追踪的通过项、风险项和阻塞项。
- 当前 PostgreSQL 可作为生产后端壳层承载完整业务状态、核心表抽查、第一批核心列表查询、第一批核心写入 upsert 和任务生成多实例互斥，并保证写请求失败统一回滚；但业务读写端口在 PostgreSQL 模式下仍标记为 `contract_only`，大型客户大数据量上线前仍应把分页查询优化、报表聚合和更多纯表级 DAO 继续拆出。

当前已补充外部系统 provider 适配边界：

- `server/providers/externalProviders.ts` 统一承接 POS、CRM、企业微信、TicNote、短信、支付 6 个核心 provider 的 mock/real 边界；评价保留为预留 provider，不计入正式交付必须接入项。
- `GET /api/integrations/provider-contracts` 已暴露 provider 契约矩阵，实施人员可直接查看每个接口的运行开关、必需能力、可选能力、配置清单、入站对象、出站动作、幂等键、证据表和 `NOT_CONFIGURED` 行为；数据集成页新增“接口契约”标签展示同一份后端契约。
- 业务路由只负责鉴权、数据范围、状态机、审计和本系统记录落库，不直接拼接第三方同步/发送/支付结果。
- `EXTERNAL_PROVIDER_MODE=real` 可作为后续真实接口替换开关；`APP_MODE=production` 默认使用真实 provider 模式。真实 provider 未配置运行时开关、未注册 adapter 或 adapter 能力不完整时会返回 `NOT_CONFIGURED`，不会在生产模式下伪造短信、企微或支付成功。
- 后续真实接入时优先通过 `registerExternalProviderAdapter(provider, adapter)` 注册真实 adapter，再增加签名、重试、回调验签、幂等和失败补偿，不应改动页面组件调用方式。
- 接口联调观测已补齐：连接测试、手动同步、企微发送、短信发送和支付订单创建会写入 `provider_request_logs`；支付回调和短信回调会写入 `provider_callback_events`，并保存脱敏报文、验签状态、关联单号和处理结果；接口配置更新字段映射时会生成 `data_mapping_versions`，数据集成页可以查看“字段映射 / 映射版本 / 请求日志 / 回调事件 / 同步日志”。

当前已补充试点级会话能力：

- `POST /api/auth/login` 返回服务端 HMAC 签名会话 token，格式为 `lvip.<payload>.<signature>`，payload 包含用户、角色、门店、签发时间和过期时间；生产模式必须传 `userId + password`。
- `GET /api/auth/me` 和所有业务接口统一校验签名、过期时间、在职状态、角色和门店归属快照；员工停用、角色变更或调店后旧 token 会被拒绝。
- 旧的 `dev-token-{userId}` 仅在非生产模式兼容，生产模式会返回 401。试点部署应配置不少于 32 位的 `SESSION_SECRET` 和 `SESSION_TTL_SECONDS`。
- 账号生命周期已补充生产级基础动作：连续登录失败会递增 `failedLoginCount` 并临时写入 `lockedUntil`，锁定期间返回 `ACCOUNT_LOCKED`；员工可通过 `POST /api/auth/change-password` 修改本人密码；老板、管理员和系统管理员可通过 `POST /api/users/:id/reset-password` 重置密码并要求下次改密，所有动作写入审计。
- 首次上线可临时配置 `BOOTSTRAP_ADMIN_PASSWORD`，只允许老板/管理员/系统管理员账号在没有密码哈希时完成首次初始化；初始化后应移除该变量。

当前已开始拆分核心领域服务：

- `server/domain/followTaskDomain.ts` 承接“完成跟进任务”的正式业务规则，包括责任销售校验、状态机校验、互动时间线写入、客户风险刷新、审计写入和后续提醒任务生成。
- `server/domain/paymentDomain.ts` 承接“支付/续费状态流转”的正式业务规则，包括支付状态机校验、线下财务确认、支付成功后会员权益延期、支付/续费互动时间线写入和审计写入。
- HTTP 路由只负责鉴权入口、参数传入和统一响应，不再直接承载跟进闭环的大段业务逻辑。
- `无回应` 会自动生成后续提醒；`需再跟进` 仍必须填写明确的下次跟进时间，保持销售执行闭环可监督。
- 客户分配、短信触达、主数据合并、AI教练、CRM合并、TicNote入库、话术/知识库维护已经开始按 domain service 收口；后续重点是把这些 domain service 后面的仓库访问从内存对象替换为表级 DAO，并补事务边界。
- 审计链路已补充请求来源：服务端写审计时自动记录 `ip` 和 `userAgent`，SQLite 业务表会持久化并恢复这两个字段；`GET /api/audits` 支持按模块、结果、对象类型、对象ID、操作人、门店、关键词和时间范围筛选。
- 字段权限已进入后端执行层：`db.fieldPermissions` 不再只是系统配置展示，客户手机号、POS金额、CRM备注、支付链接、TicNote/SMS证据和企微/短信触达入口会按当前字段权限矩阵动态脱敏或拦截；调整字段权限会写入审计并立即影响后续 API 响应。
- 敏感字段查看审计已进入后端读接口：客户列表/详情、客户时间线、财务权益流水、写跟进上下文、POS/CRM明细、企微/TicNote、工作台上下文、沟通证据中心、支付订单、短信记录/授权/黑名单在返回完整敏感字段时会写入 `查看敏感字段` 审计，并记录字段类别、目标、记录数、IP 和 User-Agent。
- 敏感导出和复制已开始收口到后端治理接口：`POST /api/exports/vip-customers`、`POST /api/exports/audits`、`POST /api/exports/integration-logs`、`POST /api/exports/report-drilldown` 会按字段权限、角色和数据范围生成带水印 CSV，并写入导出通过/拦截审计；`POST /api/payments/:id/copy-link` 只向授权销售返回原始支付链接，并写入复制通过/拦截审计。后续新增导出入口必须复用同一治理模型。
