import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';

type CheckStatus = 'pass' | 'warning' | 'blocker';

interface CheckItem {
  id: string;
  status: CheckStatus;
  title: string;
  detail: string;
  nextAction?: string;
}

const root = process.cwd();
const reportFile = process.env.PREPROD_DEPLOYMENT_REPORT_FILE?.trim() || 'reports/preprod-deployment-check-latest.json';
const checks: CheckItem[] = [];

function add(item: CheckItem) {
  checks.push(item);
}

function read(relativePath: string) {
  return readFileSync(path.resolve(root, relativePath), 'utf8');
}

function exists(relativePath: string) {
  return existsSync(path.resolve(root, relativePath));
}

function includesAll(content: string, fragments: string[]) {
  return fragments.filter((fragment) => !content.includes(fragment));
}

function checkRequiredFile(relativePath: string, title: string) {
  const ok = exists(relativePath);
  add({
    id: `file:${relativePath}`,
    status: ok ? 'pass' : 'blocker',
    title,
    detail: ok ? `${relativePath} 已存在。` : `${relativePath} 不存在。`,
    nextAction: ok ? undefined : `创建 ${relativePath}。`
  });
  return ok;
}

function parseEnvExample(content: string) {
  const entries = new Map<string, string>();
  content.split(/\r?\n/).forEach((line) => {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith('#')) return;
    const index = trimmed.indexOf('=');
    if (index < 0) return;
    entries.set(trimmed.slice(0, index), trimmed.slice(index + 1));
  });
  return entries;
}

function checkDockerfile() {
  if (!checkRequiredFile('Dockerfile', '应用容器镜像文件')) return;
  const content = read('Dockerfile');
  const missing = includesAll(content, [
    'FROM node:22-bookworm-slim AS deps',
    'npm ci',
    'npm run build',
    'SERVE_STATIC_FRONTEND=true',
    'COPY --from=build /app/dist ./dist',
    'CMD ["npm", "run", "server:start"]'
  ]);
  add({
    id: 'dockerfile-contract',
    status: missing.length ? 'blocker' : 'pass',
    title: 'Dockerfile生产运行契约',
    detail: missing.length ? `缺少 ${missing.join('、')}` : '已包含依赖安装、前端构建、静态资源和后端启动。',
    nextAction: missing.length ? '修复 Dockerfile，保证容器可同时提供前端和 /api。' : undefined
  });
}

function checkCompose() {
  if (!checkRequiredFile('docker-compose.preprod.yml', '预生产compose文件')) return;
  const content = read('docker-compose.preprod.yml');
  const missing = includesAll(content, [
    'postgres:16-alpine',
    'laoyou_vip_postgres',
    'DATABASE_URL: postgres://',
    'APP_MODE: production',
    'VITE_APP_MODE: production',
    'EXTERNAL_PROVIDER_MODE: real',
	    'SESSION_SECRET: ${SESSION_SECRET:?set SESSION_SECRET}',
	    'PAYMENT_CALLBACK_TOKEN: ${PAYMENT_CALLBACK_TOKEN:?set PAYMENT_CALLBACK_TOKEN}',
	    'SMS_CALLBACK_TOKEN: ${SMS_CALLBACK_TOKEN:?set SMS_CALLBACK_TOKEN}',
	    'TICNOTE_ANALYSIS_CALLBACK_TOKEN: ${TICNOTE_ANALYSIS_CALLBACK_TOKEN:?set TICNOTE_ANALYSIS_CALLBACK_TOKEN}',
	    'POS_PROVIDER_PROXY_URL',
    'PAYMENT_PROVIDER_PROXY_URL',
    'healthcheck:'
  ]);
  add({
    id: 'compose-contract',
    status: missing.length ? 'blocker' : 'pass',
    title: 'compose预生产契约',
    detail: missing.length ? `缺少 ${missing.join('、')}` : '已包含 PostgreSQL、应用服务、生产变量、provider proxy 和健康检查。',
    nextAction: missing.length ? '补齐 docker-compose.preprod.yml 中的生产运行变量和健康检查。' : undefined
  });
  add({
    id: 'compose-secret-boundary',
    status: /password123|changeme|secret123|AKIA|CorpSecret|accessKeySecret/i.test(content) ? 'blocker' : 'pass',
    title: 'compose密钥边界',
    detail: 'compose 文件未发现常见明文密钥样式。',
    nextAction: '不要在 compose 文件中写真实数据库密码、支付密钥、短信密钥或企业微信 Secret。'
  });
}

