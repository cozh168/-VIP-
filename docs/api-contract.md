# 老友批萨 VIP销售服务管理系统 API 契约

本文档描述当前前端可联调的后端接口边界。外部 POS、CRM、企业微信、TicNote、短信、支付在 demo 模式下由后端 mock provider 适配；生产模式下必须通过真实 adapter 或统一 HTTP provider proxy 接入，前端 service 保持不变。

## 通用约定

所有接口返回统一结构：

```ts
type ApiResponse<T> = {
  success: boolean;
  data: T;
  message?: string;
  errorCode?: string;
  traceId: string;
};
```

前端 `apiClient` 会把失败的 `ApiResponse` 转为带 `errorCode`、`traceId`、`data` 的 `ApiRequestError`。页面需要根据 `UNAUTHORIZED`、`FORBIDDEN`、`VALIDATION_ERROR` 等错误码区分登录失效、无权限、表单校验和系统异常，不能只用普通失败提示吞掉原因。

核心列表接口支持兼容式分页。未传 `page/pageSize` 时保持返回数组，避免破坏当前前端页面；传入 `page` 或 `pageSize` 时返回：

```ts
type PageResult<T> = {
  list: T[];
  page: number;
  pageSize: number;
  total: number;
};
```

已支持分页的核心接口包括：客户列表、VIP客户池、跟进任务、会员权益、支付订单、短信记录、POS订单、CRM会员、企微消息、TicNote记录、审计记录、风险客户列表、销售排行。默认 `page=1`、`pageSize=20`，单次最大 `pageSize=200`。

SQLite 试点模式下，核心列表和客户证据接口优先读取业务表而不是只依赖服务启动时的内存快照：客户列表、客户详情、客户时间线、客户权益流水、写跟进上下文、跟进任务、会员权益、客户当前权益、支付订单、支付详情、短信记录、短信状态、POS订单、CRM会员、企微消息、企微时间线、TicNote列表、TicNote详情、服务节点、话术模板、话术预览、AI知识库检索和短信模板会直接读取对应业务表；审计、接口请求日志、回调事件和字段映射版本也直接读取对应业务表。后端补偿任务或实施工具直接写入这些表后，前端 API 能立即查询到结果。读接口产生的敏感字段审计在 SQLite 模式下只追加审计表，不重写全部业务表，避免覆盖外部补偿数据。

核心读写接口已经收口到后端业务仓库端口，路由不直接依赖 SQLite read model 或 upsert 实现。客户、任务、互动、POS、CRM、企微、TicNote、会员、支付、短信、运营资产和接口证据通过读取端口加载；客户分配、跟进任务、互动时间线、会员权益、支付订单、短信记录、短信授权、企微消息、provider 回调、服务节点、话术模板、知识库和操作审计通过写入端口落到当前试点 SQLite 实现；后续替换为 PostgreSQL/Prisma 时保持 API 契约不变。

## 前后端同源托管

试点部署可以由后端直接托管构建后的前端产物：

- `/api/*`：始终按 API 路由返回 `ApiResponse<T>` JSON。
- `/assets/*`：返回 `dist/assets` 静态资源，带长缓存头。
- `/`、`/workbench`、`/customers/:id` 等非 API 页面：返回 `dist/index.html`，由 React Router 接管。

环境变量：

- `STATIC_FRONTEND_DIR`：前端构建产物目录，默认 `dist`。
- `SERVE_STATIC_FRONTEND=false`：关闭后端托管前端，只保留 API 服务。

这让 `VITE_APP_MODE=production` 且未配置 `VITE_API_BASE_URL` 时可以使用同源 `/api`，便于餐饮客户试点环境先用一个进程完成前后端联调。

鉴权使用 `Authorization: Bearer <token>`。后端登录返回 `lvip.<payload>.<signature>` 格式的 HMAC 签名会话 token，包含用户、角色、门店、签发时间和过期时间；生产模式必须使用 `userId + password` 登录，会拒绝只传角色登录和旧的 `dev-token-{userId}` 兼容 token。连续登录失败达到阈值后账号会临时锁定并写入审计，管理员可重置密码并要求员工下次登录后改密。试点部署应配置不少于 32 位的 `SESSION_SECRET` 和 `SESSION_TTL_SECONDS`，首次初始化可临时使用 `BOOTSTRAP_ADMIN_PASSWORD` 为老板/管理员/系统管理员写入密码哈希。

主要错误码：

- `UNAUTHORIZED`：未登录或 token 无效。
- `ACCOUNT_LOCKED`：生产账号因连续登录失败被临时锁定。
- `MUST_CHANGE_PASSWORD`：账号被管理员重置后必须先修改密码。
- `FORBIDDEN`：角色或数据范围无权限。
- `NOT_FOUND`：资源不存在。
- `VALIDATION_ERROR`：字段缺失或业务校验失败。
- `CONFLICT`：业务冲突。
- `STATE_TRANSITION_DENIED`：状态机不允许该流转。
- `RATE_LIMITED`：触达频控。
- `SERVER_ERROR`：服务端异常。

## 角色与数据范围

- 老板、管理员、系统管理员：全集团数据和配置。
- 店长：本门店客户、销售、任务、报表和分配。
- 销售：本人客户、本人任务、本人触达动作。
- 财务：支付、POS、储值、积分、券包和财务报表，不进入完整客户作战页。
- 前台：本店到店识别和接待必要字段。

服务端会根据 `/api/system/field-permissions` 当前字段权限矩阵，在接口返回阶段动态执行字段脱敏和动作限制，不只依赖前端隐藏。管理员修改字段权限后，后续客户、CRM、POS、支付、短信、TicNote 等接口会立即按新策略返回：

- 财务和前台客户手机号只返回脱敏值。
- 前台不返回消费金额、实付金额、客单价、储值余额、积分和券包数量。
- 财务和前台不返回生日、车牌、家庭成员生日、纪念日、客户照片、附件和重要备注。
- 支付链接和二维码只返回给字段权限中 `paymentLink=可查看复制` 的角色；默认仅销售可见。
- 企微和短信发送由字段权限中 `messageAction=可触达` 控制；默认管理角色只查看证据和督办，不直接代替销售触达客户。
- 财务和前台不能访问沟通证据中心、客户互动时间线、企微消息、短信记录、TicNote转写详情。

后端会对核心读接口的敏感字段返回写入 `查看敏感字段` 审计，包含操作者、角色、IP、User-Agent、目标客户/订单/系统入口、返回的敏感字段类别和记录数。已覆盖客户列表/详情、客户时间线、财务权益流水、写跟进上下文、POS订单、CRM会员、企微消息、TicNote听记、工作台上下文、沟通证据中心、支付订单、短信记录/授权/黑名单。字段权限改为不可见后，审计中也不会再记录该字段作为已返回字段。

敏感导出和敏感复制也必须走后端治理接口，不能由页面直接从列表数据拼文件或复制真实支付链接。后端会基于当前字段权限和数据范围返回 `approved/rejected` 状态、操作水印、导出字段、行数或复制值，并写入 `导出敏感数据`、`导出敏感数据拦截`、`复制敏感字段` 或 `复制敏感字段拦截` 审计。当前已治理 `VIP客户导出`、`审计记录导出`、`接口同步日志导出`、`报表责任链导出` 和 `支付链接复制`，后续新增导出入口应复用同一契约。

## 核心接口

### Auth

- `POST /api/auth/login`
  - body: `{ role?: Role; userId?: string; password?: string }`
  - 返回：`{ token, user }`。生产模式必须传 `userId + password`；连续失败会更新 `failedLoginCount`、`lockedUntil`，锁定期间返回 `ACCOUNT_LOCKED`。
