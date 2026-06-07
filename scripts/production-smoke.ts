import { createServer, type Server } from 'node:http';
import { mkdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { createServerAppAsync } from '../server/app';

type SmokeStatus = 'pass' | 'warning' | 'fail';

interface SmokeCheck {
  name: string;
  status: SmokeStatus;
  detail: string;
}

interface SmokeReport {
  generatedAt: string;
  status: 'pass' | 'fail';
  baseUrl: string;
  expectProduction: boolean;
  expectPostgres: boolean;
  strictWarnings: boolean;
  summary: {
    total: number;
    pass: number;
    warning: number;
    fail: number;
  };
  checks: SmokeCheck[];
}

interface ApiEnvelope<T = unknown> {
  success?: boolean;
  data?: T;
  message?: string;
  errorCode?: string;
  traceId?: string;
}

interface HttpResult<T = unknown> {
  status: number;
  body: ApiEnvelope<T>;
  text: string;
}

const baseUrlFromEnv = process.env.PRODUCTION_SMOKE_BASE_URL || process.env.SMOKE_BASE_URL;
const expectProduction = process.env.SMOKE_EXPECT_PRODUCTION !== 'false';
const expectPostgres = process.env.SMOKE_EXPECT_POSTGRES !== 'false';
const strictWarnings = process.env.SMOKE_STRICT === 'true';
const requestTimeoutMs = Number(process.env.SMOKE_TIMEOUT_MS || 8000);
const reportFile = process.env.SMOKE_REPORT_FILE?.trim() || 'reports/production-smoke-latest.json';
const checks: SmokeCheck[] = [];
const coreProviders = ['POS', 'CRM', '企业微信', 'TicNote', '短信', '支付'];
let token = '';
let baseUrl = baseUrlFromEnv?.replace(/\/$/, '') || '';
let localServer: Server | undefined;

function addCheck(name: string, status: SmokeStatus, detail: string) {
  checks.push({ name, status, detail });
}

function fail(name: string, detail: string): never {
  addCheck(name, 'fail', detail);
  throw new Error(detail);
}

function assertCheck(condition: unknown, name: string, detail: string) {
  if (!condition) fail(name, detail);
  addCheck(name, 'pass', detail);
}

function warningCheck(name: string, condition: unknown, passDetail: string, warningDetail: string) {
  addCheck(name, condition ? 'pass' : 'warning', condition ? passDetail : warningDetail);
}

function writeReport(status: SmokeReport['status']) {
  const outputPath = path.resolve(process.cwd(), reportFile);
  mkdirSync(path.dirname(outputPath), { recursive: true });
  const report: SmokeReport = {
    generatedAt: new Date().toISOString(),
    status,
    baseUrl,
    expectProduction,
    expectPostgres,
    strictWarnings,
    summary: {
      total: checks.length,
      pass: checks.filter((item) => item.status === 'pass').length,
      warning: checks.filter((item) => item.status === 'warning').length,
      fail: checks.filter((item) => item.status === 'fail').length
    },
    checks
  };
  writeFileSync(outputPath, `${JSON.stringify(report, null, 2)}\n`, 'utf8');
  return { outputPath, report };
}

async function listen(server: Server): Promise<string> {
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const address = server.address();
  if (!address || typeof address === 'string') throw new Error('无法获取本地 smoke server 地址');
  return `http://127.0.0.1:${address.port}`;
}

async function resolveBaseUrl() {
  if (baseUrl) {
    addCheck('使用外部服务地址', 'pass', baseUrl);
    return;
  }
  const app = await createServerAppAsync();
  localServer = createServer(app.handle);
  baseUrl = await listen(localServer);
  addCheck('启动本地 smoke server', 'pass', baseUrl);
}

async function closeLocalServer() {
  if (!localServer?.listening) return;
  await new Promise<void>((resolve, reject) => {
    localServer?.close((error) => (error ? reject(error) : resolve()));
  });
}

async function request<T = unknown>(path: string, options: RequestInit = {}): Promise<HttpResult<T>> {
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), requestTimeoutMs);
  try {
    const response = await fetch(`${baseUrl}${path}`, {
      ...options,
      signal: controller.signal,
      headers: {
        'content-type': 'application/json',
        ...(token ? { authorization: `Bearer ${token}` } : {}),
        ...(options.headers || {})
      }
    });
    const text = await response.text();
    let body: ApiEnvelope<T> = {};
    if (text) {
      try {
        body = JSON.parse(text) as ApiEnvelope<T>;
      } catch {
        body = { success: false, message: text };
      }
    }
    return { status: response.status, body, text };
  } finally {
    clearTimeout(timeout);
  }
}

