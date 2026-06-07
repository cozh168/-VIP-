import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';

const root = process.cwd();
const handoffPath = path.resolve(root, 'reports/phase1-handoff-latest.json');
const signoffPath = path.resolve(root, 'reports/phase1-signoff-latest.md');

interface HandoffReport {
  generatedAt: string;
  baseUrl: string;
  passed: boolean;
  checks: Array<{ name: string; ok: boolean; detail: string }>;
}

function main() {
  if (!existsSync(handoffPath)) {
    console.error('未找到 reports/phase1-handoff-latest.json，请先运行: npm run phase1:handoff');
    process.exit(1);
  }

  const report = JSON.parse(readFileSync(handoffPath, 'utf8')) as HandoffReport;
  const passed = report.checks.filter((item) => item.ok);
  const failed = report.checks.filter((item) => !item.ok);

  const lines = [
    '# 阶段一验收签字单',
    '',
    `生成时间：${report.generatedAt}`,
    `API 基址：${report.baseUrl}`,
    `自动化结论：**${report.passed ? '通过' : '未通过'}**（${passed.length}/${report.checks.length} 项）`,
    '',
    '## 自动化检查项',
    '',
    '| 结果 | 检查项 | 详情 |',
    '| --- | --- | --- |',
    ...report.checks.map((item) => `| ${item.ok ? '通过' : '失败'} | ${item.name} | ${item.detail} |`),
    '',
    '## 浏览器目视确认（约 15 分钟）',
    '',
    '启动：`npm run server:start`，打开 http://localhost:8787',
    '',
    '| # | 步骤 | 预期 | 确认 |',
    '| --- | --- | --- | --- |',
    '| 1 | 登录页选择 **林总 (u-boss)**，输入 `.env` 中 `BOOTSTRAP_ADMIN_PASSWORD` | 进入首页，右上角显示林总 | [ ] |',
    '| 2 | **系统配置** → 生产就绪 | 总体为「试点可交付」或「可上线」；外部接口为 mock/未配置属正常 | [ ] |',
    '| 3 | **门店管理** | 显示泰华店、济南店、环宇店、银座店共 4 家 | [ ] |',
    '| 4 | **VIP 客户池** → 翻页、按等级筛选 | 列表变化，底部分页正常 | [ ] |',
    '| 5 | **任务总账** → 打开一条待跟进任务 → 写跟进并完成 | 客户详情时间线出现新记录 | [ ] |',
    '| 6 | **销售工作台** | 「今日待闭环任务」明确为今日未完成 + 历史逾期，同下方任务分拣口径分开展示 | [ ] |',
    '| 7 | **数据集成 → POS 导入** 上传 `fixtures/phase1/pos-import-sample.csv` | 成功 2 行、失败 1 行，可下载失败行 | [ ] |',
    '| 8 | **数据集成 → CRM 导入** 上传 `fixtures/phase1/crm-import-sample.csv` | 成功 2 行、失败 1 行 | [ ] |',
    '',
    '## 试点账号（密码均为首次 `BOOTSTRAP_ADMIN_PASSWORD`，登录后建议修改）',
    '',
    '| 账号 ID | 姓名 | 角色 | 门店 |',
    '| --- | --- | --- | --- |',
    '| u-boss | 林总 | 老板/管理员 | 全部门店 |',
    '| u-manager-1 | 陈店长 | 店长 | 泰华店 |',
    '| u-manager-2 | 黄店长 | 店长 | 济南店 |',
    '| u-manager-3 | 赵店长 | 店长 | 环宇店 |',
    '| u-manager-4 | 孙店长 | 店长 | 银座店 |',
    '| u-sales-1 … u-sales-8 | 小周等 | 销售 | 各店 2 人 |',
    '',
    '## 签字',
    '',
    '| 角色 | 姓名 | 日期 | 签字 |',
    '| --- | --- | --- | --- |',
    '| 开发交付 | | | |',
    '| 业务验收（老友批萨） | | | |',
    '',
    '---',
    '',
    '阶段一通过 ≠ 正式商用上线。外部 POS/CRM/企微/短信/支付接入见 `docs/provider-integration-checklist.md`。'
  ];

  if (failed.length) {
    lines.splice(6, 0, '', `> 仍有 ${failed.length} 项自动化失败，请先修复后再签字。`, '');
  }

  mkdirSync(path.dirname(signoffPath), { recursive: true });
  writeFileSync(signoffPath, `${lines.join('\n')}\n`, 'utf8');
  console.log(`已生成: ${signoffPath}`);
  if (!report.passed) process.exit(1);
}

main();