- `POST /api/auth/change-password`
  - body: `{ currentPassword: string; newPassword: string }`
  - 员工修改本人密码；生产模式校验当前密码，新密码不少于10位且同时包含字母和数字。成功后清除失败次数、锁定状态和 `mustChangePassword`。账号带 `mustChangePassword=true` 时，除 `/api/auth/me` 和本接口外的业务接口会返回 `MUST_CHANGE_PASSWORD`。
- `GET /api/auth/login-options`
  - query: `role?`
  - 返回当前试点/演示登录页可选的在职用户，手机号只返回脱敏值；用于后端联调模式下替代前端直接读取 mock 用户。
- `GET /api/auth/me`
  - 返回当前用户。

### System Config

- `GET /api/system/status`
  - 返回运行模式、数据保留策略、数据仓库类型、业务读写仓库端口状态、生产就绪报告、外部 provider 模式、接口数量、审计数量。
  - `database.adapterStatus`、`businessReadRepository.adapterStatus`、`businessWriteRepository.adapterStatus` 用于确认当前是 `active`、`contract_only` 还是 `inactive`。当前 PostgreSQL 数据库适配为 `active`；业务读仓库和写仓库已接入第一批核心表级 DAO，任务生成已接 PostgreSQL 原子调度锁，但仍标记为 `contract_only`，代表报表聚合、复杂分页和更多纯表级 DAO 尚未完全接入。
  - `coreWorkflowControls` 返回任务、支付、会员权益、VIP客户分配 4 条主链路的后端 domain、状态机规则数量、审计动作、持久化边界和受保护规则；生产 smoke 会校验这些链路必须由后端执行，不能只依赖前端按钮隐藏。
  - `productionReadiness` 返回 `ready`、`trial_ready` 或 `blocked`，并列出运行模式、数据库、账号安全、仓库实现、第三方接口、审计权限的通过项、风险项和阻塞项。
  - `goLiveChecklist` 返回正式交付验收清单，按“本地门禁、目标环境、第三方接口、运营治理、商业化增强”拆分状态。它会明确哪些已通过、哪些是 blocker、哪些必须在客户目标环境执行，例如 `npm run go-live:check`、`npm run go-live:target-check`、`npm run release:evidence`、`npm run env:production-check`、`npm run provider:contract-check`、`npm run db:postgres:rehearsal`、`npm run smoke:production`、真实 provider 联调和大数据量压测。
  - `externalProviderReadiness` 返回 POS、CRM、企业微信、TicNote、短信、支付 6 个核心接口和评价预留接口的配置状态；`externalProviderCount=6` 只统计核心接口。真实模式未配置运行时开关、未注册真实 adapter、未配置统一 HTTP provider proxy 或 adapter 能力不完整时返回 `not_configured`，并通过 `missingRequirements` 标出缺少 `REAL_*_PROVIDER_ENABLED`、`adapter` 或具体方法名。
- `GET /api/system/field-permissions`
  - 返回字段权限矩阵。
- `PATCH /api/system/field-permissions/:role`
  - 修改字段权限，写入审计。只接受字段权限白名单字段，`role`、`roleName` 和未知字段会被忽略；老板、管理员、系统管理员的配置入口不能被关闭。修改后会立即影响后端接口返回脱敏、支付链接可见性和企微/短信触达权限。
- `GET /api/system/permission-policies`
  - 返回角色权限矩阵。
- `PATCH /api/system/permission-policies/:role`
  - 修改角色权限策略，写入审计。只接受合法菜单、权限点和数据范围；核心管理角色必须保留 `*` 菜单、`manage_config` 权限和全集团数据范围，避免误配置导致系统无人可管。
- `GET /api/audits`
  - query: `module? result? targetType? targetId? operatorId? storeId? keyword? from? to? page? pageSize?`
  - 返回当前角色可见的操作审计，按角色数据范围过滤；审计记录包含 `ip`、`userAgent`、前后值、对象、操作人和结果，便于试点时追踪“谁在什么终端做了什么”。
- `POST /api/exports/audits`
  - body: `{ module?, result?, targetType?, targetId?, operatorId?, storeId?, keyword?, from?, to? }`
  - 返回：`GovernedDataExportResult`。通过时返回带水印 CSV；拒绝时不返回导出内容并写入拦截审计。
  - 默认允许老板、管理员、系统管理员导出全集团审计；店长仅可导出其审计数据范围内记录；销售、财务、前台默认不可导出审计记录。

### Stores / Users

- `GET /api/stores`
  - 老板、管理员、系统管理员、财务返回全集团门店；店长、销售、前台只返回本人所属门店。
- `PATCH /api/stores/:id`
  - 仅老板、管理员、系统管理员可改；只接受门店名称、城市、地址、负责人、营业状态白名单字段。负责人必须是在职且属于该门店的店长。
- `GET /api/users`
  - query: `role?`
  - 按角色数据范围返回员工。店长和前台只看本店人员，销售只看本人，财务可看在职人员但手机号脱敏。
- `PATCH /api/users/:id`
  - 仅老板、管理员、系统管理员可改员工组织信息；门店角色必须绑定有效门店；不能停用或降级最后一个在职系统管理员；写入审计。
- `POST /api/users/:id/reset-password`
  - body: `{ newPassword: string; mustChangePassword?: boolean }`
  - 仅老板、管理员、系统管理员可重置员工密码；成功后清空登录失败次数和锁定状态，默认要求员工下次登录后修改密码，并写入审计。

### Customers

- `GET /api/customers`
  - query: `keyword? storeId? salesId? vipLevel? riskLevel?`
  - 返回当前角色数据范围内的客户列表，并按字段权限脱敏或隐藏敏感字段。
- `POST /api/exports/vip-customers`
  - body: `{ keyword?, storeId?, salesId?, vipLevel?, riskLevel? }`
  - 返回：`GovernedDataExportResult`。通过时 `status=approved`，`content` 为带水印首行的 CSV 文本；拒绝时 `status=rejected` 且不返回导出内容。
  - 老板、管理员、系统管理员和财务可按权限导出；店长只允许本店范围；销售和前台默认不可导出。所有通过和拦截都会写入操作审计。
- `POST /api/customers`
  - 创建客户主档案，要求姓名、手机号、所属门店；仅老板、管理员、店长、系统管理员可创建，店长只能创建本店客户。手机号或会员编号重复时返回冲突，要求进入合并流程。
- `GET /api/customers/:id`
  - 返回客户 360 作战页数据：客户、门店、销售、CRM、POS、任务、互动、TicNote、企微、会员、支付、短信授权。
  - 财务和前台禁止进入完整客户作战页。
- `PATCH /api/customers/:id`
  - 更新客户主档案。销售只能维护本人客户的偏好、标签、纪念日等服务资料，不能改消费金额、VIP等级、销售归属、门店归属等受控字段；店长不能跨店维护。
- `POST /api/customers/:id/interactions`
  - body: `{ channel: Channel; content: string; summary?: string; result?: FollowResult; occurredAt?: string }`
  - 手动补录客户沟通证据，要求当前角色能访问该客户且内容非空；后端会写入客户互动时间线、重算客户风险，并持久化互动和客户主档更新。
  - 用于客户详情、前台/销售补录和实施阶段历史沟通导入后的人工修正；不能替代企微/短信/TicNote provider 回调证据。
- `POST /api/customers/merge`
  - body: `{ sourceCustomerId: string; targetCustomerId: string; reason: string }`
  - 合并重复主档，把源客户的订单、互动、TicNote、任务、会员、支付、短信、企微、标签等关联记录迁移到目标客户，删除源客户并写入系统事件和审计。店长不能跨门店合并。
