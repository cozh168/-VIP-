import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { mkdirSync, writeFileSync } from 'node:fs';
import { createServerAppAsync } from '../server/app';
import { maskDatabaseUrl } from '../server/db/databaseConfig';
import { runPostgresMigrations } from '../server/db/postgres/migratePostgres';
import {
  exportPostgresSnapshotBackup,
  readPostgresBackupFile,
  restorePostgresSnapshotBackup
} from '../server/db/postgres/postgresBackup';

const restoreConfirm = 'I_UNDERSTAND_OVERWRITE';
const reportDir = path.resolve(process.cwd(), process.env.POSTGRES_REHEARSAL_REPORT_DIR || 'reports');
const reportJson = path.join(reportDir, 'postgres-rehearsal-latest.json');
const reportMarkdown = path.join(reportDir, 'postgres-rehearsal-latest.md');

interface RehearsalStep {
  name: string;
  status: 'pass' | 'fail';
  durationMs: number;
  error?: string;
}

interface RehearsalReport {
  generatedAt: string;
  status: 'pass' | 'fail';
  database: string;
  providerMode: string;
  restoreExercised: boolean;
  smokeExercised: boolean;
  backup?: {
    outputFile: string;
    checksum: string;
    schemaVersion?: string;
    snapshotUpdatedAt?: string;
    coreTableCounts: Record<string, number>;
  };
  steps: RehearsalStep[];
}

const report: RehearsalReport = {
  generatedAt: new Date().toISOString(),
  status: 'fail',
  database: 'unset',
  providerMode: process.env.EXTERNAL_PROVIDER_MODE || 'unset',
  restoreExercised: process.env.POSTGRES_REHEARSAL_RESTORE === 'true',
  smokeExercised: process.env.POSTGRES_REHEARSAL_SKIP_SMOKE !== 'true',
  steps: []
};

function writeReport() {
  mkdirSync(reportDir, { recursive: true });
  writeFileSync(reportJson, `${JSON.stringify(report, null, 2)}\n`, 'utf8');
  const lines = [
    '# PostgreSQL 生产演练报告',
    '',
    `生成时间：${report.generatedAt}`,
    `状态：${report.status}`,
    `数据库：${report.database}`,
    `Provider模式：${report.providerMode}`,
    `恢复演练：${report.restoreExercised ? '已执行' : '未执行'}`,
    `生产smoke：${report.smokeExercised ? '已执行' : '未执行'}`,
    '',
    '## 备份摘要',
    '',
    report.backup
      ? [
          `- 文件：${report.backup.outputFile}`,
          `- checksum：${report.backup.checksum}`,
          `- schemaVersion：${report.backup.schemaVersion || 'unknown'}`,
          `- snapshotUpdatedAt：${report.backup.snapshotUpdatedAt || 'unknown'}`,
          `- 核心表行数：${Object.entries(report.backup.coreTableCounts).map(([table, count]) => `${table}=${count}`).join('，')}`
        ].join('\n')
      : '- 未生成备份。',
    '',
    '## 步骤',
    '',
    '| 步骤 | 状态 | 耗时 | 错误 |',
    '| --- | --- | ---: | --- |',
    ...report.steps.map((step) => `| ${step.name} | ${step.status} | ${step.durationMs}ms | ${step.error || ''} |`),
    '',
    '原始备份可能包含客户资料和业务数据，不应上传到CI artifact；交付归档只上传本报告和checksum。',
    ''
  ];
  writeFileSync(reportMarkdown, `${lines.join('\n')}\n`, 'utf8');
}

function assertEnv() {
  const databaseUrl = process.env.DATABASE_URL || '';
  if (!/^postgres(ql)?:\/\//.test(databaseUrl)) {
    throw new Error('PostgreSQL生产演练必须设置 DATABASE_URL=postgres://...。');
  }
  if (!process.env.SESSION_SECRET || process.env.SESSION_SECRET.length < 32) {
    throw new Error('PostgreSQL生产演练必须设置长度不少于32位的 SESSION_SECRET。');
  }
  const hasSmokeCredential = Boolean(
    (process.env.PRODUCTION_SMOKE_USER_ID || process.env.SMOKE_USER_ID) &&
      (process.env.PRODUCTION_SMOKE_PASSWORD || process.env.SMOKE_PASSWORD)
  );
  if (!hasSmokeCredential && !process.env.BOOTSTRAP_ADMIN_PASSWORD) {
    throw new Error('PostgreSQL生产演练需要 PRODUCTION_SMOKE_USER_ID/PRODUCTION_SMOKE_PASSWORD，首次初始化可临时使用 BOOTSTRAP_ADMIN_PASSWORD。');
  }
  return databaseUrl;
}

