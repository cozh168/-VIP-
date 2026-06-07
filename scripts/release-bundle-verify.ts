import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, readdirSync, statSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';

interface ReleaseManifest {
  releaseName: string;
  requiredFiles: string[];
  requiredDirectories: string[];
  forbiddenFiles: string[];
  forbiddenDirectories: string[];
}

interface BundleReport {
  generatedAt?: string;
  bundleName?: string;
  bundleDirectory?: string;
  archiveFile?: string;
  checksumFile?: string;
  fileCount?: number;
}

interface VerifyTarget {
  status: 'pass' | 'fail' | 'skipped';
  checkedFiles: number;
  failures: string[];
}

interface VerifyReport {
  generatedAt: string;
  manifestFile: string;
  bundleReportFile: string;
  bundleDirectory?: string;
  archiveFile?: string;
  directory: VerifyTarget;
  archive: VerifyTarget;
}

const root = process.cwd();
const manifestFile = process.env.RELEASE_MANIFEST_FILE || 'docs/release-manifest.json';
const bundleReportFile = process.env.RELEASE_BUNDLE_REPORT || 'reports/release-bundle-latest.json';
const reportsRoot = path.resolve(root, process.env.RELEASE_REPORT_DIR || 'reports');
const verifyReportFile = path.join(reportsRoot, 'release-bundle-verify-latest.json');

function resolve(relativePath: string) {
  return path.resolve(root, relativePath);
}

function readJson<T>(relativePath: string): T {
  return JSON.parse(readFileSync(resolve(relativePath), 'utf8')) as T;
}

