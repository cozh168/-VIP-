import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { coreExternalProviders, getExternalProviderContracts } from '../server/providers/externalProviders';
import { getProductionStartupCheck, maskDatabaseUrl } from '../server/db/databaseConfig';

type EvidenceStatus = 'pass' | 'warning' | 'blocker' | 'external_required';

interface EvidenceItem {
  id: string;
  stage: string;
  status: EvidenceStatus;
  title: string;
  evidence: string;
  nextAction?: string;
  command?: string;
}

interface ReleaseEvidenceReport {
  generatedAt: string;
  releaseState: 'local_shell_ready' | 'target_verification_required' | 'blocked' | 'ready_for_trial';
  summary: {
    pass: number;
    warning: number;
    blocker: number;
    externalRequired: number;
  };
  items: EvidenceItem[];
}

const root = process.cwd();
const reportDir = path.resolve(root, process.env.RELEASE_EVIDENCE_DIR || 'reports');
const jsonFile = path.resolve(reportDir, process.env.RELEASE_EVIDENCE_JSON || 'release-evidence.json');
const markdownFile = path.resolve(reportDir, process.env.RELEASE_EVIDENCE_MD || 'release-evidence.md');
const packageJson = readJson<{ scripts?: Record<string, string>; dependencies?: Record<string, string>; devDependencies?: Record<string, string> }>('package.json');
const items: EvidenceItem[] = [];

function readJson<T>(relativePath: string): T {
  return JSON.parse(readFileSync(path.resolve(root, relativePath), 'utf8')) as T;
}

function tryReadJson<T>(relativePath: string): T | undefined {
  const file = path.resolve(root, relativePath);
  if (!existsSync(file)) return undefined;
  try {
    return JSON.parse(readFileSync(file, 'utf8')) as T;
  } catch {
    return undefined;
  }
}

function add(item: EvidenceItem) {
  items.push(item);
}

function env(name: string) {
  return process.env[name]?.trim();
}

function hasScript(name: string, includes?: string[]) {
  const script = packageJson.scripts?.[name] || '';
  const ok = Boolean(script) && (includes || []).every((fragment) => script.includes(fragment));
  return { ok, script };
}

function fileExists(relativePath: string) {
  return existsSync(path.resolve(root, relativePath));
}

function passTimestampFromReport(relativePath: string) {
  const report = tryReadJson<{ generatedAt?: string; startedAt?: string; completedAt?: string; passedAt?: string; status?: string; summary?: { blocker?: number; fail?: number } }>(relativePath);
  if (!report) return undefined;
  const hasFailure = Number(report.summary?.blocker || 0) > 0 || Number(report.summary?.fail || 0) > 0 || report.status === 'fail' || report.status === 'partial';
  if (hasFailure) return undefined;
  return report.completedAt || report.passedAt || report.generatedAt;
}

function targetDataImportPassedAtFromReport(relativePath: string) {
  const report = tryReadJson<{ generatedAt?: string; passedAt?: string; status?: string; expectProduction?: boolean; summary?: { fail?: number } }>(relativePath);
  if (!report || report.expectProduction !== true) return undefined;
  if (report.status !== 'pass' || Number(report.summary?.fail || 0) > 0) return undefined;
  return report.passedAt || report.generatedAt;
}

