import { spawn, spawnSync } from 'node:child_process';
import { createServer } from 'node:net';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';

interface ContractReport {
  generatedAt?: string;
  checks?: Array<{ status?: string }>;
}

interface StubCheckReport {
  generatedAt: string;
  proxyUrl: string;
  contractReportFile: string;
  status: 'pass' | 'fail';
  exitCode: number | null;
  summary: {
    total: number;
    pass: number;
    warning: number;
    fail: number;
    skipped: number;
  };
}

const root = process.cwd();
const reportsRoot = path.resolve(root, process.env.PROVIDER_CONTRACT_STUB_REPORT_DIR || 'reports');
const reportFile = path.join(reportsRoot, 'provider-contract-stub-check-latest.json');
const contractReportFile = path.join(reportsRoot, 'provider-contract-stub-contract.json');

function proxyUrlEnvNames() {
  return [
    'POS_PROVIDER_PROXY_URL',
    'CRM_PROVIDER_PROXY_URL',
    'WECOM_PROVIDER_PROXY_URL',
    'TICNOTE_PROVIDER_PROXY_URL',
    'SMS_PROVIDER_PROXY_URL',
    'PAYMENT_PROVIDER_PROXY_URL'
  ];
}

function freePort() {
  return new Promise<number>((resolve, reject) => {
    const server = createServer();
    server.once('error', reject);
    server.listen(0, '127.0.0.1', () => {
      const address = server.address();
      server.close(() => {
        if (address && typeof address === 'object') resolve(address.port);
        else reject(new Error('无法获取本地空闲端口。'));
      });
    });
  });
}

async function waitForStub(proxyUrl: string, isExited: () => boolean) {
  const deadline = Date.now() + 8000;
  let lastError = '';
  while (Date.now() < deadline) {
    if (isExited()) throw new Error('provider stub 在就绪前已退出。');
    try {
      const response = await fetch(`${proxyUrl}/health?provider=contract-stub-check`);
      if (response.ok) return;
      lastError = `HTTP ${response.status}`;
    } catch (error) {
      lastError = error instanceof Error ? error.message : String(error);
    }
    await new Promise((resolve) => setTimeout(resolve, 150));
  }
  throw new Error(`provider stub 8秒内未就绪：${lastError}`);
}

function summarizeContractReport(): StubCheckReport['summary'] {
  if (!existsSync(contractReportFile)) {
    return { total: 0, pass: 0, warning: 0, fail: 0, skipped: 0 };
  }
  const report = JSON.parse(readFileSync(contractReportFile, 'utf8')) as ContractReport;
  const checks = report.checks || [];
  return {
    total: checks.length,
    pass: checks.filter((item) => item.status === 'pass').length,
    warning: checks.filter((item) => item.status === 'warning').length,
    fail: checks.filter((item) => item.status === 'fail').length,
    skipped: checks.filter((item) => item.status === 'skipped').length
  };
}

function writeReport(report: StubCheckReport) {
  mkdirSync(reportsRoot, { recursive: true });
  writeFileSync(reportFile, `${JSON.stringify(report, null, 2)}\n`, 'utf8');
}

async function main() {
  const port = Number(process.env.PROVIDER_CONTRACT_STUB_PORT || await freePort());
  const proxyUrl = `http://127.0.0.1:${port}`;
  let stubExited = false;
  const stub = spawn('npx', ['tsx', 'scripts/provider-proxy-stub.ts'], {
    cwd: root,
    stdio: 'inherit',
    env: {
      ...process.env,
      PROVIDER_PROXY_STUB_PORT: String(port)
    }
  });
  stub.once('exit', () => {
    stubExited = true;
  });

  let status: StubCheckReport['status'] = 'fail';
  let exitCode: number | null = null;
  try {
    await waitForStub(proxyUrl, () => stubExited);
    const env: NodeJS.ProcessEnv = {
      ...process.env,
      PROVIDER_CONTRACT_STRICT: 'true',
      PROVIDER_CONTRACT_INCLUDE_OPTIONAL: 'true',
      PROVIDER_CONTRACT_REPORT_FILE: contractReportFile,
      PROVIDER_PROXY_TIMEOUT_MS: process.env.PROVIDER_PROXY_TIMEOUT_MS || '3000'
    };
    for (const name of proxyUrlEnvNames()) {
      env[name] = proxyUrl;
    }
    const result = spawnSync('npm', ['run', 'provider:contract-check'], {
      cwd: root,
      stdio: 'inherit',
      env
    });
    exitCode = result.status;
    status = result.status === 0 ? 'pass' : 'fail';
  } finally {
    stub.kill('SIGTERM');
    const summary = summarizeContractReport();
    const report: StubCheckReport = {
      generatedAt: new Date().toISOString(),
      proxyUrl,
      contractReportFile: path.relative(root, contractReportFile),
      status,
      exitCode,
      summary
    };
    writeReport(report);
    console.log('\nProvider contract stub check');
    console.log(`status=${report.status}`);
    console.log(`proxyUrl=${report.proxyUrl}`);
    console.log(`checks=${summary.total}, pass=${summary.pass}, warning=${summary.warning}, fail=${summary.fail}, skipped=${summary.skipped}`);
    console.log(`report=${path.relative(root, reportFile)}`);
    if (status === 'pass') console.log(`PROVIDER_CONTRACT_STUB_PASSED_AT=${report.generatedAt}`);
  }
  if (status !== 'pass') process.exit(1);
}

main().catch((error) => {
  console.error(error instanceof Error ? error.message : String(error));
  process.exit(1);
});
