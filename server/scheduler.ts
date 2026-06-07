import dayjs from 'dayjs';
import { SchedulerLock, TaskGenerationRetryJob, User } from '../src/types';
import { createAudit } from './audit';
import { getDatabaseBackendConfig } from './db/databaseConfig';
import { acquirePostgresSchedulerLock, releasePostgresSchedulerLock } from './db/postgres/postgresSchedulerLock';
import { beginRepositoryTransaction, persistRepository, persistRepositoryAsync, ServerDB } from './repository';
import { runScheduledTaskGenerationWorkflow, ScheduledTaskGenerationWorkflowResult } from './domain/taskGenerationDomain';

export interface TaskGenerationSchedulerOptions {
  intervalMs?: number;
  runOnStart?: boolean;
  logger?: Pick<Console, 'log' | 'error'>;
}

export interface TaskGenerationSchedulerHandle {
  runNow: () => Promise<LockedTaskGenerationSchedulerResult>;
  stop: () => void;
}

export type LockedTaskGenerationSchedulerResult =
  | (ScheduledTaskGenerationWorkflowResult & { ok: true; lock: SchedulerLock })
  | {
      ok: false;
      httpStatus: number;
      errorCode: 'CONFLICT' | 'NOT_FOUND' | 'FORBIDDEN' | 'SERVER_ERROR';
      message: string;
      lock?: SchedulerLock;
    };

export interface LockedTaskGenerationOptions {
  requestedBy?: User | null;
  ownerType?: SchedulerLock['ownerType'];
  lockTtlMs?: number;
  enqueueRetryOnFailure?: boolean;
  retryDelayMinutes?: number;
  maxRetryAttempts?: number;
}

const taskGenerationLockKey: SchedulerLock['key'] = 'task_generation';
const retryableStatuses: TaskGenerationRetryJob['status'][] = ['pending', 'failed'];

function normalizeIntervalMs(value: unknown) {
  const parsed = Number(value);
  return Number.isFinite(parsed) && parsed >= 60_000 ? parsed : 6 * 60 * 60 * 1000;
}

function normalizeLockTtlMs(value: unknown) {
  const parsed = Number(value);
  return Number.isFinite(parsed) && parsed >= 60_000 ? parsed : 30 * 60 * 1000;
}

function normalizeRetryDelayMinutes(value: unknown) {
  const parsed = Number(value);
  return Number.isFinite(parsed) && parsed >= 1 ? Math.min(parsed, 1440) : 15;
}

function normalizeMaxRetryAttempts(value: unknown) {
  const parsed = Number(value);
  return Number.isFinite(parsed) && parsed >= 1 ? Math.min(Math.floor(parsed), 20) : 3;
}

function schedulerOperator(db: ServerDB) {
  return (
    db.users.find((user) => user.role === 'system_admin' && user.status === '在职') ||
    db.users.find((user) => user.role === 'admin' && user.status === '在职') ||
    db.users.find((user) => user.role === 'boss' && user.status === '在职')
  );
}

function createOwnerId(ownerType: SchedulerLock['ownerType'], user?: User | null) {
  return `${ownerType}-${user?.id || process.pid}-${Date.now()}`;
}

function syncRuntimeSchedulerLock(db: ServerDB, lock?: SchedulerLock) {
  if (!lock) return;
  db.schedulerLocks = [lock, ...(db.schedulerLocks || []).filter((item) => item.key !== lock.key)];
}

function isPostgresRepository() {
  return getDatabaseBackendConfig().backend === 'postgres';
}

export function acquireSchedulerLock(db: ServerDB, options: LockedTaskGenerationOptions = {}) {
  const now = dayjs();
  const ttlMs = normalizeLockTtlMs(options.lockTtlMs ?? process.env.TASK_GENERATION_SCHEDULER_LOCK_TTL_MS);
  const existing = (db.schedulerLocks || []).find((lock) => lock.key === taskGenerationLockKey);
  if (existing?.status === 'locked' && dayjs(existing.expiresAt).isAfter(now)) {
    return { acquired: false as const, lock: existing };
  }

  const ownerType = options.ownerType || (options.requestedBy ? 'manual' : 'scheduler');
  const lock: SchedulerLock = {
    key: taskGenerationLockKey,
    ownerId: createOwnerId(ownerType, options.requestedBy),
    ownerType,
    status: 'locked',
    lockedAt: now.format('YYYY-MM-DD HH:mm:ss'),
    expiresAt: now.add(ttlMs, 'millisecond').format('YYYY-MM-DD HH:mm:ss')
  };
  db.schedulerLocks = [lock, ...(db.schedulerLocks || []).filter((item) => item.key !== taskGenerationLockKey)];
  return { acquired: true as const, lock };
}

