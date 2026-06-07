import dayjs from 'dayjs';
import type { SchedulerLock } from '../../../src/types';
import { createPostgresClient, type PostgresQueryable } from './postgresExecutor';

const tenantId = 'tenant-laoyou';

export interface PostgresSchedulerLockOptions {
  key?: SchedulerLock['key'];
  ownerId: string;
  ownerType: SchedulerLock['ownerType'];
  lockedAt: string;
  expiresAt: string;
  client?: PostgresQueryable;
}

export interface ReleasePostgresSchedulerLockOptions {
  key?: SchedulerLock['key'];
  ownerId: string;
  status?: SchedulerLock['status'];
  releasedAt: string;
  lastError?: string;
  client?: PostgresQueryable;
}

export interface PostgresSchedulerLockResult {
  acquired: boolean;
  lock?: SchedulerLock;
}

function formatDbTime(value: unknown) {
  if (!value) return undefined;
  if (value instanceof Date) return dayjs(value).format('YYYY-MM-DD HH:mm:ss');
  return dayjs(String(value)).isValid() ? dayjs(String(value)).format('YYYY-MM-DD HH:mm:ss') : String(value);
}

function mapSchedulerLockRow(row: unknown): SchedulerLock | undefined {
  const data = row as
    | {
        key?: SchedulerLock['key'];
        owner_id?: string;
        owner_type?: SchedulerLock['ownerType'];
        status?: SchedulerLock['status'];
        locked_at?: unknown;
        expires_at?: unknown;
        released_at?: unknown;
        last_error?: string | null;
      }
    | undefined;
  if (!data?.key || !data.owner_id || !data.owner_type || !data.status || !data.locked_at || !data.expires_at) return undefined;
  return {
    key: data.key,
    ownerId: data.owner_id,
    ownerType: data.owner_type,
    status: data.status,
    lockedAt: formatDbTime(data.locked_at) || '',
    expiresAt: formatDbTime(data.expires_at) || '',
    releasedAt: formatDbTime(data.released_at),
    lastError: data.last_error || undefined
  };
}

async function withClient<T>(client: PostgresQueryable | undefined, callback: (client: PostgresQueryable) => Promise<T>) {
  if (client) return callback(client);
  const ownedClient = await createPostgresClient();
  try {
    return await callback(ownedClient);
  } finally {
    await ownedClient.end();
  }
}

export async function acquirePostgresSchedulerLock(options: PostgresSchedulerLockOptions): Promise<PostgresSchedulerLockResult> {
  const key = options.key || 'task_generation';
  return withClient(options.client, async (client) => {
    const acquired = await client.query(
      `
        insert into scheduler_locks(
          key, tenant_id, owner_id, owner_type, status, locked_at, expires_at, released_at, last_error
        )
        values($1, $2, $3, $4, 'locked', $5::timestamp, $6::timestamp, null, null)
        on conflict(key) do update set
          tenant_id = excluded.tenant_id,
          owner_id = excluded.owner_id,
          owner_type = excluded.owner_type,
          status = 'locked',
          locked_at = excluded.locked_at,
          expires_at = excluded.expires_at,
          released_at = null,
          last_error = null
        where scheduler_locks.status <> 'locked'
           or scheduler_locks.expires_at <= $5::timestamp
        returning key, owner_id, owner_type, status, locked_at, expires_at, released_at, last_error
      `,
      [key, tenantId, options.ownerId, options.ownerType, options.lockedAt, options.expiresAt]
    );
    const lock = mapSchedulerLockRow(acquired.rows[0]);
    if (lock) return { acquired: true, lock };

    const existing = await client.query(
      `
        select key, owner_id, owner_type, status, locked_at, expires_at, released_at, last_error
        from scheduler_locks
        where key = $1
      `,
      [key]
    );
    return { acquired: false, lock: mapSchedulerLockRow(existing.rows[0]) };
  });
}

export async function releasePostgresSchedulerLock(options: ReleasePostgresSchedulerLockOptions): Promise<SchedulerLock | undefined> {
  const key = options.key || 'task_generation';
  const status = options.status || 'released';
  return withClient(options.client, async (client) => {
    const released = await client.query(
      `
        update scheduler_locks
        set status = $3,
            released_at = $4::timestamp,
            last_error = $5
        where key = $1
          and owner_id = $2
        returning key, owner_id, owner_type, status, locked_at, expires_at, released_at, last_error
      `,
      [key, options.ownerId, status, options.releasedAt, options.lastError || null]
    );
    const lock = mapSchedulerLockRow(released.rows[0]);
    if (lock) return lock;

    const existing = await client.query(
      `
        select key, owner_id, owner_type, status, locked_at, expires_at, released_at, last_error
        from scheduler_locks
        where key = $1
      `,
      [key]
    );
    return mapSchedulerLockRow(existing.rows[0]);
  });
}
