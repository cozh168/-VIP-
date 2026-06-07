import { mkdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';

type EnvMap = NodeJS.ProcessEnv;

interface PreflightItem {
  name: string;
  ok: boolean;
  detail: string;
  nextAction?: string;
}

interface Step {
  name: string;
  script: string;
  env: Record<string, string>;
  passedAtEnv?: string;
}

interface StepResult {
  name: string;
  script: string;
  status: 'pending' | 'pass' | 'fail';
  evidenceEnv?: string;
  evidenceValue?: string;
  error?: string;
}

interface TargetGoLiveReport {
  generatedAt: string;
  status: 'preflight_failed' | 'failed' | 'pass';
  preflight: PreflightItem[];
  summary: {
    preflightTotal: number;
    preflightPassed: number;
    preflightBlocked: number;
    stepsTotal: number;
    stepsPassed: number;
    stepsFailed: number;
  };
  steps: StepResult[];
  nextActions: string[];
}

const providerProxyKeys = [
  'POS_PROVIDER_PROXY_URL',
  'CRM_PROVIDER_PROXY_URL',
  'WECOM_PROVIDER_PROXY_URL',
  'TICNOTE_PROVIDER_PROXY_URL',
  'SMS_PROVIDER_PROXY_URL',
  'PAYMENT_PROVIDER_PROXY_URL'
];

const providerEnabledKeys = [
  'REAL_POS_PROVIDER_ENABLED',
  'REAL_CRM_PROVIDER_ENABLED',
  'REAL_WECOM_PROVIDER_ENABLED',
  'REAL_TICNOTE_PROVIDER_ENABLED',
  'REAL_SMS_PROVIDER_ENABLED',
  'REAL_PAYMENT_PROVIDER_ENABLED'
];

const reportDir = path.resolve(process.cwd(), process.env.RELEASE_EVIDENCE_DIR || 'reports');
const latestJson = path.join(reportDir, 'target-go-live-check-latest.json');
const latestMarkdown = path.join(reportDir, 'target-go-live-check-latest.md');
const now = new Date().toISOString();
const npmBin = process.platform === 'win32' ? 'npm.cmd' : 'npm';

function env(name: string, envMap: EnvMap = process.env) {
  return envMap[name]?.trim();
}

function isPostgresUrl(value?: string) {
  return Boolean(value && /^postgres(ql)?:\/\//.test(value));
}

function isHttpsUrl(value?: string) {
  return Boolean(value && /^https:\/\//.test(value));
}

function isLongEnough(value: string | undefined, minLength: number) {
  return Boolean(value && value.length >= minLength && !/replace|example|placeholder|changeme|xxx/i.test(value));
}

function addPreflight(items: PreflightItem[], item: PreflightItem) {
  items.push(item);
}

function buildPreflight(envMap: EnvMap): PreflightItem[] {
  const items: PreflightItem[] = [];
  addPreflight(items, {
    name: '本地一键门禁通过标记',
    ok: Boolean(env('GO_LIVE_CHECK_PASSED_AT', envMap)),
    detail: `GO_LIVE_CHECK_PASSED_AT=${env('GO_LIVE_CHECK_PASSED_AT', envMap) || 'unset'}`,
    nextAction: '先在当前交付版本执行 npm run go-live:check，通过后设置 GO_LIVE_CHECK_PASSED_AT。'
  });
  addPreflight(items, {
    name: '生产运行模式',
    ok: env('APP_MODE', envMap) === 'production' && env('VITE_APP_MODE', envMap) === 'production',
    detail: `APP_MODE=${env('APP_MODE', envMap) || 'unset'}，VITE_APP_MODE=${env('VITE_APP_MODE', envMap) || 'unset'}`,
    nextAction: '设置 APP_MODE=production 和 VITE_APP_MODE=production。'
  });
  addPreflight(items, {
    name: 'Node生产模式',
    ok: env('NODE_ENV', envMap) === 'production',
    detail: `NODE_ENV=${env('NODE_ENV', envMap) || 'unset'}`,
    nextAction: '设置 NODE_ENV=production。'
  });
  addPreflight(items, {
    name: 'PostgreSQL数据库',
    ok: isPostgresUrl(env('DATABASE_URL', envMap)),
    detail: env('DATABASE_URL', envMap) ? 'DATABASE_URL 已配置 postgres 地址。' : 'DATABASE_URL 未配置。',
    nextAction: '设置 DATABASE_URL=postgres://...。'
  });
  addPreflight(items, {
    name: '外部接口真实模式',
    ok: env('EXTERNAL_PROVIDER_MODE', envMap) === 'real',
    detail: `EXTERNAL_PROVIDER_MODE=${env('EXTERNAL_PROVIDER_MODE', envMap) || 'unset'}`,
    nextAction: '设置 EXTERNAL_PROVIDER_MODE=real。'
  });
  addPreflight(items, {
    name: '会话密钥',
    ok: isLongEnough(env('SESSION_SECRET', envMap), 32),
    detail: env('SESSION_SECRET', envMap) ? `SESSION_SECRET 长度 ${env('SESSION_SECRET', envMap)?.length}` : 'SESSION_SECRET 未配置。',
    nextAction: '设置不少于 32 位的 SESSION_SECRET。'
  });
	  addPreflight(items, {
	    name: '回调token',
	    ok: isLongEnough(env('PAYMENT_CALLBACK_TOKEN', envMap), 16) && isLongEnough(env('SMS_CALLBACK_TOKEN', envMap), 16) && isLongEnough(env('TICNOTE_ANALYSIS_CALLBACK_TOKEN', envMap), 16),
	    detail: `PAYMENT_CALLBACK_TOKEN=${env('PAYMENT_CALLBACK_TOKEN', envMap) ? 'set' : 'unset'}，SMS_CALLBACK_TOKEN=${env('SMS_CALLBACK_TOKEN', envMap) ? 'set' : 'unset'}，TICNOTE_ANALYSIS_CALLBACK_TOKEN=${env('TICNOTE_ANALYSIS_CALLBACK_TOKEN', envMap) ? 'set' : 'unset'}`,
	    nextAction: '设置支付、短信和TicNote对话分析回调校验 token。'
	  });
  addPreflight(items, {
    name: '生产服务地址',
    ok: isHttpsUrl(env('PRODUCTION_SMOKE_BASE_URL', envMap)),
    detail: `PRODUCTION_SMOKE_BASE_URL=${env('PRODUCTION_SMOKE_BASE_URL', envMap) || 'unset'}`,
    nextAction: '设置 HTTPS 的 PRODUCTION_SMOKE_BASE_URL，避免严格验收误启动本地服务。'
  });
  addPreflight(items, {
    name: '生产验收账号',
    ok: Boolean(env('PRODUCTION_SMOKE_USER_ID', envMap) && env('PRODUCTION_SMOKE_PASSWORD', envMap)),
    detail: `PRODUCTION_SMOKE_USER_ID=${env('PRODUCTION_SMOKE_USER_ID', envMap) || 'unset'}，PRODUCTION_SMOKE_PASSWORD=${env('PRODUCTION_SMOKE_PASSWORD', envMap) ? 'set' : 'unset'}`,
    nextAction: '设置真实管理员或验收账号的 PRODUCTION_SMOKE_USER_ID/PRODUCTION_SMOKE_PASSWORD。'
  });
  addPreflight(items, {
    name: '后端任务生成调度',
    ok: env('TASK_GENERATION_SCHEDULER_ENABLED', envMap) === 'true',
    detail: `TASK_GENERATION_SCHEDULER_ENABLED=${env('TASK_GENERATION_SCHEDULER_ENABLED', envMap) || 'unset'}`,
    nextAction: '设置 TASK_GENERATION_SCHEDULER_ENABLED=true，确保会员到期、生日、TicNote下次跟进等任务可自动生成。'
  });
  providerEnabledKeys.forEach((key) => {
    addPreflight(items, {
      name: `${key}开关`,
      ok: env(key, envMap) === 'true',
      detail: `${key}=${env(key, envMap) || 'unset'}`,
      nextAction: `真实接口联调前设置 ${key}=true。`
    });
  });
  providerProxyKeys.forEach((key) => {
    addPreflight(items, {
      name: `${key}代理地址`,
      ok: isHttpsUrl(env(key, envMap)),
      detail: `${key}=${env(key, envMap) || 'unset'}`,
      nextAction: `设置 HTTPS ${key}，并保证代理支持 dryRun/contractCheck/idempotencyKey。`
    });
  });
  return items;
}

function printPreflight(items: PreflightItem[]) {
  console.log('\nTarget go-live preflight');
  items.forEach((item) => {
    console.log(`[${item.ok ? 'PASS' : 'BLOCK'}] ${item.name}: ${item.detail}`);
    if (!item.ok && item.nextAction) console.log(`        next=${item.nextAction}`);
  });
  const blockers = items.filter((item) => !item.ok);
  if (blockers.length > 0) console.error(`\nTarget go-live preflight failed: ${blockers.length} blocker.`);
}

function runStep(step: Step, envMap: EnvMap) {
  console.log(`\n=== ${step.name} ===`);
  const result = spawnSync(npmBin, ['run', step.script], {
    cwd: process.cwd(),
    stdio: 'inherit',
    env: {
      ...envMap,
      ...step.env
    }
  });
  if (result.status !== 0) {
    throw new Error(`${step.name} failed with exit code ${result.status ?? 'unknown'}`);
  }
  if (step.passedAtEnv) {
    envMap[step.passedAtEnv] = new Date().toISOString();
  }
}

function buildReport(status: TargetGoLiveReport['status'], preflight: PreflightItem[], steps: StepResult[], error?: string): TargetGoLiveReport {
  const blocked = preflight.filter((item) => !item.ok);
  const failedSteps = steps.filter((item) => item.status === 'fail');
  return {
    generatedAt: new Date().toISOString(),
    status,
    preflight,
    summary: {
      preflightTotal: preflight.length,
      preflightPassed: preflight.length - blocked.length,
      preflightBlocked: blocked.length,
      stepsTotal: steps.length,
      stepsPassed: steps.filter((item) => item.status === 'pass').length,
      stepsFailed: failedSteps.length
    },
    steps,
    nextActions: [
      ...blocked.map((item) => `${item.name}: ${item.nextAction || item.detail}`),
      ...failedSteps.map((item) => `${item.name}: ${item.error || '查看命令输出和报告文件'}`),
      ...(error ? [`错误：${error}`] : [])
    ]
  };
}

function renderMarkdown(report: TargetGoLiveReport) {
  const lines = [
    '# 老友批萨 VIP 系统目标环境验收报告',
    '',
    `生成时间：${report.generatedAt}`,
    `状态：${report.status}`,
    '',
    `前置项：通过 ${report.summary.preflightPassed}/${report.summary.preflightTotal}，阻塞 ${report.summary.preflightBlocked}`,
    `执行步骤：通过 ${report.summary.stepsPassed}/${report.summary.stepsTotal}，失败 ${report.summary.stepsFailed}`,
    '',
    '## 前置项',
    '',
    '| 项目 | 状态 | 详情 | 下一步 |',
    '| --- | --- | --- | --- |',
    ...report.preflight.map((item) => `| ${item.name} | ${item.ok ? '通过' : '阻塞'} | ${item.detail} | ${item.ok ? '' : item.nextAction || ''} |`),
    '',
    '## 执行步骤',
    '',
    '| 步骤 | 命令 | 状态 | 证据 |',
    '| --- | --- | --- | --- |',
    ...report.steps.map((step) => `| ${step.name} | \`npm run ${step.script}\` | ${step.status} | ${step.evidenceEnv ? `${step.evidenceEnv}=${step.evidenceValue || ''}` : step.error || ''} |`),
    '',
    '## 下一步',
    '',
    ...(report.nextActions.length ? report.nextActions.map((item) => `- ${item}`) : ['- 已通过目标环境严格验收，可进入客户试点验收会。']),
    ''
  ];
  return `${lines.join('\n')}\n`;
}

function writeReport(report: TargetGoLiveReport) {
  mkdirSync(reportDir, { recursive: true });
  writeFileSync(latestJson, `${JSON.stringify(report, null, 2)}\n`, 'utf8');
  writeFileSync(latestMarkdown, renderMarkdown(report), 'utf8');
}

function main() {
  mkdirSync(reportDir, { recursive: true });
  const runtimeEnv: EnvMap = {
    ...process.env,
    PRODUCTION_ENV_STRICT: 'true',
    PRODUCTION_ENV_REQUIRE_PROVIDERS: 'true',
    PROVIDER_CONTRACT_STRICT: 'true',
    PROVIDER_CONTRACT_REPORT_FILE: process.env.PROVIDER_CONTRACT_REPORT_FILE || path.join(reportDir, 'provider-contract-check.json'),
    SMOKE_EXPECT_PRODUCTION: 'true',
    SMOKE_EXPECT_POSTGRES: 'true',
    LOAD_EXPECT_PRODUCTION: 'true',
    LOAD_REPORT_FILE: process.env.LOAD_REPORT_FILE || path.join(reportDir, 'production-load-check.json'),
    PRODUCTION_LOAD_BASE_URL: process.env.PRODUCTION_LOAD_BASE_URL || process.env.PRODUCTION_SMOKE_BASE_URL,
    PRODUCTION_LOAD_USER_ID: process.env.PRODUCTION_LOAD_USER_ID || process.env.PRODUCTION_SMOKE_USER_ID,
    PRODUCTION_LOAD_PASSWORD: process.env.PRODUCTION_LOAD_PASSWORD || process.env.PRODUCTION_SMOKE_PASSWORD,
    TARGET_DATA_IMPORT_EXPECT_PRODUCTION: 'true',
    TARGET_DATA_IMPORT_BASE_URL: process.env.TARGET_DATA_IMPORT_BASE_URL || process.env.PRODUCTION_SMOKE_BASE_URL,
    TARGET_DATA_IMPORT_USER_ID: process.env.TARGET_DATA_IMPORT_USER_ID || process.env.PRODUCTION_SMOKE_USER_ID,
    TARGET_DATA_IMPORT_PASSWORD: process.env.TARGET_DATA_IMPORT_PASSWORD || process.env.PRODUCTION_SMOKE_PASSWORD,
    TARGET_DATA_IMPORT_REPORT_FILE: process.env.TARGET_DATA_IMPORT_REPORT_FILE || path.join(reportDir, 'target-data-import-check.json')
  };

  const preflight = buildPreflight(runtimeEnv);
  printPreflight(preflight);
  const preflightBlockers = preflight.filter((item) => !item.ok);

  const steps: Step[] = [
    {
      name: '生产环境变量严格预检',
      script: 'env:production-check',
      env: {}
    },
    {
      name: '真实provider代理契约检查',
      script: 'provider:contract-check',
      env: {},
      passedAtEnv: 'PROVIDER_CONTRACT_PASSED_AT'
    },
    {
      name: 'PostgreSQL迁移、备份和smoke演练',
      script: 'db:postgres:rehearsal',
      env: {},
      passedAtEnv: 'POSTGRES_REHEARSAL_PASSED_AT'
    },
    {
      name: '首批真实数据导入验收',
      script: 'target:data-import-check',
      env: {},
      passedAtEnv: 'TARGET_DATA_IMPORT_PASSED_AT'
    },
    {
      name: '生产服务smoke验收',
      script: 'smoke:production',
      env: {},
      passedAtEnv: 'PRODUCTION_SMOKE_PASSED_AT'
    },
    {
      name: '生产核心API负载冒烟',
      script: 'load:production',
      env: {},
      passedAtEnv: 'LOAD_TEST_PASSED_AT'
    }
  ];
  const stepResults: StepResult[] = steps.map((step) => ({
    name: step.name,
    script: step.script,
    status: 'pending',
    evidenceEnv: step.passedAtEnv
  }));

  if (preflightBlockers.length > 0) {
    writeReport(buildReport('preflight_failed', preflight, stepResults));
    console.error(`report=${path.relative(process.cwd(), latestMarkdown)}`);
    process.exit(1);
  }

  try {
    steps.forEach((step, index) => {
      runStep(step, runtimeEnv);
      stepResults[index] = {
        name: step.name,
        script: step.script,
        status: 'pass',
        evidenceEnv: step.passedAtEnv,
        evidenceValue: step.passedAtEnv ? runtimeEnv[step.passedAtEnv] : undefined
      };
      writeReport(buildReport('failed', preflight, stepResults));
    });
    runtimeEnv.TARGET_GO_LIVE_CHECK_PASSED_AT = now;
    runStep({
      name: '生成最终交付证据包',
      script: 'release:evidence',
      env: {}
    }, runtimeEnv);
    stepResults.push({
      name: '生成最终交付证据包',
      script: 'release:evidence',
      status: 'pass',
      evidenceEnv: 'TARGET_GO_LIVE_CHECK_PASSED_AT',
      evidenceValue: runtimeEnv.TARGET_GO_LIVE_CHECK_PASSED_AT
    });
    stepResults.push({
      name: '生成目标环境安全证据包',
      script: 'target:evidence-pack',
      status: 'pending'
    });
    writeReport(buildReport('failed', preflight, stepResults));
    runStep({
      name: '生成目标环境安全证据包',
      script: 'target:evidence-pack',
      env: {}
    }, runtimeEnv);
    stepResults[stepResults.length - 1] = {
      name: '生成目标环境安全证据包',
      script: 'target:evidence-pack',
      status: 'pass'
    };
    writeReport(buildReport('pass', preflight, stepResults));
    console.log('\nTarget go-live check passed.');
    console.log(`TARGET_GO_LIVE_CHECK_PASSED_AT=${runtimeEnv.TARGET_GO_LIVE_CHECK_PASSED_AT}`);
    console.log(`report=${path.relative(process.cwd(), latestMarkdown)}`);
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    const pending = stepResults.find((item) => item.status === 'pending');
    if (pending) pending.status = 'fail';
    if (pending) pending.error = message;
    writeReport(buildReport('failed', preflight, stepResults, message));
    console.error(message);
    console.error(`report=${path.relative(process.cwd(), latestMarkdown)}`);
    process.exit(1);
  }
}

main();
