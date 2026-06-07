# 数据库结构草案

SQL草案见：

`server/db/schema.sql`

生产数据库化入口：

- `server/db/databaseConfig.ts` 统一解析当前仓库类型和生产启动安全策略。
- `npm run db:postgres:plan` 输出 PostgreSQL migration 计划、schema 文件和 checksum。
- `npm run db:postgres:migrate` 预留 PostgreSQL migration 执行入口；需要部署环境提供 `pg` 依赖和 `DATABASE_URL=postgres://...`。
- `server/db/postgres/postgresSqlBuilders.ts` 已覆盖门店、员工、服务节点、话术、知识库、客户、CRM/POS、券包、积分、储值、会员、任务、互动、TicNote、支付、短信、企微、provider回调和审计等核心业务写批次的参数化 upsert 语句构造。
- `server/db/postgres/postgresExecutor.ts` 已覆盖 PostgreSQL client 连接校验和事务执行骨架。
- `server/db/postgres/postgresSnapshotRepository.ts` 已启用 PostgreSQL 生产壳层：启动读取 `app_snapshots`，写请求在同一个事务内写回快照，先清理互动、支付、短信、TicNote、CRM/POS、券包、积分、储值、会员、审计等叶子镜像旧行，再同步核心业务表镜像，并输出健康检查。
- `server/db/postgres/postgresBackup.ts` 已提供 PostgreSQL 快照备份、checksum 校验和显式确认恢复入口；恢复后会重建核心业务镜像表，支撑上线前灾备演练。
- 当前 PostgreSQL 可作为生产试点数据库承载完整业务状态和核心表抽查；后续再把高频查询、报表聚合、并发锁和关键写操作拆成纯表级 DAO。

## 核心表

| 表 | 用途 |
| --- | --- |
| tenants | SaaS租户，后续支持软件公司多客户售卖 |
| system_settings | 系统运行模式、数据保留和正式写入策略 |
| field_permissions | 不同角色的字段可见、脱敏、导出和触达权限 |
| permission_policies | 不同角色的菜单、动作权限和数据范围 |
| stores | 门店 |
| users | 员工、角色、状态 |
| customers | 客户主档案 |
| crm_members | CRM会员资料和客户主档合并关系 |
| pos_orders | POS消费订单和菜品明细 |
| coupons | 客户券包权益和到期状态 |
| point_records | 客户积分增加、扣减流水 |
| stored_value_records | 客户储值充值、消费、退款流水 |
| script_templates | 企微、短信、电话等标准话术模板 |
| knowledge_items | AI知识库内容 |
| follow_nodes | 服务节点规则 |
| follow_tasks | 跟进任务 |
| interactions | 客户互动时间线 |
| wecom_contacts | 企业微信客户绑定关系 |
| wecom_messages | 企业微信发送、已读、回复和失败证据 |
| ticnote_records | TicNote通话转写、摘要、意向和下次动作 |
| conversation_analysis_results | 通义听悟/对话分析结果、风险点、质检分和应用闭环 |
| customer_transfers | 专属销售转交记录 |
| memberships | 会员权益 |
| payment_orders | 支付订单 |
| sms_send_records | 短信发送记录 |
| sms_config | 短信接口配置，仅保存脱敏凭证 |
| sms_templates | 短信模板和审核状态 |
| sms_consents | 客户短信授权、退订、黑名单 |
| sync_configs | POS/CRM/企微/TicNote/短信/支付核心接口配置，评价为预留接口 |
| sync_logs | 数据同步和接口回调日志 |
| provider_request_logs | 外部接口请求、连接测试、手动同步和服务商调用摘要 |
| provider_callback_events | 支付、短信等服务商回调事件和脱敏原始报文 |
| data_mapping_versions | POS/CRM/企微/TicNote/短信/支付字段映射版本 |
| task_generation_runs | 服务节点、会员到期等批量任务生成运行日志 |
| scheduler_locks | 后端调度锁，用于防止任务生成并发执行 |
| task_generation_retry_jobs | 任务生成失败后的重试/补偿队列 |
| customer_tags | 会员画像标签 |
| training_scenarios | AI销售训练场景 |
| sales_capability_profiles | 销售能力画像 |
| sales_action_reviews | AI销售质检报告 |
| operation_audits | 操作审计 |

## 关键设计