function normalize(relativePath: string) {
  return relativePath.split(path.sep).join('/').replace(/^\.?\//, '');
}

function sha256File(filePath: string) {
  return createHash('sha256').update(readFileSync(filePath)).digest('hex');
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

function parseChecksumManifest(content: string) {
  const entries = new Map<string, string>();
  for (const line of content.split('\n')) {
    const trimmed = line.trim();
    if (!trimmed) continue;
    const match = trimmed.match(/^([a-f0-9]{64})\s{2}(.+)$/);
    if (!match) throw new Error(`校验和格式错误：${line}`);
    entries.set(normalize(match[2]), match[1]);
  }
  return entries;
}

function assertRequiredAndForbidden(files: string[], manifest: ReleaseManifest, failures: string[]) {
  const fileSet = new Set(files);
  for (const file of manifest.requiredFiles) {
    if (!fileSet.has(normalize(file))) failures.push(`缺少必需文件：${file}`);
  }
  for (const directory of manifest.requiredDirectories) {
    const prefix = `${normalize(directory)}/`;
    if (!files.some((file) => file.startsWith(prefix))) failures.push(`缺少必需目录内容：${directory}`);
  }
  for (const file of manifest.forbiddenFiles) {
    if (fileSet.has(normalize(file))) failures.push(`包含禁止文件：${file}`);
  }
  for (const directory of manifest.forbiddenDirectories) {
    const prefix = `${normalize(directory)}/`;
    if (files.some((file) => file === normalize(directory) || file.startsWith(prefix))) failures.push(`包含禁止目录：${directory}`);
  }
}

function verifyDirectory(bundleDirectory: string, manifest: ReleaseManifest): VerifyTarget {
  const failures: string[] = [];
  const bundleDir = resolve(bundleDirectory);
  if (!existsSync(bundleDir) || !statSync(bundleDir).isDirectory()) {
    return { status: 'fail', checkedFiles: 0, failures: [`发布目录不存在：${bundleDirectory}`] };
  }

  const files = walkFiles(bundleDir);
  assertRequiredAndForbidden(files, manifest, failures);
  for (const metadataFile of ['RELEASE_BUNDLE.json', 'RELEASE_BUNDLE.md', 'RELEASE_CHECKSUMS.sha256', 'DELIVERY_INDEX.md', 'DELIVERY_INDEX.json']) {
    if (!files.includes(metadataFile)) failures.push(`缺少发布元数据文件：${metadataFile}`);
  }
  for (const evidenceFile of ['reports/import-api-rehearsal-latest.md', 'reports/import-api-rehearsal-latest.json']) {
    if (!files.includes(evidenceFile)) failures.push(`缺少完整闭环演练报告：${evidenceFile}`);
  }

  const checksumFile = path.join(bundleDir, 'RELEASE_CHECKSUMS.sha256');
  if (existsSync(checksumFile)) {
    try {
      const checksumEntries = parseChecksumManifest(readFileSync(checksumFile, 'utf8'));
      const signedFiles = files.filter((file) => file !== 'RELEASE_CHECKSUMS.sha256');
      for (const file of signedFiles) {
        const expected = checksumEntries.get(file);
        if (!expected) {
          failures.push(`校验清单缺少文件：${file}`);
          continue;
        }
        const actual = sha256File(path.join(bundleDir, file));
        if (actual !== expected) failures.push(`SHA256不一致：${file}`);
      }
      for (const file of checksumEntries.keys()) {
        if (!signedFiles.includes(file)) failures.push(`校验清单包含不存在文件：${file}`);
      }
    } catch (error) {
      failures.push(error instanceof Error ? error.message : String(error));
    }
  }

  return {
    status: failures.length ? 'fail' : 'pass',
    checkedFiles: files.length,
    failures
  };
}

function normalizeArchiveEntry(entry: string, bundleName?: string) {
  const normalized = normalize(entry).replace(/\/$/, '');
  if (!normalized) return '';
  const parts = normalized.split('/');
  if (bundleName && parts[0] === bundleName) parts.shift();
  return parts.join('/');
}

function verifyArchive(archiveFile: string | undefined, bundleName: string | undefined, manifest: ReleaseManifest, directoryFiles: string[]): VerifyTarget {
  if (!archiveFile) {
    return { status: 'skipped', checkedFiles: 0, failures: [] };
  }
  const archivePath = resolve(archiveFile);
  if (!existsSync(archivePath) || !statSync(archivePath).isFile()) {
    return { status: 'fail', checkedFiles: 0, failures: [`发布压缩包不存在：${archiveFile}`] };
  }
  const result = spawnSync('tar', ['-tzf', archivePath], { cwd: root, encoding: 'utf8' });
  if (result.status !== 0) {
    const detail = result.stderr || result.stdout || `exit ${result.status ?? 'unknown'}`;
    return { status: 'fail', checkedFiles: 0, failures: [`无法读取tar目录：${detail}`] };
  }
  const files = result.stdout
    .split('\n')
    .filter((line) => line && !line.endsWith('/'))
    .map((line) => normalizeArchiveEntry(line, bundleName))
    .filter(Boolean)
    .sort();
  const failures: string[] = [];
  assertRequiredAndForbidden(files, manifest, failures);
  if (!files.includes('RELEASE_CHECKSUMS.sha256')) failures.push('压缩包缺少 RELEASE_CHECKSUMS.sha256');
  for (const metadataFile of ['DELIVERY_INDEX.md', 'DELIVERY_INDEX.json']) {
    if (!files.includes(metadataFile)) failures.push(`压缩包缺少 ${metadataFile}`);
  }
  for (const evidenceFile of ['reports/import-api-rehearsal-latest.md', 'reports/import-api-rehearsal-latest.json']) {
    if (!files.includes(evidenceFile)) failures.push(`压缩包缺少完整闭环演练报告：${evidenceFile}`);
  }
  if (directoryFiles.length) {
    const archiveSet = new Set(files);
    for (const file of directoryFiles) {
      if (!archiveSet.has(file)) failures.push(`压缩包缺少目录文件：${file}`);
    }
  }
  return {
    status: failures.length ? 'fail' : 'pass',
    checkedFiles: files.length,
    failures
  };
}

const manifest = readJson<ReleaseManifest>(manifestFile);
if (!existsSync(resolve(bundleReportFile))) {
  throw new Error(`缺少发布包报告：${bundleReportFile}。请先执行 npm run release:bundle`);
}

const bundleReport = readJson<BundleReport>(bundleReportFile);
if (!bundleReport.bundleDirectory) {
  throw new Error(`发布包报告缺少 bundleDirectory：${bundleReportFile}`);
}

const directory = verifyDirectory(bundleReport.bundleDirectory, manifest);
const bundleDir = resolve(bundleReport.bundleDirectory);
const directoryFiles = existsSync(bundleDir) && statSync(bundleDir).isDirectory() ? walkFiles(bundleDir) : [];
const archive = verifyArchive(bundleReport.archiveFile, bundleReport.bundleName, manifest, directoryFiles);
const report: VerifyReport = {
  generatedAt: new Date().toISOString(),
  manifestFile,
  bundleReportFile,
  bundleDirectory: bundleReport.bundleDirectory,
  archiveFile: bundleReport.archiveFile,
  directory,
  archive
};

mkdirSync(reportsRoot, { recursive: true });
writeFileSync(verifyReportFile, `${JSON.stringify(report, null, 2)}\n`, 'utf8');

const failed = [directory, archive].some((target) => target.status === 'fail');
console.log('\nRelease bundle verification');
console.log(`directory=${directory.status} files=${directory.checkedFiles}`);
console.log(`archive=${archive.status} files=${archive.checkedFiles}`);
console.log(`report=${path.relative(root, verifyReportFile)}`);
if (failed) {
  for (const failure of [...directory.failures, ...archive.failures]) console.error(`- ${failure}`);
  process.exit(1);
}
console.log(`RELEASE_BUNDLE_VERIFIED_AT=${report.generatedAt}`);
