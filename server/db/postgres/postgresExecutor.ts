import { createRequire } from 'node:module';
import type { PostgresStatement } from './postgresSqlBuilders';

export interface PostgresQueryResult {
  rowCount: number | null;
  rows: unknown[];
}

export interface PostgresQueryable {
  query(text: string, values?: unknown[]): Promise<PostgresQueryResult>;
}

export interface PostgresClient extends PostgresQueryable {
  end(): Promise<void>;
}

export interface PostgresExecutionResult {
  statementCount: number;
  affectedRows: number;
  tables: string[];
}

export function assertPostgresDatabaseUrl(databaseUrl = process.env.DATABASE_URL) {
  if (!databaseUrl || !/^postgres(ql)?:\/\//.test(databaseUrl)) {
    throw new Error('PostgreSQL DAO requires DATABASE_URL=postgres://... or postgresql://...');
  }
  return databaseUrl;
}

export async function createPostgresClient(databaseUrl = process.env.DATABASE_URL): Promise<PostgresClient> {
  const connectionString = assertPostgresDatabaseUrl(databaseUrl);
  const require = createRequire(import.meta.url);
  let pg: { Client: new (options: { connectionString: string }) => PostgresClient & { connect(): Promise<void> } };
  try {
    pg = require('pg');
  } catch {
    throw new Error('PostgreSQL DAO requires the pg package. Install it before enabling DATABASE_URL=postgres://...');
  }

  const client = new pg.Client({ connectionString });
  await client.connect();
  return client;
}

export async function executePostgresStatements(
  statements: PostgresStatement[],
  options: {
    client?: PostgresQueryable;
    useTransaction?: boolean;
  } = {}
): Promise<PostgresExecutionResult> {
  const useTransaction = options.useTransaction ?? true;
  const ownedClient = options.client ? undefined : await createPostgresClient();
  const client = options.client || ownedClient;
  if (!client) throw new Error('PostgreSQL executor could not create a database client');

  let affectedRows = 0;
  try {
    if (useTransaction) await client.query('begin');
    for (const statement of statements) {
      const result = await client.query(statement.text, statement.values);
      affectedRows += result.rowCount || 0;
    }
    if (useTransaction) await client.query('commit');
    return {
      statementCount: statements.length,
      affectedRows,
      tables: [...new Set(statements.map((statement) => statement.table))]
    };
  } catch (error) {
    if (useTransaction) {
      try {
        await client.query('rollback');
      } catch {
        // Preserve the original query error; rollback failure is secondary.
      }
    }
    throw error;
  } finally {
    if (ownedClient) await ownedClient.end();
  }
}
