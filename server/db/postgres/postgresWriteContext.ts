import { AsyncLocalStorage } from 'node:async_hooks';
import type { PostgresStatement } from './postgresSqlBuilders';

interface PostgresWriteContext {
  statements: PostgresStatement[];
}

const postgresWriteStorage = new AsyncLocalStorage<PostgresWriteContext>();

export function runWithPostgresWriteContext<T>(callback: () => Promise<T> | T): Promise<T> | T {
  return postgresWriteStorage.run({ statements: [] }, callback);
}

export function enqueuePostgresWriteStatements(statements: PostgresStatement[]) {
  const context = postgresWriteStorage.getStore();
  if (!context) return false;
  context.statements.push(...statements);
  return true;
}

export function consumePostgresWriteStatements() {
  const context = postgresWriteStorage.getStore();
  if (!context?.statements.length) return [];
  return context.statements.splice(0);
}
