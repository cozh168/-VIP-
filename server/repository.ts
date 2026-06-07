import fs from 'node:fs';
import path from 'node:path';
import { mockDB } from '../src/mock/data';
import { ApiMode, PermissionPolicy } from '../src/types';
import { FieldPermissionMatrixRow, fieldPermissionMatrix } from '../src/utils/fieldAccess';
import { getDatabaseBackendConfig, resolveAppMode, resolveJsonDataFileFromEnv } from './db/databaseConfig';
import { getLastPostgresHealthReport, loadPostgresSnapshot, persistPostgresSnapshot } from './db/postgres/postgresSnapshotRepository';
import { getSqliteIntegrityReport, loadSqliteSnapshot, persistSqliteSnapshot, resolveSqliteFile } from './db/sqliteRepository';

export interface SystemSettings {
  mode: ApiMode;
  dataRetentionDays: number;
  auditRetentionDays: number;
  demoWritesEnabled: boolean;
  productionWritePolicy: 'backend_only' | 'mock_adapter_allowed';
}

export type ServerDB = typeof mockDB & {
  fieldPermissions: FieldPermissionMatrixRow[];
  permissionPolicies: PermissionPolicy[];
  systemSettings: SystemSettings;
};

const repositoryFiles = new WeakMap<ServerDB, string>();
const sqliteRepositoryFiles = new WeakMap<ServerDB, string>();
const postgresRepositories = new WeakSet<ServerDB>();

const permissionPolicies: PermissionPolicy[] = [
  {
    role: 'boss',
    routes: ['*'],
    permissions: ['view_all', 'manage_config', 'manage_knowledge', 'view_finance', 'assign_sales'],
    dataScope: 'all'
  },
  {
    role: 'admin',
    routes: ['*'],
    permissions: ['view_all', 'manage_config', 'manage_knowledge', 'view_finance', 'assign_sales'],
    dataScope: 'all'
  },
  {
    role: 'store_manager',
    routes: ['/workbench', '/vip-customers', '/assignments', '/tasks', '/communications', '/reports', '/frontdesk'],
    permissions: ['view_store', 'manage_knowledge', 'assign_sales'],
    dataScope: 'store'
  },
  {
    role: 'sales',
    routes: ['/workbench', '/vip-customers', '/tasks', '/communications', '/membership-payments', '/sms', '/ai-assistant'],
    permissions: ['view_own', 'send_message', 'write_follow'],
    dataScope: 'own'
  },
  {
    role: 'finance',
    routes: ['/workbench', '/membership-payments', '/pos-sync', '/reports'],
    permissions: ['view_all', 'view_finance'],
    dataScope: 'finance'
  },
  {
    role: 'frontdesk',
    routes: ['/workbench', '/frontdesk'],
    permissions: ['view_store', 'frontdesk_receive'],
    dataScope: 'frontdesk'
  },
  {
    role: 'system_admin',
    routes: ['*'],
    permissions: ['view_all', 'manage_config', 'manage_knowledge', 'assign_sales'],
    dataScope: 'all'
  }
];

function resolveMode(): ApiMode {
  return resolveAppMode();
}

function cloneSeed(seed: ServerDB): ServerDB {
  return JSON.parse(JSON.stringify(seed)) as ServerDB;
}

function restoreRepositoryState(target: ServerDB, snapshot: ServerDB) {
  Object.keys(target).forEach((key) => {
    delete (target as Record<string, unknown>)[key];
  });
  Object.assign(target, cloneSeed(snapshot));
}

export function getRepositoryStorageInfo() {
  const database = getDatabaseBackendConfig();
  if (database.backend === 'sqlite' && database.storageLocation) {
    return {
      storageBackend: 'sqlite' as const,
      storageLocation: database.storageLocation,
      storageHealth: getSqliteIntegrityReport(database.storageLocation),
      database
    };
  }
  if (database.backend === 'postgres') {
    return {
      storageBackend: 'postgres' as const,
      storageLocation: database.safeLocation,
      storageHealth: getLastPostgresHealthReport(),
      database
    };
  }
  if (database.backend === 'json') {
    return {
      storageBackend: 'json' as const,
      storageLocation: database.storageLocation,
      database
    };
  }
  return { storageBackend: 'memory' as const, storageLocation: undefined, database };
}

