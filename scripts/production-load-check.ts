import { createServer, type Server } from 'node:http';
import { mkdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { createServerAppAsync } from '../server/app';

type CheckStatus = 'pass' | 'warning' | 'fail';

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
  durationMs: number;
  ok: boolean;
  error?: string;
}

interface EndpointCase {
  name: string;
  path: string;
  requireAuth: boolean;
  businessMeaning: string;
}

interface EndpointReport {
  name: string;
  path: string;
  status: CheckStatus;
  total: number;
  success: number;
  failed: number;
  minMs: number;
  avgMs: number;
  p95Ms: number;
  p99Ms: number;
  maxMs: number;
  errorSamples: string[];
}

const baseUrlFromEnv = process.env.PRODUCTION_LOAD_BASE_URL || process.env.LOAD_BASE_URL || process.env.PRODUCTION_SMOKE_BASE_URL || '';
const expectProduction = process.env.LOAD_EXPECT_PRODUCTION !== 'false';
const concurrency = positiveInt(process.env.LOAD_CONCURRENCY, expectProduction ? 8 : 2);
const rounds = positiveInt(process.env.LOAD_ROUNDS, expectProduction ? 5 : 2);
const requestTimeoutMs = positiveInt(process.env.LOAD_TIMEOUT_MS, 8000);
const p95ThresholdMs = positiveInt(process.env.LOAD_P95_THRESHOLD_MS, expectProduction ? 1500 : 2500);
const maxErrorRate = Number(process.env.LOAD_MAX_ERROR_RATE ?? 0);
const reportFile = process.env.LOAD_REPORT_FILE?.trim() || 'reports/production-load-check-latest.json';

const endpointCases: EndpointCase[] = [
  {
    name: '系统状态',
    path: '/api/system/status',
    requireAuth: true,
    businessMeaning: '判断生产数据库、provider、权限、交付清单是否能被老板/系统管理员快速查看。'
  },
  {
    name: '今日工作台',
    path: '/api/workbench/context',
    requireAuth: true,
    businessMeaning: '销售、店长和老板进入系统后的第一屏必须稳定返回。'
  },
  {
    name: '客户列表',
    path: '/api/customers?page=1&pageSize=30',
    requireAuth: true,
    businessMeaning: '客户入池、筛选和分配前的核心客户查询。'
  },
  {
    name: '跟进任务',
    path: '/api/follow-tasks?page=1&pageSize=30',
    requireAuth: true,
    businessMeaning: '销售待办、店长督办和任务中心的核心查询。'
  },
  {
    name: '会员权益',
    path: '/api/memberships?page=1&pageSize=30',
    requireAuth: true,
    businessMeaning: '会员到期、续费跟进和权益状态查询。'
  },
  {
    name: '支付订单',
    path: '/api/payments?page=1&pageSize=30',
    requireAuth: true,
    businessMeaning: '财务确认、支付待处理和续费支付记录查询。'
  },
  {
    name: '短信记录',
    path: '/api/sms/records?page=1&pageSize=30',
    requireAuth: true,
    businessMeaning: '短信触达证据和合规记录查询。'
  },
  {
    name: '老板报表',
    path: '/api/reports/boss',
    requireAuth: true,
    businessMeaning: '老板查看门店、销售、风险和续费经营结果。'
  },
  {
    name: 'AI助手概览',
    path: '/api/ai/assistant/overview',
    requireAuth: true,
    businessMeaning: 'AI助手回答系统运营问题前的数据上下文。'
  },
  {
    name: '接口请求证据',
    path: '/api/integrations/provider-requests?page=1&pageSize=30',
    requireAuth: true,
    businessMeaning: '第三方接口联调、连接测试和失败排查证据。'
  }
];

let token = '';
let baseUrl = baseUrlFromEnv.replace(/\/$/, '');
let localServer: Server | undefined;

function positiveInt(value: string | undefined, fallback: number) {
  const parsed = Number(value);
  return Number.isFinite(parsed) && parsed > 0 ? Math.floor(parsed) : fallback;
}

async function listen(server: Server): Promise<string> {
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const address = server.address();
  if (!address || typeof address === 'string') throw new Error('无法获取本地 load check server 地址');
  return `http://127.0.0.1:${address.port}`;
}

async function resolveBaseUrl() {
  if (baseUrl) return;
  const app = await createServerAppAsync();
  localServer = createServer(app.handle);
  baseUrl = await listen(localServer);
}

async function closeLocalServer() {
  if (!localServer?.listening) return;
  await new Promise<void>((resolve, reject) => {
    localServer?.close((error) => (error ? reject(error) : resolve()));
  });
}

function loginPayload() {
  const userId = process.env.PRODUCTION_LOAD_USER_ID || process.env.PRODUCTION_SMOKE_USER_ID || process.env.LOAD_USER_ID || process.env.SMOKE_USER_ID || '';
  const password = process.env.PRODUCTION_LOAD_PASSWORD || process.env.PRODUCTION_SMOKE_PASSWORD || process.env.LOAD_PASSWORD || process.env.SMOKE_PASSWORD || '';
  if (expectProduction) {
    if (!userId || !password) {
      throw new Error('生产负载冒烟必须设置 PRODUCTION_LOAD_USER_ID/PRODUCTION_LOAD_PASSWORD，或复用 PRODUCTION_SMOKE_USER_ID/PRODUCTION_SMOKE_PASSWORD。');
    }
    return { userId, password };
  }
  return userId && password ? { userId, password } : { role: process.env.LOAD_ROLE || 'boss' };
}

