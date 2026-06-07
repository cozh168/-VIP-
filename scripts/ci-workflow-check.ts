import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';

type CheckStatus = 'PASS' | 'FAIL';

interface WorkflowCheck {
  name: string;
  status: CheckStatus;
  detail: string;
  nextAction?: string;
}

interface CiWorkflowReport {
  generatedAt: string;
  checks: WorkflowCheck[];
  summary: {
    pass: number;
    fail: number;
  };
}

const root = process.cwd();
const reportsRoot = path.resolve(root, process.env.CI_WORKFLOW_REPORT_DIR || 'reports');
const reportFile = path.join(reportsRoot, 'ci-workflow-check-latest.json');
const qualityWorkflow = '.github/workflows/quality-gates.yml';
const targetWorkflow = '.github/workflows/target-go-live.yml';

function resolve(relativePath: string) {
  return path.resolve(root, relativePath);
}

function read(relativePath: string) {
  return readFileSync(resolve(relativePath), 'utf8');
}

function add(checks: WorkflowCheck[], check: WorkflowCheck) {
  checks.push(check);
}

function requireFragments(checks: WorkflowCheck[], name: string, content: string, fragments: string[], nextAction: string) {
  const missing = fragments.filter((fragment) => !content.includes(fragment));
  add(checks, {
    name,
    status: missing.length ? 'FAIL' : 'PASS',
    detail: missing.length ? `缺少 ${missing.join('、')}` : `已覆盖 ${fragments.length} 个关键片段。`,
    nextAction: missing.length ? nextAction : undefined
  });
}

const checks: WorkflowCheck[] = [];

add(checks, {
  name: '正式质量门禁工作流文件',
  status: existsSync(resolve(qualityWorkflow)) ? 'PASS' : 'FAIL',
  detail: existsSync(resolve(qualityWorkflow)) ? `${qualityWorkflow} 已存在。` : `${qualityWorkflow} 不存在。`,
  nextAction: existsSync(resolve(qualityWorkflow)) ? undefined : '补充 push/pull_request/workflow_dispatch 质量门禁工作流。'
});

add(checks, {
  name: '目标环境验收工作流文件',
  status: existsSync(resolve(targetWorkflow)) ? 'PASS' : 'FAIL',
  detail: existsSync(resolve(targetWorkflow)) ? `${targetWorkflow} 已存在。` : `${targetWorkflow} 不存在。`,
  nextAction: existsSync(resolve(targetWorkflow)) ? undefined : '补充 workflow_dispatch 目标环境严格验收工作流。'
});

if (existsSync(resolve(qualityWorkflow))) {
  const content = read(qualityWorkflow);
  requireFragments(
    checks,
    '正式质量门禁工作流能力',
    content,
    [
      'pull_request',
      'workflow_dispatch',
      'node-version: 22',
      'npm ci',
      'npm run go-live:check',
      'npm run release:evidence',
      'npm run release:finalize',
      'npm run release:verify',
      'npm run release:smoke',
      'npm run release:attest',
      'actions/upload-artifact',
      'reports/**',
      'release/*.tar.gz'
    ],
    '质量门禁必须能安装依赖、执行本地 go-live:check、生成证据包并上传报告/发布包。'
  );
}

if (existsSync(resolve(targetWorkflow))) {
  const content = read(targetWorkflow);
  requireFragments(
    checks,
    '目标环境验收工作流能力',
    content,
    [
      'workflow_dispatch',
      'node-version: 22',
      'npm ci',
      'npm run go-live:target-check',
      'APP_MODE: production',
      'DATABASE_URL',
      'PRODUCTION_SMOKE_BASE_URL',
      'PRODUCTION_LOAD_BASE_URL',
      'TICNOTE_ANALYSIS_CALLBACK_TOKEN',
      'TARGET_DATA_IMPORT_BASE_URL',
      'TARGET_DATA_IMPORT_PASSED_AT',
      'POS_PROVIDER_PROXY_URL',
      'CRM_PROVIDER_PROXY_URL',
      'WECOM_PROVIDER_PROXY_URL',
      'TICNOTE_PROVIDER_PROXY_URL',
      'SMS_PROVIDER_PROXY_URL',
      'PAYMENT_PROVIDER_PROXY_URL',
      'npm run target:evidence-pack',
      'actions/upload-artifact',
      'reports/**'
    ],
    '目标环境验收必须能通过 GitHub Secrets 注入数据库、回调密钥、验收账号和六类 provider proxy。'
  );
}

const report: CiWorkflowReport = {
  generatedAt: new Date().toISOString(),
  checks,
  summary: {
    pass: checks.filter((check) => check.status === 'PASS').length,
    fail: checks.filter((check) => check.status === 'FAIL').length
  }
};

mkdirSync(reportsRoot, { recursive: true });
writeFileSync(reportFile, `${JSON.stringify(report, null, 2)}\n`, 'utf8');

console.log('\nCI workflow check');
for (const check of checks) {
  console.log(`[${check.status}] ${check.name}: ${check.detail}`);
  if (check.nextAction) console.log(`        next=${check.nextAction}`);
}
console.log(`report=${path.relative(root, reportFile)}`);
if (report.summary.fail > 0) {
  console.error(`CI workflow check failed: ${report.summary.fail} failure(s).`);
  process.exit(1);
}
console.log(`CI workflow check passed: ${report.summary.pass} checks.`);
console.log(`CI_WORKFLOW_CHECK_PASSED_AT=${report.generatedAt}`);