export function releaseSchedulerLock(db: ServerDB, ownerId: string, status: SchedulerLock['status'] = 'released', lastError?: string) {
  const lock = (db.schedulerLocks || []).find((item) => item.key === taskGenerationLockKey && item.ownerId === ownerId);
  if (!lock) return undefined;
  lock.status = status;
  lock.releasedAt = dayjs().format('YYYY-MM-DD HH:mm:ss');
  lock.lastError = lastError;
  return lock;
}

export function enqueueTaskGenerationRetry(
  db: ServerDB,
  errorMessage: string,
  options: Pick<LockedTaskGenerationOptions, 'retryDelayMinutes' | 'maxRetryAttempts'> & { sourceOwnerId?: string; triggerSource?: TaskGenerationRetryJob['triggerSource'] } = {}
) {
  const now = dayjs();
  const maxAttempts = normalizeMaxRetryAttempts(options.maxRetryAttempts ?? process.env.TASK_GENERATION_RETRY_MAX_ATTEMPTS);
  const nextRunAt = now.add(normalizeRetryDelayMinutes(options.retryDelayMinutes ?? process.env.TASK_GENERATION_RETRY_DELAY_MINUTES), 'minute').format('YYYY-MM-DD HH:mm:ss');
  const existing = (db.taskGenerationRetryJobs || []).find((job) => job.jobType === 'task_generation' && retryableStatuses.includes(job.status) && job.attempts < job.maxAttempts);
  if (existing) {
    existing.status = 'pending';
    existing.nextRunAt = nextRunAt;
    existing.lastError = errorMessage;
    existing.sourceOwnerId = options.sourceOwnerId || existing.sourceOwnerId;
    existing.updatedAt = now.format('YYYY-MM-DD HH:mm:ss');
    existing.maxAttempts = Math.max(existing.maxAttempts, maxAttempts);
    return existing;
  }

  const job: TaskGenerationRetryJob = {
    id: `task-gen-retry-${Date.now()}-${(db.taskGenerationRetryJobs || []).length + 1}`,
    jobType: 'task_generation',
    status: 'pending',
    triggerSource: options.triggerSource || 'scheduler',
    attempts: 0,
    maxAttempts,
    nextRunAt,
    lastError: errorMessage,
    sourceOwnerId: options.sourceOwnerId,
    createdAt: now.format('YYYY-MM-DD HH:mm:ss'),
    updatedAt: now.format('YYYY-MM-DD HH:mm:ss')
  };
  db.taskGenerationRetryJobs = [job, ...(db.taskGenerationRetryJobs || [])].slice(0, 500);
  return job;
}

function shouldEnqueueRetry(result: LockedTaskGenerationSchedulerResult, options: LockedTaskGenerationOptions) {
  return !result.ok && result.errorCode !== 'CONFLICT' && options.enqueueRetryOnFailure !== false;
}

