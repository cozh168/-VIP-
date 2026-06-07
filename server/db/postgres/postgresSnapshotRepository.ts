import { mockDB } from '../../../src/mock/data';
import type { ServerDB } from '../../repository';
import { assertPostgresDatabaseUrl, createPostgresClient, executePostgresStatements, type PostgresQueryable } from './postgresExecutor';
import { buildPostgresSnapshotMirrorCleanupStatements, buildPostgresSnapshotMirrorStatements } from './postgresSqlBuilders';
import { consumePostgresWriteStatements } from './postgresWriteContext';

const POSTGRES_SCHEMA_VERSION = '2026-05-31-production-shell-v1';
const tenantId = 'tenant-laoyou';

export interface PostgresHealthReport {
  ok: boolean;
  schemaVersion?: string;
  snapshotUpdatedAt?: string;
  coreTableCounts: Record<string, number>;
  checkedAt: string;
  errorMessage?: string;
}

let lastHealthReport: PostgresHealthReport | undefined;

function clone<T>(value: T): T {
  return JSON.parse(JSON.stringify(value)) as T;
}

function snapshotPayload(data: ServerDB | typeof mockDB) {
  return JSON.stringify({
    version: 1,
    schemaVersion: POSTGRES_SCHEMA_VERSION,
    savedAt: new Date().toISOString(),
    data
  });
}

async function ensureProductionShellSchema(client: PostgresQueryable) {
  await client.query(`
    create table if not exists app_meta (
      key varchar(120) primary key,
      value text not null
    )
  `);
  await client.query(`
    create table if not exists app_snapshots (
      id varchar(64) primary key,
      version integer not null,
      data_json text not null,
      created_at timestamp not null,
      updated_at timestamp not null
    )
  `);
  await client.query(
    `
      insert into app_meta(key, value)
      values($1, $2)
      on conflict(key) do update set value = excluded.value
    `,
    ['business_schema_version', POSTGRES_SCHEMA_VERSION]
  );
}

async function ensureDefaultTenant(client: PostgresQueryable, now: string) {
  await client.query(
    `
      insert into tenants(id, name, status, created_at, updated_at)
      values($1, $2, $3, $4, $5)
      on conflict(id) do update set
        name = excluded.name,
        status = excluded.status,
        updated_at = excluded.updated_at
    `,
    [tenantId, '老友批萨集团', 'active', now, now]
  );
}

async function countTable(client: PostgresQueryable, table: string) {
  const result = await client.query(`select count(*)::int as count from ${table}`);
  const row = result.rows[0] as { count?: number } | undefined;
  return Number(row?.count || 0);
}

export function getLastPostgresHealthReport() {
  return lastHealthReport;
}

export async function getPostgresHealthReport(): Promise<PostgresHealthReport> {
  const client = await createPostgresClient();
  try {
    await ensureProductionShellSchema(client);
    const meta = await client.query('select value from app_meta where key = $1', ['business_schema_version']);
    const snapshot = await client.query('select updated_at from app_snapshots where id = $1', ['current']);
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
      'customer_tags',
      'sales_action_reviews',
      'operation_audits',
      'provider_request_logs',
      'provider_callback_events',
      'data_mapping_versions'
    ];
    const coreTableCounts = Object.fromEntries(await Promise.all(coreTables.map(async (table) => [table, await countTable(client, table)])));
    lastHealthReport = {
      ok: true,
      schemaVersion: (meta.rows[0] as { value?: string } | undefined)?.value,
      snapshotUpdatedAt: (snapshot.rows[0] as { updated_at?: string } | undefined)?.updated_at ? String((snapshot.rows[0] as { updated_at?: string }).updated_at) : undefined,
      coreTableCounts,
      checkedAt: new Date().toISOString()
    };
    return lastHealthReport;
  } catch (error) {
    lastHealthReport = {
      ok: false,
      coreTableCounts: {},
      checkedAt: new Date().toISOString(),
      errorMessage: error instanceof Error ? error.message : String(error)
    };
    return lastHealthReport;
  } finally {
    await client.end();
  }
}

export async function loadPostgresSnapshot<T extends ServerDB | typeof mockDB>(fallback?: T): Promise<T | null> {
  assertPostgresDatabaseUrl();
  const client = await createPostgresClient();
  try {
    await ensureProductionShellSchema(client);
    const row = await client.query('select data_json from app_snapshots where id = $1', ['current']);
    const dataJson = (row.rows[0] as { data_json?: string } | undefined)?.data_json;
    if (dataJson) {
      const parsed = JSON.parse(dataJson) as { data?: T };
      const health = await getPostgresHealthReport();
      if (!health.ok) {
        throw new Error(`PostgreSQL schema health check failed: ${health.errorMessage || 'unknown error'}`);
      }
      return parsed.data ? clone(parsed.data) : null;
    }

    if (process.env.POSTGRES_BOOTSTRAP_SEED === 'true' && fallback) {
      await persistPostgresSnapshot(fallback);
      return clone(fallback);
    }
    return null;
  } finally {
    await client.end();
  }
}

export async function persistPostgresSnapshot<T extends ServerDB | typeof mockDB>(
  data: T,
  options: {
    client?: PostgresQueryable;
    skipHealthCheck?: boolean;
    syncCoreTables?: boolean;
  } = {}
): Promise<void> {
  assertPostgresDatabaseUrl();
  const ownedClient = options.client ? undefined : await createPostgresClient();
  const client = options.client || ownedClient;
  if (!client) throw new Error('PostgreSQL snapshot repository could not create a database client');
  const now = new Date().toISOString();
  try {
    await client.query('begin');
    await ensureProductionShellSchema(client);
    await ensureDefaultTenant(client, now);
    await client.query(
      `
        insert into app_snapshots(id, version, data_json, created_at, updated_at)
        values($1, $2, $3, $4, $5)
        on conflict(id) do update set
          version = excluded.version,
          data_json = excluded.data_json,
          updated_at = excluded.updated_at
      `,
      ['current', 1, snapshotPayload(data), now, now]
    );
    const queuedWriteStatements = consumePostgresWriteStatements();
    if (queuedWriteStatements.length) {
      await executePostgresStatements(queuedWriteStatements, { client, useTransaction: false });
    }
    if (options.syncCoreTables !== false) {
      const cleanupStatements = buildPostgresSnapshotMirrorCleanupStatements(data);
      if (cleanupStatements.length) {
        await executePostgresStatements(cleanupStatements, { client, useTransaction: false });
      }
      const mirrorStatements = buildPostgresSnapshotMirrorStatements(data);
      if (mirrorStatements.length) {
        await executePostgresStatements(mirrorStatements, { client, useTransaction: false });
      }
    }
    await client.query('commit');
    if (!options.skipHealthCheck) await getPostgresHealthReport();
  } catch (error) {
    try {
      await client.query('rollback');
    } catch {
      // Ignore rollback failure and preserve the original error.
    }
    throw error;
  } finally {
    if (ownedClient) await ownedClient.end();
  }
}