- `GET /api/customers/:id/timeline`
  - 只允许老板、管理员、系统管理员、店长和销售查看。
- `GET /api/customers/:id/financial-ledger`
  - 返回该客户的券包、积分流水和储值流水，供财务、店长、老板和销售在授权范围内查看权益变化证据。
  - 前台不可访问；销售只能查看本人客户；店长只能查看本店客户。
- `GET /api/customers/:id/follow-up-context`
  - 返回写跟进抽屉需要的客户证据：POS订单、TicNote、企微消息、会员权益、支付订单、短信记录、短信授权和话术变量上下文。
- `POST /api/customers/:id/follow-materials/deposit`
  - body: `{ materialId?: string; source: '企微' | 'TicNote' | '短信' | '手动'; communication?: string; preference?: string; nextAction?: string }`
  - 将本次沟通摘要沉淀为客户标签和待审核知识库内容，写入审计。
  - 后端会校验 `materialId` 对应的企微消息、TicNote听记或短信记录真实存在且属于当前客户；未关联客户、伪造证据或错挂到其他客户都会被拒绝，并写入 `沟通沉淀拦截` 审计。生成的知识默认 `status=待审核`，`meta` 中保留 `evidenceType/evidenceId` 便于复盘。
- `POST /api/customers/:id/assign`
  - body: `{ salesId: string; reason: string }`
  - 非 VIP 不允许分配，店长只能分配本店客户给本店在职销售。
- `POST /api/reception/arrival`
  - body: `{ customerId: string }`
  - 前台确认客户到店后通知专属销售，写入到店互动，并生成 30 分钟内处理的销售任务。前台/店长只能通知本店客户；客户必须已分配在职专属销售；同一客户已有未完成到店通知任务时返回原任务并标记 `created=false`，避免重复打扰销售。

### Assignments

- `GET /api/assignments/candidates`
  - 返回待分配 VIP、新增 VIP 待承接、高风险重新分配建议、续费重新分配建议。
  - 已生成未完成“销售承接任务”的客户不再重复出现在分配队列；销售完成承接任务后，也不会因为最近发生过分配/转交再次回到分配队列。分配队列只负责“谁来接”，承接任务负责“接了以后是否首触达”。
- `POST /api/assignments/confirm`
  - body: `CustomerAssignmentDecision`
  - 确认后更新客户销售、保留转交记录、生成 24 小时承接任务。

### Follow Tasks

- `GET /api/follow-tasks`
  - query: `status? nodeId? keyword? storeId? salesId?`
- `GET /api/follow-task-context`
  - 返回当前角色可见的服务节点、会员权益、支付订单、门店和员工引用数据，用于任务列表/看板显示，不要求页面直接访问 mock 数据。
- `POST /api/follow-tasks`
  - 创建手动或派生任务。后端 `followTaskDomain` 校验客户范围、服务节点、责任销售是否在职和同店，销售只能给本人创建任务；相同客户/节点/会员/支付/来源的未终态任务会幂等返回已有任务。
- `PATCH /api/follow-tasks/:id`
  - 更新任务，状态变更受状态机约束。不可修改客户、门店、创建时间等归属字段；任务转派只能转给客户所属门店的在职销售，销售不能自行转派任务。
- `POST /api/follow-tasks/generate`
  - 按服务节点、生日、TicNote、会员到期、券包到期、支付状态生成任务。
  - 后端 `taskGenerationDomain` 按当前角色数据范围执行生成和去重；老板/管理员/系统管理员可按全集团生成，店长只能按本店生成，销售、财务、前台不可批量生成服务节点任务。
  - 每次生成都会写入 `task_generation_runs`，记录候选数、新增数、重复跳过数、越权跳过数、缺失节点数、执行人、门店范围和幂等键，便于排查重复/漏发。
- `GET /api/follow-tasks/generation-runs`
  - 返回任务生成运行日志。老板、管理员、系统管理员可看全集团；店长只看本店；销售、财务、前台不可查看。
- `POST /api/system/scheduler/task-generation/run`
  - 管理员手动触发一次后端任务生成调度，返回服务节点和会员到期两类运行记录。
  - 仅老板、管理员、系统管理员可调用；运行记录 `triggerSource=scheduler`，用于区分普通按钮生成和后端调度生成。
  - 生产部署可通过 `TASK_GENERATION_SCHEDULER_ENABLED=true` 启用后端 interval 调度；`TASK_GENERATION_SCHEDULER_INTERVAL_MS` 控制间隔，最低 60 秒；`TASK_GENERATION_SCHEDULER_RUN_ON_START=true` 可启动即执行一次。
  - 调度执行前会获取 `scheduler_locks.key=task_generation` 锁；锁未过期时返回 `409 CONFLICT` 并写入拦截审计，避免重复生成任务。SQLite/开发模式使用仓库内锁；PostgreSQL 生产模式使用 `insert ... on conflict(key) do update ... where status <> 'locked' or expires_at <= now` 的原子行锁，支持多实例互斥。`TASK_GENERATION_SCHEDULER_LOCK_TTL_MS` 可配置锁 TTL，最低 60 秒。
- `GET /api/system/scheduler/task-generation/retries`
  - 查看任务生成重试队列，仅老板、管理员、系统管理员可见。
- `POST /api/system/scheduler/task-generation/retries/run`
  - 手动处理到期的任务生成重试任务；body: `{ limit?: number }`。
  - 调度失败会写入 `task_generation_retry_jobs`，字段包括状态、尝试次数、最大次数、下次执行时间、最近错误和来源 owner。`TASK_GENERATION_RETRY_DELAY_MINUTES` 和 `TASK_GENERATION_RETRY_MAX_ATTEMPTS` 控制重试间隔和次数。
- `POST /api/follow-tasks/:id/delay`
  - body: `{ nextTime: string }`
  - 终态任务不可延期，延期时间必须晚于当前时间，延期后状态统一变为 `需再跟进` 并写入审计。
- `POST /api/follow-tasks/:id/manager-action`
  - body: `{ action: '督办销售' | '退回销售处理' | '店长已处理' | '取消任务'; reason: string; nextDueAt?: string }`
  - 仅老板、管理员、系统管理员和本店店长可执行；原因至少8个字。`督办销售` 会将任务优先级提升并写入客户时间线；`退回销售处理` 仅允许处理 `等待店长处理` 状态并重新指定销售截止时间；`店长已处理` 会完成任务；`取消任务` 会取消任务。所有动作写入互动时间线和操作审计。
- `POST /api/follow-tasks/retry`
  - body: `{ customerId: string; dueAt: string }`
  - 为已分配销售的客户创建后续跟进任务，后端自动补齐服务节点、责任销售、门店、优先级和AI建议。
- `POST /api/follow-tasks/:id/complete`
  - body: `{ result, channel, content, nextFollowTime?, ticNoteId?, smsTemplateId?, smsSendRecordId?, skipSmsSend? }`
  - 写互动时间线、更新任务状态、必要时生成后续任务。
  - 渠道为企业微信时，后端同步调用企微 provider 生成企微发送记录，并把互动记录 `relatedId` 指向企微消息；渠道为短信且未传入已有短信记录时，后端执行短信授权/黑名单/频控校验并生成短信发送记录。
  - 企微或短信 provider 失败时，失败发送记录和审计会保留，但任务状态不更新，防止销售把未触达动作记成已完成。
  - `ticNoteId` / `smsSendRecordId` 必须属于当前任务客户，避免销售把其他客户的沟通证据挂到本任务。
  - 短信渠道如果传 `skipSmsSend=true`，必须同时传入状态为 `sent` 或 `delivered` 的 `smsSendRecordId`；失败、退订、黑名单、拦截或伪造的短信记录不能作为任务完成证据。
  - `需再跟进` 必须提供晚于当前时间的 `nextFollowTime`；`无回应` 若未提供 `nextFollowTime`，后端会自动生成默认后续提醒。