export function runLockedTaskGenerationScheduler(db: ServerDB, options: LockedTaskGenerationOptions = {}): LockedTaskGenerationSchedulerResult {
  const lockResult = acquireSchedulerLock(db, options);
  const operator = options.requestedBy || schedulerOperator(db);
  if (!lockResult.acquired) {
    if (operator) {
      createAudit(db, operator, {
        module: '跟进任务',
        action: '调度生成任务被锁拦截',
        targetType: '任务',
        before: lockResult.lock.ownerId,
        summary: `任务生成调度正在执行中，锁将于${lockResult.lock.expiresAt}过期`,
        result: '拦截'
      });
    }
    return {
      ok: false,
      httpStatus: 409,
      errorCode: 'CONFLICT',
      message: `任务生成调度正在执行中，锁将于${lockResult.lock.expiresAt}过期`,
      lock: lockResult.lock
    };
  }

  try {
    const result = runScheduledTaskGenerationWorkflow(db);
    if (!result.ok) {
      const released = releaseSchedulerLock(db, lockResult.lock.ownerId, 'released', result.message);
      const failedResult = { ...result, lock: released || lockResult.lock };
      if (shouldEnqueueRetry(failedResult, options)) {
        enqueueTaskGenerationRetry(db, result.message, {
          sourceOwnerId: lockResult.lock.ownerId,
          triggerSource: options.ownerType === 'manual' ? 'manual' : 'scheduler',
          retryDelayMinutes: options.retryDelayMinutes,
          maxRetryAttempts: options.maxRetryAttempts
        });
      }
      return failedResult;
    }
    const released = releaseSchedulerLock(db, lockResult.lock.ownerId, 'released');
    return { ...result, lock: released || lockResult.lock };
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    const released = releaseSchedulerLock(db, lockResult.lock.ownerId, 'released', message);
    const failedResult: LockedTaskGenerationSchedulerResult = {
      ok: false,
      httpStatus: 500,
      errorCode: 'SERVER_ERROR',
      message,
      lock: released || lockResult.lock
    };
    if (shouldEnqueueRetry(failedResult, options)) {
      enqueueTaskGenerationRetry(db, message, {
        sourceOwnerId: lockResult.lock.ownerId,
        triggerSource: options.ownerType === 'manual' ? 'manual' : 'scheduler',
        retryDelayMinutes: options.retryDelayMinutes,
        maxRetryAttempts: options.maxRetryAttempts
      });
    }
    return failedResult;
  }
}

async function acquireProductionSchedulerLock(db: ServerDB, options: LockedTaskGenerationOptions = {}) {
  if (!isPostgresRepository()) return acquireSchedulerLock(db, options);
  const now = dayjs();
  const ttlMs = normalizeLockTtlMs(options.lockTtlMs ?? process.env.TASK_GENERATION_SCHEDULER_LOCK_TTL_MS);
  const ownerType = options.ownerType || (options.requestedBy ? 'manual' : 'scheduler');
  const result = await acquirePostgresSchedulerLock({
    ownerId: createOwnerId(ownerType, options.requestedBy),
    ownerType,
    lockedAt: now.format('YYYY-MM-DD HH:mm:ss'),
    expiresAt: now.add(ttlMs, 'millisecond').format('YYYY-MM-DD HH:mm:ss')
  });
  syncRuntimeSchedulerLock(db, result.lock);
  return result.lock
    ? { acquired: result.acquired, lock: result.lock }
    : acquireSchedulerLock(db, options);
}

async function releaseProductionSchedulerLock(db: ServerDB, ownerId: string, status: SchedulerLock['status'] = 'released', lastError?: string) {
  if (!isPostgresRepository()) return releaseSchedulerLock(db, ownerId, status, lastError);
  const released = await releasePostgresSchedulerLock({
    ownerId,
    status,
    releasedAt: dayjs().format('YYYY-MM-DD HH:mm:ss'),
    lastError
  });
  syncRuntimeSchedulerLock(db, released);
  return released;
}

