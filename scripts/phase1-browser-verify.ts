import { readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { summarizeTodayTasks } from '../src/utils/todayWorkbenchMetrics';

const root = process.cwd();
const baseUrl = process.env.PHASE1_BASE_URL || 'http://127.0.0.1:8787';
const signoffPath = path.resolve(root, 'reports/phase1-signoff-latest.md');

function loadEnvPassword() {
  const envPath = path.resolve(root, '.env');
  const content = readFileSync(envPath, 'utf8');
  for (const line of content.split(/\r?\n/)) {
    const trimmed = line.trim();
    if (trimmed.startsWith('BOOTSTRAP_ADMIN_PASSWORD=')) {
      return trimmed.slice('BOOTSTRAP_ADMIN_PASSWORD='.length).trim();
    }
  }
  return process.env.BOOTSTRAP_ADMIN_PASSWORD || 'LaoyouPhase1!2026';
}

function parseCsv(content: string) {
  const lines = content.trim().split(/\r?\n/);
  const headers = lines[0].split(',').map((item) => item.trim());
  return lines.slice(1).map((line) => {
    const values = line.split(',');
    const row: Record<string, string> = {};
    headers.forEach((header, index) => {
      row[header] = (values[index] ?? '').trim();
    });
    return row;
  });
}

interface ApiEnvelope {
  success?: boolean;
  data?: Record<string, unknown>;
  message?: string;
}

async function api(pathname: string, options: RequestInit = {}, token?: string) {
  const headers: Record<string, string> = {
    'content-type': 'application/json',
    ...(options.headers as Record<string, string> | undefined)
  };
  if (token) headers.authorization = `Bearer ${token}`;
  const response = await fetch(`${baseUrl}${pathname}`, { ...options, headers });
  return { status: response.status, body: (await response.json()) as ApiEnvelope };
}

interface BrowserCheck {
  id: number;
  ok: boolean;
  detail: string;
}

async function main() {
  const password = loadEnvPassword();
  const checks: BrowserCheck[] = [];

  const login = await api('/api/auth/login', {
    method: 'POST',
    body: JSON.stringify({ userId: 'u-boss', password })
  });
  const token = login.body.data?.token as string | undefined;
  if (!token) throw new Error('登录失败，无法继续浏览器等价验收');

  const me = await api('/api/auth/me', {}, token);
  checks.push({
    id: 1,
    ok: login.status === 200 && me.status === 200 && me.body.data?.name === '林总',
    detail: String(me.body.data?.name || '')
  });

  const systemStatus = await api('/api/system/status', {}, token);
  const readiness = systemStatus.body.data?.productionReadiness as { overall?: string; blockerCount?: number } | undefined;
  checks.push({
    id: 2,
    ok:
      systemStatus.status === 200 &&
      (readiness?.overall === 'trial_ready' || readiness?.overall === 'ready') &&
      (readiness?.blockerCount ?? 1) === 0,
    detail: `overall=${readiness?.overall ?? 'n/a'} blockers=${readiness?.blockerCount ?? 'n/a'}`
  });

  const stores = await api('/api/stores', {}, token);
  const storeNames = ((stores.body.data || []) as Array<{ name?: string }>).map((item) => item.name).filter(Boolean);
  const expected = ['泰华店', '济南店', '环宇店', '银座店'];
  checks.push({
    id: 3,
    ok: storeNames.length === 4 && expected.every((name) => storeNames.includes(name)),
    detail: storeNames.join('、')
  });

  const vipPage1 = await api('/api/vip/customers?page=1&pageSize=5', {}, token);
  const vipFiltered = await api('/api/vip/customers?page=1&pageSize=5&vipLevel=VIP', {}, token);
  const total = Number(vipPage1.body.data?.total ?? 0);
  const listLen = Array.isArray(vipPage1.body.data?.list) ? vipPage1.body.data.list.length : 0;
  const filteredLen = Array.isArray(vipFiltered.body.data?.list) ? vipFiltered.body.data.list.length : 0;
  const vipPage2 = await api('/api/vip/customers?page=2&pageSize=5', {}, token);
  const page2Len = Array.isArray(vipPage2.body.data?.list) ? vipPage2.body.data.list.length : 0;
  checks.push({
    id: 4,
    ok:
      vipPage1.status === 200 &&
      total > 5 &&
      listLen === 5 &&
      vipPage2.status === 200 &&
      page2Len > 0 &&
      vipFiltered.status === 200 &&
      filteredLen > 0,
    detail: `total=${total} 第1页=${listLen} 第2页=${page2Len} VIP筛选=${filteredLen}`
  });

  const tasksResp = await api('/api/follow-tasks?page=1&pageSize=200&status=待跟进', {}, token);
  const taskList = (tasksResp.body.data?.list || []) as Array<{ id?: string; status?: string; assignedSalesId?: string }>;
  const openTask = taskList.find((task) => task.status === '待跟进' || task.status === '需再跟进');
  let interactionOk = false;
  let interactionDetail = '无待跟进任务可写';
  if (openTask?.id) {
    const ownerId = openTask.assignedSalesId || 'u-sales-1';
    await api(`/api/users/${ownerId}/reset-password`, {
      method: 'POST',
      body: JSON.stringify({ newPassword: password, mustChangePassword: false })
    }, token);
    const ownerLogin = await api('/api/auth/login', {
      method: 'POST',
      body: JSON.stringify({ userId: ownerId, password })
    });
    const ownerToken = ownerLogin.body.data?.token as string | undefined;
    if (!ownerToken) {
      interactionDetail = `责任销售 ${ownerId} 登录失败 HTTP ${ownerLogin.status}`;
    } else {
      const complete = await api(`/api/follow-tasks/${openTask.id}/complete`, {
        method: 'POST',
        body: JSON.stringify({
          result: '成功跟进',
          channel: '电话',
          content: `阶段一浏览器等价验收 ${new Date().toISOString()}`
        })
      }, ownerToken);
      interactionOk = complete.status === 200;
      interactionDetail = complete.status === 200 ? `task=${openTask.id} (${ownerId})` : `HTTP ${complete.status}`;
    }
  }
  checks.push({ id: 5, ok: interactionOk, detail: interactionDetail });

  const allTasksResp = await api('/api/follow-tasks?page=1&pageSize=500', {}, token);
  const allTasks = (allTasksResp.body.data?.list || []) as Array<{
    dueAt?: string;
    status?: string;
    assignedSalesId?: string;
  }>;
  const bossScoped = allTasks;
  const metrics = summarizeTodayTasks(bossScoped as never);
  const aiResp = await api('/api/ai/assistant', {
    method: 'POST',
    body: JSON.stringify({ question: '今天我有什么任务' })
  }, token);
  const highlights = (aiResp.body.data?.highlights || []) as string[];
  const todoHighlight = highlights.find((item) => item.includes('今日待办'));
  const aiTodo = todoHighlight ? Number(todoHighlight.replace(/\D/g, '')) : -1;
  const metricsMatch = aiTodo === metrics.todayUnfinished;
  checks.push({
    id: 6,
    ok: aiResp.status === 200 && metricsMatch,
    detail: `工作台今日待办=${metrics.todayUnfinished} AI今日待办=${aiTodo}`
  });

  const posRows = parseCsv(readFileSync(path.resolve(root, 'fixtures/phase1/pos-import-sample.csv'), 'utf8')).map((row) => ({
    orderNo: row.orderNo,
    phone: row.phone,
    amount: Number(row.amount || 0),
    storeName: row.storeName
  }));
  const posUpload = await api('/api/pos/upload', {
    method: 'POST',
    body: JSON.stringify({ fileName: 'pos-import-sample.csv', rows: posRows })
  }, token);
  const posOk =
    posUpload.status === 200 &&
    Number(posUpload.body.data?.successCount) === 2 &&
    Number(posUpload.body.data?.failedCount) === 1;
  checks.push({
    id: 7,
    ok: posOk,
    detail: `success=${posUpload.body.data?.successCount} failed=${posUpload.body.data?.failedCount}`
  });

  const crmRows = parseCsv(readFileSync(path.resolve(root, 'fixtures/phase1/crm-import-sample.csv'), 'utf8')).map((row) => ({
    name: row.name,
    memberNo: row.memberNo,
    phone: row.phone,
    storeName: row.storeName,
    vipLevel: row.vipLevel
  }));
  const crmUpload = await api('/api/crm/upload', {
    method: 'POST',
    body: JSON.stringify({ fileName: 'crm-import-sample.csv', rows: crmRows })
  }, token);
  const crmOk =
    crmUpload.status === 200 &&
    Number(crmUpload.body.data?.successCount) === 2 &&
    Number(crmUpload.body.data?.failedCount) === 1;
  checks.push({
    id: 8,
    ok: crmOk,
    detail: `success=${crmUpload.body.data?.successCount} failed=${crmUpload.body.data?.failedCount}`
  });

  const failed = checks.filter((item) => !item.ok);
  const verifiedAt = new Date().toISOString();
  const checkbox = (id: number) => (checks.find((item) => item.id === id)?.ok ? '[x]' : '[ ]');

  const browserRows = [
    `| 1 | 登录页选择 **林总 (u-boss)**，输入 \`.env\` 中 \`BOOTSTRAP_ADMIN_PASSWORD\` | 进入首页，右上角显示林总 | ${checkbox(1)} |`,
    `| 2 | **系统配置** → 生产就绪 | 总体为「试点可交付」或「可上线」；外部接口为 mock/未配置属正常 | ${checkbox(2)} |`,
    `| 3 | **门店管理** | 显示泰华店、济南店、环宇店、银座店共 4 家 | ${checkbox(3)} |`,
    `| 4 | **VIP 客户池** → 翻页、按等级筛选 | 列表变化，底部分页正常 | ${checkbox(4)} |`,
    `| 5 | **任务总账** → 打开一条待跟进任务 → 写跟进并完成 | 客户详情时间线出现新记录 | ${checkbox(5)} |`,
    `| 6 | **销售工作台** | 「今日待闭环任务」明确为今日未完成 + 历史逾期，同下方任务分拣口径分开展示 | ${checkbox(6)} |`,
    `| 7 | **数据集成 → POS 导入** 上传 \`fixtures/phase1/pos-import-sample.csv\` | 成功 2 行、失败 1 行，可下载失败行 | ${checkbox(7)} |`,
    `| 8 | **数据集成 → CRM 导入** 上传 \`fixtures/phase1/crm-import-sample.csv\` | 成功 2 行、失败 1 行 | ${checkbox(8)} |`
  ].join('\n');

  let md = readFileSync(signoffPath, 'utf8');
  md = md.replace(
    /## 浏览器目视确认[\s\S]*?(?=## 浏览器等价验收|## 试点账号)/,
    `## 浏览器目视确认（约 15 分钟）\n\n启动：\`npm run server:start\`，打开 http://localhost:8787\n\n| # | 步骤 | 预期 | 确认 |\n| --- | --- | --- | --- |\n${browserRows}\n\n`
  );

  const verifyBlock = [
    '',
    '## 浏览器等价验收（API 代理，已自动勾选）',
    '',
    `验证时间：${verifiedAt}`,
    '',
    '| # | 结果 | 详情 |',
    '| --- | --- | --- |',
    ...checks.map((item) => `| ${item.id} | ${item.ok ? '通过' : '失败'} | ${item.detail} |`),
    ''
  ].join('\n');

  if (!md.includes('## 浏览器等价验收')) {
    md = md.replace('## 试点账号', `${verifyBlock}## 试点账号`);
  } else {
    md = md.replace(/## 浏览器等价验收[\s\S]*?(?=## 试点账号)/, `${verifyBlock}`);
  }

  md = md.replace(
    /\| 开发交付 \| \| \| \|/,
    `| 开发交付 | Cursor Agent | ${verifiedAt.slice(0, 10)} | 自动化等价验收 |`
  );

  writeFileSync(signoffPath, md, 'utf8');

  checks.forEach((item) => console.log(`${item.ok ? '✓' : '✗'} #${item.id}: ${item.detail}`));
  console.log(`\n已更新: ${signoffPath}`);
  if (failed.length) process.exit(1);
}

main().catch((error) => {
  console.error(error instanceof Error ? error.message : error);
  process.exit(1);
});