- `GET /api/workbench/context`
  - 返回今日工作台引用数据：POS订单、互动记录、短信记录、CRM会员、同步日志、转交记录、门店和员工，用于首页指标和下钻明细。
- `GET /api/communications/context`
  - 返回跟进沟通中心所需证据上下文：客户、员工、门店、企微消息、TicNote听记、对话分析结果、短信记录、短信模板、跟进互动、POS订单、知识库、会员、支付、短信授权、服务节点和同步日志。
  - 财务和前台禁止访问。
- `GET /api/follow-nodes`
  - 老板、管理员、系统管理员、店长可查看；销售、财务、前台不可查看配置规则。
- `POST /api/follow-nodes`
  - 新增服务节点规则，写入审计。仅老板、管理员、系统管理员可新增；校验节点ID唯一、类型合法、触发天数范围、提醒时间格式、默认渠道和绑定话术渠道。SQLite 试点模式下会直接 upsert `follow_nodes` 业务表。
- `PATCH /api/follow-nodes/:id`
  - 修改服务节点启停、触发天数、默认渠道、绑定话术等规则，写入审计。节点ID不可被修改，非法字段会被忽略；校验失败不会影响后续任务生成。SQLite 试点模式下会直接 upsert `follow_nodes` 业务表。

### VIP

- `GET /api/vip/customers`
  - 返回当前角色可见的 VIP 客户池。
- `POST /api/vip/customers/:id/mark`
  - body: `{ vipLevel: VipLevel }`
  - 手动标记客户 VIP 等级，更新客户标签、客户互动时间线并写入审计。销售、财务、前台不可标记；店长只能标记本店客户；`非VIP` 不是合法的手动标记目标。客户如果尚未分配专属销售，会进入待分配承接口径。
- `POST /api/vip/customers/batch-assign`
  - body: `{ customerIds: string[]; salesId: string }`
  - 批量分配 VIP 客户给专属销售，复用 `assignmentDomain` 分配状态机。成功分配会同步未完成任务、会员权益归属、客户转交记录、承接任务和审计；非VIP、跨门店或不可访问客户会被跳过。
- `GET /api/vip/calculate/:id`
  - 计算客户当前应归属的 VIP 等级。

### Membership / Payment

- `GET /api/memberships`
- `GET /api/customers/:id/membership`
- `POST /api/memberships`
  - 后端 `membershipDomain` 校验角色、客户数据范围和 VIP 状态；只有老板、管理员、店长、系统管理员可新增本范围内 VIP 客户的权益包，非 VIP 不进入专属续费链路。
- `PATCH /api/memberships/:id`
  - 只允许维护权益字段，不允许通过 patch 改写 `id/customerId/storeId/createdAt`；状态变更必须通过会员状态机，不合法流转写入拦截审计。
- `POST /api/memberships/:id/renew`
  - 保留为管理员/财务纠错入口；销售和店长不能绕过支付订单直接延期权益。常规续费必须通过支付订单成功、支付回调或线下支付财务确认触发。
- `POST /api/memberships/expiry-tasks/generate`
  - 后端 `taskGenerationDomain` 按会员到期剩余天数映射到 `会员到期前30天/15天/7天/1天/到期后7天/到期后30天` 节点；缺少节点时不生成孤儿任务。
  - 任务幂等键使用客户、节点、会员权益和任务来源，已有未完成任务时不会重复插入；已完成/已取消任务不阻止后续重新生成。
  - 同样写入 `task_generation_runs`，其中 `generationType=membership_expiry`，用于追溯会员续费任务生成口径。
- `GET /api/payments`
- `POST /api/payments`
- `GET /api/payments/:id`
  - 支付链接和二维码字段按角色脱敏：仅销售角色返回可复制链接。
- `POST /api/payments/:id/copy-link`
  - 返回：`SensitiveCopyResult`。只有字段权限中 `paymentLink=可查看复制` 且有客户数据范围的角色可拿到 `value` 原始支付链接。
  - 非授权角色、跨范围订单或无线上链接的订单会返回 `FORBIDDEN/CONFLICT`，同时写入复制拦截审计。前端复制按钮应调用该接口，不能直接复制列表中的 `paymentUrl`。
- `GET /api/payments/:id/status`
- `POST /api/payments/:id/cancel`
- `POST /api/payments/:id/refund`
- `POST /api/payments/:id/send-wecom`
  - 由后端 `wecomDomain` 校验客户范围、订单是否存在、是否有线上支付链接；发送成功或 provider 失败都会写企微消息、客户互动时间线和操作审计。
- `POST /api/payments/:id/send-sms`
  - 由后端 `smsDomain` 校验订单、客户范围、线上支付链接、短信授权、退订、黑名单、频控、夜间限制和 provider 结果；发送成功写入短信记录、客户互动时间线和审计，发送失败/拦截也会保留短信记录与审计原因。
- `POST /api/payments/:id/confirm-offline`
  - 仅财务、老板、管理员、系统管理员可执行；成功后订单状态变为 `success`，若订单关联会员权益，则后端同步延期会员权益并写入续费时间线和审计。
- `POST /api/payment-provider/callback`
  - 支付服务商回调入口，不由前端页面调用。
  - body: `{ orderId, status, transactionNo?, remark?, callbackToken? }`
  - 生产模式必须配置 `PAYMENT_CALLBACK_TOKEN`，并通过 `x-payment-callback-token` header 或 body `callbackToken` 校验。
  - 通过后以 `backend_callback` 来源更新支付状态；支付成功后自动延期会员权益、写客户时间线和操作审计。

### SMS

- `GET /api/sms/config`
  - 老板、管理员、店长、系统管理员可查看；只返回脱敏 `accessKeyMasked`，不返回任何短信 Secret。
- `PUT /api/sms/config`
  - 仅老板、管理员、系统管理员可修改；`accessKey` / `accessKeySecret` 只用于生成脱敏展示值，不保存明文；回调地址必须为 `http(s)`。
- `POST /api/sms/test`
  - 由后端 provider adapter 执行连接测试，并写入审计。
- `GET /api/sms/templates`
  - 销售只可见已启用且审核通过的模板；财务和前台不可查看短信模板库。
- `POST /api/sms/templates`
- `PATCH /api/sms/templates/:id`
- `POST /api/sms/templates/:id/disable`
  - 模板新增、更新、停用由后端 `smsDomain` 统一校验权限、短信场景、签名、内容长度、敏感词和审核状态，并写入审计。
- `POST /api/sms/preview`
- `POST /api/sms/send`
- `POST /api/sms/batch-send`
  - 预览和批量发送同样走 `smsDomain` 的模板可见性规则；销售只能预览/批量使用已启用且审核通过的短信模板，不能绕过模板审核状态。
- `GET /api/sms/records`
- `GET /api/sms/consents`
  - 返回当前角色可见客户的短信授权、退订与黑名单状态。
  - 财务和前台禁止查看短信记录、短信授权、短信状态、回调日志和黑名单。
- `GET /api/sms/status/:id`
- `GET /api/sms/callback-logs`
  - 返回 `{ syncLogs, callbackEvents }`。`syncLogs` 是短信同步/发送状态汇总日志，`callbackEvents` 是短信服务商回调事件，包含脱敏报文、验签状态、关联短信记录和处理结果。
