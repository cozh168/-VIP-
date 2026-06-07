import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';

interface BundleReport {
  generatedAt?: string;
  bundleName?: string;
  bundleDirectory?: string;
  archiveFile?: string;
  fileCount?: number;
  finalizedAt?: string;
  evidenceFinalizedAt?: string;
}

interface VerifyReport {
  generatedAt?: string;
  archiveFile?: string;
  directory?: { status?: string; checkedFiles?: number };
  archive?: { status?: string; checkedFiles?: number };
}

interface SmokeReport {
  generatedAt?: string;
  archiveFile?: string;
  status?: string;
  commands?: Array<{ command?: string; status?: string }>;
}

interface AttestationCheck {
  name: string;
  status: 'pass' | 'fail';
  detail: string;
}

interface FinalAttestation {
  generatedAt: string;
  status: 'pass' | 'fail';
  bundleName?: string;
  bundleDirectory?: string;
  archiveFile?: string;
  archiveSha256?: string;
  fileCount?: number;
  bundleGeneratedAt?: string;
  evidenceFinalizedAt?: string;
  verifyGeneratedAt?: string;
  smokeGeneratedAt?: string;
  checks: AttestationCheck[];
}

const root = process.cwd();
const reportsRoot = path.resolve(root, process.env.RELEASE_REPORT_DIR || 'reports');
const bundleReportFile = process.env.RELEASE_BUNDLE_REPORT || 'reports/release-bundle-latest.json';
const verifyReportFile = process.env.RELEASE_BUNDLE_VERIFY_REPORT || 'reports/release-bundle-verify-latest.json';
const smokeReportFile = process.env.RELEASE_BUNDLE_SMOKE_REPORT || 'reports/release-bundle-smoke-latest.json';
const outputJson = path.join(reportsRoot, 'release-final-attestation-latest.json');
const outputMarkdown = path.join(reportsRoot, 'release-final-attestation-latest.md');

function resolve(relativePath: string) {
  return path.resolve(root, relativePath);
}

function readJson<T>(relativePath: string): T {
  return JSON.parse(readFileSync(resolve(relativePath), 'utf8')) as T;
}

function sha256File(filePath: string) {
  return createHash('sha256').update(readFileSync(filePath)).digest('hex');
}

function sameFile(left?: string, right?: string) {
  return Boolean(left && right && resolve(left) === resolve(right));
}

function isAfterOrEqual(candidate?: string, baseline?: string) {
  if (!candidate || !baseline) return false;
  return Date.parse(candidate) >= Date.parse(baseline);
}

function add(checks: AttestationCheck[], check: AttestationCheck) {
  checks.push(check);
}

if (!existsSync(resolve(bundleReportFile))) throw new Error(`缺少 ${bundleReportFile}，请先执行 npm run release:bundle。`);
if (!existsSync(resolve(verifyReportFile))) throw new Error(`缺少 ${verifyReportFile}，请先执行 npm run release:verify。`);
if (!existsSync(resolve(smokeReportFile))) throw new Error(`缺少 ${smokeReportFile}，请先执行 npm run release:smoke。`);

const bundle = readJson<BundleReport>(bundleReportFile);
const verify = readJson<VerifyReport>(verifyReportFile);
const smoke = readJson<SmokeReport>(smokeReportFile);
const checks: AttestationCheck[] = [];
const archivePath = bundle.archiveFile ? resolve(bundle.archiveFile) : undefined;
const evidenceFinalizedAt = bundle.evidenceFinalizedAt || bundle.finalizedAt;

add(checks, {
  name: '发布包报告',
  status: bundle.archiveFile && bundle.bundleName ? 'pass' : 'fail',
  detail: `bundle=${bundle.bundleName || 'missing'} archive=${bundle.archiveFile || 'missing'}`
});

add(checks, {
  name: '发布压缩包存在',
  status: archivePath && existsSync(archivePath) ? 'pass' : 'fail',
  detail: bundle.archiveFile || 'missing'
});

add(checks, {
  name: 'verify绑定当前压缩包',
  status: sameFile(bundle.archiveFile, verify.archiveFile) ? 'pass' : 'fail',
  detail: `bundle=${bundle.archiveFile || 'missing'} verify=${verify.archiveFile || 'missing'}`
});