function loginPayload() {
  const userId = process.env.PRODUCTION_SMOKE_USER_ID || process.env.SMOKE_USER_ID || (process.env.BOOTSTRAP_ADMIN_PASSWORD ? 'u-boss' : '');
  const password = process.env.PRODUCTION_SMOKE_PASSWORD || process.env.SMOKE_PASSWORD || process.env.BOOTSTRAP_ADMIN_PASSWORD || '';
  const role = process.env.PRODUCTION_SMOKE_ROLE || process.env.SMOKE_ROLE || 'boss';

  if (expectProduction && (!userId || !password)) {
    fail('生产 smoke 登录参数', '生产 smoke 必须设置 PRODUCTION_SMOKE_USER_ID 和 PRODUCTION_SMOKE_PASSWORD，或首次初始化时提供 BOOTSTRAP_ADMIN_PASSWORD。');
  }

  return expectProduction
    ? { userId, password }
    : userId && password
      ? { userId, password }
      : { role };
}

async function checkHealth() {
  const health = await request<{ status?: string; service?: string }>('/api/health');
  assertCheck(health.status === 200 && health.body.success && health.body.data?.status === 'ok', '健康检查', `HTTP ${health.status} / traceId ${health.body.traceId || 'missing'}`);
}

async function checkProductionLoginGate() {
  if (!expectProduction) {
    addCheck('生产登录门禁', 'warning', 'SMOKE_EXPECT_PRODUCTION=false，本次未强制校验生产账号密码门禁。');
    return;
  }
  const roleOnly = await request('/api/auth/login', {
    method: 'POST',
    body: JSON.stringify({ role: 'boss' })
  });
  assertCheck(roleOnly.status === 422 && roleOnly.body.errorCode === 'VALIDATION_ERROR', '生产登录门禁', '角色模拟登录已被生产模式拦截。');
}

async function checkLogin() {
  const login = await request<{ token?: string; user?: Record<string, unknown> }>('/api/auth/login', {
    method: 'POST',
    body: JSON.stringify(loginPayload())
  });
  assertCheck(login.status === 200 && Boolean(login.body.data?.token), '账号登录', `HTTP ${login.status} / ${login.body.message || '登录成功'}`);
  token = String(login.body.data?.token || '');
  assertCheck(!('passwordHash' in (login.body.data?.user || {})), '密码哈希不出站', '登录响应未返回 passwordHash。');

  const me = await request<Record<string, unknown>>('/api/auth/me');
  assertCheck(me.status === 200 && me.body.success && !('passwordHash' in (me.body.data || {})), '当前用户校验', `HTTP ${me.status} / 当前账号 ${String((me.body.data || {}).name || '')}`);
}

