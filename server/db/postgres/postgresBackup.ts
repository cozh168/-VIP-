import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import type { ServerDB } from '../../repository';
import { createPostgresClient, type PostgresQueryable } from './postgresExecutor';
import { persistPostgresSnapshot } from './postgresSnapshotRepository';

const BACKUP_KIND = 'laoyou-vip-postgres-backup';
const BACKUP_VERSION = 1;
const RESTORE_CONFIRMATION = 'I_UNDERSTAND_OVERWRITE';

const coreTables = [
  'customers',
  'crm_members',
  'pos_orders',
  'follow_tasks',
  'interactions',
  'memberships',
  'payment_orders',
  'sms_send_records',
  'wecom_messages',
  'ticnote_records',
  'conversation_analysis_results',
  'operation_audits',
  'provider_request_logs',
  'provider_callback_events',
  'data_mapping_versions'
];

export interface PostgresSnapshotBackupManifest {
  kind: typeof BACKUP_KIND;
  version: typeof BACKUP_VERSION;
  createdAt: string;
  schemaVersion?: string;
  snapshotUpdatedAt?: string;
  coreTableCounts: Record<string, number>;
  checksum: string;
  snapshot: {
    id: 'current';
    version: number;
    dataJson: string;
  };
}

function checksum(value: string) {
  return crypto.createHash('sha256').update(value).digest('hex');
}

function timestampForFile(date = new Date()) {
  return date.toISOString().replace(/[:.]/g, '-');
}

function defaultBackupFile() {
  return path.resolve(process.cwd(), 'backups', `laoyou-vip-postgres-${timestampForFile()}.json`);
}

function parseFlag(name: string) {
  const exact = `--${name}`;
  const prefix = `${exact}=`;
  const index = process.argv.findIndex((item) => item === exact || item.startsWith(prefix));
  if (index === -1) return undefined;
  const value = process.argv[index];
  if (value.startsWith(prefix)) return value.slice(prefix.length);
  return process.argv[index + 1];
}

async function countTable(client: PostgresQueryable, table: string) {
  const result = await client.query(`select count(*)::int as count from ${table}`);
  const row = result.rows[0] as { count?: number } | undefined;
  return Number(row?.count || 0);
}

async function loadCoreTableCounts(client: PostgresQueryable) {
  const entries = await Promise.all(
    coreTables.map(async (table) => {
      try {
        return [table, await countTable(client, table)] as const;
      } catch {
        return [table, -1] as const;
      }
    })
  );
  return Object.fromEntries(entries);
}

export function createPostgresBackupManifest(input: {
  dataJson: string;
  snapshotVersion?: number;
  schemaVersion?: string;
  snapshotUpdatedAt?: string;
  coreTableCounts?: Record<string, number>;
  createdAt?: string;
}): PostgresSnapshotBackupManifest {
  if (!input.dataJson) throw new Error('PostgreSQL backup requires non-empty snapshot data');
  return {
    kind: BACKUP_KIND,
    version: BACKUP_VERSION,
    createdAt: input.createdAt || new Date().toISOString(),
    schemaVersion: input.schemaVersion,
    snapshotUpdatedAt: input.snapshotUpdatedAt,
    coreTableCounts: input.coreTableCounts || {},
    checksum: checksum(input.dataJson),
    snapshot: {
      id: 'current',
      version: input.snapshotVersion || 1,
      dataJson: input.dataJson
    }
  };
}

export function verifyPostgresBackupManifest(manifest: PostgresSnapshotBackupManifest) {
  if (manifest.kind !== BACKUP_KIND) throw new Error('备份文件类型不正确');
  if (manifest.version !== BACKUP_VERSION) throw new Error(`不支持的备份版本：${manifest.version}`);
  if (manifest.snapshot?.id !== 'current') throw new Error('备份文件缺少 current 快照');
  if (!manifest.snapshot.dataJson) throw new Error('备份文件缺少快照数据');
  if (manifest.checksum !== checksum(manifest.snapshot.dataJson)) throw new Error('备份文件校验失败，checksum不匹配');

  const parsed = JSON.parse(manifest.snapshot.dataJson) as { data?: ServerDB };
  if (!parsed.data || !Array.isArray(parsed.data.customers) || !Array.isArray(parsed.data.followTasks)) {
    throw new Error('备份文件不包含可恢复的业务数据');
  }
  return parsed.data;
}

