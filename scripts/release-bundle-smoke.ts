import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';

interface BundleReport {
  bundleName?: string;
  archiveFile?: string;
}

interface CommandResult {
  command: string;
  status: 'pass' | 'fail';
  durationMs: number;
  exitCode: number | null;
}

interface SmokeReport {
  generatedAt: string;
  archiveFile: string;
  bundleName: string;
  extractRoot: string;
  packageDirectory: string;
  commands: CommandResult[];
  status: 'pass' | 'fail';
}

const root = process.cwd();
const bundleReportFile = process.env.RELEASE_BUNDLE_REPORT || 'reports/release-bundle-latest.json';
const reportsRoot = path.resolve(root, process.env.RELEASE_REPORT_DIR || 'reports');
const reportFile = path.join(reportsRoot, 'release-bundle-smoke-latest.json');
const keepExtracted = process.env.RELEASE_BUNDLE_SMOKE_KEEP === 'true';

function resolve(relativePath: string) {
  return path.resolve(root, relativePath);
}

function readJson<T>(relativePath: string): T {
  return JSON.parse(readFileSync(resolve(relativePath), 'utf8')) as T;
}

function run(command: string, args: readonly string[], cwd: string): CommandResult {
  const startedAt = Date.now();
  console.log(`\n$ ${[command, ...args].join(' ')}`);
  const result = spawnSync(command, args, {
    cwd,
    stdio: 'inherit',
    env: {
      ...process.env,
      CI: process.env.CI || 'true',
      PLAYWRIGHT_SKIP_BROWSER_DOWNLOAD: process.env.PLAYWRIGHT_SKIP_BROWSER_DOWNLOAD || '1'
    }
  });
  return {
    command: [command, ...args].join(' '),
    status: result.status === 0 ? 'pass' : 'fail',
    durationMs: Date.now() - startedAt,
    exitCode: result.status
  };
}

function assertPass(result: CommandResult) {
  if (result.status !== 'pass') {
    throw new Error(`${result.command} failed with exit code ${result.exitCode ?? 'unknown'}`);
  }
}

if (!existsSync(resolve(bundleReportFile))) {
  throw new Error(`缺少发布包报告：${bundleReportFile}。请先执行 npm run release:bundle`);
}

const bundleReport = readJson<BundleReport>(bundleReportFile);
if (!bundleReport.archiveFile || !bundleReport.bundleName) {
  throw new Error(`发布包报告缺少 archiveFile 或 bundleName：${bundleReportFile}`);
}

const archiveFile = resolve(bundleReport.archiveFile);
if (!existsSync(archiveFile)) {
  throw new Error(`发布压缩包不存在：${bundleReport.archiveFile}`);
}

const extractRoot = path.join(os.tmpdir(), `laoyou-vip-release-smoke-${Date.now()}`);
const packageDirectory = path.join(extractRoot, bundleReport.bundleName);
mkdirSync(extractRoot, { recursive: true });

const commands: CommandResult[] = [];
let status: SmokeReport['status'] = 'fail';

try {
  const extractResult = run('tar', ['-xzf', archiveFile, '-C', extractRoot], root);
  commands.push(extractResult);
  assertPass(extractResult);
  if (!existsSync(path.join(packageDirectory, 'package.json'))) {
    throw new Error(`发布包解压后缺少 package.json：${packageDirectory}`);
  }

  for (const [command, args] of [
    ['npm', ['ci', '--ignore-scripts', '--prefer-offline']],
    ['npm', ['run', 'typecheck:server']],
    ['npm', ['run', 'scan:formal']],
    ['npm', ['run', 'ci:check']],
    ['npm', ['run', 'import:api-rehearsal']],
    ['npm', ['run', 'import:template-check']],
    ['npm', ['run', 'target:data-import:local']],
    ['npm', ['run', 'target:data-import-check:local']],
    ['npm', ['run', 'server:test']],
    ['npm', ['run', 'test']],
    ['npm', ['run', 'build']]
  ] as const) {
    const result = run(command, args, packageDirectory);
    commands.push(result);
    assertPass(result);
  }
  status = 'pass';
} finally {
  const report: SmokeReport = {
    generatedAt: new Date().toISOString(),
    archiveFile: bundleReport.archiveFile,
    bundleName: bundleReport.bundleName,
    extractRoot: keepExtracted ? extractRoot : '(removed)',
    packageDirectory: keepExtracted ? packageDirectory : '(removed)',
    commands,
    status
  };
  mkdirSync(reportsRoot, { recursive: true });
  writeFileSync(reportFile, `${JSON.stringify(report, null, 2)}\n`, 'utf8');
  if (!keepExtracted) rmSync(extractRoot, { recursive: true, force: true });
  console.log('\nRelease bundle smoke report');
  console.log(`status=${report.status}`);
  console.log(`commands=${commands.length}`);
  console.log(`report=${path.relative(root, reportFile)}`);
  if (status === 'pass') console.log(`RELEASE_BUNDLE_SMOKE_PASSED_AT=${report.generatedAt}`);
}
