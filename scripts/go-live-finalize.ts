import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';

interface GateReport {
  generatedAt?: string;
  startedAt?: string;
  completedAt?: string;
  status?: string;
  summary?: {
    blocker?: number;
    fail?: number;
  };
}

const root = process.cwd();
const reportDir = path.resolve(root, 'reports');
const outputFile = path.join(reportDir, 'go-live-check-latest.json');
const requiredReports = [
  'reports/ci-workflow-check-latest.json',
  'reports/preprod-deployment-check-latest.json',
  'reports/import-api-rehearsal-latest.json',
  'reports/import-template-check-latest.json',
  'reports/target-data-import-latest.json',
  'reports/release-package-check-latest.json',
  'reports/release-bundle-latest.json',
  'reports/release-bundle-verify-latest.json',
  'reports/release-bundle-smoke-latest.json',
  'reports/provider-contract-stub-check-latest.json',
  'reports/production-load-check-latest.json'
];
const finalReports = [...requiredReports, 'reports/release-final-attestation-latest.json'];

function resolve(relativePath: string) {
  return path.resolve(root, relativePath);
}

function readJson<T>(relativePath: string): T {
  return JSON.parse(readFileSync(resolve(relativePath), 'utf8')) as T;
}

function run(script: string, env: Record<string, string>) {
  const command = process.platform === 'win32' ? 'npm.cmd' : 'npm';
  const result = spawnSync(command, ['run', script], {
    cwd: root,
    stdio: 'inherit',
    env: { ...process.env, ...env }
  });
  if (result.status !== 0) {
    throw new Error(`${script} failed with exit code ${result.status ?? 'unknown'}`);
  }
}

function assertReport(relativePath: string) {
  if (!existsSync(resolve(relativePath))) {
    throw new Error(`缺少 ${relativePath}。go-live:finalize 必须在 go-live:check 全部命令通过后执行。`);
  }
  const report = readJson<GateReport>(relativePath);
  const failed = report.status === 'fail' || Number(report.summary?.blocker || 0) > 0 || Number(report.summary?.fail || 0) > 0;
  if (failed) {
    throw new Error(`${relativePath} 显示失败，不能生成交付通过证据。`);
  }
  return {
    file: relativePath,
    generatedAt: report.generatedAt || 'unknown',
    status: report.status || 'pass'
  };
}

const startedAt = new Date().toISOString();
const inProgressEnv = { GO_LIVE_CHECK_PASSED_AT: startedAt };

requiredReports.map(assertReport);
run('release:finalize', inProgressEnv);
run('release:verify', inProgressEnv);

mkdirSync(reportDir, { recursive: true });
writeFileSync(
  outputFile,
  `${JSON.stringify(
    {
      generatedAt: new Date().toISOString(),
      startedAt,
      status: 'partial',
      command: 'npm run go-live:check',
      phase: 'release-evidence-refresh-before-final-attestation',
      reports: requiredReports.map(assertReport)
    },
    null,
    2
  )}\n`,
  'utf8'
);

run('release:evidence', inProgressEnv);
run('release:finalize', inProgressEnv);
run('release:verify', inProgressEnv);
run('release:smoke', inProgressEnv);
run('release:attest', inProgressEnv);

const completedAt = new Date().toISOString();

writeFileSync(
  outputFile,
  `${JSON.stringify(
    {
      generatedAt: completedAt,
      startedAt,
      completedAt,
      passedAt: completedAt,
      status: 'pass',
      command: 'npm run go-live:check',
      reports: finalReports.map(assertReport)
    },
    null,
    2
  )}\n`,
  'utf8'
);

run('release:evidence', {});

console.log('\nGo-live local gate finalized');
console.log(`GO_LIVE_CHECK_STARTED_AT=${startedAt}`);
console.log(`GO_LIVE_CHECK_PASSED_AT=${completedAt}`);
console.log(`report=${path.relative(root, outputFile)}`);