async function checkSystemStatus() {
  const status = await request<Record<string, any>>('/api/system/status');
  assertCheck(status.status === 200 && status.body.success, '系统状态接口', `HTTP ${status.status} / traceId ${status.body.traceId || 'missing'}`);
  const data = status.body.data || {};

  if (expectProduction) {
    assertCheck(data.mode === 'production' && data.isProduction === true, '正式运行模式', `mode=${data.mode}, isProduction=${data.isProduction}`);
    assertCheck(data.externalProviderMode === 'real', '外部接口运行模式', `externalProviderMode=${data.externalProviderMode}`);
  } else {
    warningCheck('正式运行模式', data.mode === 'production', `mode=${data.mode}`, `当前是 ${data.mode || 'unknown'}，本次按非生产 smoke 执行。`);
  }

  if (expectPostgres) {
    assertCheck(data.storageBackend === 'postgres', '生产数据库后端', `storageBackend=${data.storageBackend}`);
    assertCheck(data.database?.productionReady === true, '生产数据库门禁', data.database?.reason || 'PostgreSQL 已通过生产门禁。');
  } else {
    warningCheck('生产数据库后端', data.storageBackend === 'postgres', `storageBackend=${data.storageBackend}`, `当前使用 ${data.storageBackend || 'unknown'}，本次未强制 PostgreSQL。`);
  }

  if (data.storageBackend === 'postgres') {
    assertCheck(data.database?.adapterStatus === 'active', 'PostgreSQL适配状态', `adapterStatus=${data.database?.adapterStatus}`);
    warningCheck('PostgreSQL健康检查', data.storageHealth?.ok === true, 'storageHealth=ok', data.storageHealth?.errorMessage || '未返回 PostgreSQL storageHealth，需确认 migration 和快照初始化。');
  }

  if (expectProduction || expectPostgres) {
    assertCheck(data.businessReadRepository?.enabled === true, '业务读取仓库', `${data.businessReadRepository?.backend} / ${data.businessReadRepository?.implementation}`);
    assertCheck(data.businessWriteRepository?.enabled === true, '业务写入仓库', `${data.businessWriteRepository?.backend} / ${data.businessWriteRepository?.implementation}`);
  } else {
    warningCheck(
      '业务读取仓库',
      data.businessReadRepository?.enabled === true,
      `${data.businessReadRepository?.backend} / ${data.businessReadRepository?.implementation}`,
      `${data.businessReadRepository?.backend || 'none'} / ${data.businessReadRepository?.implementation || '未启用'}，本次未强制业务读取仓库。`
    );
    warningCheck(
      '业务写入仓库',
      data.businessWriteRepository?.enabled === true,
      `${data.businessWriteRepository?.backend} / ${data.businessWriteRepository?.implementation}`,
      `${data.businessWriteRepository?.backend || 'none'} / ${data.businessWriteRepository?.implementation || '未启用'}，本次未强制业务写入仓库。`
    );
  }

  const readiness = data.productionReadiness || {};
  if (expectProduction) {
    assertCheck(readiness.overall !== 'blocked' && Number(readiness.blockerCount || 0) === 0, '生产就绪阻断项', `overall=${readiness.overall}, blocker=${readiness.blockerCount || 0}`);
  } else {
    warningCheck(
      '生产就绪阻断项',
      readiness.overall !== 'blocked' && Number(readiness.blockerCount || 0) === 0,
      `overall=${readiness.overall}, blocker=${readiness.blockerCount || 0}`,
      `非生产 smoke 检测到 blocker=${readiness.blockerCount || 0}，生产部署时必须清零。`
    );
  }
  warningCheck('生产就绪警告项', Number(readiness.warningCount || 0) === 0, '无警告项。', `warning=${readiness.warningCount || 0}。真实第三方接口未配置时允许 trial_ready，但需在上线前逐项处理。`);

  const providerReadiness = Array.isArray(data.externalProviderReadiness) ? data.externalProviderReadiness : [];
  const providerNames = providerReadiness.map((item: { provider?: string }) => item.provider).filter(Boolean);
  assertCheck(coreProviders.every((provider) => providerNames.includes(provider)), '外部接口清单', `已返回 ${providerNames.join('、')}`);
  assertCheck(Number(data.externalProviderCount || 0) === 6, '核心接口数量', `externalProviderCount=${data.externalProviderCount}`);
  if (expectProduction) {
    assertCheck(
      providerReadiness
        .filter((item: { provider?: string }) => coreProviders.includes(String(item.provider)))
        .every((item: { mode?: string }) => item.mode === 'real'),
      'Provider正式模式',
      '6个核心 provider readiness 均为 real 模式。'
    );
  }

  const workflowControls = Array.isArray(data.coreWorkflowControls) ? data.coreWorkflowControls : [];
  const requiredWorkflowIds = ['task', 'payment', 'membership', 'assignment'];
  assertCheck(
    requiredWorkflowIds.every((id) => workflowControls.some((item: { id?: string }) => item.id === id)),
    '核心流程状态机清单',
    `已返回 ${workflowControls.map((item: { name?: string }) => item.name).filter(Boolean).join('、')}`
  );
  assertCheck(
    workflowControls
      .filter((item: { id?: string }) => requiredWorkflowIds.includes(String(item.id)))
      .every((item: { backendEnforced?: boolean; protectedRules?: unknown[]; auditAction?: string; persistenceBoundary?: string }) =>
        item.backendEnforced === true && Array.isArray(item.protectedRules) && item.protectedRules.length > 0 && Boolean(item.auditAction) && Boolean(item.persistenceBoundary)
      ),
    '核心流程后端约束',
    '任务、支付、会员和客户分配均声明后端状态机、审计动作和持久化边界。'
  );
}