async function request<T = unknown>(urlPath: string, options: RequestInit = {}): Promise<HttpResult<T>> {
  const startedAt = Date.now();
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), requestTimeoutMs);
  try {
    const response = await fetch(`${baseUrl}${urlPath}`, {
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
    const ok = response.status >= 200 && response.status < 300 && body.success !== false;
    return {
      status: response.status,
      body,
      durationMs: Date.now() - startedAt,
      ok,
      error: ok ? undefined : `${response.status} ${body.errorCode || body.message || text || 'request failed'}`
    };
  } catch (error) {
    return {
      status: 0,
      body: { success: false, message: error instanceof Error ? error.message : String(error) },
      durationMs: Date.now() - startedAt,
      ok: false,
      error: error instanceof Error ? error.message : String(error)
    };
  } finally {
    clearTimeout(timeout);
  }
}

async function login() {
  const login = await request<{ token?: string }>('/api/auth/login', {
    method: 'POST',
    body: JSON.stringify(loginPayload())
  });
  if (!login.ok || !login.body.data?.token) {
    throw new Error(`登录失败：${login.error || login.body.message || 'missing token'}`);
  }
  token = String(login.body.data.token);
}

function percentile(values: number[], ratio: number) {
  if (!values.length) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  return sorted[Math.max(0, Math.ceil(sorted.length * ratio) - 1)];
}

function summarize(endpoint: EndpointCase, results: HttpResult[]): EndpointReport {
  const durations = results.map((item) => item.durationMs);
  const success = results.filter((item) => item.ok).length;
  const failed = results.length - success;
  const avg = durations.length ? durations.reduce((sum, item) => sum + item, 0) / durations.length : 0;
  const p95 = percentile(durations, 0.95);
  const p99 = percentile(durations, 0.99);
  const errorRate = results.length ? failed / results.length : 1;
  const status: CheckStatus = failed > 0 && errorRate > maxErrorRate ? 'fail' : p95 > p95ThresholdMs ? 'warning' : 'pass';
  return {
    name: endpoint.name,
    path: endpoint.path,
    status,
    total: results.length,
    success,
    failed,
    minMs: Math.min(...durations),
    avgMs: Math.round(avg),
    p95Ms: p95,
    p99Ms: p99,
    maxMs: Math.max(...durations),
    errorSamples: [...new Set(results.filter((item) => !item.ok).map((item) => item.error || 'unknown'))].slice(0, 3)
  };
}

async function runEndpoint(endpoint: EndpointCase) {
  const results: HttpResult[] = [];
  await request(endpoint.path);
  for (let round = 0; round < rounds; round += 1) {
    const batch = await Promise.all(Array.from({ length: concurrency }, () => request(endpoint.path)));
    results.push(...batch);
  }
  return summarize(endpoint, results);
}

function printReport(reports: EndpointReport[]) {
  console.log('\nProduction load check report');
  console.log(`baseUrl=${baseUrl}`);
  console.log(`mode=${expectProduction ? 'production' : 'dry-run'}, concurrency=${concurrency}, rounds=${rounds}, p95ThresholdMs=${p95ThresholdMs}, maxErrorRate=${maxErrorRate}`);
  endpointCases.forEach((endpoint, index) => {
    const item = reports[index];
    const prefix = item.status === 'pass' ? 'PASS' : item.status === 'warning' ? 'WARN' : 'FAIL';
    console.log(`[${prefix}] ${item.name}: success=${item.success}/${item.total}, avg=${item.avgMs}ms, p95=${item.p95Ms}ms, p99=${item.p99Ms}ms, max=${item.maxMs}ms`);
    console.log(`      ${endpoint.businessMeaning}`);
    if (item.errorSamples.length) console.log(`      errors=${item.errorSamples.join(' | ')}`);
  });
}

function maybeWriteReport(reports: EndpointReport[]) {
  if (!reportFile) return;
  const outputPath = path.resolve(process.cwd(), reportFile);
  const failed = reports.filter((item) => item.status === 'fail');
  const warnings = reports.filter((item) => item.status === 'warning');
  mkdirSync(path.dirname(outputPath), { recursive: true });
  writeFileSync(
    outputPath,
    JSON.stringify(
      {
        generatedAt: new Date().toISOString(),
        status: failed.length > 0 ? 'fail' : 'pass',
        baseUrl,
        expectProduction,
        concurrency,
        rounds,
        p95ThresholdMs,
        maxErrorRate,
        summary: {
          pass: reports.filter((item) => item.status === 'pass').length,
          warning: warnings.length,
          fail: failed.length
        },
        reports
      },
      null,
      2
    )
  );
  console.log(`reportFile=${outputPath}`);
}

async function main() {
  try {
    await resolveBaseUrl();
    const health = await request('/api/health');
    if (!health.ok) throw new Error(`健康检查失败：${health.error || health.body.message}`);
    await login();

    const reports: EndpointReport[] = [];
    for (const endpoint of endpointCases) {
      reports.push(await runEndpoint(endpoint));
    }
    printReport(reports);
    maybeWriteReport(reports);

    const failed = reports.filter((item) => item.status === 'fail');
    const warnings = reports.filter((item) => item.status === 'warning');
    if (failed.length > 0) {
      console.error(`\nProduction load check failed: ${failed.length} failed, ${warnings.length} warning.`);
      process.exit(1);
    }
    console.log(`\nProduction load check passed: ${reports.length} endpoint groups, ${warnings.length} warning.`);
    console.log(`Mark evidence after target-environment pass: LOAD_TEST_PASSED_AT=${new Date().toISOString()}`);
  } finally {
    await closeLocalServer();
  }
}

main().catch(async (error) => {
  await closeLocalServer();
  console.error(error instanceof Error ? error.message : String(error));
  process.exit(1);
});
