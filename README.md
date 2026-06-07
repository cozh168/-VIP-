# 老友批萨集团 VIP销售服务管理系统

面向大型餐饮集团的会员客户运营与销售管理系统。当前版本覆盖客户入池、专属销售、跟进证据、会员支付、TicNote 听记、通义听悟/对话分析、AI 销售教练、权限审计和交付验收工具链。

当前代码已具备进入真实接口联调和试点验收的工程基础。正式交付前仍需要在目标环境接入真实 provider、导入首批真实业务样本，并通过 `go-live:target-check`、production smoke 和 load check。

## 运行

```bash
npm install
npm run dev
```

前端默认运行在 Vite 端口，演示模式使用本地 mock adapter。

阶段一（生产单轨试点交付，接外部接口前）见 [docs/phase1-delivery.md](docs/phase1-delivery.md)；开发环境见 [docs/dev-setup.md](docs/dev-setup.md)，环境样例见 `.env.pilot.example`。一键验收：`npm run phase1:complete`。

## 后端联调

```bash
cp .env.example .env
npm run db:init -- ./data/laoyou-vip.sqlite
npm run server:dev
```

前端联调后端时设置：

```bash
VITE_API_BASE_URL=http://localhost:8787
```

试点部署时可以先构建正式前端，再由同一个后端进程托管 `dist`：

```bash
npm run build
SERVER_SQLITE_FILE=./data/laoyou-vip.sqlite npm run server:start
```

`npm run build` 默认构建正式前端包。需要演示包时使用：

```bash
npm run build:demo
```

后端会继续返回 `/api/*` JSON 接口；非 `/api` 路由会返回前端 `dist/index.html`，支持浏览器直接访问 `/workbench`、`/customers/:id` 等页面。可用 `STATIC_FRONTEND_DIR` 指定静态目录，用 `SERVE_STATIC_FRONTEND=false` 关闭前端托管。

生产 PostgreSQL 部署完成后执行 smoke 验收：

```bash
PRODUCTION_SMOKE_BASE_URL=https://your-domain.example.com \
PRODUCTION_SMOKE_USER_ID=u-boss \
PRODUCTION_SMOKE_PASSWORD=replace-with-real-password \
npm run smoke:production
```

该命令会检查生产登录、系统状态、PostgreSQL门禁、权限矩阵和 provider 边界。真实 POS、CRM、企微、TicNote、短信、支付未接入时，应返回 `NOT_CONFIGURED` 警告，而不是 mock 成功；只设置 `REAL_*_PROVIDER_ENABLED=true` 但未注册真实 adapter 也不能冒充成功。

PostgreSQL 生产环境应在试点前做备份、校验和恢复演练：

```bash
DATABASE_URL=postgres://user:password@host:5432/laoyou_vip npm run db:postgres:backup
POSTGRES_BACKUP_FILE=./backups/laoyou-postgres-backup-xxxx.json npm run db:postgres:backup:verify
POSTGRES_RESTORE_CONFIRM=I_UNDERSTAND_OVERWRITE \
POSTGRES_BACKUP_FILE=./backups/laoyou-postgres-backup-xxxx.json \
DATABASE_URL=postgres://user:password@host:5432/laoyou_vip \
npm run db:postgres:restore
```

恢复命令会覆盖当前业务快照和核心镜像表，只能在确认目标库正确后执行。

后端接口统一返回：

```ts
{
  success: boolean;
  data: T;
  message?: string;
  errorCode?: string;
  traceId: string;
}
```

## 环境模式

- `VITE_APP_MODE=demo`：前端允许使用 mock adapter。
- `VITE_APP_MODE=production`：前端强制走后端 API；即使未配置 `VITE_API_BASE_URL`，也会请求同源 `/api`，不会静默回退本地 mock。
- `APP_MODE=demo`：后端允许演示 provider 和 demo 写入。
- `APP_MODE=production`：后端禁止演示支付回调，业务状态必须通过正式接口、支付回调或财务确认流转。
- `EXTERNAL_PROVIDER_MODE=mock`：POS、CRM、企微、TicNote、短信、支付使用 mock provider。
- `EXTERNAL_PROVIDER_MODE=real`：POS、CRM、企微、TicNote、短信、支付必须注册真实 provider adapter；运行时开关只是启用条件，不是接口实现。
- `PAYMENT_CALLBACK_TOKEN`：生产模式下支付服务商回调必须携带的校验令牌。

不要在前端或 `.env` 中保存企业微信 Secret、短信 Secret、支付密钥。真实密钥应由后端密钥系统或部署平台注入。

## GitHub 提交

提交仓库前请阅读 [docs/github-submission-checklist.md](docs/github-submission-checklist.md)。不要提交 `.env`、本地数据库、构建产物、发布包、验收报告、截图或任何真实密钥。

建议仓库：

- Repository name: `laoyou-vip-sales-service`
- Description: `VIP客户运营作战系统，覆盖客户入池、专属销售、跟进证据、会员支付、沟通分析和AI销售教练。`
- Visibility: 建议先使用 Private

## 验收命令

```bash
npm run typecheck:server
npm run server:test
npm run scan:formal
npm run test
npm run build
npm run test:e2e
npm run smoke:production
```

## 当前后端覆盖

- 登录、会话、角色权限、字段权限。
- 客户主档案、CRM会员、POS订单、VIP分配、销售转交。
- 跟进任务、写跟进、客户互动时间线、服务节点。
- 会员权益、支付订单、线下支付财务确认、短信触达。
- 企业微信、TicNote、沟通证据、话术模板、AI知识库。
- AI助手、AI销售教练、销售KPI、老板/店长/销售/财务报表。
- 操作审计、SQLite 试点持久化和 PostgreSQL 生产壳层。

## 关键文档

- 阶段一交付：[docs/phase1-delivery.md](docs/phase1-delivery.md)
- API契约：[docs/api-contract.md](docs/api-contract.md)
- 第三方接口联调：[docs/provider-integration-checklist.md](docs/provider-integration-checklist.md)
- 生产部署说明：[docs/production-deployment.md](docs/production-deployment.md)
- 后端蓝图：[docs/backend-development-blueprint.md](docs/backend-development-blueprint.md)
- 数据库结构：[docs/database-schema-draft.md](docs/database-schema-draft.md)