async function checkProviderContracts() {
  const contracts = await request<Array<{
    provider?: string;
    tier?: string;
    envKey?: string;
    requiredCapabilities?: string[];
    optionalCapabilities?: string[];
    idempotencyKey?: string;
    evidenceTables?: string[];
    notConfiguredBehavior?: string;
  }>>('/api/integrations/provider-contracts');
  assertCheck(contracts.status === 200 && Array.isArray(contracts.body.data), 'Provider契约接口', `HTTP ${contracts.status} / 返回 ${contracts.body.data?.length || 0} 条契约。`);
  const rows = contracts.body.data || [];
  const coreRows = rows.filter((item) => item.tier === 'core');
  assertCheck(coreRows.length === 6 && coreProviders.every((provider) => coreRows.some((item) => item.provider === provider)), '核心Provider契约矩阵', `核心接口：${coreRows.map((item) => item.provider).join('、')}`);
  coreRows.forEach((contract) => {
    assertCheck(Boolean(contract.envKey?.startsWith('REAL_') && contract.envKey.endsWith('_PROVIDER_ENABLED')), `${contract.provider}运行开关`, contract.envKey || 'missing envKey');
    assertCheck(Boolean(contract.requiredCapabilities?.includes('testConnection')), `${contract.provider}连接测试能力`, `${contract.requiredCapabilities?.join(', ') || 'missing capabilities'}`);
    assertCheck(Boolean(contract.evidenceTables?.includes('provider_request_logs')), `${contract.provider}请求证据表`, `${contract.evidenceTables?.join(', ') || 'missing evidence'}`);
    assertCheck(Boolean(contract.idempotencyKey && contract.idempotencyKey.length > 8), `${contract.provider}幂等键`, contract.idempotencyKey || 'missing idempotency key');
    assertCheck(Boolean(contract.notConfiguredBehavior?.includes('NOT_CONFIGURED')), `${contract.provider}未配置行为`, contract.notConfiguredBehavior || 'missing NOT_CONFIGURED behavior');
  });
  const payment = rows.find((item) => item.provider === '支付');
  assertCheck(Boolean(payment?.optionalCapabilities?.includes('queryPaymentStatus')), '支付状态查询可选能力', `${payment?.optionalCapabilities?.join(', ') || 'missing optional capabilities'}`);
}

async function checkPermissions() {
  const permissions = await request<Array<{ role?: string }>>('/api/system/field-permissions');
  assertCheck(permissions.status === 200 && Array.isArray(permissions.body.data), '字段权限矩阵', `返回 ${permissions.body.data?.length || 0} 条字段权限。`);
  assertCheck(Boolean(permissions.body.data?.some((item) => item.role === 'sales')), '销售字段权限', '字段权限矩阵包含 sales。');

  const policies = await request<Array<{ role?: string }>>('/api/system/permission-policies');
  assertCheck(policies.status === 200 && Array.isArray(policies.body.data), '角色权限矩阵', `返回 ${policies.body.data?.length || 0} 条角色权限。`);
  assertCheck(Boolean(policies.body.data?.some((item) => item.role === 'frontdesk')), '前台权限策略', '角色权限矩阵包含 frontdesk。');
}