export async function runLockedTaskGenerationSchedulerAsync(db: ServerDB, options: LockedTaskGenerationOptions = {}): Promise<LockedTaskGenerationSchedulerResult> {
  if (!isPostgresRepository()) return runLockedTaskGenerationScheduler(db, options);

  const lockResult = await acquireProductionSchedulerLock(db, options);
  const operator = options.requestedBy || schedulerOperator(db);
  if (!lockResult.acquired) {
    if (operator) {
      createAudit(db, operator, {
        module: '跟进任务',
        action: '调度生成任务被锁拦截',
        targetType: '任务',
        before: lockResult.lock.ownerId,
        summary: `任务生成调度正在执行中，锁将于${lockResult.lock.expiresAt}过期`,
        result: '拦截'
      });
      await persistRepositoryAsync(db);
    }
    return {
      ok: false,
      httpStatus: 409,
      errorCode: 'CONFLICT',
      message: `任务生成调度正在执行中，锁将于${lockResult.lock.expiresAt}过期`,
      lock: lockResult.lock
    };
  }

  let schedulerResult: LockedTaskGenerationSchedulerResult | undefined;
  let releaseError: string | undefined;
  try {
    const result = runScheduledTaskGenerationWorkflow(db);
    if (!result.ok) {
      schedulerResult = { ...result, lock: lockResult.lock };
      releaseError = result.message;
      if (shouldEnqueueRetry(schedulerResult, options)) {
        enqueueTaskGenerationRetry(db, result.message, {
          sourceOwnerId: lockResult.lock.ownerId,
          triggerSource: options.ownerType === 'manual' ? 'manual' : 'scheduler',
          retryDelayMinutes: options.retryDelayMinutes,
          maxRetryAttempts: options.maxRetryAttempts
        });
      }
      await persistRepositoryAsync(db);
    } else {
      schedulerResult = { ...result, lock: lockResult.lock };
      await persistRepositoryAsync(db);
    }
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    releaseError = message;
    schedulerResult = {
      ok: false,
      httpStatus: 500,
      errorCode: 'SERVER_ERROR',
      message,
      lock: lockResult.lock
    };
    if (shouldEnqueueRetry(schedulerResult, options)) {
      enqueueTaskGenerationRetry(db, message, {
        sourceOwnerId: lockResult.lock.ownerId,
        triggerSource: options.ownerType === 'manual' ? 'manual' : 'scheduler',
        retryDelayMinutes: options.retryDelayMinutes,
        maxRetryAttempts: options.maxRetryAttempts
      });
      await persistRepositoryAsync(db);
    }
  }

  const released = await releaseProductionSchedulerLock(db, lockResult.lock.ownerId, 'released', releaseError);
  if (released && schedulerResult) schedulerResult = { ...schedulerResult, lock: released };
  await persistRepositoryAsync(db);
  if (!schedulerResult) {
    return {
      ok: false,
      httpStatus: 500,
      errorCode: 'SERVER_ERROR',
      message: '任务生成调度未返回结果',
      lock: released || lockResult.lock
    };
  }
  return schedulerResult;
}

export function processDueTaskGenerationRetryJobs(db: ServerDB, limit = 3) {
  const now = dayjs();
  const dueJobs = (db.taskGenerationRetryJobs || [])
    .filter((job) => retryableStatuses.includes(job.status) && job.attempts < job.maxAttempts && dayjs(job.nextRunAt).isBefore(now.add(1, 'second')))
    .sort((a, b) => dayjs(a.nextRunAt).valueOf() - dayjs(b.nextRunAt).valueOf())
    .slice(0, Math.max(1, limit));

  const result = {
    processed: 0,
    succeeded: 0,
    failed: 0,
    pending: 0,
    jobs: [] as TaskGenerationRetryJob[]
  };

  dueJobs.forEach((job) => {
    const runAt = dayjs().format('YYYY-MM-DD HH:mm:ss');
    job.status = 'running';
    job.attempts += 1;
    job.lastRunAt = runAt;
    job.updatedAt = runAt;
    const runResult = runLockedTaskGenerationScheduler(db, {
      ownerType: 'scheduler',
      enqueueRetryOnFailure: false
    });
    result.processed += 1;
    if (runResult.ok) {
      job.status = 'succeeded';
      job.lastError = undefined;
      result.succeeded += 1;
    } else if (runResult.errorCode === 'CONFLICT') {
      job.status = 'pending';
      job.attempts = Math.max(job.attempts - 1, 0);
      job.nextRunAt = dayjs().add(2, 'minute').format('YYYY-MM-DD HH:mm:ss');
      job.lastError = runResult.message;
      result.pending += 1;
    } else {
      job.lastError = runResult.message;
      if (job.attempts >= job.maxAttempts) {
        job.status = 'failed';
        result.failed += 1;
      } else {
        job.status = 'pending';
        job.nextRunAt = dayjs().add(normalizeRetryDelayMinutes(process.env.TASK_GENERATION_RETRY_DELAY_MINUTES), 'minute').format('YYYY-MM-DD HH:mm:ss');
        result.pending += 1;
      }
    }
    job.updatedAt = dayjs().format('YYYY-MM-DD HH:mm:ss');
    result.jobs.push(job);
  });

  return result;
}

