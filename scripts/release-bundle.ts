import { cpSync, existsSync, mkdirSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';

interface ReleaseManifest {
  releaseName: string;
  releaseBoundary: string;
  requiredFiles: string[];
  requiredDirectories: string[];
  forbiddenFiles: string[];
  forbiddenDirectories: string[];
  secretScanFiles: string[];
}

interface BundleReport {
  generatedAt: string;
  bundleName: string;
  bundleDirectory: string;
  archiveFile?: string;
  checksumFile: string;
  fileCount: number;
  releaseBoundary: string;
  manifestFile: string;
  warnings?: string[];
  deliveryIndex?: {
    docs: string[];
    commands: string[];
    externalRequired: string[];
  };
}

const root = process.cwd();
const manifestFile = process.env.RELEASE_MANIFEST_FILE || 'docs/release-manifest.json';
const releaseRoot = path.resolve(root, process.env.RELEASE_OUTPUT_DIR || 'release');
const reportsRoot = path.resolve(root, process.env.RELEASE_REPORT_DIR || 'reports');
const skipArchive = process.env.RELEASE_BUNDLE_SKIP_ARCHIVE === 'true';
const timestamp = (process.env.RELEASE_BUNDLE_VERSION || new Date().toISOString()).replace(/[:.]/g, '-');
const localEnvFilesAllowedOutsideBundle = new Set(['.env', '.env.local', '.env.production', '.env.preprod']);

function resolve(relativePath: string) {
  return path.resolve(root, relativePath);
}

function readJson<T>(relativePath: string): T {
  return JSON.parse(readFileSync(resolve(relativePath), 'utf8')) as T;
}

function isFile(relativePath: string) {
  const file = resolve(relativePath);
  return existsSync(file) && statSync(file).isFile();
}

function isDirectory(relativePath: string) {
  const directory = resolve(relativePath);
  return existsSync(directory) && statSync(directory).isDirectory();
}

function assertNoMissing(manifest: ReleaseManifest) {
  const missingFiles = manifest.requiredFiles.filter((file) => !isFile(file));
  const missingDirectories = manifest.requiredDirectories.filter((directory) => !isDirectory(directory));
  const existingForbiddenFiles = manifest.forbiddenFiles.filter((file) => isFile(file));
  const forbiddenFiles = existingForbiddenFiles.filter((file) => !localEnvFilesAllowedOutsideBundle.has(file));
  const warnings = existingForbiddenFiles
    .filter((file) => localEnvFilesAllowedOutsideBundle.has(file))
    .map((file) => `${file} exists locally and will be excluded from the whitelist release bundle.`);
  if (missingFiles.length || missingDirectories.length || forbiddenFiles.length) {
    const lines = [
      missingFiles.length ? `缺少文件：${missingFiles.join('、')}` : '',
      missingDirectories.length ? `缺少目录：${missingDirectories.join('、')}` : '',
      forbiddenFiles.length ? `发现禁止发布文件：${forbiddenFiles.join('、')}` : ''
    ].filter(Boolean);
    throw new Error(lines.join('\n'));
  }
  return warnings;
}

function shouldIgnore(relativePath: string, manifest: ReleaseManifest) {
  const normalized = relativePath.split(path.sep).join('/');
  return manifest.forbiddenDirectories.some((directory) => normalized === directory || normalized.startsWith(`${directory}/`));
}

function copyFileToBundle(relativePath: string, bundleDir: string) {
  const destination = path.join(bundleDir, relativePath);
  mkdirSync(path.dirname(destination), { recursive: true });
  cpSync(resolve(relativePath), destination, { force: true });
}

function copyDirectoryToBundle(relativePath: string, bundleDir: string, manifest: ReleaseManifest) {
  const destination = path.join(bundleDir, relativePath);
  mkdirSync(path.dirname(destination), { recursive: true });
  cpSync(resolve(relativePath), destination, {
    recursive: true,
    force: true,
    filter: (source) => {
      const rel = path.relative(root, source);
      if (!rel) return true;
      return !shouldIgnore(rel, manifest);
    }
  });
}

function walkFiles(directory: string): string[] {
  const result: string[] = [];
  const stack = [directory];
  while (stack.length) {
    const current = stack.pop()!;
    const stats = statSync(current);
    if (stats.isDirectory()) {
      const names = readdirSync(current);
      names.forEach((name) => stack.push(path.join(current, name)));
    } else if (stats.isFile()) {
      result.push(path.relative(directory, current).split(path.sep).join('/'));
    }
  }
  return result.sort();
}

function sha256File(filePath: string) {
  return createHash('sha256').update(readFileSync(filePath)).digest('hex');
}

function writeChecksumManifest(bundleDir: string) {
  const files = walkFiles(bundleDir).filter((file) => file !== 'RELEASE_CHECKSUMS.sha256');
  const lines = files.map((file) => `${sha256File(path.join(bundleDir, file))}  ${file}`);
  const checksumFile = path.join(bundleDir, 'RELEASE_CHECKSUMS.sha256');
  writeFileSync(checksumFile, `${lines.join('\n')}\n`, 'utf8');
  return checksumFile;
}

function writeDeliveryIndex(bundleDir: string, manifest: ReleaseManifest, bundleMetadata: Record<string, unknown>) {
  const docs = [
    'reports/release-evidence.md',
    'reports/import-api-rehearsal-latest.md',
    'reports/import-template-check-latest.md',
    'reports/target-data-import-latest.md',
    'reports/provider-handoff-pack.md',
    'reports/target-readiness-pack.md',
    'docs/production-deployment.md',
    'docs/provider-integration-checklist.md',
    'docs/import-api.md',
    'docs/data-import-go-live.md',
    'docs/provider-proxy-openapi.yaml',
    'docs/api-contract.md',
    'docs/go-live-gap-register.md'
  ].filter((file) => existsSync(path.join(bundleDir, file)));
  const importTemplates = [
    'fixtures/import-templates/README.md',
    'fixtures/import-templates/crm-members-template.csv',
    'fixtures/import-templates/pos-orders-template.csv',
    'fixtures/import-templates/ticnote-records-template.csv',
    'fixtures/import-templates/wecom-messages-template.csv',
    'fixtures/import-templates/sms-records-template.csv',
    'fixtures/import-templates/payment-orders-template.csv',
    'fixtures/import-templates/crm-upload-payload.example.json',
    'fixtures/import-templates/pos-upload-payload.example.json',
    'fixtures/import-templates/target-data-import.env.example'
  ].filter((file) => existsSync(path.join(bundleDir, file)));
  const commands = [
    'npm ci',
    'npm run build',
    'npm run env:production-check',
    'npm run provider:contract-check',
    'npm run db:postgres:rehearsal',
    'npm run target:data-import',
    'npm run import:api-rehearsal',
    'npm run import:template-check',
    'npm run target:data-import-check',
    'npm run smoke:production',
    'npm run load:production',
    'npm run go-live:target-check',
    'npm run target:evidence-pack',
    'npm run release:evidence',
    'npm run release:finalize',
    'npm run release:verify',
    'npm run release:smoke',
    'npm run release:attest'
  ];
  const externalRequired = [
    'APP_MODE=production 和 VITE_APP_MODE=production',
    'PostgreSQL DATABASE_URL',
    'SESSION_SECRET、PAYMENT_CALLBACK_TOKEN、SMS_CALLBACK_TOKEN',
    'POS、CRM、企业微信、TicNote、短信、支付 6 个 HTTPS provider proxy',
    'CRM/POS/TicNote/短信/支付首批真实数据导入验收',
    '目标环境 production smoke 账号',
    '目标环境核心 API 负载冒烟'
  ];
  const indexJson = {
    ...bundleMetadata,
    deliveryIndexVersion: 1,
    releaseBoundary: manifest.releaseBoundary,
    documents: docs,
    importTemplates,
    commands,
    externalRequired,
    finalGate: 'npm run go-live:target-check',
    evidenceFile: 'reports/release-evidence.md'
  };
  const indexMarkdown = [
    `# ${manifest.releaseName} 交付索引`,
    '',
    `生成时间：${bundleMetadata.generatedAt}`,
    '',
    '## 交付边界',
    '',
    manifest.releaseBoundary,
    '',
    '该发布包已经包含正式前后端壳层、生产部署骨架、PostgreSQL迁移、provider代理契约、验收脚本和交付文档。它不包含真实第三方 Secret，也不内置真实 POS/CRM/企业微信/TicNote/短信/支付厂商实现。',
    '',
    '包内 `reports/**` 是打包前已经生成的交付证据。`npm run release:verify`、`npm run release:smoke` 和 `npm run release:attest` 是对当前 tar 包的包外复验证据，会输出到工作区 `reports/release-bundle-verify-latest.json`、`reports/release-bundle-smoke-latest.json` 和 `reports/release-final-attestation-latest.json/md`；交付归档时应与 tar 包一起保存，但它们不可能预先写进同一个已生成的 tar 包。',
    '',
    '## 先看这些文件',
    '',
    ...docs.map((file) => `- \`${file}\``),
    '',
    '## 可填写导入模板',
    '',
    ...importTemplates.map((file) => `- \`${file}\``),
    '',
    '## 目标环境必须补齐',
    '',
    ...externalRequired.map((item) => `- ${item}`),
    '',
    '## 目标环境执行顺序',
    '',
    '```bash',
    commands.join('\n'),
    '```',
    '',
    '最终只以 `npm run go-live:target-check` 和 `reports/release-evidence.md` 为上线验收结论。`target_verification_required` 表示本地包和工具链可交付，但客户目标环境尚未完成验证；`ready_for_trial` 才表示目标环境试点验收通过。',
    '',
    '## 禁止事项',
    '',
    '- 不要把本地 mock provider、provider stub 或 dry-run 当成真实第三方接口成功。',
    '- 不要把内存、JSON 或 SQLite 仓库作为正式生产数据库。',
    '- 不要把真实 Secret、支付密钥、短信密钥或企业微信 Secret 写入前端、Git 或报告文件。',
    '- 不要上传 `backups/**` 原始PostgreSQL备份；目标环境归档请执行 `npm run target:evidence-pack`。',
    '- 不要跳过 `npm run go-live:target-check` 直接声明客户环境上线就绪。',
    ''
  ].join('\n');
  writeFileSync(path.join(bundleDir, 'DELIVERY_INDEX.json'), `${JSON.stringify(indexJson, null, 2)}\n`, 'utf8');
  writeFileSync(path.join(bundleDir, 'DELIVERY_INDEX.md'), indexMarkdown, 'utf8');
  return { docs, commands, externalRequired, importTemplates };
}

function assertNoForbiddenInBundle(bundleDir: string, manifest: ReleaseManifest) {
  const files = walkFiles(bundleDir);
  const forbiddenFiles = manifest.forbiddenFiles.filter((file) => files.includes(file));
  const forbiddenDirectories = files.filter((file) => manifest.forbiddenDirectories.some((directory) => file === directory || file.startsWith(`${directory}/`)));
  if (forbiddenFiles.length || forbiddenDirectories.length) {
    throw new Error(`发布包包含禁止项：${[...forbiddenFiles, ...forbiddenDirectories].join('、')}`);
  }
  return files;
}

function createArchive(bundleName: string, bundleDir: string) {
  if (skipArchive) return undefined;
  const archive = path.join(releaseRoot, `${bundleName}.tar.gz`);
  const result = spawnSync('tar', ['-czf', archive, '-C', releaseRoot, bundleName], {
    cwd: root,
    stdio: 'inherit'
  });
  if (result.status !== 0) {
    throw new Error(`tar archive failed with exit code ${result.status ?? 'unknown'}`);
  }
  return archive;
}

const manifest = readJson<ReleaseManifest>(manifestFile);
const warnings = assertNoMissing(manifest);
warnings.forEach((warning) => console.warn(`[WARN] ${warning}`));

const bundleName = `${manifest.releaseName}-${timestamp}`;
const bundleDir = path.join(releaseRoot, bundleName);
rmSync(bundleDir, { recursive: true, force: true });
mkdirSync(bundleDir, { recursive: true });

manifest.requiredFiles.forEach((file) => copyFileToBundle(file, bundleDir));
manifest.requiredDirectories.forEach((directory) => copyDirectoryToBundle(directory, bundleDir, manifest));

const filesBeforeManifest = assertNoForbiddenInBundle(bundleDir, manifest);
const bundleMetadata = {
  generatedAt: new Date().toISOString(),
  releaseName: manifest.releaseName,
  releaseBoundary: manifest.releaseBoundary,
  sourceManifest: manifestFile,
  fileCountBeforeMetadata: filesBeforeManifest.length
};
writeFileSync(path.join(bundleDir, 'RELEASE_BUNDLE.json'), `${JSON.stringify(bundleMetadata, null, 2)}\n`, 'utf8');
writeFileSync(path.join(bundleDir, 'RELEASE_BUNDLE.md'), `# ${manifest.releaseName}\n\n生成时间：${bundleMetadata.generatedAt}\n\n交付边界：${manifest.releaseBoundary}\n\n该目录由 \`npm run release:bundle\` 按 \`${manifestFile}\` 白名单生成，不应手工追加真实密钥或本地缓存目录。实施人员请优先阅读 \`DELIVERY_INDEX.md\`。\n`, 'utf8');
const deliveryIndex = writeDeliveryIndex(bundleDir, manifest, bundleMetadata);
const checksumFile = writeChecksumManifest(bundleDir);

const files = assertNoForbiddenInBundle(bundleDir, manifest);
const archiveFile = createArchive(bundleName, bundleDir);
const report: BundleReport = {
  generatedAt: new Date().toISOString(),
  bundleName,
  bundleDirectory: path.relative(root, bundleDir),
  archiveFile: archiveFile ? path.relative(root, archiveFile) : undefined,
  checksumFile: path.relative(root, checksumFile),
  fileCount: files.length,
  releaseBoundary: manifest.releaseBoundary,
  manifestFile,
  warnings,
  deliveryIndex
};

mkdirSync(reportsRoot, { recursive: true });
writeFileSync(path.join(reportsRoot, 'release-bundle-latest.json'), `${JSON.stringify(report, null, 2)}\n`, 'utf8');

console.log('\nRelease bundle generated');
console.log(`bundle=${report.bundleDirectory}`);
if (report.archiveFile) console.log(`archive=${report.archiveFile}`);
console.log(`files=${report.fileCount}`);
console.log(`Mark evidence after pass: RELEASE_BUNDLE_CREATED_AT=${report.generatedAt}`);