export async function readPostgresBackupFile(file: string) {
  const raw = await fs.readFile(file, 'utf8');
  const manifest = JSON.parse(raw) as PostgresSnapshotBackupManifest;
  verifyPostgresBackupManifest(manifest);
  return manifest;
}

export async function exportPostgresSnapshotBackup(options: {
  client?: PostgresQueryable;
  outputFile?: string;
} = {}) {
  const ownedClient = options.client ? undefined : await createPostgresClient();
  const client = options.client || ownedClient;
  if (!client) throw new Error('无法创建PostgreSQL连接');

  try {
    const meta = await client.query('select value from app_meta where key = $1', ['business_schema_version']);
    const snapshot = await client.query('select version, data_json, updated_at from app_snapshots where id = $1', ['current']);
    const row = snapshot.rows[0] as { version?: number; data_json?: string; updated_at?: string } | undefined;
    if (!row?.data_json) throw new Error('PostgreSQL中没有 current 业务快照，无法备份');

    const manifest = createPostgresBackupManifest({
      dataJson: row.data_json,
      snapshotVersion: Number(row.version || 1),
      schemaVersion: (meta.rows[0] as { value?: string } | undefined)?.value,
      snapshotUpdatedAt: row.updated_at ? String(row.updated_at) : undefined,
      coreTableCounts: await loadCoreTableCounts(client)
    });

    const outputFile = options.outputFile || defaultBackupFile();
    await fs.mkdir(path.dirname(outputFile), { recursive: true });
    await fs.writeFile(outputFile, `${JSON.stringify(manifest, null, 2)}\n`, 'utf8');
    return { outputFile, manifest };
  } finally {
    if (ownedClient) await ownedClient.end();
  }
}

export async function restorePostgresSnapshotBackup(options: {
  client?: PostgresQueryable;
  inputFile: string;
  confirmation?: string;
}) {
  const confirmation = options.confirmation || process.env.POSTGRES_RESTORE_CONFIRM;
  if (confirmation !== RESTORE_CONFIRMATION) {
    throw new Error(`恢复会覆盖当前PostgreSQL业务快照和核心镜像表。请设置 POSTGRES_RESTORE_CONFIRM=${RESTORE_CONFIRMATION}`);
  }

  const manifest = await readPostgresBackupFile(options.inputFile);
  const data = verifyPostgresBackupManifest(manifest);
  const ownedClient = options.client ? undefined : await createPostgresClient();
  const client = options.client || ownedClient;
  if (!client) throw new Error('无法创建PostgreSQL连接');
  try {
    await persistPostgresSnapshot(data, { client, skipHealthCheck: true });
    return { restoredSnapshotUpdatedAt: manifest.snapshotUpdatedAt, customerCount: data.customers.length, taskCount: data.followTasks.length };
  } finally {
    if (ownedClient) await ownedClient.end();
  }
}

async function runCli() {
  const command = process.argv[2];
  if (!command || !['backup', 'verify', 'restore'].includes(command)) {
    throw new Error('用法：tsx server/db/postgres/postgresBackup.ts backup|verify|restore --file ./backups/file.json');
  }

  const file = parseFlag('file') || process.env.POSTGRES_BACKUP_FILE;
  if (command === 'backup') {
    const result = await exportPostgresSnapshotBackup({ outputFile: file });
    console.log(`PostgreSQL backup written: ${result.outputFile}`);
    console.log(`checksum: ${result.manifest.checksum}`);
    console.log(`snapshotUpdatedAt: ${result.manifest.snapshotUpdatedAt || 'unknown'}`);
    return;
  }

  if (!file) throw new Error('verify/restore 必须通过 --file 或 POSTGRES_BACKUP_FILE 指定备份文件');
  if (command === 'verify') {
    const manifest = await readPostgresBackupFile(file);
    console.log(`PostgreSQL backup verified: ${file}`);
    console.log(`checksum: ${manifest.checksum}`);
    console.log(`customers: ${JSON.parse(manifest.snapshot.dataJson).data.customers.length}`);
    return;
  }

  const result = await restorePostgresSnapshotBackup({ inputFile: file, confirmation: parseFlag('confirm') });
  console.log(`PostgreSQL backup restored: ${file}`);
  console.log(`customers: ${result.customerCount}, tasks: ${result.taskCount}`);
}

if (process.argv[1]?.endsWith('postgresBackup.ts')) {
  runCli().catch((error) => {
    console.error(error instanceof Error ? error.message : String(error));
    process.exit(1);
  });
}