async function checkProviderBoundary() {
  for (const provider of coreProviders) {
    const result = await request<{ ok?: boolean; mode?: string; errorCode?: string; message?: string }>(`/api/integrations/${encodeURIComponent(provider)}/test`, { method: 'POST' });
    assertCheck(result.status === 200 && result.body.success, `${provider}连接测试入口`, `HTTP ${result.status} / ${result.body.data?.message || ''}`);
    if (expectProduction) {
      assertCheck(result.body.data?.mode === 'real', `${provider}测试真实模式`, `mode=${result.body.data?.mode}`);
      warningCheck(
        `${provider}未配置边界`,
        result.body.data?.ok === true || result.body.data?.errorCode === 'NOT_CONFIGURED',
        `${provider} provider 已配置或按 NOT_CONFIGURED 返回。`,
        `${provider} provider 返回异常：${result.body.data?.errorCode || result.body.data?.message || 'unknown'}`
      );
    }
  }

  const requestLogs = await request<Array<{ provider?: string; operation?: string; status?: string }>>('/api/integrations/provider-requests');
  assertCheck(requestLogs.status === 200 && Array.isArray(requestLogs.body.data), 'Provider请求日志接口', `返回 ${requestLogs.body.data?.length || 0} 条请求日志。`);
  const requestRows = requestLogs.body.data || [];
  assertCheck(
    coreProviders.every((provider) => requestRows.some((item) => item.provider === provider && item.operation === '连接测试')),
    'Provider连接测试证据',
    `已记录连接测试：${coreProviders.join('、')}`
  );
}

async function run() {
  try {
    await resolveBaseUrl();
    await checkHealth();
    await checkProductionLoginGate();
    await checkLogin();
    await checkSystemStatus();
    await checkPermissions();
    await checkProviderContracts();
    await checkProviderBoundary();
  } finally {
    await closeLocalServer();
  }

  const failCount = checks.filter((item) => item.status === 'fail').length;
  const warningCount = checks.filter((item) => item.status === 'warning').length;
  console.log('\nProduction smoke report');
  checks.forEach((item) => {
    const prefix = item.status === 'pass' ? 'PASS' : item.status === 'warning' ? 'WARN' : 'FAIL';
    console.log(`[${prefix}] ${item.name}: ${item.detail}`);
  });

  if (failCount > 0 || (strictWarnings && warningCount > 0)) {
    const { outputPath } = writeReport('fail');
    console.error(`\nProduction smoke failed: ${failCount} failed, ${warningCount} warning.`);
    console.error(`reportFile=${outputPath}`);
    process.exit(1);
  }
  const { outputPath, report } = writeReport('pass');
  console.log(`\nProduction smoke passed: ${checks.length} checks, ${warningCount} warning.`);
  console.log(`reportFile=${outputPath}`);
  console.log(`PRODUCTION_SMOKE_PASSED_AT=${report.generatedAt}`);
}

run().catch(async (error) => {
  await closeLocalServer();
  if (!checks.some((item) => item.status === 'fail')) {
    addCheck('smoke执行异常', 'fail', error instanceof Error ? error.message : String(error));
  }
  console.error('\nProduction smoke report');
  checks.forEach((item) => {
    const prefix = item.status === 'pass' ? 'PASS' : item.status === 'warning' ? 'WARN' : 'FAIL';
    console.error(`[${prefix}] ${item.name}: ${item.detail}`);
  });
  const { outputPath } = writeReport('fail');
  console.error(`reportFile=${outputPath}`);
  process.exit(1);
});
