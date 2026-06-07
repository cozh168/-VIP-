# 阶段一试点交付说明（老友批萨 VIP 销售服务管理系统）

本文档用于 **接外部接口之前** 向客户交付可运行的试点系统，供业务培训、流程验证与内部验收。

---

## 1. 交付范围

| 包含 | 不包含 |
| --- | --- |
| 生产单轨前端 + Node 后端（同源 8787） | 真实 POS / CRM / 企微 / TicNote / 短信 / 支付 |
| SQLite 试点库 + 种子数据（4 店、约 50 客户、任务样例） | PostgreSQL 生产部署 |
| 密码登录、权限、审计、任务/跟进/会员主流程 | 真实收款、真实发短信 |
| POS / CRM **CSV 导入校验**（含失败行下载） | `go-live:target-check` 客户环境验收 |

**结论用语：**

- **阶段一通过**：`npm run phase1:complete` 自动化全绿 + 浏览器目视清单勾选完成。
- **可以开始阶段二**：在上述基础上按 `docs/provider-integration-checklist.md` 接 Proxy。

---

## 2. 一键验收（开发侧）

```bash
cd /path/to/VIP客户管理
npm install
npm run phase1:complete
```

等价于：

1. `phase1:handoff` — 合并 `.env`、重建 SQLite、跑代码门禁、API 冒烟  
2. `phase1:signoff` — 生成 `reports/phase1-signoff-latest.md` 签字单  

通过标志：`reports/phase1-handoff-latest.json` 中 `"passed": true`。

---

## 3. 日常启动（交付给客户或内网服务器）

```bash
# 首次或需要重置试点数据时
npm run db:init -- ./data/laoyou-vip.sqlite

# 构建并启动（与交付形态一致）
npm run build
npm run server:start
```

浏览器访问：**http://localhost:8787**（端口见 `.env` 的 `PORT`）。

### 环境文件

- 模板：`.env.pilot.example`
- 运行配置：`.env`（勿提交仓库；`ensure-phase1-env` 会备份为 `.env.backup-before-phase1`）
- 必改项：`SESSION_SECRET`（≥32 字符）、`BOOTSTRAP_ADMIN_PASSWORD`（首次老板登录）

### 常见现象

| 现象 | 处理 |
| --- | --- |
| 门店仍显示旧名称（西湖/滨江） | `npm run db:init -- ./data/laoyou-vip.sqlite` 后重启 `server:start`，浏览器强刷 |
| 登录失败 | 确认 `APP_MODE=production`，使用员工 ID + 密码，不要用仅角色登录 |
| 外部同步显示未配置 | 阶段一正常；`EXTERNAL_PROVIDER_MODE=mock` |

---

## 4. 试点数据

### 门店（4 家）

| ID | 名称 | 城市 |
| --- | --- | --- |
| store-001 | 泰华店 | 潍坊 |
| store-002 | 济南店 | 济南 |
| store-003 | 环宇店 | 济南 |
| store-004 | 银座店 | 济南 |

### 推荐验收账号

首次密码统一为 `.env` 中的 **`BOOTSTRAP_ADMIN_PASSWORD`**（默认由 `ensure-phase1-env` 写入，交付前请改为客户专属密码）。

| 账号 | 姓名 | 用途 |
| --- | --- | --- |
| u-boss | 林总 | 全部门店、系统配置、任务生成 |
| u-manager-1 | 陈店长 | 泰华店店长视角 |
| u-sales-1 | 小周 | 泰华店销售、写跟进 |
| u-sales-7 | 小何 | 银座店销售 |

完整账号表见 `reports/phase1-signoff-latest.md`。

### CSV 样例（浏览器导入用）

- POS：`fixtures/phase1/pos-import-sample.csv`（2 成功 + 1 失败行）
- CRM：`fixtures/phase1/crm-import-sample.csv`（2 成功 + 1 失败行）

---

## 5. 浏览器验收路径（约 15 分钟）

1. **登录** → 林总 + 密码  
2. **系统配置** → 生产就绪为「试点可交付」；阻塞项仅与未接外部接口 / SQLite 试点相关属预期  
3. **门店管理** → 4 家店名称正确  
4. **VIP 客户池** → 分页、筛选  
5. **任务总账** → 写跟进并完成 → **客户详情** 时间线有记录  
6. **销售工作台** 与 **AI 助手**「今日任务」数量一致（均为未完成口径）  
7. **数据集成** → POS / CRM 上传上述样例 CSV  

勾选表：`reports/phase1-signoff-latest.md`。

---

## 6. 交付物清单

| 文件 | 说明 |
| --- | --- |
| 本仓库源码 | 含 `server/`、`src/`、`docs/` |
| `dist/` | `npm run build` 产物（或由客户方构建） |
| `data/laoyou-vip.sqlite` | 可选附带；也可现场 `db:init` 生成 |
| `.env.pilot.example` | 环境模板（无密钥） |
| `reports/phase1-handoff-latest.json` | 自动化冒烟证据 |
| `reports/phase1-signoff-latest.md` | 业务签字单 |
| `docs/phase1-checklist.md` | 工程项勾选 |
| `docs/provider-integration-checklist.md` | 阶段二入口 |

---

## 7. 安全与运维提示

1. 首次老板登录后：**删除** `.env` 中的 `BOOTSTRAP_ADMIN_PASSWORD`，并为各账号设置独立密码。  
2. 不要将 `.env`、SQLite 库提交到 Git。  
3. 试点库仅用于培训/验收；正式商用前切换 PostgreSQL（见 `.env.production.example`、`docs/production-deployment.md`）。  
4. 大模型可选：配置 `BAILIAN_API_KEY`；未配置时 AI 使用规则引擎，不影响主流程。

---

## 8. 阶段二预告

六个外部 Provider 真实接入、客户服务器 PostgreSQL、`go-live:target-check` 见：

- `docs/provider-integration-checklist.md`
- `docs/go-live-gap-register.md`

阶段一签字完成后，再启动阶段二排期。
