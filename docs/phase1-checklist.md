# 阶段一完成清单（接外部接口前）

## 验收结论怎么写

| 结论 | 含义 |
| --- | --- |
| **阶段一通过** | `npm run phase1:complete` 全绿，且 `reports/phase1-signoff-latest.md` 浏览器项已勾选 |
| **可以开始阶段二** | 在上述基础上接 POS/CRM/企微/TicNote/短信/支付 Proxy |
| **尚未通过** | 上述任一项未做 |

阶段一 **不等于** 全系统商用完成，也 **不等于** 六个外部接口已接好。

**交付主文档：** [phase1-delivery.md](./phase1-delivery.md)

---

## 工程项（代码已完成）

- [x] `.env.pilot.example` + `docs/dev-setup.md` + `docs/phase1-delivery.md`
- [x] `npm run phase1:verify`（类型检查、服务端测试、单测、构建）
- [x] `npm run phase1:handoff` + `npm run phase1:signoff`（`phase1:complete`）
- [x] 正式模式必须密码；登录页按员工账号登录
- [x] VIP 客户池服务端分页 + 筛选
- [x] 任务总账 / 工作台：后端模式限量加载（`LOOKUP_PAGE_SIZE=200`）
- [x] `lookupService`：各页下拉/关联场景不再 `getCustomers()` 全量
- [x] 任务生成仅在后端 API 可用时展示
- [x] POS / CRM **CSV 导入校验** + 错误行下载
- [x] 试点四家门店种子（泰华 / 济南 / 环宇 / 银座）
- [x] `fixtures/phase1/*.csv` 浏览器导入样例
- [x] `release/` 已忽略提交

## 自动化验收（一条命令）

```bash
npm run phase1:complete
```

生成：

- `reports/phase1-handoff-latest.json` — API 冒烟（含门店、生产就绪、持久化）
- `reports/phase1-signoff-latest.md` — 浏览器目视 + 签字表

## 手工验收（浏览器，约 15 分钟）

启动服务后打开 http://localhost:8787，按签字单勾选：

```bash
npm run server:start
```

- [ ] 密码登录（u-boss + `BOOTSTRAP_ADMIN_PASSWORD`）
- [ ] 系统配置 → 生产就绪为试点可交付
- [ ] 门店管理显示 4 家正确店名
- [ ] VIP 客户池翻页、筛选
- [ ] 任务总账写跟进、时间线有记录
- [ ] 工作台与 AI「今日任务」数量一致
- [ ] POS / CRM 上传 `fixtures/phase1/*.csv`

## 刻意不在阶段一的范围

- 六个外部 Provider 真实接入（阶段二）
- `server/app.ts` 拆文件（体量大，阶段二重构）
- 去掉全部 demo 源码分支（演示机仍可用 `VITE_APP_MODE=demo`）
- PostgreSQL 生产部署与 `go-live:target-check`（正式商用前）

## 阶段二入口

`docs/provider-integration-checklist.md`
