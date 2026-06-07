import { createHash } from 'node:crypto';
import { cpSync, existsSync, mkdirSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';

interface BundleReport {
  generatedAt: string;
  bundleName: string;
  bundleDirectory: string;
  archiveFile?: string;
  checksumFile: string;
  fileCount: number;
  releaseBoundary: string;
  manifestFile: string;
  finalizedAt?: string;
  evidenceFinalizedAt?: string;
  refreshedEvidenceFiles?: string[];
}

const root = process.cwd();
const reportsRoot = path.resolve(root, process.env.RELEASE_REPORT_DIR || 'reports');
const bundleReportPath = path.join(reportsRoot, 'release-bundle-latest.json');
const evidenceFiles = [
  'reports/release-evidence.md',
  'reports/release-evidence.json',
  'reports/import-api-rehearsal-latest.md',
  'reports/import-api-rehearsal-latest.json',
  'reports/import-template-check-latest.md',
  'reports/import-template-check-latest.json',
  'reports/target-data-import-latest.md',
  'reports/target-data-import-latest.json',
  'reports/provider-handoff-pack.md',
  'reports/provider-handoff-pack.json',
  'reports/target-readiness-pack.md',
  'reports/target-readiness-pack.json'
];

function resolve(relativePath: string) {
  return path.resolve(root, relativePath);
}

function readJson<T>(filePath: string): T {
  return JSON.parse(readFileSync(filePath, 'utf8')) as T;
}

function normalize(relativePath: string) {
  return relativePath.split(path.sep).join('/');
}

function walkFiles(directory: string): string[] {
  const result: string[] = [];
  const stack = [directory];
  while (stack.length) {
    const current = stack.pop()!;
    const stats = statSync(current);
    if (stats.isDirectory()) {
      for (const name of readdirSync(current)) stack.push(path.join(current, name));
    } else if (stats.isFile()) {
      result.push(normalize(path.relative(directory, current)));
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

function recreateArchive(report: BundleReport) {
  if (!report.archiveFile) return undefined;
  const archivePath = resolve(report.archiveFile);
  rmSync(archivePath, { force: true });
  const releaseRoot = path.dirname(archivePath);
  const result = spawnSync('tar', ['-czf', archivePath, '-C', releaseRoot, report.bundleName], {
    cwd: root,
    stdio: 'inherit'
  });
  if (result.status !== 0) {
    throw new Error(`tar archive failed with exit code ${result.status ?? 'unknown'}`);
  }
  return report.archiveFile;
}

if (!existsSync(bundleReportPath)) {
  throw new Error('缺少 reports/release-bundle-latest.json，请先执行 npm run release:bundle。');
}

const report = readJson<BundleReport>(bundleReportPath);
const bundleDir = resolve(report.bundleDirectory);
if (!existsSync(bundleDir) || !statSync(bundleDir).isDirectory()) {
  throw new Error(`发布目录不存在：${report.bundleDirectory}`);
}

const refreshedEvidenceFiles = evidenceFiles.filter((file) => existsSync(resolve(file)));
for (const file of refreshedEvidenceFiles) {
  const destination = path.join(bundleDir, file);
  mkdirSync(path.dirname(destination), { recursive: true });
  cpSync(resolve(file), destination, { force: true });
}

const bundleMetadataFile = path.join(bundleDir, 'RELEASE_BUNDLE.json');
const existingMetadata = existsSync(bundleMetadataFile) ? readJson<Record<string, unknown>>(bundleMetadataFile) : {};
const finalizedAt =
  report.finalizedAt ||
  (typeof existingMetadata.finalizedAt === 'string' ? existingMetadata.finalizedAt : undefined) ||
  new Date().toISOString();
const evidenceFinalizedAt = new Date().toISOString();
if (existsSync(bundleMetadataFile)) {
  writeFileSync(
    bundleMetadataFile,
    `${JSON.stringify({ ...existingMetadata, finalizedAt, evidenceFinalizedAt, refreshedEvidenceFiles }, null, 2)}\n`,
    'utf8'
  );
}

const bundleMarkdownFile = path.join(bundleDir, 'RELEASE_BUNDLE.md');
if (existsSync(bundleMarkdownFile)) {
  const current = readFileSync(bundleMarkdownFile, 'utf8').replace(/\n最终封包时间：.*\n?$/, '');
  writeFileSync(bundleMarkdownFile, `${current.trimEnd()}\n\n最终封包时间：${finalizedAt}\n`, 'utf8');
}

const checksumFile = writeChecksumManifest(bundleDir);
const files = walkFiles(bundleDir);
recreateArchive(report);

const finalizedReport: BundleReport = {
  ...report,
  finalizedAt,
  evidenceFinalizedAt,
  refreshedEvidenceFiles,
  checksumFile: path.relative(root, checksumFile),
  fileCount: files.length
};

mkdirSync(reportsRoot, { recursive: true });
writeFileSync(bundleReportPath, `${JSON.stringify(finalizedReport, null, 2)}\n`, 'utf8');

console.log('\nRelease bundle finalized');
console.log(`bundle=${finalizedReport.bundleDirectory}`);
if (finalizedReport.archiveFile) console.log(`archive=${finalizedReport.archiveFile}`);
console.log(`refreshedEvidenceFiles=${refreshedEvidenceFiles.length}`);
console.log(`RELEASE_BUNDLE_FINALIZED_AT=${finalizedAt}`);