- `POST /api/sms/provider-callback`
  - body: `{ recordId?, providerMessageId?, status, failureReason?, callbackToken? }`
  - 生产模式必须配置 `SMS_CALLBACK_TOKEN`，并通过 `x-sms-callback-token` header 或 body `callbackToken` 校验。
  - 回调成功会更新短信发送记录状态；无论成功、失败或验签拦截，都会写入 `provider_callback_events` 作为联调证据。
- `GET /api/sms/blacklist`
- `POST /api/sms/blacklist`
- `POST /api/sms/blacklist/:customerId/remove`

短信发送会校验授权、退订、黑名单、单客户每日上限、销售每日上限、门店每日上限、夜间发送和敏感词。

短信写入规则：配置保存、接口测试、模板维护、单发、批量发送、加入/移出黑名单均由后端 `smsDomain` 统一处理。允许发送时写入短信发送记录、客户互动时间线和操作审计；退订、黑名单、频控、敏感词、夜间限制或通道失败时也会保留失败/拦截发送记录和审计，便于店长和老板复盘“为什么没有触达成功”。批量发送最多处理20个客户，逐个执行相同权限、风控和审计规则，不能绕过单发限制。

### AI

- `GET /api/ai/suggestions`
  - query: `customerId taskId?`
  - 返回客户画像、POS、CRM、互动、TicNote、会员、支付、短信授权综合生成的 AI 建议。
  - AI建议必须返回 `modelVersion`、`generatedAt`、`confidence`、`evidenceTimeRange`、`evidenceItems`、`knowledgeReferences`、`reviewRequired` 和 `reviewReason`。销售和店长看到的不只是结论，还能看到引用了哪些客户画像、POS订单、互动记录、TicNote、会员/支付状态、短信授权和知识库条目。
  - `reviewRequired=true` 表示该建议可用于销售执行参考，但用于绩效问责、投诉处理或高风险客户干预前需要店长/管理员人工复核。
  - 后端 `aiDomain` 校验客户范围和任务归属；任务必须属于该客户且在当前角色可见范围内。财务和前台不能生成客户跟进 AI 建议。
- `GET /api/ai/assistant/overview`
  - 返回当前角色可见范围内的今日任务、会员续费、支付、短信、TicNote、AI质检等概览。财务/前台视角不返回客户风险和销售质检明细指标。
- `POST /api/ai/assistant`
  - body: `{ question: string }`
  - 按角色数据范围回答系统内经营和执行问题。每条答案都会在 `sources` 中返回“数据范围”证据，说明本次按全集团、本门店、本人客户或前台接待范围过滤了多少客户、任务、会员权益和支付订单。
  - 财务只回答支付、续费、POS核对等问题；前台只回答接待相关问题；越权问题返回可解释的权限拦截回答并给出可访问入口，同时写入 `AI助手越权拦截` 审计，`result=拦截`。

### Script Templates / Knowledge Base

- `GET /api/script-templates`
  - 老板、管理员、店长、系统管理员可查看全部模板；销售仅返回已启用模板；财务、前台不可访问。
- `POST /api/script-templates`
  - 新增话术模板，校验模板ID唯一、渠道合法、绑定服务节点存在且渠道匹配；写入审计。SQLite 试点模式下会直接 upsert `script_templates` 业务表。
- `PATCH /api/script-templates/:id`
  - 修改话术模板，模板ID不可被修改；短信模板限制内容长度；写入审计。SQLite 试点模式下会直接 upsert `script_templates` 业务表。
- `POST /api/script-templates/:id/disable`
  - 停用话术模板，仅运营管理角色可操作；写入审计。SQLite 试点模式下会直接 upsert `script_templates` 业务表。
- `GET /api/script-templates/:id/preview`
  - query: `customerId`
  - 按客户上下文预览变量替换后的话术。使用客户上下文时会校验当前角色是否有权访问该客户。
- `GET /api/knowledge-items`
  - query: `category? keyword? status?`
  - 老板、管理员、店长、系统管理员可查看知识资产；销售仅可检索已启用知识；财务、前台不可访问。
- `POST /api/knowledge-items`
  - 新增知识，校验分类、来源、适用节点、适用门店；运营录入知识默认进入 `待审核`，不能绕过审核直接启用；写入审计。SQLite 试点模式下会直接 upsert `knowledge_items` 业务表。
- `PATCH /api/knowledge-items/:id`
  - 修改知识，知识ID不可被修改；已启用知识的标题、内容、分类、标签或适用范围变更后自动回到 `待审核`，并递增 `version/revision`；写入审计。SQLite 试点模式下会直接 upsert `knowledge_items` 业务表。
- `POST /api/knowledge-items/:id/disable`
  - 停用知识，仅运营管理角色可操作；写入审计。SQLite 试点模式下会直接 upsert `knowledge_items` 业务表。
- `POST /api/knowledge-items/:id/review`
  - 审核知识，仅老板、管理员、店长、系统管理员可操作。`approve` 发布为 `已启用`，写入审核人、审核时间、发布人、发布时间和审核说明；`reject` 写入 `审核拒绝` 和退回原因。
- `POST /api/knowledge-items/:id/reference`
  - 记录知识引用，只有 `已启用` 知识可被 AI建议、AI质检、销售训练或话术生成引用。写入 `referenceCount`、最近引用时间、引用人、引用来源和审计，支持追查“AI为什么引用这条知识”。
- `GET /api/knowledge-items/retrieve`
  - query: `query customerId?`
  - 模拟 AI 检索并返回可引用知识；如果传入客户上下文，会校验客户数据范围。该 GET 接口不写 usageCount，避免查询接口产生隐式业务写入。

### Integrations

- `GET /api/integrations`
  - 老板、管理员、系统管理员、店长、财务可查看；前台和销售不可进入接口配置。
- `POST /api/integrations/:provider/test`
  - 返回：`{ provider, ok, mode, message }`，其中 `mode` 当前为 `mock`，真实后端替换 provider 后可为 `real`。
  - 只测试后端 provider 连接状态，不从前端直连第三方。
- `PATCH /api/integrations/:provider`
  - 仅老板、管理员、系统管理员可保存。只接受白名单配置字段，敏感字段只用于生成脱敏凭证，不会回传明文 Secret/API Key。
- `GET /api/integrations/logs`
  - query: `provider?`
  - 返回当前角色可见同步日志；非法 provider 返回校验错误。
- `GET /api/integrations/provider-requests`
  - query: `provider?`
  - 返回外部接口请求日志，包括连接测试、手动同步等 provider 调用摘要、耗时、HTTP状态和错误信息。
- `GET /api/integrations/callback-events`
  - query: `provider?`
  - 返回服务商回调事件，包括支付、短信等回调的脱敏报文、验签状态、关联单号和处理结果。
- `GET /api/integrations/mapping-versions`
  - query: `provider?`
  - 返回字段映射版本。保存接口配置时如果提交 `fieldMappings`，后端会生成新版本并把同 provider 的旧版本标记为历史版本。
- `POST /api/exports/integration-logs`
  - body: `{ provider? }`
  - 返回接口同步日志带水印 CSV。默认只允许老板、管理员、系统管理员和财务导出；店长可查看接口状态但不能批量导出全局接口日志。