function withSystemDefaults(seed: ServerDB | typeof mockDB): ServerDB {
  const seedWithSystem = seed as Partial<ServerDB>;
  const settings = seedWithSystem.systemSettings;
  return {
    ...seed,
    taskGenerationRuns: seedWithSystem.taskGenerationRuns || [],
    schedulerLocks: seedWithSystem.schedulerLocks || [],
    taskGenerationRetryJobs: seedWithSystem.taskGenerationRetryJobs || [],
    fieldPermissions: seedWithSystem.fieldPermissions || fieldPermissionMatrix,
    permissionPolicies: seedWithSystem.permissionPolicies || permissionPolicies,
    systemSettings: {
      ...(settings || {}),
      mode: resolveMode(),
      dataRetentionDays: settings?.dataRetentionDays || 1095,
      auditRetentionDays: settings?.auditRetentionDays || 1825,
      demoWritesEnabled: resolveMode() === 'demo',
      productionWritePolicy: resolveMode() === 'production' ? 'backend_only' : 'mock_adapter_allowed'
    }
  };
}

export function createRepository(seed: ServerDB | typeof mockDB = mockDB) {
  const database = getDatabaseBackendConfig();
  if (database.backend === 'postgres') {
    throw new Error('PostgreSQL repository requires async bootstrap. Use createRepositoryAsync() or pass a preloaded db into createServerApp().');
  }

  const sqliteFile = resolveSqliteFile();
  if (sqliteFile) {
    const persisted = loadSqliteSnapshot<ServerDB | typeof mockDB>(sqliteFile);
    const db = cloneSeed(withSystemDefaults(persisted || seed));
    sqliteRepositoryFiles.set(db, sqliteFile);
    if (!persisted) persistSqliteSnapshot(sqliteFile, db);
    return db;
  }

  const dataFile = resolveJsonDataFileFromEnv();
  if (dataFile && fs.existsSync(dataFile)) {
    const persisted = JSON.parse(fs.readFileSync(dataFile, 'utf8')) as ServerDB | typeof mockDB;
    const db = cloneSeed(withSystemDefaults(persisted));
    repositoryFiles.set(db, dataFile);
    return db;
  }
  const db = cloneSeed(withSystemDefaults(seed));
  if (dataFile) repositoryFiles.set(db, dataFile);
  return db;
}

export async function createRepositoryAsync(seed: ServerDB | typeof mockDB = mockDB) {
  const database = getDatabaseBackendConfig();
  if (database.backend !== 'postgres') return createRepository(seed);

  const persisted = await loadPostgresSnapshot<ServerDB | typeof mockDB>(withSystemDefaults(seed));
  if (!persisted) {
    throw new Error('PostgreSQL database has no app snapshot. Run migrations and set POSTGRES_BOOTSTRAP_SEED=true once to initialize the first operator account and base configuration.');
  }
  const db = cloneSeed(withSystemDefaults(persisted));
  postgresRepositories.add(db);
  return db;
}

export function persistRepository(db: ServerDB) {
  if (postgresRepositories.has(db)) return;

  const sqliteFile = sqliteRepositoryFiles.get(db);
  if (sqliteFile) {
    persistSqliteSnapshot(sqliteFile, db);
    return;
  }

  const dataFile = repositoryFiles.get(db);
  if (!dataFile) return;
  fs.mkdirSync(path.dirname(dataFile), { recursive: true });
  const tempFile = `${dataFile}.tmp`;
  fs.writeFileSync(tempFile, JSON.stringify(db, null, 2));
  fs.renameSync(tempFile, dataFile);
}

export async function persistRepositoryAsync(db: ServerDB) {
  if (postgresRepositories.has(db)) {
    await persistPostgresSnapshot(db);
    return;
  }
  persistRepository(db);
}

export function beginRepositoryTransaction(db: ServerDB) {
  const snapshot = cloneSeed(db);
  let active = true;
  return {
    commit() {
      active = false;
    },
    rollback() {
      if (!active) return;
      restoreRepositoryState(db, snapshot);
      active = false;
    }
  };
}