- `tenant_id` 后续贯穿所有业务表，避免多租户改造返工。
- 客户画像、偏好、权益明细先使用 JSON 字段保存，试点稳定后再拆子表。
- 跟进任务使用 `idempotency_key` 防止后端定时任务重复生成。
- `task_generation_runs` 记录每次任务生成的候选数、新增数、重复跳过数、缺失节点数和执行范围，用于排查会员到期、生日、TicNote后续跟进等任务是否漏发或重复。
- `scheduler_locks` 当前使用单键锁 `task_generation`，记录 owner、锁定时间、过期时间、释放时间和错误；SQLite/开发模式使用仓库内锁，PostgreSQL 生产模式使用原子 upsert 行锁，避免多实例部署时重复生成服务节点、会员到期和支付提醒任务。
- `task_generation_retry_jobs` 记录调度失败后的 pending/running/succeeded/failed 状态、尝试次数、下次运行时间和最近错误，便于后端恢复任务生成。
- 所有关键写操作进入 `operation_audits`。
- POS订单、券包、积分、储值流水、CRM会员、企微消息、TicNote听记、话术模板、知识库、转交记录、短信模板、短信授权、客户标签、AI质检、接口同步配置、同步日志、外部请求日志、回调事件、字段映射版本、字段权限、角色权限、系统设置和日志已经进入业务表，便于试点联调抽查。
- `provider_request_logs` 记录系统向 POS/CRM/企微/TicNote/短信/支付等 provider 发起的连接测试、同步、发送、支付状态查询等摘要，便于定位接口超时、失败和字段问题。
- `provider_callback_events` 记录支付、短信等回调事件，保存脱敏报文、验签状态、关联订单/短信记录和处理结果，避免联调时只能依赖服务商后台。
- `data_mapping_versions` 记录每次字段映射修改的版本号、规则、创建人和是否当前版本，支持实施人员回溯“某天同步为什么字段变了”。
- `knowledge_items` 已补充知识治理字段：版本、修订号、审核人、审核时间、审核说明、发布/停用信息、引用次数和最近引用来源。AI建议、AI质检、销售训练引用知识时应记录引用证据，避免知识库变更后无法解释 AI 输出。
- `provider_contracts` 不单独建表，当前由 `server/providers/externalProviders.ts` 的正式契约矩阵派生，通过 `GET /api/integrations/provider-contracts` 返回；接口契约变更应随代码、测试和联调清单一起评审。
- 审计、接口证据、核心客户运营证据和运营资产已开始通过 `server/db/businessReadRepository.ts` 表级读取：`operation_audits`、`provider_request_logs`、`provider_callback_events`、`data_mapping_versions`、`customers`、`crm_members`、`pos_orders`、`coupons`、`point_records`、`stored_value_records`、`follow_tasks`、`interactions`、`wecom_messages`、`ticnote_records`、`conversation_analysis_results`、`customer_transfers`、`memberships`、`payment_orders`、`sms_send_records`、`sms_consents`、`follow_nodes`、`script_templates`、`knowledge_items`、`sms_templates` 不只参与服务重启恢复，也会在 SQLite 模式下直接支撑相关查询 API。
- SQLite 持久化重建业务表前会保留业务表中尚未进入内存仓库的新增行，也会保留本次 API 未修改但业务表已被外部任务更新的同 ID 行，覆盖客户、POS/CRM、任务、互动、企微、TicNote、会员、支付、短信、服务节点、话术、知识库、接口证据和审计等试点核心表，避免实施脚本或补偿任务直写数据被后续 API 写请求清掉。
- 服务节点、话术模板、AI知识库维护接口已开始通过 `server/db/businessWriteRepository.ts` 写入 `follow_nodes`、`script_templates`、`knowledge_items` 业务表；快照同步仍保留为开发兜底。后续正式数据库迁移时，这三类配置可优先在业务写仓库端口下替换为独立 DAO、版本表和发布审批。
- 客户分配、跟进任务、互动时间线、会员权益、支付订单、短信记录、短信授权、企微消息和 provider 回调事件等主闭环写接口已开始通过业务写仓库端口 upsert 对应业务表；SQLite 文件首次启用时会初始化种子门店、员工和配置数据，避免主闭环外键依赖只停留在内存。
- SQLite 模式下读接口新增的敏感字段查看审计只追加 `operation_audits`，不执行完整快照重写，避免覆盖实施工具或补偿任务直接写入的业务表数据。
- 当前 SQLite repository 仍保留完整快照作为开发兜底，但核心运营对象已经由业务表覆盖快照，避免试点时只依赖前端 mock 状态。
- 系统状态接口已返回 SQLite 健康报告，包括 `pragma integrity_check`、`pragma foreign_key_check` 结果、核心业务表行数、schema版本和快照更新时间，用于试点交付验收。
- PostgreSQL 快照同步已经增加同事务镜像清理：不会删除门店、员工、客户、任务等父级/主线表，避免误伤外键；会清理互动、支付、短信、TicNote、CRM/POS、权益流水、会员、provider回调和审计等可由快照重建的叶子表旧行，防止业务表残留过期记录。
- PostgreSQL 已新增第一批表级读取仓库：`customers`、`follow_tasks`、`memberships`、`payment_orders`、`sms_send_records`、`operation_audits` 和 provider 证据表已经可直接支撑核心查询 API；任务生成调度已接原子行锁；报表聚合、复杂分页和更多纯表级DAO仍需继续拆分。
- PostgreSQL 已新增第一批表级写入仓库：`customers`、`follow_tasks`、`interactions`、`customer_transfers`、`memberships`、`payment_orders`、`sms_send_records`、`sms_consents`、`wecom_messages`、`provider_callback_events`、`operation_audits`、`follow_nodes`、`script_templates`、`knowledge_items` 可通过业务写仓库参数化 upsert；写请求会通过请求级写入上下文把这些表级写入并入 `persistPostgresSnapshot` 的同一个数据库事务，失败时统一回滚。
- PostgreSQL 备份/恢复演练已接入 `db:postgres:backup`、`db:postgres:backup:verify` 和 `db:postgres:restore`，恢复必须通过 `POSTGRES_RESTORE_CONFIRM=I_UNDERSTAND_OVERWRITE` 显式确认。

## 下一步

1. 在真实 PostgreSQL 环境执行 migration、备份、校验、恢复和生产 smoke 演练。
2. 继续将 PostgreSQL 快照仓库拆成纯表级读写 DAO，优先补报表聚合、复杂分页和更多高频写入路径。
3. 大数据量上线前补充索引压测、慢查询分析和报表缓存策略。
4. 接入真实 POS、CRM、企业微信、TicNote、短信和支付 provider 前，补充各 provider 的 contract test、幂等键和失败补偿演练。
