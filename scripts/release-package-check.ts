import { existsSync, mkdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import path from 'node:path';

type CheckStatus = 'pass' | 'warning' | 'blocker';

interface ReleaseManifest {
  releaseName: string;
  releaseBoundary: string;
  requiredFiles: string[];
  requiredDirectories: string[];
  requiredScripts: string[];
  forbiddenFiles: string[];
  forbiddenDirectories: string[];
  secretScanFiles: string[];
  requiredEvidenceMarkers: string[];
}

interface CheckItem {
  id: string;
  status: CheckStatus;
  title: string;
  detail: string;
  nextAction?: string;
}

const root = process.cwd();
const manifestPath = process.env.RELEASE_MANIFEST_FILE || 'docs/release-manifest.json';
const reportFile = process.env.RELEASE_PACKAGE_REPORT_FILE?.trim() || 'reports/release-package-check-latest.json';
const checks: CheckItem[] = [];

const secretPatterns: Array<{ label: string; pattern: RegExp }> = [
  { label: 'AWS access key', pattern: /AKIA[0-9A-Z]{16}/ },
  { label: 'private key', pattern: /-----BEGIN (RSA |EC |OPENSSH |)PRIVATE KEY-----/ },
  { label: 'CorpSecret literal', pattern: /CorpSecret\s*[:=]\s*["']?[A-Za-z0-9_-]{12,}/i },
  { label: 'accessKeySecret literal', pattern: /accessKeySecret\s*[:=]\s*["']?[A-Za-z0-9_-]{12,}/i },
  { label: 'payment api key literal', pattern: /(wechat|alipay|payment).*?(secret|privateKey|apiKey)\s*[:=]\s*["']?[A-Za-z0-9_-]{16,}/i },
  { label: 'sms api secret literal', pattern: /(sms).*?(secret|accessKey)\s*[:=]\s*["']?[A-Za-z0-9_-]{16,}/i }
];

function add(item: CheckItem) {
  checks.push(item);
}

function resolve(relativePath: string) {
  return path.resolve(root, relativePath);
}

function read(relativePath: string) {
  return readFileSync(resolve(relativePath), 'utf8');
}

function readJson<T>(relativePath: string): T {
  return JSON.parse(read(relativePath)) as T;
}

function exists(relativePath: string) {
  return existsSync(resolve(relativePath));
}

function isDirectory(relativePath: string) {
  return exists(relativePath) && statSync(resolve(relativePath)).isDirectory();
}

function isFile(relativePath: string) {
  return exists(relativePath) && statSync(resolve(relativePath)).isFile();
}

function loadManifest(): ReleaseManifest {
  if (!isFile(manifestPath)) {
    add({
      id: 'manifest-file',
      status: 'blocker',
      title: '发布清单文件',
      detail: `${manifestPath} 不存在。`,
      nextAction: '创建 docs/release-manifest.json。'
    });
    return {
      releaseName: 'missing',
      releaseBoundary: '',
      requiredFiles: [],
      requiredDirectories: [],
      requiredScripts: [],
      forbiddenFiles: [],
      forbiddenDirectories: [],
      secretScanFiles: [],
      requiredEvidenceMarkers: []
    };
  }
  const manifest = readJson<ReleaseManifest>(manifestPath);
  const missingTopLevel = ['releaseName', 'releaseBoundary', 'requiredFiles', 'requiredDirectories', 'requiredScripts', 'forbiddenFiles', 'secretScanFiles', 'requiredEvidenceMarkers']
    .filter((key) => !(key in manifest));
  add({
    id: 'manifest-schema',
    status: missingTopLevel.length ? 'blocker' : 'pass',
    title: '发布清单结构',
    detail: missingTopLevel.length ? `缺少 ${missingTopLevel.join('、')}` : `${manifest.releaseName} 发布清单结构有效。`,
    nextAction: missingTopLevel.length ? '补齐发布清单顶层字段。' : undefined
  });
  return manifest;
}

function checkRequiredFiles(manifest: ReleaseManifest) {
  const missing = manifest.requiredFiles.filter((file) => !isFile(file));
  add({
    id: 'release-required-files',
    status: missing.length ? 'blocker' : 'pass',
    title: '发布包必需文件',
    detail: missing.length ? `缺少 ${missing.join('、')}` : `已找到 ${manifest.requiredFiles.length} 个必需文件。`,
    nextAction: missing.length ? '补齐发布包必需文件后再交付。' : undefined
  });
}

function checkRequiredDirectories(manifest: ReleaseManifest) {
  const missing = manifest.requiredDirectories.filter((directory) => !isDirectory(directory));
  add({
    id: 'release-required-directories',
    status: missing.length ? 'blocker' : 'pass',
    title: '发布包必需目录',
    detail: missing.length ? `缺少 ${missing.join('、')}` : `已找到 ${manifest.requiredDirectories.length} 个必需目录。`,
    nextAction: missing.length ? '补齐源代码、后端、脚本、测试或文档目录。' : undefined
  });
}

function checkScripts(manifest: ReleaseManifest) {
  const packageJson = readJson<{ scripts?: Record<string, string> }>('package.json');
  const missing = manifest.requiredScripts.filter((script) => !packageJson.scripts?.[script]);
  add({
    id: 'release-required-scripts',
    status: missing.length ? 'blocker' : 'pass',
    title: '发布包必需npm命令',
    detail: missing.length ? `缺少 ${missing.join('、')}` : `已配置 ${manifest.requiredScripts.length} 个必需命令。`,
    nextAction: missing.length ? '补齐 package.json scripts。' : undefined
  });
}

function checkForbiddenLocalFiles(manifest: ReleaseManifest) {
  const present = manifest.forbiddenFiles.filter((file) => isFile(file));
  const expectedLocalEnvFiles = present.filter((file) => ['.env', '.env.local', '.env.production', '.env.preprod'].includes(file));
  const blocking = present.filter((file) => !expectedLocalEnvFiles.includes(file));
  add({
    id: 'release-forbidden-files',
    status: blocking.length ? 'blocker' : expectedLocalEnvFiles.length ? 'warning' : 'pass',
    title: '禁止进入发布包的本地密钥文件',
    detail: blocking.length
      ? `当前工作区存在需移除的密钥文件 ${blocking.join('、')}`
      : expectedLocalEnvFiles.length
        ? `当前工作区存在 ${expectedLocalEnvFiles.join('、')}，发布包按白名单生成且 Docker 上下文会排除。`
        : '未发现禁止发布的本地密钥文件。',
    nextAction: blocking.length
      ? '移除或移出 provider/payment/sms 等真实密钥文件，再生成发布包。'
      : expectedLocalEnvFiles.length
        ? '不要直接压缩整个工作区；只使用 npm run release:bundle 生成交付包。'
        : undefined
  });
}

function checkForbiddenDirectories(manifest: ReleaseManifest) {
  const present = manifest.forbiddenDirectories.filter((directory) => isDirectory(directory));
  const expectedLocalOnly = present.filter((directory) => ['node_modules', 'test-results'].includes(directory));
  const blocking = present.filter((directory) => !expectedLocalOnly.includes(directory));
  add({
    id: 'release-forbidden-directories',
    status: blocking.length ? 'blocker' : expectedLocalOnly.length ? 'warning' : 'pass',
    title: '禁止进入发布包的本地目录',
    detail: blocking.length
      ? `存在需排除目录 ${blocking.join('、')}`
      : expectedLocalOnly.length
        ? `本地存在 ${expectedLocalOnly.join('、')}，发布打包时必须排除。`
        : '未发现禁止发布目录。',
    nextAction: blocking.length || expectedLocalOnly.length ? '发布包只按 release manifest 白名单打包，不要直接压缩整个工作区。' : undefined
  });
}

function checkSecretScan(manifest: ReleaseManifest) {
  const findings: string[] = [];
  manifest.secretScanFiles.forEach((file) => {
    if (!isFile(file)) return;
    const content = read(file);
    secretPatterns.forEach((item) => {
      if (item.pattern.test(content)) findings.push(`${file}:${item.label}`);
    });
  });
  add({
    id: 'release-secret-scan',
    status: findings.length ? 'blocker' : 'pass',
    title: '发布包样例和部署文件密钥扫描',
    detail: findings.length ? `发现疑似密钥 ${findings.join('、')}` : `已扫描 ${manifest.secretScanFiles.length} 个样例/部署/文档文件，未发现疑似真实密钥。`,
    nextAction: findings.length ? '删除真实密钥，只保留占位值或后端密钥引用。' : undefined
  });
}

function checkEvidenceMarkers(manifest: ReleaseManifest) {
  const releaseEvidence = isFile('reports/release-evidence.json') ? read('reports/release-evidence.json') : '';
  const scriptContent = isFile('scripts/release-evidence.ts') ? read('scripts/release-evidence.ts') : '';
  const missing = manifest.requiredEvidenceMarkers.filter((marker) => !releaseEvidence.includes(marker) && !scriptContent.includes(marker));
  add({
    id: 'release-evidence-markers',
    status: missing.length ? 'blocker' : 'pass',
    title: '交付证据标记覆盖',
    detail: missing.length ? `缺少 ${missing.join('、')}` : `已覆盖 ${manifest.requiredEvidenceMarkers.length} 个证据标记。`,
    nextAction: missing.length ? '补齐 release evidence 中的目标环境验收标记。' : undefined
  });
}

function checkDockerignore(manifest: ReleaseManifest) {
  if (!isFile('.dockerignore')) {
    add({
      id: 'dockerignore-release-boundary',
      status: 'blocker',
      title: 'Docker构建排除规则',
      detail: '.dockerignore 不存在。',
      nextAction: '创建 .dockerignore，排除 node_modules、真实env、本地报告和测试产物。'
    });
    return;
  }
  const content = read('.dockerignore');
  const required = ['node_modules', '.env', '.env.*', 'reports', 'release', 'test-results'];
  const missing = required.filter((fragment) => !content.includes(fragment));
  add({
    id: 'dockerignore-release-boundary',
    status: missing.length ? 'blocker' : 'pass',
    title: 'Docker构建排除规则',
    detail: missing.length ? `缺少 ${missing.join('、')}` : 'Docker 构建上下文已排除本地依赖、真实env和测试报告。',
    nextAction: missing.length ? '补齐 .dockerignore 排除规则。' : undefined
  });
}

function printReport() {
  const blockers = checks.filter((item) => item.status === 'blocker');
  const warnings = checks.filter((item) => item.status === 'warning');
  console.log('\nRelease package check');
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
    console.error(`\nRelease package check failed: ${blockers.length} blocker, ${warnings.length} warning.`);
    process.exit(1);
  }
  console.log(`\nRelease package check passed: ${checks.length} checks, ${warnings.length} warning.`);
  console.log(`Mark evidence after pass: RELEASE_PACKAGE_CHECK_PASSED_AT=${new Date().toISOString()}`);
}

const manifest = loadManifest();
checkRequiredFiles(manifest);
checkRequiredDirectories(manifest);
checkScripts(manifest);
checkForbiddenLocalFiles(manifest);
checkForbiddenDirectories(manifest);
checkSecretScan(manifest);
checkEvidenceMarkers(manifest);
checkDockerignore(manifest);
printReport();
