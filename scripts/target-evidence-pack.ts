import { createHash } from 'node:crypto';
import { cpSync, existsSync, mkdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';

type EvidenceStatus = 'included' | 'missing' | 'blocked';

interface EvidenceFileSpec {
  file: string;
  label: string;
  requiredForTarget: boolean;
}

interface EvidenceFileResult extends EvidenceFileSpec {
  status: EvidenceStatus;
  sha256?: string;
  sizeBytes?: number;
  reason?: string;
}

interface ValidationIssue {
  file: string;
  reason: string;
}

const root = process.cwd();
const reportsRoot = path.resolve(root, process.env.TARGET_EVIDENCE_REPORT_DIR || 'reports');
const workDir = path.join(reportsRoot, '.target-evidence-pack-work');
const packageRoot = path.join(workDir, 'laoyou-vip-target-evidence');
const archiveFile = path.join(reportsRoot, 'target-evidence-pack-latest.tar.gz');
const checksumFile = path.join(reportsRoot, 'target-evidence-pack-latest.sha256');
const jsonFile = path.join(reportsRoot, 'target-evidence-pack-latest.json');
const markdownFile = path.join(reportsRoot, 'target-evidence-pack-latest.md');
const generatedAt = new Date().toISOString();

const evidenceFiles: EvidenceFileSpec[] = [
  { file: 'reports/release-evidence.md', label: '最终交付证据报告', requiredForTarget: true },
  { file: 'reports/release-evidence.json', label: '最终交付证据结构化数据', requiredForTarget: true },
  { file: 'reports/target-go-live-check-latest.md', label: '目标环境严格验收报告', requiredForTarget: true },
  { file: 'reports/target-go-live-check-latest.json', label: '目标环境严格验收结构化数据', requiredForTarget: true },
  { file: 'reports/target-data-import-check.md', label: '首批真实数据导入自动验收报告', requiredForTarget: true },
  { file: 'reports/target-data-import-check.json', label: '首批真实数据导入自动验收结构化数据', requiredForTarget: true },
  { file: 'reports/target-data-import-check-latest.md', label: '首批真实数据导入自动验收报告（本地默认名）', requiredForTarget: false },
  { file: 'reports/target-data-import-check-latest.json', label: '首批真实数据导入自动验收结构化数据（本地默认名）', requiredForTarget: false },
  { file: 'reports/target-data-import.md', label: 'CRM/POS CSV导入执行报告', requiredForTarget: false },
  { file: 'reports/target-data-import.json', label: 'CRM/POS CSV导入执行结构化数据', requiredForTarget: false },
  { file: 'reports/target-data-import-latest.md', label: 'CRM/POS CSV导入执行报告（本地默认名）', requiredForTarget: false },
  { file: 'reports/target-data-import-latest.json', label: 'CRM/POS CSV导入执行结构化数据（本地默认名）', requiredForTarget: false },
  { file: 'reports/postgres-rehearsal-latest.md', label: 'PostgreSQL演练安全摘要', requiredForTarget: true },
  { file: 'reports/postgres-rehearsal-latest.json', label: 'PostgreSQL演练结构化摘要', requiredForTarget: true },
  { file: 'reports/provider-contract-check.json', label: '真实provider契约检查报告', requiredForTarget: true },
  { file: 'reports/production-smoke-latest.json', label: '生产smoke报告', requiredForTarget: true },
  { file: 'reports/production-load-check.json', label: '生产负载冒烟报告', requiredForTarget: false },
  { file: 'reports/production-load-check-latest.json', label: '生产负载冒烟报告（本地默认名）', requiredForTarget: false },
  { file: 'reports/target-readiness-pack.md', label: '目标环境执行包', requiredForTarget: false },
  { file: 'reports/target-readiness-pack.json', label: '目标环境执行包结构化数据', requiredForTarget: false },
  { file: 'reports/ci-workflow-check-latest.json', label: 'CI工作流校验报告', requiredForTarget: false },
  { file: 'reports/release-bundle-verify-latest.json', label: '发布包完整性校验报告', requiredForTarget: false },
  { file: 'reports/go-live-check-latest.json', label: '本地一键门禁报告', requiredForTarget: false }
];

function resolve(relativePath: string) {
  return path.resolve(root, relativePath);
}

function normalize(relativePath: string) {
  return relativePath.split(path.sep).join('/');
}

function sha256File(filePath: string) {
  return createHash('sha256').update(readFileSync(filePath)).digest('hex');
}

function assertSafeEvidenceFile(relativePath: string, content: string) {
  if (normalize(relativePath).startsWith('backups/')) {
    return '禁止归档 backups/**，原始PostgreSQL备份可能包含客户资料和业务数据。';
  }
  const riskyPatterns = [
    /postgres(?:ql)?:\/\/[^*\s/]+:[^*\s@]+@/i,
    /Bearer\s+[A-Za-z0-9._-]{16,}/,
	    /(SESSION_SECRET|PAYMENT_CALLBACK_TOKEN|SMS_CALLBACK_TOKEN|TICNOTE_ANALYSIS_CALLBACK_TOKEN|PRODUCTION_SMOKE_PASSWORD|PRODUCTION_LOAD_PASSWORD|PROVIDER_PROXY_TOKEN)\s*[:=]\s*(?!set|unset|optional|.{0,6}\*{2,})[A-Za-z0-9._-]{8,}/i
	  ];
  return riskyPatterns.some((pattern) => pattern.test(content))
    ? '报告中疑似包含明文数据库、Bearer token 或生产密钥，已阻止进入目标证据包。'
    : undefined;
}

function copyEvidenceFile(spec: EvidenceFileSpec): EvidenceFileResult {
  const source = resolve(spec.file);
  if (!existsSync(source) || !statSync(source).isFile()) {
    return { ...spec, status: 'missing', reason: spec.requiredForTarget ? '目标环境验收必须生成此报告。' : '当前环境未生成该可选报告。' };
  }
  const content = readFileSync(source, 'utf8');
  const unsafeReason = assertSafeEvidenceFile(spec.file, content);
  if (unsafeReason) return { ...spec, status: 'blocked', reason: unsafeReason };

  const destination = path.join(packageRoot, spec.file);
  mkdirSync(path.dirname(destination), { recursive: true });
  cpSync(source, destination, { force: true });
  return {
    ...spec,
    status: 'included',
    sha256: sha256File(source),
    sizeBytes: statSync(source).size
  };
}

function readJsonFile(relativePath: string): Record<string, any> | undefined {
  const file = resolve(relativePath);
  if (!existsSync(file) || !statSync(file).isFile()) return undefined;
  try {
    return JSON.parse(readFileSync(file, 'utf8')) as Record<string, any>;
  } catch {
    return undefined;
  }
}

function validateIncludedReports(results: EvidenceFileResult[]): ValidationIssue[] {
  const issues: ValidationIssue[] = [];
  const included = new Set(results.filter((item) => item.status === 'included').map((item) => item.file));
  const releaseEvidence = readJsonFile('reports/release-evidence.json');
  if (included.has('reports/release-evidence.json') && releaseEvidence?.releaseState !== 'ready_for_trial') {
    issues.push({ file: 'reports/release-evidence.json', reason: `releaseState=${releaseEvidence?.releaseState || 'unknown'}，目标环境尚未达到 ready_for_trial。` });
  }
  const targetGoLive = readJsonFile('reports/target-go-live-check-latest.json');
  if (included.has('reports/target-go-live-check-latest.json') && targetGoLive?.status !== 'pass') {
    issues.push({ file: 'reports/target-go-live-check-latest.json', reason: `status=${targetGoLive?.status || 'unknown'}，目标环境严格验收未通过。` });
  }
  const targetDataImport = readJsonFile('reports/target-data-import-check.json') || readJsonFile('reports/target-data-import-check-latest.json');
  const hasTargetDataImport = included.has('reports/target-data-import-check.json') || included.has('reports/target-data-import-check-latest.json');
  if (!hasTargetDataImport) {
    issues.push({ file: 'reports/target-data-import-check.json', reason: '目标环境必须归档首批真实数据导入自动验收报告。' });
  } else if (targetDataImport?.status !== 'pass' || targetDataImport?.expectProduction !== true) {
    issues.push({ file: 'reports/target-data-import-check.json', reason: `status=${targetDataImport?.status || 'unknown'}，expectProduction=${targetDataImport?.expectProduction ?? 'unknown'}，首批真实数据导入验收未在生产严格模式通过。` });
  }
  const postgresRehearsal = readJsonFile('reports/postgres-rehearsal-latest.json');
  if (included.has('reports/postgres-rehearsal-latest.json') && postgresRehearsal?.status !== 'pass') {
    issues.push({ file: 'reports/postgres-rehearsal-latest.json', reason: `status=${postgresRehearsal?.status || 'unknown'}，PostgreSQL演练未通过。` });
  }
  const productionSmoke = readJsonFile('reports/production-smoke-latest.json');
  if (included.has('reports/production-smoke-latest.json') && productionSmoke?.status !== 'pass') {
    issues.push({ file: 'reports/production-smoke-latest.json', reason: `status=${productionSmoke?.status || 'unknown'}，生产smoke未通过。` });
  }
  const providerContract = readJsonFile('reports/provider-contract-check.json');
  if (included.has('reports/provider-contract-check.json')) {
    const checks = Array.isArray(providerContract?.checks) ? providerContract.checks : [];
    const failed = checks.filter((item: { status?: string }) => item.status === 'fail');
    const warnings = checks.filter((item: { status?: string }) => item.status === 'warning');
    if (failed.length || warnings.length) {
      issues.push({ file: 'reports/provider-contract-check.json', reason: `provider契约存在 fail=${failed.length}、warning=${warnings.length}。` });
    }
  }
  const productionLoad = readJsonFile('reports/production-load-check.json') || readJsonFile('reports/production-load-check-latest.json');
  const hasLoadReport = included.has('reports/production-load-check.json') || included.has('reports/production-load-check-latest.json');
  if (!hasLoadReport) {
    issues.push({ file: 'reports/production-load-check.json', reason: '目标环境必须归档核心API负载冒烟报告。' });
  } else if (productionLoad?.status !== 'pass') {
    issues.push({ file: 'reports/production-load-check.json', reason: `status=${productionLoad?.status || 'unknown'}，核心API负载冒烟未通过。` });
  }
  return issues;
}

function createArchive() {
  rmSync(archiveFile, { force: true });
  const result = spawnSync('tar', ['-czf', archiveFile, '-C', workDir, 'laoyou-vip-target-evidence'], {
    cwd: root,
    stdio: 'inherit'
  });
  if (result.status !== 0) {
    throw new Error(`target evidence tar failed with exit code ${result.status ?? 'unknown'}`);
  }
  const checksum = sha256File(archiveFile);
  writeFileSync(checksumFile, `${checksum}  ${path.relative(root, archiveFile)}\n`, 'utf8');
  return checksum;
}

mkdirSync(reportsRoot, { recursive: true });
rmSync(workDir, { recursive: true, force: true });
mkdirSync(packageRoot, { recursive: true });

const results = evidenceFiles.map(copyEvidenceFile);
const blocked = results.filter((item) => item.status === 'blocked');
const missingRequired = results.filter((item) => item.requiredForTarget && item.status === 'missing');
const validationIssues = validateIncludedReports(results);

if (blocked.length === 0) {
  writeFileSync(
    path.join(packageRoot, 'README.md'),
    [
      '# 老友批萨 VIP 系统目标环境安全证据包',
      '',
      `生成时间：${generatedAt}`,
      '',
      '本包只包含目标环境验收报告和checksum，不包含 `backups/**` 原始数据库备份，不包含真实第三方Secret。',
      '',
      '最终上线判断仍以 `reports/release-evidence.md` 中的 `ready_for_trial` 或目标环境验收结论为准。',
      ''
    ].join('\n'),
    'utf8'
  );
}

const archiveChecksum = blocked.length === 0 ? createArchive() : undefined;
const report = {
  generatedAt,
  status: blocked.length ? 'blocked' : missingRequired.length || validationIssues.length ? 'incomplete' : 'pass',
  archiveFile: blocked.length ? undefined : path.relative(root, archiveFile),
  checksumFile: blocked.length ? undefined : path.relative(root, checksumFile),
  archiveSha256: archiveChecksum,
  summary: {
    total: results.length,
    included: results.filter((item) => item.status === 'included').length,
    missing: results.filter((item) => item.status === 'missing').length,
    blocked: blocked.length,
    missingRequired: missingRequired.length,
    validationIssues: validationIssues.length
  },
  validationIssues,
  files: results
};

const markdown = [
  '# 老友批萨 VIP 系统目标环境安全证据包',
  '',
  `生成时间：${generatedAt}`,
  `状态：${report.status}`,
  report.archiveFile ? `归档文件：\`${report.archiveFile}\`` : '归档文件：未生成',
  report.archiveSha256 ? `SHA256：\`${report.archiveSha256}\`` : '',
  '',
  '## 安全边界',
  '',
  '- 本包只归档 `reports/**` 中的验收报告。',
  '- 不归档 `backups/**` 原始PostgreSQL备份。',
  '- 若报告中疑似包含明文数据库连接串、Bearer token 或生产密钥，脚本会阻止打包。',
  '',
  '## 文件清单',
  '',
  '| 文件 | 用途 | 要求 | 状态 | SHA256 | 说明 |',
  '| --- | --- | --- | --- | --- | --- |',
  ...results.map((item) => `| \`${item.file}\` | ${item.label} | ${item.requiredForTarget ? '目标必需' : '可选'} | ${item.status} | ${item.sha256 || ''} | ${item.reason || ''} |`),
  '',
  '## 报告口径校验',
  '',
  ...(validationIssues.length
    ? validationIssues.map((item) => `- \`${item.file}\`：${item.reason}`)
    : ['- 所有目标验收报告均显示通过。']),
  ''
].filter(Boolean).join('\n');

writeFileSync(jsonFile, `${JSON.stringify(report, null, 2)}\n`, 'utf8');
writeFileSync(markdownFile, `${markdown}\n`, 'utf8');
rmSync(workDir, { recursive: true, force: true });

console.log('\nTarget evidence pack generated');
console.log(`status=${report.status}`);
if (report.archiveFile) console.log(`archive=${report.archiveFile}`);
if (report.archiveSha256) console.log(`sha256=${report.archiveSha256}`);
console.log(`report=${path.relative(root, markdownFile)}`);

if (report.status === 'blocked') process.exit(1);