function isPostgresUrl(value?: string) {
  return Boolean(value && /^postgres(ql)?:\/\//.test(value));
}

function isHttpsUrl(value?: string) {
  return Boolean(value && /^https:\/\//.test(value));
}

function count(status: EvidenceStatus) {
  return items.filter((item) => item.status === status).length;
}

function buildLocalGateEvidence() {
  const latestBundleForFreshness = tryReadJson<{ generatedAt?: string; bundleName?: string; archiveFile?: string }>('reports/release-bundle-latest.json');
  const latestBundleGeneratedAt = latestBundleForFreshness?.generatedAt;
  const requiredScripts: Array<{ name: string; includes?: string[]; command?: string }> = [
    { name: 'typecheck:server', includes: ['tsc -p tsconfig.server.json'] },
    { name: 'server:test', includes: ['vitest run server/tests'] },
    { name: 'test', includes: ['vitest run tests'] },
    { name: 'test:e2e', includes: ['playwright test'] },
    { name: 'scan:formal', includes: ['scripts/formal-scan.mjs'] },
    { name: 'env:production-check', includes: ['production-env-check.ts'] },
    { name: 'preprod:check', includes: ['preprod-deployment-check.ts'] },
    { name: 'provider:contract-check', includes: ['provider-contract-check.ts'] },
    { name: 'provider:stub', includes: ['provider-proxy-stub.ts'] },
    { name: 'provider:contract-stub-check', includes: ['provider-contract-stub-check.ts'] },
    { name: 'handoff:provider-pack', includes: ['provider-handoff-pack.ts'] },
    { name: 'handoff:target-pack', includes: ['target-readiness-pack.ts'] },
    { name: 'ci:check', includes: ['ci-workflow-check.ts'] },
    { name: 'release:check', includes: ['release-package-check.ts'] },
    { name: 'release:bundle', includes: ['release-bundle.ts'] },
    { name: 'release:verify', includes: ['release-bundle-verify.ts'] },
    { name: 'release:smoke', includes: ['release-bundle-smoke.ts'] },
    { name: 'release:attest', includes: ['release-attest.ts'] },
    { name: 'smoke:production', includes: ['production-smoke.ts'] },
    { name: 'load:production', includes: ['production-load-check.ts'] },
    { name: 'import:api-rehearsal', includes: ['import-api-rehearsal.ts'] },
    { name: 'import:template-check', includes: ['import-template-check.ts'] },
    { name: 'target:data-import', includes: ['target-data-import.ts'] },
    { name: 'target:data-import:local', includes: ['target-data-import.ts'] },
    { name: 'target:data-import-check', includes: ['target-data-import-check.ts'] },
    { name: 'target:data-import-check:local', includes: ['target-data-import-check.ts'] },
    { name: 'db:postgres:rehearsal', includes: ['postgres-production-rehearsal.ts'] },
    { name: 'release:evidence', includes: ['release-evidence.ts'] },
    { name: 'release:finalize', includes: ['release-finalize.ts'] },
    { name: 'go-live:finalize', includes: ['go-live-finalize.ts'] },
    { name: 'go-live:target-check', includes: ['target-go-live-check.ts'] },
    { name: 'target:evidence-pack', includes: ['target-evidence-pack.ts'] }
  ];
  const missing = requiredScripts.filter((item) => !hasScript(item.name, item.includes).ok);
  add({
    id: 'local-script-gates',
    stage: '本地门禁',
    status: missing.length ? 'blocker' : 'pass',
    title: '本地交付脚本完整性',
    evidence: missing.length ? `缺少或不完整：${missing.map((item) => item.name).join('、')}` : `已配置 ${requiredScripts.length} 个交付脚本。`,
    command: 'npm run go-live:check',
    nextAction: missing.length ? '补齐 package.json scripts，避免交付时无法复验。' : undefined
  });

  const importRehearsal = hasScript('import:api-rehearsal', ['import-api-rehearsal.ts']);
  const importRehearsalPassedAt = passTimestampFromReport('reports/import-api-rehearsal-latest.json');
  add({
    id: 'import-api-rehearsal',
    stage: '本地门禁',
    status: importRehearsal.ok ? (importRehearsalPassedAt ? 'pass' : 'warning') : 'blocker',
    title: '导入接口与证据闭环本地演练',
    evidence: importRehearsal.ok
      ? importRehearsalPassedAt
        ? `reports/import-api-rehearsal-latest.json passedAt=${importRehearsalPassedAt}`
        : '未发现 import-api-rehearsal 通过报告。'
      : '缺少 import:api-rehearsal 脚本。',
    command: 'npm run import:api-rehearsal',
    nextAction: importRehearsalPassedAt ? undefined : '执行 import:api-rehearsal，证明 CRM/POS 上传、幂等、错误行、客户详情、任务生成、TicNote、对话分析、沟通证据链和AI销售教练复盘链路可复演。'
  });

  const importTemplateCheck = hasScript('import:template-check', ['import-template-check.ts']);
  const importTemplateCheckPassedAt = passTimestampFromReport('reports/import-template-check-latest.json');
  add({
    id: 'import-template-check',
    stage: '本地门禁',
    status: importTemplateCheck.ok ? (importTemplateCheckPassedAt ? 'pass' : 'warning') : 'blocker',
    title: '交付导入模板自动验收',
    evidence: importTemplateCheck.ok
      ? importTemplateCheckPassedAt
        ? `reports/import-template-check-latest.json passedAt=${importTemplateCheckPassedAt}`
        : '未发现 import-template-check 通过报告。'
      : '缺少 import:template-check 脚本。',
    command: 'npm run import:template-check',
    nextAction: importTemplateCheckPassedAt ? undefined : '执行 import:template-check，证明交付包内CRM/POS模板文件能被真实导入接口读取、建档、挂接消费、进入工作台并留下同步日志。'
  });

  const targetDataImport = hasScript('target:data-import', ['target-data-import.ts']);
  const targetDataImportLocal = hasScript('target:data-import:local', ['target-data-import.ts']);
  const targetDataImportPassedAt = passTimestampFromReport('reports/target-data-import-latest.json');
  add({
    id: 'target-data-import-runner',
    stage: '本地门禁',
    status: targetDataImport.ok && targetDataImportLocal.ok ? (targetDataImportPassedAt ? 'pass' : 'warning') : 'blocker',
    title: '目标CRM/POS CSV导入执行器',
    evidence: targetDataImport.ok && targetDataImportLocal.ok
      ? targetDataImportPassedAt
        ? `reports/target-data-import-latest.json passedAt=${targetDataImportPassedAt}`
        : '未发现 target:data-import:local 通过报告。'
      : '缺少 target:data-import 或 target:data-import:local 脚本。',
    command: 'npm run target:data-import:local',
    nextAction: targetDataImportPassedAt ? undefined : '执行 target:data-import:local，证明实施人员拿到CSV后可用同一命令完成CRM/POS导入、任务生成和导入证据抽查。'
  });

  const targetDataImportCheck = hasScript('target:data-import-check', ['target-data-import-check.ts']);
  const targetDataImportCheckLocal = hasScript('target:data-import-check:local', ['target-data-import-check.ts']);
  const targetDataImportCheckLocalPassedAt = passTimestampFromReport('reports/target-data-import-check-latest.json');
  add({
    id: 'target-data-import-local-closed-loop',
    stage: '本地门禁',
    status: targetDataImportCheck.ok && targetDataImportCheckLocal.ok ? (targetDataImportCheckLocalPassedAt ? 'pass' : 'warning') : 'blocker',
    title: '导入后完整证据闭环本地验收',
    evidence: targetDataImportCheck.ok && targetDataImportCheckLocal.ok
      ? targetDataImportCheckLocalPassedAt
        ? `reports/target-data-import-check-latest.json passedAt=${targetDataImportCheckLocalPassedAt}`
        : '未发现 target:data-import-check:local 通过报告。'
      : '缺少 target:data-import-check 或 target:data-import-check:local 脚本。',
    command: 'npm run target:data-import-check:local',
    nextAction: targetDataImportCheckLocalPassedAt ? undefined : '执行 target:data-import-check:local，证明本地导入后至少1位客户形成CRM+POS+任务+沟通+对话分析+AI复盘完整证据闭环。'
  });

  const goLive = hasScript('go-live:check', [
    'npm run typecheck:server',
    'npm run server:test',
    'npm run scan:formal',
    'npm run ci:check',
    'npm run preprod:check',
    'npm run handoff:provider-pack',
    'npm run handoff:target-pack',
    'npm run import:api-rehearsal',
    'npm run import:template-check',
    'npm run target:data-import:local',
    'npm run target:data-import-check:local',
    'npm run release:evidence',
    'npm run release:check',
    'npm run release:bundle',
    'npm run release:verify',
    'npm run release:smoke',
    'npm run env:production-check',
    'npm run provider:contract-stub-check',
    'npm run provider:contract-check',
    'npm run test',
    'npm run db:postgres:plan',
    'npm run build',
    'VITE_APP_MODE=production npm run build',
    'npm run test:e2e',
    'npm run load:production',
    'npm run go-live:finalize'
  ]);
  const goLiveReportPath = 'reports/go-live-check-latest.json';
  const goLiveReport = tryReadJson<{
    generatedAt?: string;
    startedAt?: string;
    completedAt?: string;
    passedAt?: string;
    status?: string;
    reports?: Array<{ file?: string; generatedAt?: string; status?: string }>;
  }>(goLiveReportPath);
  const goLiveShellPassedAt = env('GO_LIVE_CHECK_PASSED_AT');
  const passedAt = goLiveShellPassedAt || passTimestampFromReport(goLiveReportPath);
  const completedAt = goLiveShellPassedAt || goLiveReport?.completedAt || passedAt;
  const passedAfterLatestBundle =
    !latestBundleGeneratedAt || !completedAt || Date.parse(completedAt) >= Date.parse(latestBundleGeneratedAt);
  const includesFinalAttestation =
    Boolean(goLiveShellPassedAt) || Boolean(goLiveReport?.reports?.some((item) => item.file === 'reports/release-final-attestation-latest.json'));
  const goLiveReady = Boolean(passedAt && completedAt && passedAfterLatestBundle && includesFinalAttestation && goLiveReport?.status !== 'partial');
  const goLiveEvidence = [
    goLiveReport?.startedAt ? `startedAt=${goLiveReport.startedAt}` : '',
    completedAt ? `completedAt=${completedAt}` : passedAt ? `GO_LIVE_CHECK_PASSED_AT=${passedAt}` : 'go-live:check 已配置，但当前 shell 未标记最近一次通过时间。',
    latestBundleGeneratedAt ? `latestBundleGeneratedAt=${latestBundleGeneratedAt}` : '',
    passedAfterLatestBundle ? '' : `staleBeforeBundle=${latestBundleGeneratedAt}`,
    includesFinalAttestation ? '' : 'missingFinalAttestationReport=reports/release-final-attestation-latest.json',
    goLiveReport?.status === 'partial' ? 'goLiveReportStatus=partial' : ''
  ].filter(Boolean).join('，');
  add({
    id: 'go-live-check-evidence',
    stage: '本地门禁',
    status: goLive.ok ? (goLiveReady ? 'pass' : 'warning') : 'blocker',
    title: '一键交付门禁执行证据',
    evidence: goLive.ok ? goLiveEvidence : 'go-live:check 缺少核心验收命令。',
    command: 'npm run go-live:check',
    nextAction: goLiveReady ? undefined : '交付前重新执行 npm run go-live:check，并确认 go-live 报告晚于当前发布包且包含最终包外证明。'
  });

  const ciScript = hasScript('ci:check', ['ci-workflow-check.ts']);
  const ciReportPath = 'reports/ci-workflow-check-latest.json';
  let ciEvidence = '未发现 reports/ci-workflow-check-latest.json。';
  let ciReady = false;
  if (fileExists(ciReportPath)) {
    try {
      const ciReport = readJson<{ generatedAt?: string; summary?: { pass?: number; fail?: number } }>(ciReportPath);
      ciReady = Number(ciReport.summary?.fail || 0) === 0 && Number(ciReport.summary?.pass || 0) > 0;
      ciEvidence = `generatedAt=${ciReport.generatedAt || 'unknown'}，pass=${ciReport.summary?.pass || 0}，fail=${ciReport.summary?.fail || 0}`;
    } catch (error) {
      ciEvidence = error instanceof Error ? error.message : String(error);
    }
  }
  add({
    id: 'ci-workflow-check-evidence',
    stage: '本地门禁',
    status: ciScript.ok ? (ciReady ? 'pass' : 'warning') : 'blocker',
    title: 'CI质量门禁配置证据',
    evidence: ciScript.ok ? ciEvidence : 'ci:check 缺失或未指向 ci-workflow-check.ts。',
    command: 'npm run ci:check',
    nextAction: ciReady ? undefined : '交付前执行 npm run ci:check，确认自动质量门禁和目标环境验收工作流可用。'
  });

  const preprod = hasScript('preprod:check', ['preprod-deployment-check.ts']);
  const preprodPassedAt = env('PREPROD_DEPLOYMENT_CHECK_PASSED_AT') || passTimestampFromReport('reports/preprod-deployment-check-latest.json');
  add({
    id: 'preprod-deployment-check-evidence',
    stage: '本地门禁',
    status: preprod.ok ? (preprodPassedAt ? 'pass' : 'warning') : 'blocker',
    title: '预生产部署包校验证据',
    evidence: preprod.ok
      ? preprodPassedAt
        ? `PREPROD_DEPLOYMENT_CHECK_PASSED_AT=${preprodPassedAt}`
        : 'preprod:check 已配置，但当前 shell 未标记最近一次通过时间。'
      : 'preprod:check 缺失或未指向 preprod-deployment-check.ts。',
    command: 'npm run preprod:check',
    nextAction: preprodPassedAt ? undefined : '交付前执行 npm run preprod:check，并把通过时间写入证据包。'
  });

  const releaseCheck = hasScript('release:check', ['release-package-check.ts']);
  const releaseCheckPassedAt = env('RELEASE_PACKAGE_CHECK_PASSED_AT') || passTimestampFromReport('reports/release-package-check-latest.json');
  add({
    id: 'release-package-check-evidence',
    stage: '本地门禁',
    status: releaseCheck.ok ? (releaseCheckPassedAt ? 'pass' : 'warning') : 'blocker',
    title: '发布包清单校验证据',
    evidence: releaseCheck.ok
      ? releaseCheckPassedAt
        ? `RELEASE_PACKAGE_CHECK_PASSED_AT=${releaseCheckPassedAt}`
        : 'release:check 已配置，但当前 shell 未标记最近一次通过时间。'
      : 'release:check 缺失或未指向 release-package-check.ts。',
    command: 'npm run release:check',
    nextAction: releaseCheckPassedAt ? undefined : '交付前执行 npm run release:check，并把通过时间写入证据包。'
  });

  const bundleScript = hasScript('release:bundle', ['release-bundle.ts']);
  const bundleReportPath = 'reports/release-bundle-latest.json';
  let bundleEvidence = '未发现 reports/release-bundle-latest.json。';
  let bundleReady = false;
  let currentArchiveFile: string | undefined;
  let currentBundleFinalizedAt: string | undefined;
  if (fileExists(bundleReportPath)) {
    try {
      const bundleReport = readJson<{ archiveFile?: string; bundleDirectory?: string; generatedAt?: string; finalizedAt?: string; evidenceFinalizedAt?: string }>(bundleReportPath);
      const archiveReady = Boolean(bundleReport.archiveFile && fileExists(bundleReport.archiveFile));
      const directoryReady = Boolean(bundleReport.bundleDirectory && fileExists(bundleReport.bundleDirectory));
      bundleReady = archiveReady || directoryReady;
      currentArchiveFile = bundleReport.archiveFile;
      currentBundleFinalizedAt = bundleReport.evidenceFinalizedAt || bundleReport.finalizedAt;
      bundleEvidence = `generatedAt=${bundleReport.generatedAt || 'unknown'}，directory=${bundleReport.bundleDirectory || 'missing'}，archive=${bundleReport.archiveFile || 'skipped'}`;
    } catch (error) {
      bundleEvidence = error instanceof Error ? error.message : String(error);
    }
  }
  add({
    id: 'release-bundle-evidence',
    stage: '本地门禁',
    status: bundleScript.ok ? (bundleReady ? 'pass' : 'warning') : 'blocker',
    title: '白名单发布包生成证据',
    evidence: bundleScript.ok ? bundleEvidence : 'release:bundle 缺失或未指向 release-bundle.ts。',
    command: 'npm run release:bundle',
    nextAction: bundleReady ? undefined : '交付前执行 npm run release:bundle，生成 release 目录和 tar.gz 压缩包。'
  });

  const verifyScript = hasScript('release:verify', ['release-bundle-verify.ts']);
  const verifyReportPath = 'reports/release-bundle-verify-latest.json';
  let verifyEvidence = '未发现 reports/release-bundle-verify-latest.json。';
  let verifyReady = false;
  if (fileExists(verifyReportPath)) {
    try {
      const verifyReport = readJson<{
        generatedAt?: string;
        archiveFile?: string;
        directory?: { status?: string; checkedFiles?: number };
        archive?: { status?: string; checkedFiles?: number };
      }>(verifyReportPath);
      const directoryPassed = verifyReport.directory?.status === 'pass';
      const archivePassed = verifyReport.archive?.status === 'pass' || verifyReport.archive?.status === 'skipped';
      const archiveMatches = !currentArchiveFile || !verifyReport.archiveFile || verifyReport.archiveFile === currentArchiveFile;
      const afterFinalized = !currentBundleFinalizedAt || !verifyReport.generatedAt || Date.parse(verifyReport.generatedAt) >= Date.parse(currentBundleFinalizedAt);
      verifyReady = directoryPassed && archivePassed && archiveMatches && afterFinalized;
      const mismatch = archiveMatches ? '' : `，archiveMismatch=current:${currentArchiveFile} report:${verifyReport.archiveFile}`;
      const stale = afterFinalized ? '' : `，staleBeforeFinalized=${currentBundleFinalizedAt}`;
      verifyEvidence = `generatedAt=${verifyReport.generatedAt || 'unknown'}，directory=${verifyReport.directory?.status || 'missing'}(${verifyReport.directory?.checkedFiles || 0})，archive=${verifyReport.archive?.status || 'missing'}(${verifyReport.archive?.checkedFiles || 0})，archiveFile=${verifyReport.archiveFile || 'unknown'}${mismatch}${stale}`;
    } catch (error) {
      verifyEvidence = error instanceof Error ? error.message : String(error);
    }
  }
  add({
    id: 'release-bundle-verify-evidence',
    stage: '本地门禁',
    status: verifyScript.ok ? (verifyReady ? 'pass' : 'warning') : 'blocker',
    title: '发布包完整性校验证据',
    evidence: verifyScript.ok ? verifyEvidence : 'release:verify 缺失或未指向 release-bundle-verify.ts。',
    command: 'npm run release:verify',
    nextAction: verifyReady ? undefined : '交付前执行 npm run release:verify，确认发布目录、压缩包、禁止项和 SHA256 校验和。'
  });

  const smokeScript = hasScript('release:smoke', ['release-bundle-smoke.ts']);
  const smokeReportPath = 'reports/release-bundle-smoke-latest.json';
  let smokeEvidence = '未发现 reports/release-bundle-smoke-latest.json。';
  let smokeReady = false;
  if (fileExists(smokeReportPath)) {
    try {
      const smokeReport = readJson<{
        generatedAt?: string;
        status?: string;
        commands?: Array<{ command?: string; status?: string }>;
        archiveFile?: string;
      }>(smokeReportPath);
      const archiveMatches = !currentArchiveFile || !smokeReport.archiveFile || smokeReport.archiveFile === currentArchiveFile;
      const afterFinalized = !currentBundleFinalizedAt || !smokeReport.generatedAt || Date.parse(smokeReport.generatedAt) >= Date.parse(currentBundleFinalizedAt);
      smokeReady = smokeReport.status === 'pass' && (smokeReport.commands || []).length > 0 && archiveMatches && afterFinalized;
      const failedCommand = (smokeReport.commands || []).find((item) => item.status !== 'pass');
      const mismatch = archiveMatches ? '' : `，archiveMismatch=current:${currentArchiveFile} report:${smokeReport.archiveFile}`;
      const stale = afterFinalized ? '' : `，staleBeforeFinalized=${currentBundleFinalizedAt}`;
      smokeEvidence = `generatedAt=${smokeReport.generatedAt || 'unknown'}，status=${smokeReport.status || 'unknown'}，commands=${smokeReport.commands?.length || 0}，archive=${smokeReport.archiveFile || 'unknown'}${failedCommand ? `，failed=${failedCommand.command}` : ''}${mismatch}${stale}`;
    } catch (error) {
      smokeEvidence = error instanceof Error ? error.message : String(error);
    }
  }
  add({
    id: 'release-bundle-smoke-evidence',
    stage: '本地门禁',
    status: smokeScript.ok ? (smokeReady ? 'pass' : 'warning') : 'blocker',
    title: '发布包独立烟测证据',
    evidence: smokeScript.ok ? smokeEvidence : 'release:smoke 缺失或未指向 release-bundle-smoke.ts。',
    command: 'npm run release:smoke',
    nextAction: smokeReady ? undefined : '交付前执行 npm run release:smoke，确认 tar.gz 解压后可在干净目录安装、测试和构建。'
  });

  const attestScript = hasScript('release:attest', ['release-attest.ts']);
  const attestReportPath = 'reports/release-final-attestation-latest.json';
  let attestEvidence = '未发现 reports/release-final-attestation-latest.json。';
  let attestReady = false;
  if (fileExists(attestReportPath)) {
    try {
      const attestReport = readJson<{
        generatedAt?: string;
        status?: string;
        archiveFile?: string;
        archiveSha256?: string;
        checks?: Array<{ name?: string; status?: string; detail?: string }>;
      }>(attestReportPath);
      const archiveMatches = !currentArchiveFile || !attestReport.archiveFile || attestReport.archiveFile === currentArchiveFile;
      const afterFinalized = !currentBundleFinalizedAt || !attestReport.generatedAt || Date.parse(attestReport.generatedAt) >= Date.parse(currentBundleFinalizedAt);
      const failedCheck = (attestReport.checks || []).find((item) => item.status !== 'pass');
      attestReady = attestReport.status === 'pass' && archiveMatches && afterFinalized && !failedCheck;
      const mismatch = archiveMatches ? '' : `，archiveMismatch=current:${currentArchiveFile} report:${attestReport.archiveFile}`;
      const stale = afterFinalized ? '' : `，staleBeforeFinalized=${currentBundleFinalizedAt}`;
      attestEvidence = `generatedAt=${attestReport.generatedAt || 'unknown'}，status=${attestReport.status || 'unknown'}，archive=${attestReport.archiveFile || 'unknown'}，sha256=${attestReport.archiveSha256 || 'unknown'}${failedCheck ? `，failed=${failedCheck.name}:${failedCheck.detail}` : ''}${mismatch}${stale}`;
    } catch (error) {
      attestEvidence = error instanceof Error ? error.message : String(error);
    }
  }
  add({
    id: 'release-final-attestation-evidence',
    stage: '本地门禁',
    status: attestScript.ok ? (attestReady ? 'pass' : 'warning') : 'blocker',
    title: '最终发布包包外证明',
    evidence: attestScript.ok ? attestEvidence : 'release:attest 缺失或未指向 release-attest.ts。',
    command: 'npm run release:attest',
    nextAction: attestReady ? undefined : '交付前在 release:finalize、release:verify、release:smoke 之后执行 npm run release:attest，证明最终 tar.gz、checksum、verify 和 smoke 属于同一发布对象。'
  });

  const providerStubScript = hasScript('provider:contract-stub-check', ['provider-contract-stub-check.ts']);
  const providerStubReportPath = 'reports/provider-contract-stub-check-latest.json';
  let providerStubEvidence = '未发现 reports/provider-contract-stub-check-latest.json。';
  let providerStubReady = false;
  if (fileExists(providerStubReportPath)) {
    try {
      const stubReport = readJson<{
        generatedAt?: string;
        status?: string;
        proxyUrl?: string;
        summary?: { total?: number; pass?: number; warning?: number; fail?: number; skipped?: number };
      }>(providerStubReportPath);
      providerStubReady = stubReport.status === 'pass' && Number(stubReport.summary?.fail || 0) === 0 && Number(stubReport.summary?.total || 0) > 0;
      providerStubEvidence = `generatedAt=${stubReport.generatedAt || 'unknown'}，status=${stubReport.status || 'unknown'}，checks=${stubReport.summary?.total || 0}，pass=${stubReport.summary?.pass || 0}，fail=${stubReport.summary?.fail || 0}，proxy=${stubReport.proxyUrl || 'unknown'}`;
    } catch (error) {
      providerStubEvidence = error instanceof Error ? error.message : String(error);
    }
  }
  add({
    id: 'provider-contract-stub-evidence',
    stage: '本地门禁',
    status: providerStubScript.ok ? (providerStubReady ? 'pass' : 'warning') : 'blocker',
    title: '本地provider契约stub验收证据',
    evidence: providerStubScript.ok ? providerStubEvidence : 'provider:contract-stub-check 缺失或未指向 provider-contract-stub-check.ts。',
    command: 'npm run provider:contract-stub-check',
    nextAction: providerStubReady ? undefined : '交付前执行 npm run provider:contract-stub-check，确认6个核心provider proxy契约能被stub严格验证。'
  });
}

function buildProductionEnvironmentEvidence() {
  const startup = getProductionStartupCheck();
  const databaseUrl = env('DATABASE_URL');
  const appMode = env('APP_MODE');
  const viteMode = env('VITE_APP_MODE');
	  const sessionSecret = env('SESSION_SECRET');
	  const paymentToken = env('PAYMENT_CALLBACK_TOKEN');
	  const smsToken = env('SMS_CALLBACK_TOKEN');
	  const ticNoteAnalysisToken = env('TICNOTE_ANALYSIS_CALLBACK_TOKEN');

  add({
    id: 'production-env-file',
    stage: '目标环境',
    status: fileExists('.env.production.example') ? 'pass' : 'blocker',
    title: '生产环境变量样例',
    evidence: fileExists('.env.production.example') ? '.env.production.example 已存在。' : '缺少 .env.production.example。',
    command: 'npm run env:production-check',
    nextAction: fileExists('.env.production.example') ? undefined : '补齐生产环境变量样例。'
  });
  add({
    id: 'production-runtime-mode',
    stage: '目标环境',
    status: appMode === 'production' && viteMode === 'production' ? 'pass' : 'external_required',
    title: '生产运行模式',
    evidence: `APP_MODE=${appMode || 'unset'}，VITE_APP_MODE=${viteMode || 'unset'}`,
    nextAction: appMode === 'production' && viteMode === 'production' ? undefined : '目标环境设置 APP_MODE=production 和 VITE_APP_MODE=production。'
  });
  add({
    id: 'postgres-production-database',
    stage: '目标环境',
    status: isPostgresUrl(databaseUrl) && startup.allowed ? 'pass' : 'external_required',
    title: 'PostgreSQL生产数据库',
    evidence: databaseUrl ? `${maskDatabaseUrl(databaseUrl)}；startup=${startup.allowed ? 'allowed' : 'blocked'}` : 'DATABASE_URL 未配置。',
    command: 'DATABASE_URL=postgres://... npm run db:postgres:migrate',
    nextAction: isPostgresUrl(databaseUrl) && startup.allowed ? undefined : '目标环境配置 PostgreSQL 并通过启动门禁。'
  });
  add({
    id: 'production-secret-boundary',
    stage: '目标环境',
	    status: sessionSecret && sessionSecret.length >= 32 && paymentToken && smsToken && ticNoteAnalysisToken ? 'pass' : 'external_required',
	    title: '会话与回调密钥',
	    evidence: `SESSION_SECRET=${sessionSecret ? `${sessionSecret.length}位` : 'unset'}，PAYMENT_CALLBACK_TOKEN=${paymentToken ? 'set' : 'unset'}，SMS_CALLBACK_TOKEN=${smsToken ? 'set' : 'unset'}，TICNOTE_ANALYSIS_CALLBACK_TOKEN=${ticNoteAnalysisToken ? 'set' : 'unset'}`,
	    nextAction: sessionSecret && sessionSecret.length >= 32 && paymentToken && smsToken && ticNoteAnalysisToken ? undefined : '配置正式会话密钥、支付回调 token、短信回调 token 和TicNote对话分析回调 token。'
	  });
  add({
    id: 'postgres-rehearsal-evidence',
    stage: '目标环境',
    status: env('POSTGRES_REHEARSAL_PASSED_AT') ? 'pass' : 'external_required',
    title: 'PostgreSQL迁移备份演练',
    evidence: env('POSTGRES_REHEARSAL_PASSED_AT') ? `POSTGRES_REHEARSAL_PASSED_AT=${env('POSTGRES_REHEARSAL_PASSED_AT')}` : '未发现目标环境 PostgreSQL rehearsal 通过标记。',
    command: 'APP_MODE=production VITE_APP_MODE=production DATABASE_URL=postgres://... npm run db:postgres:rehearsal',
    nextAction: env('POSTGRES_REHEARSAL_PASSED_AT') ? undefined : '在客户试点库执行 migration、备份、校验、smoke 演练并归档报告。'
  });
}

function buildProviderEvidence() {
  const contracts = getExternalProviderContracts().filter((item) => coreExternalProviders.includes(item.provider));
  const proxyPrefix: Record<string, string> = {
    POS: 'POS',
    CRM: 'CRM',
    企业微信: 'WECOM',
    TicNote: 'TICNOTE',
    短信: 'SMS',
    支付: 'PAYMENT'
  };
  const missingProxy = contracts.filter((contract) => !isHttpsUrl(env(`${proxyPrefix[contract.provider]}_PROVIDER_PROXY_URL`)));
  add({
    id: 'provider-contracts',
    stage: '第三方接口',
    status: contracts.length === 6 ? 'pass' : 'blocker',
    title: '6个核心provider契约',
    evidence: contracts.map((item) => `${item.provider}:${item.requiredCapabilities.join('+')}`).join('；'),
    nextAction: contracts.length === 6 ? undefined : '补齐 POS、CRM、企业微信、TicNote、短信、支付 provider 契约。'
  });
  add({
    id: 'provider-proxy-env',
    stage: '第三方接口',
    status: missingProxy.length ? 'external_required' : 'pass',
    title: '真实provider代理地址',
    evidence: missingProxy.length ? `未配置 HTTPS proxy：${missingProxy.map((item) => item.provider).join('、')}` : '6个核心provider proxy地址均已配置。',
    command: 'PROVIDER_CONTRACT_STRICT=true *_PROVIDER_PROXY_URL=https://... npm run provider:contract-check',
    nextAction: missingProxy.length ? '真实联调前配置客户侧/后端侧 provider proxy，并保存 dry-run 报告。' : undefined
  });
  add({
    id: 'provider-contract-evidence',
    stage: '第三方接口',
    status: env('PROVIDER_CONTRACT_PASSED_AT') ? 'pass' : 'external_required',
    title: 'provider契约联调证据',
    evidence: env('PROVIDER_CONTRACT_PASSED_AT') ? `PROVIDER_CONTRACT_PASSED_AT=${env('PROVIDER_CONTRACT_PASSED_AT')}` : '未发现真实 provider 契约检查通过标记。',
    command: 'PROVIDER_CONTRACT_STRICT=true PROVIDER_CONTRACT_REPORT_FILE=./reports/provider-contract-check.json npm run provider:contract-check',
    nextAction: env('PROVIDER_CONTRACT_PASSED_AT') ? undefined : '6个核心接口 proxy 接好后执行严格契约检查。'
  });
}

function buildRuntimeEvidence() {
  const targetDataImportPassedAt =
    env('TARGET_DATA_IMPORT_PASSED_AT') ||
    targetDataImportPassedAtFromReport('reports/target-data-import-check-latest.json') ||
    targetDataImportPassedAtFromReport('reports/target-data-import-check.json');
  add({
    id: 'target-go-live-check-evidence',
    stage: '目标环境',
    status: env('TARGET_GO_LIVE_CHECK_PASSED_AT') ? 'pass' : 'external_required',
    title: '目标环境严格验收',
    evidence: env('TARGET_GO_LIVE_CHECK_PASSED_AT') ? `TARGET_GO_LIVE_CHECK_PASSED_AT=${env('TARGET_GO_LIVE_CHECK_PASSED_AT')}` : '未发现目标环境严格验收通过标记。',
    command: 'npm run go-live:target-check',
    nextAction: env('TARGET_GO_LIVE_CHECK_PASSED_AT') ? undefined : '在预生产或客户目标环境执行严格验收，确认 PostgreSQL、真实provider、smoke和负载测试全部通过。'
  });
  add({
    id: 'target-data-import-evidence',
    stage: '目标环境',
    status: targetDataImportPassedAt ? 'pass' : 'external_required',
    title: '首批真实数据导入验收',
    evidence: targetDataImportPassedAt ? `TARGET_DATA_IMPORT_PASSED_AT=${targetDataImportPassedAt}` : '未发现目标环境首批真实数据导入通过标记或 target-data-import-check 通过报告。',
    command: 'TARGET_DATA_IMPORT_CONFIRM=import TARGET_CRM_CSV_FILE=... TARGET_POS_CSV_FILE=... npm run target:data-import && TARGET_DATA_IMPORT_BASE_URL=https://... TARGET_DATA_IMPORT_USER_ID=... TARGET_DATA_IMPORT_PASSWORD=... npm run target:data-import-check',
    nextAction: targetDataImportPassedAt ? undefined : '目标环境先执行 target:data-import 导入首批 CRM/POS CSV，再执行 target:data-import-check，确认CRM建档、POS挂接、任务生成、沟通证据链和AI销售教练均能消费真实样本，并至少有1位客户形成CRM+POS+任务+沟通+对话分析+AI复盘完整证据闭环。'
  });
  add({
    id: 'production-smoke-evidence',
    stage: '目标环境',
    status: env('PRODUCTION_SMOKE_PASSED_AT') ? 'pass' : 'external_required',
    title: '生产smoke验收',
    evidence: env('PRODUCTION_SMOKE_PASSED_AT') ? `PRODUCTION_SMOKE_PASSED_AT=${env('PRODUCTION_SMOKE_PASSED_AT')}` : '未发现目标环境 production smoke 通过标记。',
    command: 'PRODUCTION_SMOKE_BASE_URL=https://... PRODUCTION_SMOKE_USER_ID=... PRODUCTION_SMOKE_PASSWORD=... npm run smoke:production',
    nextAction: env('PRODUCTION_SMOKE_PASSED_AT') ? undefined : '目标服务启动后用真实账号执行 smoke 并保存输出。'
  });
  add({
    id: 'load-test-evidence',
    stage: '目标环境',
    status: env('LOAD_TEST_PASSED_AT') ? 'pass' : 'external_required',
    title: '核心API负载冒烟',
    evidence: env('LOAD_TEST_PASSED_AT') ? `LOAD_TEST_PASSED_AT=${env('LOAD_TEST_PASSED_AT')}` : '未发现目标环境负载冒烟通过标记。',
    command: 'PRODUCTION_LOAD_BASE_URL=https://... PRODUCTION_LOAD_USER_ID=... PRODUCTION_LOAD_PASSWORD=... npm run load:production',
    nextAction: env('LOAD_TEST_PASSED_AT') ? undefined : '导入目标规模数据后执行 load:production，并归档 p95/p99 报告。'
  });
}

function buildDocumentationEvidence() {
  const docs = [
    'docs/api-contract.md',
    'docs/import-api.md',
    'fixtures/import-templates/README.md',
    'fixtures/import-templates/crm-members-template.csv',
    'fixtures/import-templates/pos-orders-template.csv',
    'fixtures/import-templates/ticnote-records-template.csv',
    'fixtures/import-templates/wecom-messages-template.csv',
    'fixtures/import-templates/sms-records-template.csv',
    'fixtures/import-templates/payment-orders-template.csv',
    'fixtures/import-templates/crm-upload-payload.example.json',
    'fixtures/import-templates/pos-upload-payload.example.json',
    'fixtures/import-templates/target-data-import.env.example',
    'docs/provider-integration-checklist.md',
    'docs/data-import-go-live.md',
    'docs/production-deployment.md',
    'docs/go-live-gap-register.md',
    'docs/provider-proxy-openapi.yaml',
    'reports/provider-handoff-pack.md',
    'reports/provider-handoff-pack.json',
    'reports/target-readiness-pack.md',
    'reports/target-readiness-pack.json'
  ];
  const missing = docs.filter((doc) => !fileExists(doc));
  add({
    id: 'handoff-documents',
    stage: '交付材料',
    status: missing.length ? 'blocker' : 'pass',
    title: '实施交付文档',
    evidence: missing.length ? `缺少 ${missing.join('、')}` : docs.join('、'),
    nextAction: missing.length ? '补齐 API、provider、部署和缺口登记文档。' : undefined
  });

  const targetEvidencePack = hasScript('target:evidence-pack', ['target-evidence-pack.ts']);
  add({
    id: 'target-safe-evidence-package',
    stage: '交付材料',
    status: targetEvidencePack.ok ? 'pass' : 'blocker',
    title: '目标环境安全证据包',
    evidence: targetEvidencePack.ok ? 'target:evidence-pack 会归档 reports/** 安全验收报告，并禁止上传 backups/** 原始数据库备份。' : '缺少 target:evidence-pack 安全证据包脚本。',
    command: 'npm run target:evidence-pack',
    nextAction: targetEvidencePack.ok ? '目标环境 go-live:target-check 后执行 target:evidence-pack，并只上传脱敏报告与checksum。' : '补齐 target-evidence-pack.ts 和 package.json 脚本。'
  });
}

function buildDeploymentPackageEvidence() {
  const files = [
    'Dockerfile',
    'docker-compose.preprod.yml',
    '.dockerignore',
    '.env.preprod.example',
    'docs/provider-proxy-openapi.yaml'
  ];
  const missing = files.filter((file) => !fileExists(file));
  add({
    id: 'preproduction-deployment-package',
    stage: '交付材料',
    status: missing.length ? 'blocker' : 'pass',
    title: '预生产部署包',
    evidence: missing.length ? `缺少 ${missing.join('、')}` : files.join('、'),
    command: 'docker compose --env-file .env.preprod -f docker-compose.preprod.yml up -d --build',
    nextAction: missing.length ? '补齐容器镜像、compose、环境样例和 provider OpenAPI 契约。' : '目标环境替换真实密钥和 HTTPS provider proxy 后执行 go-live:target-check。'
  });
}

function releaseState(): ReleaseEvidenceReport['releaseState'] {
  if (count('blocker') > 0) return 'blocked';
  if (count('external_required') === 0 && count('warning') === 0) return 'ready_for_trial';
  if (count('external_required') > 0) return 'target_verification_required';
  return 'local_shell_ready';
}

function renderMarkdown(report: ReleaseEvidenceReport) {
  const lines = [
    '# 老友批萨 VIP 系统交付证据包',
    '',
    `生成时间：${report.generatedAt}`,
    `交付状态：${report.releaseState}`,
    '',
    `统计：通过 ${report.summary.pass}，警告 ${report.summary.warning}，阻塞 ${report.summary.blocker}，目标环境待验证 ${report.summary.externalRequired}`,
    '',
    '## 结论',
    '',
    report.releaseState === 'ready_for_trial'
      ? '当前证据显示已满足试点交付条件。仍建议在客户验收会上逐项确认真实接口、真实数据和账号权限。'
      : report.releaseState === 'target_verification_required'
        ? '本地正式前后端壳层和交付工具链已具备，但目标环境 PostgreSQL、真实 provider、生产 smoke 或负载冒烟仍需要执行并归档。'
        : report.releaseState === 'local_shell_ready'
          ? '本地壳层已基本齐备，但仍有警告项需要在交付前复核。'
          : '当前存在阻塞项，不能交付。',
    '',
    '## 验收项',
    ''
  ];
  report.items.forEach((item) => {
    lines.push(`### ${item.title}`);
    lines.push('');
    lines.push(`- 阶段：${item.stage}`);
    lines.push(`- 状态：${item.status}`);
    lines.push(`- 证据：${item.evidence}`);
    if (item.command) lines.push(`- 命令：\`${item.command}\``);
    if (item.nextAction) lines.push(`- 下一步：${item.nextAction}`);
    lines.push('');
  });
  return `${lines.join('\n')}\n`;
}

buildLocalGateEvidence();
buildProductionEnvironmentEvidence();
buildProviderEvidence();
buildRuntimeEvidence();
buildDocumentationEvidence();
buildDeploymentPackageEvidence();

const report: ReleaseEvidenceReport = {
  generatedAt: new Date().toISOString(),
  releaseState: releaseState(),
  summary: {
    pass: count('pass'),
    warning: count('warning'),
    blocker: count('blocker'),
    externalRequired: count('external_required')
  },
  items
};

mkdirSync(reportDir, { recursive: true });
writeFileSync(jsonFile, `${JSON.stringify(report, null, 2)}\n`, 'utf8');
writeFileSync(markdownFile, renderMarkdown(report), 'utf8');

console.log('\nRelease evidence report generated');
console.log(`state=${report.releaseState}`);
console.log(`pass=${report.summary.pass}, warning=${report.summary.warning}, blocker=${report.summary.blocker}, external_required=${report.summary.externalRequired}`);
console.log(`json=${path.relative(root, jsonFile)}`);
console.log(`markdown=${path.relative(root, markdownFile)}`);

if (report.summary.blocker > 0) {
  process.exit(1);
}