add(checks, {
  name: 'smoke绑定当前压缩包',
  status: sameFile(bundle.archiveFile, smoke.archiveFile) ? 'pass' : 'fail',
  detail: `bundle=${bundle.archiveFile || 'missing'} smoke=${smoke.archiveFile || 'missing'}`
});

add(checks, {
  name: 'verify结果通过',
  status: verify.directory?.status === 'pass' && verify.archive?.status === 'pass' ? 'pass' : 'fail',
  detail: `directory=${verify.directory?.status || 'missing'} archive=${verify.archive?.status || 'missing'}`
});

add(checks, {
  name: 'smoke结果通过',
  status: smoke.status === 'pass' && (smoke.commands || []).length > 0 && !(smoke.commands || []).some((item) => item.status !== 'pass') ? 'pass' : 'fail',
  detail: `status=${smoke.status || 'missing'} commands=${smoke.commands?.length || 0}`
});

add(checks, {
  name: 'verify晚于最终封包',
  status: evidenceFinalizedAt ? (isAfterOrEqual(verify.generatedAt, evidenceFinalizedAt) ? 'pass' : 'fail') : 'fail',
  detail: `verify=${verify.generatedAt || 'missing'} finalized=${evidenceFinalizedAt || 'missing'}`
});

add(checks, {
  name: 'smoke晚于最终封包',
  status: evidenceFinalizedAt ? (isAfterOrEqual(smoke.generatedAt, evidenceFinalizedAt) ? 'pass' : 'fail') : 'fail',
  detail: `smoke=${smoke.generatedAt || 'missing'} finalized=${evidenceFinalizedAt || 'missing'}`
});

const archiveSha256 = archivePath && existsSync(archivePath) ? sha256File(archivePath) : undefined;
const status: FinalAttestation['status'] = checks.some((item) => item.status === 'fail') ? 'fail' : 'pass';
const attestation: FinalAttestation = {
  generatedAt: new Date().toISOString(),
  status,
  bundleName: bundle.bundleName,
  bundleDirectory: bundle.bundleDirectory,
  archiveFile: bundle.archiveFile,
  archiveSha256,
  fileCount: bundle.fileCount,
  bundleGeneratedAt: bundle.generatedAt,
  evidenceFinalizedAt,
  verifyGeneratedAt: verify.generatedAt,
  smokeGeneratedAt: smoke.generatedAt,
  checks
};

const markdown = [
  '# 最终发布包证明',
  '',
  `状态：${status === 'pass' ? '通过' : '失败'}`,
  `生成时间：${attestation.generatedAt}`,
  `发布包：${attestation.archiveFile || 'missing'}`,
  `SHA256：${attestation.archiveSha256 || 'missing'}`,
  '',
  '| 检查项 | 结果 | 详情 |',
  '| --- | --- | --- |',
  ...checks.map((item) => `| ${item.name} | ${item.status === 'pass' ? '通过' : '失败'} | ${item.detail.replace(/\|/g, '/')} |`),
  '',
  '说明：该证明在 `release:finalize` 写入证据、`release:verify` 校验当前压缩包、`release:smoke` 解压当前压缩包独立安装测试之后生成。它是包外证明，应与 tar.gz 一起归档，不写入同一个 tar.gz。'
].join('\n');

mkdirSync(reportsRoot, { recursive: true });
writeFileSync(outputJson, `${JSON.stringify(attestation, null, 2)}\n`, 'utf8');
writeFileSync(outputMarkdown, `${markdown}\n`, 'utf8');

console.log('\nRelease final attestation');
console.log(`status=${status}`);
console.log(`archive=${attestation.archiveFile || 'missing'}`);
console.log(`sha256=${attestation.archiveSha256 || 'missing'}`);
console.log(`report=${path.relative(root, outputJson)}`);
if (status !== 'pass') {
  for (const check of checks.filter((item) => item.status === 'fail')) console.error(`- ${check.name}: ${check.detail}`);
  process.exit(1);
}
console.log(`RELEASE_FINAL_ATTESTED_AT=${attestation.generatedAt}`);