function checkEnvExample() {
  if (!checkRequiredFile('.env.preprod.example', '预生产环境变量样例')) return;
  const content = read('.env.preprod.example');
  const entries = parseEnvExample(content);
  const required = [
    'POSTGRES_PASSWORD',
	    'SESSION_SECRET',
	    'PAYMENT_CALLBACK_TOKEN',
	    'SMS_CALLBACK_TOKEN',
	    'TICNOTE_ANALYSIS_CALLBACK_TOKEN',
	    'REAL_POS_PROVIDER_ENABLED',
    'REAL_CRM_PROVIDER_ENABLED',
    'REAL_WECOM_PROVIDER_ENABLED',
    'REAL_TICNOTE_PROVIDER_ENABLED',
    'REAL_SMS_PROVIDER_ENABLED',
    'REAL_PAYMENT_PROVIDER_ENABLED',
    'REAL_LLM_PROVIDER_ENABLED',
    'BAILIAN_API_KEY',
    'BAILIAN_OPENAI_BASE_URL',
    'BAILIAN_MODEL',
    'PRODUCTION_SMOKE_BASE_URL',
    'PRODUCTION_SMOKE_USER_ID',
    'PRODUCTION_SMOKE_PASSWORD'
  ];
  const missing = required.filter((key) => !entries.has(key));
  add({
    id: 'preprod-env-required-keys',
    status: missing.length ? 'blocker' : 'pass',
    title: '预生产环境变量完整性',
    detail: missing.length ? `缺少 ${missing.join('、')}` : `已包含 ${required.length} 个关键变量。`,
    nextAction: missing.length ? '补齐 .env.preprod.example。' : undefined
  });
  const unsafe = [...entries.entries()].filter(([key, value]) => {
    if (!/(PASSWORD|SECRET|TOKEN)$/i.test(key)) return false;
    return Boolean(value && !/replace|example|your-|^$/i.test(value));
  });
  add({
    id: 'preprod-env-no-real-secret',
    status: unsafe.length ? 'blocker' : 'pass',
    title: '预生产样例不含真实密钥',
    detail: unsafe.length ? `疑似真实密钥：${unsafe.map(([key]) => key).join('、')}` : '样例中密钥字段均为占位值或空值。',
    nextAction: unsafe.length ? '移除样例文件中的真实密钥。' : undefined
  });
}

function checkProviderContractArtifacts() {
  if (checkRequiredFile('docs/provider-proxy-openapi.yaml', 'provider proxy OpenAPI契约')) {
    const content = read('docs/provider-proxy-openapi.yaml');
    const missing = includesAll(content, ['/health', '/sync', '/wecom/send', '/sms/send', '/payment/orders', '/payment/status', 'dryRun', 'contractCheck', 'idempotencyKey']);
    add({
      id: 'provider-openapi-contract',
      status: missing.length ? 'blocker' : 'pass',
      title: 'provider OpenAPI能力覆盖',
      detail: missing.length ? `缺少 ${missing.join('、')}` : '已覆盖 health、sync、企微、短信、支付下单、支付查询和 dry-run/idempotency。',
      nextAction: missing.length ? '补齐 provider OpenAPI 契约。' : undefined
    });
  }
  if (checkRequiredFile('scripts/provider-proxy-stub.ts', 'provider proxy本地stub')) {
    const content = read('scripts/provider-proxy-stub.ts');
    const missing = includesAll(content, ['PROVIDER_PROXY_STUB_PORT', 'dryRun', 'idempotencyKey', '/wecom/send', '/sms/send', '/payment/orders', '/payment/status']);
    add({
      id: 'provider-stub-contract',
      status: missing.length ? 'blocker' : 'pass',
      title: 'provider stub能力覆盖',
      detail: missing.length ? `缺少 ${missing.join('、')}` : 'stub 已覆盖核心 proxy 端点，并默认拒绝非 dry-run 请求。',
      nextAction: missing.length ? '补齐 provider stub。' : undefined
    });
  }
}