- `GET /api/integrations/provider-contracts`
  - 返回 6 个核心 provider 和评价预留 provider 的正式接入契约，包括运行开关、必需 adapter 能力、可选能力、配置清单、入站对象、出站动作、幂等键、证据表和未配置行为。
  - 用于实施联调前核对 POS、CRM、企业微信、TicNote、短信、支付是否满足上线门禁；未配置真实 provider 时必须表现为 `NOT_CONFIGURED`，不得伪造同步、触达或支付成功。
  - 真实接入有三种方式：代码注册 `registerExternalProviderAdapter(provider, adapter)`，配置 `*_PROVIDER_PROXY_URL` 使用统一 HTTP provider proxy，或对 CRM/POS 配置吴享原生环境变量。HTTP proxy 由后端代理服务保存厂商 Secret；吴享 CRM/POS 原生 adapter 只在后端使用授权参数、RSA 公钥或 token，不暴露给前端。
- `POST /api/integrations/:provider/sync`
  - 返回标准 `SyncLog`，业务路由不直接调用第三方，统一委托后端 provider 适配层。
  - 只允许老板、管理员、系统管理员、店长、财务执行；未配置或停用的接口会被拦截并写审计。

核心 Provider 包括：`POS`、`CRM`、`企业微信`、`TicNote`、`短信`、`支付`。`评价`保留为预留 provider，不计入正式交付必须接入的 6 个核心接口。

外部系统边界：当前实现位于 `server/providers/externalProviders.ts`。POS/CRM/TicNote/企微同步、企微发送、短信发送、支付链接生成、支付状态查询都通过 provider 适配层返回结果；业务路由只处理权限、状态机、审计和本系统数据落库。CRM 已内置吴享 `crm7api` 原生 adapter，POS 已内置吴享 `datatransfer` 原生 adapter，环境变量齐全时会自动注册为真实 provider。后续接其他真实接口时应替换 provider 实现，不改变前端 service 契约。

### POS / CRM / WeCom / TicNote

- POS：`GET/PUT /api/pos/config`、`POST /api/pos/upload`、`/api/pos/map-fields`、`POST /api/pos/sync`、`/api/pos/orders`、`/api/pos/logs`
- CRM：`GET/PUT /api/crm/config`、`POST /api/crm/upload`、`POST /api/crm/sync`、`/api/crm/members`、`/api/crm/map-fields`、`/api/crm/members/:id/merge`、`/api/crm/logs`
- 企业微信：`GET/PUT /api/wecom/config`、`/api/wecom/contacts/sync`、`/api/wecom/messages/sync`、`/api/wecom/messages`、`/api/wecom/timeline/:customerId`、`/api/wecom/logs`
- 企业微信消息状态：`/api/wecom/messages/:id/status`
- TicNote：`GET/PUT /api/ticnote/config`、`/api/ticnote/sync`、`/api/ticnote/records`、`/api/ticnote/records/:id`、`/api/ticnote/records/:id/link`、`/api/ticnote/records/:id/follow-record`、`/api/ticnote/records/:id/knowledge`、`/api/ticnote/records/:id/analyze`
- 对话分析：`POST /api/conversation-analysis/batch-analyze`、`GET /api/conversation-analysis/results`、`POST /api/conversation-analysis/results/:id/apply`、`POST /api/conversation-analysis/callback`
  - `POST /api/conversation-analysis/callback` 是外部 Provider 回调入口，不使用网页登录态；生产模式必须配置 `TICNOTE_ANALYSIS_CALLBACK_TOKEN`，并通过 `x-conversation-analysis-callback-token` header 或 body `callbackToken` 校验。
  - 回调成功或拦截都会写入 `provider_callback_events`，并按 `sourceType + sourceId` 更新 `conversation_analysis_results`。

- `POST /api/pos/upload`
  - body: `{ fileName?: string; rows: Record<string, unknown>[] }`。当前手工数据阶段用于导入 POS 消费 CSV，单次 1-5000 行；仅老板、管理员、财务、系统管理员可调用。按门店ID精确匹配门店，按手机号/会员编号匹配客户；无法匹配客户或门店时返回错误行。`storeId + orderNo` 幂等，重复订单按修正差额更新客户消费指标，不重复增加消费次数。
- `POST /api/crm/upload`
  - body: `{ fileName?: string; rows: Record<string, unknown>[]; createMissingCustomers?: boolean }`。当前手工数据阶段用于导入 CRM 会员 CSV，单次 1-5000 行；仅老板、管理员、系统管理员可调用。按门店ID或门店名称精确匹配门店，优先会员编号、其次手机号匹配客户。`createMissingCustomers=true` 时，系统会按 `storeId + memberNo/phone` 幂等创建缺失客户主档，并写入 CRM 会员关系；手机号缺失或无法匹配的会员仍进入待确认合并队列。返回 `createdCustomerCount`、`matchedCustomerCount`、`pendingCustomerCount` 供前端展示导入闭环状态。
- `POST /api/pos/sync`、`POST /api/crm/sync`
  - 保留为真实 provider 联调入口。`DATA_INGEST_MODE=manual` 时返回 `409 CONFLICT`，提示当前使用手工/CSV数据模式；切换到 provider 模式后再执行真实接口同步。

POS/CRM字段映射接口需要登录后调用。前台不能查看 POS 订单明细或 CRM 同步明细；财务可查看金额类数据，但客户手机号、生日和历史备注按字段权限脱敏。企微和 TicNote 作为沟通证据，只允许老板、管理员、系统管理员、店长和销售按数据范围查看。

POS、CRM、企业微信、TicNote 的配置保存接口复用统一 `integrationDomain`。前端可提交 `endpoint`、`syncFrequency`、`enabled`、`fieldMappings` 以及供应商识别字段；后端只保存脱敏后的 `maskedCredential`，不会保存或返回 `corpSecret`、`apiKey`、`accessKeySecret` 等明文密钥。POS/CRM/企微/TicNote 的手动同步也复用 provider 适配层，并统一写入同步日志和审计。

CRM会员合并由 `crmDomain` 处理。老板、管理员、系统管理员可按数据范围合并；店长只能合并本店客户和本店 CRM 会员。CRM 会员所属门店必须与客户所属门店一致；已关联其他客户的 CRM 会员不能直接改绑，需要先走客户合并或解绑流程。合并成功后会更新客户 CRM 状态、会员编号、企业信息、生日、标签，并写入客户互动时间线和审计。

企业微信写入规则：企微单发消息和企微支付链接发送均由后端 `wecomDomain` 统一处理。后端会先校验当前角色是否可触达该客户，再调用 provider 适配层。发送成功写入企微消息、客户互动时间线和审计；provider 失败仍保留失败消息、失败互动和审计，便于销售主管复盘触达失败原因。财务和前台不能通过企微发送客户消息。

TicNote 写入规则：关联客户、听记转跟进记录、听记沉淀知识库均由后端 domain 层执行权限校验和审计。已关联到其他门店客户的听记不能被店长跨店改绑；听记转跟进记录和沉淀知识库按 `relatedId` / 知识ID幂等处理，避免销售重复点击后在客户时间线或AI知识库中产生重复记录。

### Reports / KPI / AI Coach

- `GET /api/reports/boss`
  - 后端 `reportDomain` 统一集团报表口径。老板、管理员、系统管理员可看完整集团管理报表；财务可调用同一接口获取续费、支付、POS、短信转化等财务口径，但不返回高风险客户明细。
- `GET /api/reports/store/:storeId`
  - 店长只能查看本店报表；老板、管理员、系统管理员可查看任意门店。
- `GET /api/reports/sales/:salesId`
  - 销售只能查看本人报表；店长只能查看本店销售；财务和前台不能查看销售行为报表。
- `GET /api/reports/risk-customers`
  - 返回当前角色数据范围内的非低风险客户；财务和前台不可访问。
- `GET /api/reports/sales-ranking`
  - 仅老板、管理员、系统管理员、店长可看；店长只返回本店销售排行。