export async function processDueTaskGenerationRetryJobsAsync(db: ServerDB, limit = 3) {
  if (!isPostgresRepository()) return processDueTaskGenerationRetryJobs(db, limit);
  const now = dayjs();
  const dueJobs = (db.taskGenerationRetryJobs || [])
    .filter((job) => retryableStatuses.includes(job.status) && job.attempts < job.maxAttempts && dayjs(job.nextRunAt).isBefore(now.add(1, 'second')))
    .sort((a, b) => dayjs(a.nextRunAt).valueOf() - dayjs(b.nextRunAt).valueOf())
    .slice(0, Math.max(1, limit));

  const result = {
    processed: 0,
    succeeded: 0,
    failed: 0,
    pending: 0,
    jobs: [] as TaskGenerationRetryJob[]
  };

  for (const job of dueJobs) {
    const runAt = dayjs().format('YYYY-MM-DD HH:mm:ss');
    job.status = 'running';
    job.attempts += 1;
    job.lastRunAt = runAt;
    job.updatedAt = runAt;
    const runResult = await runLockedTaskGenerationSchedulerAsync(db, {
      ownerType: 'scheduler',
      enqueueRetryOnFailure: false
    });
    result.processed += 1;
    if (runResult.ok) {
      job.status = 'succeeded';
      job.lastError = undefined;
      result.succeeded += 1;
    } else if (runResult.errorCode === 'CONFLICT') {
      job.status = 'pending';
      job.attempts = Math.max(job.attempts - 1, 0);
      job.nextRunAt = dayjs().add(2, 'minute').format('YYYY-MM-DD HH:mm:ss');
      job.lastError = runResult.message;
      result.pending += 1;
    } else {
      job.lastError = runResult.message;
      if (job.attempts >= job.maxAttempts) {
        job.status = 'failed';
        result.failed += 1;
      } else {
        job.status = 'pending';
        job.nextRunAt = dayjs().add(normalizeRetryDelayMinutes(process.env.TASK_GENERATION_RETRY_DELAY_MINUTES), 'minute').format('YYYY-MM-DD HH:mm:ss');
        result.pending += 1;
      }
    }
    job.updatedAt = dayjs().format('YYYY-MM-DD HH:mm:ss');
    result.jobs.push(job);
  }

  return result;
}

export function startTaskGenerationScheduler(db: ServerDB, options: TaskGenerationSchedulerOptions = {}): TaskGenerationSchedulerHandle {
  const logger = options.logger || console;
  const intervalMs = normalizeIntervalMs(options.intervalMs ?? process.env.TASK_GENERATION_SCHEDULER_INTERVAL_MS);

  const runNow = async () => {
    const transaction = beginRepositoryTransaction(db);
    try {
      const retryResult = await processDueTaskGenerationRetryJobsAsync(db);
      const result = await runLockedTaskGenerationSchedulerAsync(db, { ownerType: 'scheduler' });
      if (result.ok) {
        await persistRepositoryAsync(db);
        transaction.commit();
        logger.log(`Task generation scheduler completed: generated=${result.totalGenerated}, retries=${retryResult.processed}`);
      } else {
        await persistRepositoryAsync(db);
        transaction.commit();
        logger.error(`Task generation scheduler skipped: ${result.message}`);
      }
      return result;
    } catch (error) {
      transaction.rollback();
      logger.error(`Task generation scheduler failed: ${error instanceof Error ? error.message : String(error)}`);
      throw error;
    }
  };

  if (options.runOnStart ?? process.env.TASK_GENERATION_SCHEDULER_RUN_ON_START === 'true') {
    void runNow().catch((error) => {
      logger.error(`Task generation scheduler failed: ${error instanceof Error ? error.message : String(error)}`);
    });
  }

  const timer = setInterval(() => {
    void runNow().catch((error) => {
      logger.error(`Task generation scheduler failed: ${error instanceof Error ? error.message : String(error)}`);
    });
  }, intervalMs);
  timer.unref?.();

  return {
    runNow,
    stop() {
      clearInterval(timer);
    }
  };
}