function checkDocumentation() {
  const docs = [
    ['docs/production-deployment.md', ['docker compose --env-file .env.preprod', 'go-live:target-check', '预生产容器部署包']],
    ['docs/provider-integration-checklist.md', ['docs/provider-proxy-openapi.yaml', 'npm run provider:stub', 'dryRun: true']]
  ] as const;
  docs.forEach(([file, fragments]) => {
    if (!checkRequiredFile(file, `${file}文档`)) return;
    const missing = includesAll(read(file), [...fragments]);
    add({
      id: `doc:${file}`,
      status: missing.length ? 'blocker' : 'pass',
      title: `${file}实施说明`,
      detail: missing.length ? `缺少 ${missing.join('、')}` : '文档已覆盖预生产部署和provider联调说明。',
      nextAction: missing.length ? `补齐 ${file}。` : undefined
    });
  });
}

function checkPackageScripts() {
  const packageJson = JSON.parse(read('package.json')) as { scripts?: Record<string, string> };
  const required = {
    'preprod:check': 'preprod-deployment-check.ts',
    'provider:stub': 'provider-proxy-stub.ts',
    'provider:contract-check': 'provider-contract-check.ts',
    'go-live:target-check': 'target-go-live-check.ts'
  };
  const missing = Object.entries(required).filter(([name, fragment]) => !packageJson.scripts?.[name]?.includes(fragment));
  add({
    id: 'package-preprod-scripts',
    status: missing.length ? 'blocker' : 'pass',
    title: '预生产相关npm命令',
    detail: missing.length ? `缺少 ${missing.map(([name]) => name).join('、')}` : '预生产检查、provider stub、provider契约和目标验收命令均已配置。',
    nextAction: missing.length ? '补齐 package.json scripts。' : undefined
  });
  const goLive = packageJson.scripts?.['go-live:check'] || '';
  add({
    id: 'go-live-includes-preprod-check',
    status: goLive.includes('npm run preprod:check') ? 'pass' : 'blocker',
    title: '本地一键门禁包含预生产包校验',
    detail: goLive.includes('npm run preprod:check') ? 'go-live:check 已纳入 preprod:check。' : 'go-live:check 未纳入 preprod:check。',
    nextAction: '将 npm run preprod:check 加入 go-live:check。'
  });
}

function printReport() {
  const blockers = checks.filter((item) => item.status === 'blocker');
  const warnings = checks.filter((item) => item.status === 'warning');
  console.log('\nPreproduction deployment package check');
  checks.forEach((item) => {
    const prefix = item.status === 'pass' ? 'PASS' : item.status === 'warning' ? 'WARN' : 'BLOCK';
    console.log(`[${prefix}] ${item.title}: ${item.detail}`);
    if (item.status !== 'pass' && item.nextAction) console.log(`        next=${item.nextAction}`);
  });
  if (reportFile) {
    mkdirSync(path.dirname(path.resolve(root, reportFile)), { recursive: true });
    writeFileSync(
      path.resolve(root, reportFile),
      `${JSON.stringify(
        {
          generatedAt: new Date().toISOString(),
          status: blockers.length > 0 ? 'fail' : 'pass',
          summary: {
            pass: checks.filter((item) => item.status === 'pass').length,
            warning: warnings.length,
            blocker: blockers.length
          },
          checks
        },
        null,
        2
      )}\n`,
      'utf8'
    );
  }
  if (blockers.length > 0) {
    console.error(`\nPreproduction deployment package check failed: ${blockers.length} blocker, ${warnings.length} warning.`);
    process.exit(1);
  }
  console.log(`\nPreproduction deployment package check passed: ${checks.length} checks, ${warnings.length} warning.`);
  console.log(`Mark evidence after pass: PREPROD_DEPLOYMENT_CHECK_PASSED_AT=${new Date().toISOString()}`);
}

checkDockerfile();
checkCompose();
checkEnvExample();
checkProviderContractArtifacts();
checkDocumentation();
checkPackageScripts();
printReport();
