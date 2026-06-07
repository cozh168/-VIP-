import type { FollowNode, KnowledgeItem, OperationAudit, ScriptTemplate } from '../../../src/types';
import type { CoreBusinessWriteBatch } from '../businessWriteRepository';
import { executePostgresStatements, type PostgresQueryable } from './postgresExecutor';
import {
  buildFollowNodeUpsertStatement,
  buildKnowledgeItemUpsertStatement,
  buildOperationAuditInsertStatement,
  buildPostgresCoreBusinessWriteStatements,
  buildScriptTemplateUpsertStatement,
  type PostgresStatement
} from './postgresSqlBuilders';
import { enqueuePostgresWriteStatements } from './postgresWriteContext';

async function executeWriteStatements(statements: PostgresStatement[], options?: { client?: PostgresQueryable }) {
  if (!statements.length) return true;
  if (!options?.client && enqueuePostgresWriteStatements(statements)) return true;
  await executePostgresStatements(statements, { client: options?.client });
  return true;
}

export async function persistPostgresCoreBusinessWriteBatch(batch: CoreBusinessWriteBatch, options?: { client?: PostgresQueryable }) {
  return executeWriteStatements(buildPostgresCoreBusinessWriteStatements(batch), options);
}

export async function appendPostgresOperationAudit(audit: OperationAudit, options?: { client?: PostgresQueryable }) {
  return executeWriteStatements([buildOperationAuditInsertStatement(audit)], options);
}

export async function persistPostgresFollowNode(node: FollowNode, options?: { client?: PostgresQueryable }) {
  return executeWriteStatements([buildFollowNodeUpsertStatement(node)], options);
}

export async function persistPostgresScriptTemplate(template: ScriptTemplate, options?: { client?: PostgresQueryable }) {
  return executeWriteStatements([buildScriptTemplateUpsertStatement(template)], options);
}

export async function persistPostgresKnowledgeItem(item: KnowledgeItem, options?: { client?: PostgresQueryable }) {
  return executeWriteStatements([buildKnowledgeItemUpsertStatement(item)], options);
}
