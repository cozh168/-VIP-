# 开发与阶段一自测环境

## 端口约定

| 用途 | 命令 | 地址 |
| --- | --- | --- |
| 前端开发 | `npm run dev` | http://localhost:5173 |
| 后端 API | `npm run server:dev` | http://localhost:8787 |
| Playwright E2E | `npm run test:e2e` | API 基址 http://127.0.0.1:8790（见 `playwright.config.ts`） |

## 阶段一：生产单轨 + SQLite（推荐自测）

```bash
npm install
cp .env.pilot.example .env
# 编辑 .env：SESSION_SECRET（≥32 位）、可选 BAILIAN_API_KEY

npm run db:init -- ./data/laoyou-vip.sqlite
npm run server:dev
```

另开终端构建并访问后端托管的前端（与交付形态一致）：

```bash
npm run build
# 确保 .env 中 SERVE_STATIC_FRONTEND=true
# 浏览器打开 http://localhost:8787
```

或开发时前后端分离：

```bash
VITE_APP_MODE=production VITE_API_BASE_URL=http://localhost:8787 npm run dev
```

## 登录

- `VITE_APP_MODE=production` 时必须选择员工并输入密码。
- 演示模式（`VITE_APP_MODE=demo`）仅用于售前演示，不用于交付验收。

## 验收命令（阶段一完成时）

```bash
npm run phase1:complete
```

会生成 `reports/phase1-handoff-latest.json` 与 `reports/phase1-signoff-latest.md`。交付说明见 [phase1-delivery.md](./phase1-delivery.md)。

分步等价于：

```bash
npm run phase1:verify
npm run phase1:handoff
npm run phase1:signoff
npm run server:start
```

## 接外部接口（阶段二）

见 `docs/provider-integration-checklist.md`、`docs/production-deployment.md`。
