import { spawnSync } from 'node:child_process';
import { createServer, type Server } from 'node:http';
import { existsSync, mkdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import path from 'node:path';

const root = process.cwd();
const port = Number(process.env.PORT || 8787);
const baseUrl = `http://127.0.0.1:${port}`;
const bootstrapPassword = process.env.BOOTSTRAP_ADMIN_PASSWORD || 'LaoyouPhase1!2026';
const sqliteFile = path.resolve(root, process.env.SERVER_SQLITE_FILE || './data/laoyou-vip.sqlite');
const reportPath = path.resolve(root, 'reports/phase1-handoff-latest.json');

interface Check {
  name: string;
  ok: boolean;
  detail: string;
}

const checks: Check[] = [];

interface ApiEnvelope {
  success?: boolean;
  data?: Record<string, unknown>;
  message?: string;
  errorCode?: string;
}

function runNpm(script: string, args: string[] = [], envOverride: NodeJS.ProcessEnv = {}) {
  const result = spawnSync('npm', ['run', script, ...args], {
    cwd: root,
    stdio: 'inherit',
    shell: process.platform === 'win32',
    env: { ...process.env, ...envOverride }
  });
  if (result.status !== 0) throw new Error(`npm run ${script} failed`);
}

function record(name: string, ok: boolean, detail: string) {
  checks.push({ name, ok, detail });
  console.log(`${ok ? '✓' : '✗'} ${name}: ${detail}`);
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

async function waitForHealth(maxAttempts = 30) {
  for (let attempt = 0; attempt < maxAttempts; attempt += 1) {
    try {
      const health = await api('/api/health');
      if (health.status === 200 && health.body.success) return;
    } catch {
      // retry
    }
    await new Promise((resolve) => setTimeout(resolve, 500));
  }
  throw new Error('服务健康检查超时');
}

async function runSmoke(serverMode: 'external' | 'local', server?: Server) {
  await waitForHealth();

  const loginDenied = await api('/api/auth/login', {
    method: 'POST',
    body: JSON.stringify({ role: 'boss' })
  });
  record('生产模式拒绝仅角色登录', loginDenied.status === 422, `HTTP ${loginDenied.status}`);

  const login = await api('/api/auth/login', {
    method: 'POST',
    body: JSON.stringify({ userId: 'u-boss', password: bootstrapPassword })
  });
  record('老板密码登录', login.status === 200 && Boolean(login.body.data?.token), `HTTP ${login.status}`);
  const token = login.body.data?.token as string;
  if (!token) throw new Error('登录未返回 token');

  const me = await api('/api/auth/me', {}, token);
  record('会话 /api/auth/me', me.status === 200 && me.body.data?.id === 'u-boss', me.body.data?.name || '');

  const stores = await api('/api/stores', {}, token);
  const storeList = (stores.body.data || []) as Array<{ name?: string }>;
  const storeNames = storeList.map((item) => item.name).filter(Boolean) as string[];
  const expectedStores = ['泰华店', '济南店', '环宇店', '银座店'];
  const storesOk =
    stores.status === 200 &&
    storeNames.length === 4 &&
    expectedStores.every((name) => storeNames.includes(name));
  record('试点四家门店', storesOk, storeNames.join('、') || `HTTP ${stores.status}`);

  const systemStatus = await api('/api/system/status', {}, token);
  const readiness = systemStatus.body.data?.productionReadiness as
    | { overall?: string; blockerCount?: number }
    | undefined;
  const readinessOk =
    systemStatus.status === 200 &&
    (readiness?.overall === 'trial_ready' || readiness?.overall === 'ready');
  record(
    '生产就绪（试点可接受 trial_ready）',
    readinessOk,
    `overall=${readiness?.overall ?? 'n/a'} blockers=${readiness?.blockerCount ?? 'n/a'}`
  );

  const vipPage1 = await api('/api/vip/customers?page=1&pageSize=10', {}, token);
  const total = Number(vipPage1.body.data?.total ?? 0);
  record('VIP 客户池分页', vipPage1.status === 200 && Array.isArray(vipPage1.body.data?.list), `total=${total}`);

  const vipFiltered = await api('/api/vip/customers?page=1&pageSize=5&vipLevel=VIP', {}, token);
  record('VIP 客户池筛选', vipFiltered.status === 200, `list=${vipFiltered.body.data?.list?.length ?? 0}`);

  const tasks = await api('/api/follow-tasks?page=1&pageSize=50&status=待跟进', {}, token);
  const taskList = (tasks.body.data?.list || tasks.body.data || []) as Array<{ id?: string; status?: string; customerId?: string; assignedSalesId?: string }>;
  const openTask = Array.isArray(taskList)
    ? taskList.find((task) => task.status === '待跟进' || task.status === '需再跟进' || task.status === '等待客户回复')
    : undefined;
  record('任务总账分页', tasks.status === 200 && Array.isArray(taskList), `count=${Array.isArray(taskList) ? taskList.length : 0}`);

  let interactionId = '';
  const firstTask = openTask;
  if (firstTask?.id) {
    const ownerId = firstTask.assignedSalesId || 'u-sales-1';
    await api(`/api/users/${ownerId}/reset-password`, {
      method: 'POST',
      body: JSON.stringify({ newPassword: bootstrapPassword, mustChangePassword: false })
    }, token);
    const ownerLogin = await api('/api/auth/login', {
      method: 'POST',
      body: JSON.stringify({ userId: ownerId, password: bootstrapPassword })
    });
    const ownerToken = String(ownerLogin.body.data?.token || '');
    if (!ownerToken) {
      record('写跟进并完成任务', false, `责任销售 ${ownerId} 登录失败 HTTP ${ownerLogin.status}`);
      return;
    }
    const complete = await api(`/api/follow-tasks/${firstTask.id}/complete`, {
      method: 'POST',
      body: JSON.stringify({
        result: '成功跟进',
        channel: '电话',
        content: `阶段一冒烟跟进 ${new Date().toISOString()}`
      })
    }, ownerToken);
    interactionId = String((complete.body.data?.interaction as { id?: string } | undefined)?.id || '');
    const completeDetail = complete.status === 200
      ? `task=${firstTask.id}`
      : `task=${firstTask.id} HTTP ${complete.status} ${complete.body.message || complete.body.errorCode || ''}`;
    record('写跟进并完成任务', complete.status === 200 && Boolean(interactionId), completeDetail);
  } else {
    record('写跟进并完成任务', false, '无待跟进任务');
  }

  await api('/api/users/u-sales-1/reset-password', {
    method: 'POST',
    body: JSON.stringify({ newPassword: bootstrapPassword, mustChangePassword: false })
  }, token);

  const salesLogin = await api('/api/auth/login', {
    method: 'POST',
    body: JSON.stringify({ userId: 'u-sales-1', password: bootstrapPassword })
  });
  const salesToken = salesLogin.body.data?.token as string | undefined;
  const salesGenerate = salesToken
    ? await api('/api/follow-tasks/generate', { method: 'POST' }, salesToken)
    : { status: 0, body: {} };
  record('销售角色禁止生成任务', salesGenerate.status === 403, `HTTP ${salesGenerate.status}`);

  const generate = await api('/api/follow-tasks/generate', { method: 'POST' }, token);
  record('管理角色生成任务', generate.status === 200, `generated=${generate.body.data?.generatedCount ?? 'n/a'}`);

  const posUpload = await api('/api/pos/upload', {
    method: 'POST',
    body: JSON.stringify({
      fileName: 'phase1-smoke.csv',
      rows: [
        { orderNo: 'P1-OK', phone: '13800001111', amount: 88 },
        { orderNo: '', phone: '13800002222', amount: 10 }
      ]
    })
  }, token);
  record('POS CSV 校验', posUpload.status === 200 && posUpload.body.data?.failedCount === 1, `failed=${posUpload.body.data?.failedCount}`);

  const crmUpload = await api('/api/crm/upload', {
    method: 'POST',
    body: JSON.stringify({
      fileName: 'phase1-crm.csv',
      rows: [
        { name: '冒烟会员', memberNo: 'SMOKE-1', phone: '13800003333' },
        { name: '', memberNo: 'SMOKE-2', phone: '13800004444' }
      ]
    })
  }, token);
  record('CRM CSV 校验', crmUpload.status === 200 && crmUpload.body.data?.successCount === 1, `success=${crmUpload.body.data?.successCount}`);

  const sqliteBefore = existsSync(sqliteFile) ? statSync(sqliteFile).mtimeMs : 0;
  record('SQLite 文件存在', existsSync(sqliteFile), sqliteFile);

  if (serverMode === 'local' && server) {
    const { createServerAppAsync } = await import('../server/app');
    await new Promise<void>((resolve, reject) => server.close((error) => (error ? reject(error) : resolve())));
    const app = await createServerAppAsync();
    const restarted = createServer(app.handle);
    await new Promise<void>((resolve) => restarted.listen(port, '127.0.0.1', () => resolve()));
    await waitForHealth();

    const relogin = await api('/api/auth/login', {
      method: 'POST',
      body: JSON.stringify({ userId: 'u-boss', password: bootstrapPassword })
    });
    const reloginToken = relogin.body.data?.token as string;
    const tasksAfter = await api('/api/follow-tasks?page=1&pageSize=5', {}, reloginToken);
    const listAfter = tasksAfter.body.data?.list || [];
    record('重启后任务仍在', tasksAfter.status === 200 && listAfter.length > 0, `tasks=${listAfter.length}`);

    if (interactionId && firstTask?.customerId) {
      const timeline = await api(`/api/customers/${firstTask.customerId}`, {}, reloginToken);
      const hasInteraction = Boolean(
        timeline.body.data?.interactions?.some?.((item: { id?: string }) => item.id === interactionId)
      );
      record('重启后跟进时间线仍在', hasInteraction, interactionId);
    }

    await new Promise<void>((resolve, reject) => restarted.close((error) => (error ? reject(error) : resolve())));
  } else {
    record('重启后数据仍在', sqliteBefore > 0, '使用外部 server:start，已验证 SQLite 文件；请自行重启一次确认');
  }
}

function loadDotEnvFile() {
  const envContent = readFileSync(path.resolve(root, '.env'), 'utf8');
  envContent.split(/\r?\n/).forEach((line) => {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith('#')) return;
    const splitAt = trimmed.indexOf('=');
    if (splitAt <= 0) return;
    process.env[trimmed.slice(0, splitAt).trim()] = trimmed.slice(splitAt + 1).trim();
  });
}

async function main() {
  console.log('▶ 代码门禁（临时 demo 模式，避免 .env 中 production 导致单测登录失败）');
  runNpm('phase1:verify', [], {
    APP_MODE: 'demo',
    VITE_APP_MODE: 'demo',
    NODE_ENV: 'test',
    SESSION_SECRET: 'phase1-verify-session-secret-32chars'
  });

  console.log('\n▶ 合并阶段一 .env');
  spawnSync('npx', ['tsx', 'scripts/ensure-phase1-env.ts'], { cwd: root, stdio: 'inherit', shell: true, env: process.env });
  loadDotEnvFile();

  mkdirSync(path.dirname(sqliteFile), { recursive: true });
  if (existsSync(sqliteFile)) {
    rmSync(sqliteFile, { force: true });
    console.log('已清空旧 SQLite，重新初始化试点数据');
  }

  console.log('\n▶ 初始化 SQLite');
  runNpm('db:init', ['--', './data/laoyou-vip.sqlite']);

  await import('../server/env');

  console.log('\n▶ 生产构建');
  runNpm('build');

  console.log('\n▶ 启动本地服务并冒烟');
  const { createServerAppAsync } = await import('../server/app');
  const app = await createServerAppAsync();
  const server = createServer(app.handle);
  await new Promise<void>((resolve, reject) => {
    server.once('error', reject);
    server.listen(port, '127.0.0.1', () => resolve());
  });
  try {
    await runSmoke('local', server);
  } finally {
    if (server.listening) {
      await new Promise<void>((resolve, reject) => server.close((error) => (error ? reject(error) : resolve())));
    }
  }

  const failed = checks.filter((item) => !item.ok);
  const report = {
    generatedAt: new Date().toISOString(),
    baseUrl,
    passed: failed.length === 0,
    checks
  };
  mkdirSync(path.dirname(reportPath), { recursive: true });
  writeFileSync(reportPath, `${JSON.stringify(report, null, 2)}\n`, 'utf8');

  console.log(`\n报告: ${reportPath}`);
  if (failed.length) {
    console.error('\n阶段一冒烟未全部通过:');
    failed.forEach((item) => console.error(`- ${item.name}: ${item.detail}`));
    process.exit(1);
  }
  console.log('\n阶段一自动化验收通过。请在浏览器打开 http://localhost:8787');
  console.log('登录: 员工 u-boss，密码见 .env 中 BOOTSTRAP_ADMIN_PASSWORD');
  console.log('启动服务: npm run server:start');
}

main().catch((error) => {
  console.error(error instanceof Error ? error.message : error);
  process.exit(1);
});