- `GET /api/reports/drilldown`
  - query: `metricKey, scope, storeId?, salesId?, customerId?, from?, to?`
  - 根据报表指标下钻到任务、客户、支付、门店或销售排行明细。前台不可访问；店长不能跨店下钻；销售不能下钻他人数据；财务下钻客户明细时不返回客户列表。
  - 返回 `summary` 和 `chains`。`chains` 会把异常指标串到门店、销售、客户、任务/支付、最近沟通证据、操作审计和下一步动作，支撑“集团 -> 门店 -> 销售 -> 客户 -> 任务 -> 证据 -> 审计”的责任链复盘。财务视角只返回支付责任链，不暴露客户姓名和客户作战页链接。
- `POST /api/exports/report-drilldown`
  - body 同 `GET /api/reports/drilldown` query。
  - 返回当前指标责任链带水印 CSV。导出前会先执行同一套报表下钻权限，再检查字段导出权限；店长只能导出本店责任链，销售和前台默认不可导出。
- `GET /api/sales-kpi/snapshots`
- `GET /api/sales-kpi/snapshots/:salesId`
- `GET /api/sales-kpi/summary`
- `GET /api/sales-kpi/training-tasks`
- `GET /api/ai-coach/reviews`
- `GET /api/ai-coach/reviews/:id`
  - 由后端 `aiCoachDomain` 按老板/管理员全集团、店长本店、销售本人范围返回；财务和前台不可查看销售质检明细。
- `GET /api/ai-coach/profiles`
- `GET /api/ai-coach/scenarios`
- `GET /api/ai-coach/customer-tags`
- `PUT /api/ai-coach/customer-tags/:id`
  - 客户标签按客户权限返回；更新时保留 `id/customerId`，校验标签分类、来源、置信度和可编辑性，销售不能直接改系统或AI识别的只读标签，所有更新写入审计。
- `GET /api/ai-coach/node-metrics`
- `POST /api/ai-coach/reviews/generate`
  - 根据当前角色可见任务生成销售质检报告；同一任务重复生成会幂等返回已有报告。报告包含“销售做了什么、怎么做、为什么这样做、AI建议、问题和训练建议”，并写入操作审计。
  - 质检报告必须返回 `reviewStatus`、`appealStatus`、`rubricVersion`、`modelVersion`、`evidenceTimeRange`、`confidence`，避免AI评分直接进入绩效问责。
- `POST /api/ai-coach/reviews/:id/review`
  - 店长只能复核本店销售质检；老板、管理员、系统管理员可复核全集团；财务、前台和普通销售不可复核。支持 `approve`、`void`、`needs_appeal_handling`，写入复核人、复核时间、复核说明和操作审计。
- `POST /api/ai-coach/reviews/:id/appeal`
  - 仅该质检记录所属销售可提交申诉，必须填写申诉原因。申诉后报告进入 `需申诉处理 / 申诉中`，复核前不建议用于绩效扣分。
- `POST /api/ai-coach/reviews/:id/appeal/resolve`
  - 店长、老板、管理员、系统管理员处理申诉；店长仍受本店范围限制。支持 `approve`、`reject`，处理结果、说明、处理时间和审计记录会持久化。
- `GET /api/ai-coach/summary`

## 持久化

默认测试和演示使用内存仓库。设置 `SERVER_DATA_FILE=/absolute/path/db.json` 后，后端会在非 GET 请求后把当前仓库写入 JSON 文件。该文件仓库是试点联调持久化边界，正式部署可替换为 SQL repository，保持 API 契约不变。

后端会通过 `server/db/databaseConfig.ts` 统一识别当前仓库类型：`memory`、`json`、`sqlite`、`postgres`。`APP_MODE=production` 下，服务启动会禁止误用内存或 JSON 仓库；SQLite 只能作为受控试点并显式设置 `ALLOW_TRIAL_DATABASE_IN_PRODUCTION=true`；PostgreSQL 配置 `DATABASE_URL=postgres://...` 后作为生产仓库启动。

非 GET 请求在处理前会创建内存事务快照，并延迟刷新响应；只有业务处理和仓库持久化都成功后才向客户端返回结果。若路由执行或 JSON/SQLite 持久化抛出未捕获异常，后端会回滚本次请求对内存仓库的修改并返回 `SERVER_ERROR`。可预期的业务失败，例如权限拒绝、状态机拒绝或短信风控拦截，不会触发回滚，相关拦截审计会正常保留。

也可以设置 `SERVER_SQLITE_FILE=/absolute/path/laoyou-vip.sqlite` 或 `DATABASE_URL=sqlite:/absolute/path/laoyou-vip.sqlite` 启用 SQLite 试点仓库。后端启动时会执行 `server/db/schema.sql`，把完整业务状态写入 `app_snapshots` 表，同时同步客户、任务、互动、会员、支付、短信记录、短信配置、短信模板、短信授权、服务节点、话术模板、AI知识库、客户标签、AI销售质检、接口同步配置/日志、外部请求日志、回调事件、字段映射版本、任务生成运行日志、调度锁、重试队列、字段权限、角色权限、系统设置和审计等核心业务表。

SQLite 读取时会先用 `app_snapshots` 恢复完整系统形状，再以核心业务表覆盖客户、任务、互动、会员、支付、短信记录、短信配置、短信模板、短信授权、服务节点、话术模板、AI知识库、客户标签、AI销售质检、接口同步配置/日志、外部请求日志、回调事件、字段映射版本、任务生成运行日志、调度锁、重试队列、审计、门店、员工、字段权限、角色权限和系统设置数据。因此核心业务表已经参与服务重启恢复，不只是旁路镜像；这用于试点部署、联调验收和数据库抽查。后续正式数据库可继续把更多写操作拆成表级 DAO 与事务服务，保持 API 契约不变。

SQLite 写入时也会保留外部直写新增和外部更新：普通业务 POST/PATCH/PUT 在持久化前会扫描上一版快照、当前内存事务和当前业务表，把内存仓库缺失的客户、任务、互动、POS、CRM、企微、TicNote、会员、支付、短信、服务节点、话术、知识库、短信模板、接口证据和审计新增行补入当前状态；如果某个同 ID 行在本次 API 中未被修改，但数据库业务表已被外部任务更新，也会以业务表为准。这样实施脚本或补偿任务直接写入表后，不会因为下一次 API 写请求被快照覆盖；同 ID 的当前 API 修改仍以内存事务结果为准。

运营资产维护接口已开始做表级写入：服务节点新增/修改会 upsert `follow_nodes`，话术模板新增/修改/停用会 upsert `script_templates`，AI知识库新增/修改/停用会 upsert `knowledge_items`。这些接口仍保留统一事务、权限校验、domain 校验、审计和快照同步兜底；后续正式数据库 DAO 可以沿用同一 API 契约替换当前 SQLite 实现。

主闭环写接口也已开始做表级写入：客户分配接口会 upsert 客户归属、转交记录、承接任务和分配时间线；跟进任务创建/更新/延期/督办/完成会 upsert 任务、互动、客户风险和短信/企微证据；支付创建/取消/退款/线下确认/provider 回调会 upsert 支付订单、会员权益、支付/续费时间线和回调事件；短信发送、支付短信、短信回调和黑名单维护会 upsert 短信记录、短信授权、互动和回调事件。当前仍保留快照同步兜底，后续可把这些 upsert 下沉为正式 DAO 事务。