async function runStep<T>(name: string, fn: () => Promise<T>) {
  const startedAt = Date.now();
  console.log(`\n[rehearsal] ${name}...`);
  try {
    const result = await fn();
    const durationMs = Date.now() - startedAt;
    report.steps.push({ name, status: 'pass', durationMs });
    writeReport();
    console.log(`[rehearsal] ${name} done (${durationMs}ms)`);
    return result;
  } catch (error) {
    const durationMs = Date.now() - startedAt;
    report.steps.push({
      name,
      status: 'fail',
      durationMs,
      error: error instanceof Error ? error.message : String(error)
    });
    writeReport();
    throw error;
  }
}

function runProductionSmoke() {
  const tsxBin = path.resolve(process.cwd(), 'node_modules', '.bin', process.platform === 'win32' ? 'tsx.cmd' : 'tsx');
  const result = spawnSync(tsxBin, ['scripts/production-smoke.ts'], {
    stdio: 'inherit',
    env: {
      ...process.env,
      APP_MODE: 'production',
      VITE_APP_MODE: 'production',
      EXTERNAL_PROVIDER_MODE: process.env.EXTERNAL_PROVIDER_MODE || 'real',
      POSTGRES_BOOTSTRAP_SEED: process.env.POSTGRES_BOOTSTRAP_SEED || 'true',
      SMOKE_EXPECT_PRODUCTION: 'true',
      SMOKE_EXPECT_POSTGRES: 'true'
    }
  });
  if (result.error) throw result.error;
  if (result.status !== 0) throw new Error(`生产smoke失败，退出码 ${result.status}`);
}

async function main() {
  const databaseUrl = assertEnv();
  process.env.APP_MODE = 'production';
  process.env.VITE_APP_MODE = 'production';
  process.env.EXTERNAL_PROVIDER_MODE = process.env.EXTERNAL_PROVIDER_MODE || 'real';
  process.env.POSTGRES_BOOTSTRAP_SEED = process.env.POSTGRES_BOOTSTRAP_SEED || 'true';

  console.log(`[rehearsal] database=${maskDatabaseUrl(databaseUrl)}`);
  console.log(`[rehearsal] providerMode=${process.env.EXTERNAL_PROVIDER_MODE}`);
  report.database = maskDatabaseUrl(databaseUrl);
  report.providerMode = process.env.EXTERNAL_PROVIDER_MODE;
  writeReport();

  await runStep('执行PostgreSQL migration', () => runPostgresMigrations(databaseUrl));
  await runStep('启动生产后端并确保业务快照可加载', async () => {
    await createServerAppAsync();
  });
  const backup = await runStep('导出PostgreSQL备份', () => exportPostgresSnapshotBackup());
  report.backup = {
    outputFile: backup.outputFile,
    checksum: backup.manifest.checksum,
    schemaVersion: backup.manifest.schemaVersion,
    snapshotUpdatedAt: backup.manifest.snapshotUpdatedAt,
    coreTableCounts: backup.manifest.coreTableCounts
  };
  writeReport();
  await runStep('校验PostgreSQL备份', () => readPostgresBackupFile(backup.outputFile));

  if (process.env.POSTGRES_REHEARSAL_RESTORE === 'true') {
    await runStep('恢复刚生成的备份到当前演练库', () =>
      restorePostgresSnapshotBackup({
        inputFile: backup.outputFile,
        confirmation: process.env.POSTGRES_RESTORE_CONFIRM || restoreConfirm
      })
    );
  } else {
    console.log('\n[rehearsal] 跳过恢复演练。需要恢复校验时设置 POSTGRES_REHEARSAL_RESTORE=true。');
  }

  if (process.env.POSTGRES_REHEARSAL_SKIP_SMOKE === 'true') {
    console.log('[rehearsal] 跳过生产smoke。');
  } else {
    await runStep('执行生产smoke', async () => runProductionSmoke());
  }

  console.log('\nPostgreSQL production rehearsal passed.');
  console.log(`backup=${backup.outputFile}`);
  report.status = 'pass';
  writeReport();
  console.log(`report=${path.relative(process.cwd(), reportMarkdown)}`);
}

main().catch((error) => {
  report.status = 'fail';
  writeReport();
  console.error(error instanceof Error ? error.message : String(error));
  console.error(`report=${path.relative(process.cwd(), reportMarkdown)}`);
  process.exit(1);
});
