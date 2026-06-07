# GitHub 提交清单

本项目提交 GitHub 时只提交源码、文档、测试、脚本、模板和安全的环境变量样例。不要提交本地密钥、数据库、构建产物、发布包、验收报告或截图。

## 建议仓库信息

- Repository name: `laoyou-vip-sales-service`
- Description: `VIP客户运营作战系统，覆盖客户入池、专属销售、跟进证据、会员支付、沟通分析和AI销售教练。`
- Visibility: 建议先选 `Private`。如果必须公开，先确认 `src/mock/data.ts` 中的演示客户、手机号、门店、业务样本均可公开。
- Add README: 关闭。本地已有 `README.md`。
- Add .gitignore: 选择 `No .gitignore`。本地已有定制 `.gitignore`。
- Add license: 先选 `No license`，除非已经确定开源授权。

## 不应提交

- `.env`、`.env.local`、`.env.production`、`.env.preprod` 和所有非 example 的环境变量文件。
- `node_modules/`。
- `dist/`。
- `release/`。
- `reports/`。
- `data/`、`backups/`、`*.sqlite`、`*.db`。
- `screenshots/`、`headless-login.png`、`test-results/`、`playwright-report/`。
- `tsconfig*.tsbuildinfo`、`vite.config.js`、`vite.config.d.ts`。

## 提交前本地检查

```bash
npm ci
npm run typecheck:server
npm run scan:formal
npm run server:test
npm run test
npm run build
npm run test:e2e
```

`npm run build` 默认构建正式前端包；如需本地演示包，使用 `npm run build:demo`。

## 推送命令

创建 GitHub 空仓库后，不要勾选远端 README、.gitignore 或 license。然后在本地执行：

```bash
git remote add origin https://github.com/cozh168/laoyou-vip-sales-service.git
git branch -M main
git push -u origin main
```

如果仓库名不同，替换上面的 URL。

## 交付状态口径

当前版本是可进入真实接口联调和试点验收的工程版本。正式交付前仍需在目标环境完成：

- PostgreSQL migration、备份、恢复演练。
- 6 个核心 provider proxy 严格契约检查。
- 首批真实 CRM/POS/TicNote/短信/支付样本导入。
- `go-live:target-check`、production smoke、load check。