审计和接口联调证据已先行启用表级读模型。SQLite 模式下，`GET /api/audits`、`GET /api/integrations/provider-requests`、`GET /api/integrations/callback-events`、`GET /api/integrations/mapping-versions` 会优先读取 SQLite 业务表；如果未启用 SQLite，则回退到内存仓库。这保证试点现场的补偿脚本、provider 回调或实施工具只要按表结构写入证据表，系统前端即可直接查询。

`GET /api/system/status` 在 SQLite 模式下会返回 `storageHealth`，包含 `integrity_check`、外键异常数量、核心业务表行数、schema版本和快照更新时间；同时返回业务读写仓库端口的当前实现，系统配置页会展示该结果，方便试点现场确认数据库状态和路由是否已脱离具体 SQLite 调用。

初始化本地 SQLite 仓库：

```bash
npm run db:init -- ./data/laoyou-vip.sqlite
SERVER_SQLITE_FILE=./data/laoyou-vip.sqlite npm run server:start
```

PostgreSQL 生产数据库迁移入口：

```bash
npm run env:production-check
npm run db:postgres:plan
DATABASE_URL=postgres://user:password@host:5432/laoyou_vip npm run db:postgres:migrate
APP_MODE=production VITE_APP_MODE=production DATABASE_URL=postgres://user:password@host:5432/laoyou_vip SESSION_SECRET=<32位以上密钥> BOOTSTRAP_ADMIN_PASSWORD=<首次临时密码> npm run db:postgres:rehearsal
DATABASE_URL=postgres://user:password@host:5432/laoyou_vip npm run db:postgres:backup
POSTGRES_BACKUP_FILE=./backups/laoyou-postgres-backup-xxxx.json npm run db:postgres:backup:verify
```

当前 PostgreSQL migration 计划复用 `server/db/schema.sql` 作为初始核心 schema，并记录 checksum；`npm run db:postgres:rehearsal` 会在真实 PostgreSQL 环境串起 migration、业务快照加载、备份导出、备份校验和生产 smoke；生产壳层已通过 PostgreSQL 快照仓库接入，第一批客户、任务、会员、支付、短信、审计和接口证据查询已开始直接读核心表，任务生成调度已使用 PostgreSQL 原子行锁防止多实例重复生成，后续优化重点是把复杂分页、报表聚合和更多纯表级 DAO 继续拆出。

生产环境变量样例见 `.env.production.example`。`npm run env:production-check` 会在启动前检查运行模式、PostgreSQL、启动门禁、`SESSION_SECRET`、支付/短信回调 token、首次初始化临时密码、6个核心 provider 开关和代理地址、任务生成调度，避免目标环境以缺失配置进入联调。

PostgreSQL 生产壳层已接入 `app_snapshots`：服务启动时异步读取完整业务状态，写请求通过后在同一个事务内写回 PostgreSQL 快照；请求中产生的表级 upsert 会通过写入上下文并入同一事务，随后清理可由快照重建的叶子镜像旧行，再同步门店、员工、服务节点、话术模板、AI知识库、客户、CRM会员、POS订单、券包、积分、储值、会员、任务、互动、TicNote、转交、支付、短信、企微、provider回调和审计等核心业务表，便于实施抽查、联调排障和后续 DAO 拆分。`server/db/postgres/postgresReadRepository.ts` 已支持第一批表级读取，核心客户列表、任务列表、会员、支付、短信、审计和接口证据查询会优先读 PostgreSQL 表；`server/db/postgres/postgresWriteRepository.ts` 已支持第一批表级写入，客户分配、跟进、会员、支付、短信/企微证据、审计和运营资产维护会通过参数化 upsert 写入核心表，并在失败时随请求事务统一回滚；`server/db/postgres/postgresSchedulerLock.ts` 已把后端任务生成调度接入 PostgreSQL 原子行锁，手动调度和 interval 调度在 PostgreSQL 模式下都会先获取数据库锁。`server/db/postgres/postgresBackup.ts` 已提供备份、checksum 校验和显式确认恢复入口，恢复会重建当前业务快照和核心镜像表。首次初始化需要执行 migration 后临时设置 `POSTGRES_BOOTSTRAP_SEED=true` 启动一次，用当前基础门店、员工、权限、mock seed 初始化首个快照；初始化完成后应移除该变量。当前系统状态会把 PostgreSQL 表级读写仓库标为 `contract_only`，提醒大型客户大数据量上线前还应继续拆分复杂分页、报表聚合和更多纯表级 DAO；真实接口接入不需要改前端 service 契约。

生产部署后应执行：

```bash
PRODUCTION_SMOKE_BASE_URL=https://your-domain.example.com \
PRODUCTION_SMOKE_USER_ID=<正式账号> \
PRODUCTION_SMOKE_PASSWORD=<正式密码> \
npm run smoke:production
```

该 smoke 脚本会验证 `/api/health`、生产账号密码登录、`/api/system/status`、PostgreSQL 生产门禁、字段权限矩阵、角色权限矩阵、核心流程后端状态机、`/api/integrations/provider-contracts` 契约矩阵，以及 POS、CRM、企业微信、TicNote、短信、支付 6 个核心 provider 在真实模式下返回 `ready` 或 `NOT_CONFIGURED`，并检查连接测试请求是否写入 `provider_request_logs`，防止试点环境仍以 mock 成功或仅靠环境开关伪装真实联调。

生产 smoke 通过后，目标环境还应执行核心 API 负载冒烟：

```bash
PRODUCTION_LOAD_BASE_URL=https://your-domain.example.com \
PRODUCTION_LOAD_USER_ID=<正式账号> \
PRODUCTION_LOAD_PASSWORD=<正式密码> \
LOAD_CONCURRENCY=8 \
LOAD_ROUNDS=5 \
LOAD_REPORT_FILE=./reports/production-load-check.json \
npm run load:production
```

该脚本会并发访问 `/api/system/status`、`/api/workbench/context`、`/api/customers`、`/api/follow-tasks`、`/api/memberships`、`/api/payments`、`/api/sms/records`、`/api/reports/boss`、`/api/ai/assistant/overview` 和 `/api/integrations/provider-requests`，输出各组接口的成功数、错误样例、avg、p95、p99 和 max。目标规模数据下通过后，可在部署环境设置 `LOAD_TEST_PASSED_AT=<ISO时间>`，系统配置页会把“性能压测”从待外部验证改为已标记通过。

真实 provider 代理接入前应先执行契约自检：

```bash
PROVIDER_CONTRACT_STRICT=true \
POS_PROVIDER_PROXY_URL=https://pos-proxy.example.com \
CRM_PROVIDER_PROXY_URL=https://crm-proxy.example.com \
WECOM_PROVIDER_PROXY_URL=https://wecom-proxy.example.com \
TICNOTE_PROVIDER_PROXY_URL=https://ticnote-proxy.example.com \
SMS_PROVIDER_PROXY_URL=https://sms-proxy.example.com \
PAYMENT_PROVIDER_PROXY_URL=https://payment-proxy.example.com \
npm run provider:contract-check
```

该脚本基于同一份 `ProviderContract`，检查 6 个核心代理的 `GET /health?provider=...`、`POST /sync`、`POST /wecom/send`、`POST /sms/send`、`POST /payment/orders` 和 `POST /payment/status`。所有会触达客户或创建支付的检查都带 `dryRun: true`、`contractCheck: true` 和 `idempotencyKey`，代理必须返回结构化结果但不能真实发送或收款。

真实运行时后端 HTTP proxy adapter 也会提交同一组契约字段，只是 `dryRun: false`、`contractCheck: false`。短信/企微会随请求带上真实接收人上下文，支付和对话分析会按业务对象生成幂等键；Provider Proxy 不能只支持契约自检字段，必须在正式流量中继续执行去重、审计和错误结构化返回。
