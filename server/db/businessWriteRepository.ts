import type {
  CrmMember,
  Customer,
  CustomerTag,
  CustomerTransferRecord,
  ConversationAnalysisResult,
  FollowNode,
  FollowTask,
  InteractionRecord,
  KnowledgeItem,
  Membership,
  OperationAudit,
  PaymentOrder,
  PosOrder,
  ProviderCallbackEvent,
  SalesActionReview,
  ScriptTemplate,
  SmsConsent,
  SmsSendRecord,
  TicNoteRecord,
  WecomMessage
} from '../../src/types';
import { getDatabaseBackendConfig } from './databaseConfig';
import {
  appendSqliteOperationAudit,
  resolveSqliteFile,
  upsertSqliteCoreBusinessRecords,
  upsertSqliteFollowNode,
  upsertSqliteKnowledgeItem,
  upsertSqliteScriptTemplate
} from './sqliteRepository';
import {
  appendPostgresOperationAudit,
  persistPostgresCoreBusinessWriteBatch,
  persistPostgresFollowNode,
  persistPostgresKnowledgeItem,
  persistPostgresScriptTemplate
} from './postgres/postgresWriteRepository';

export interface CoreBusinessWriteBatch {
  customers?: Customer[];
  deletedCustomerIds?: string[];
  crmMembers?: CrmMember[];
  posOrders?: PosOrder[];
  followTasks?: FollowTask[];
  interactions?: InteractionRecord[];
  customerTransfers?: CustomerTransferRecord[];
  memberships?: Membership[];
  paymentOrders?: PaymentOrder[];
  smsSendRecords?: SmsSendRecord[];
  smsConsents?: SmsConsent[];
  wecomMessages?: WecomMessage[];
  ticNoteRecords?: TicNoteRecord[];
  customerTags?: CustomerTag[];
  salesActionReviews?: SalesActionReview[];
  conversationAnalysisResults?: ConversationAnalysisResult[];
  providerCallbackEvents?: ProviderCallbackEvent[];
}

export interface BusinessWriteRepositoryStatus {
  backend: 'none' | 'sqlite' | 'postgres';
  implementation: 'NoopBusinessWriteRepository' | 'SqliteBusinessWriteRepository' | 'PostgresSnapshotBusinessWriteRepository' | 'PostgresTableBusinessWriteRepository';
  enabled: boolean;
  adapterStatus: 'active' | 'contract_only' | 'inactive';
  auditWrites: boolean;
  coreBatchWrites: boolean;
  configAssetWrites: boolean;
  snapshotPersistence?: boolean;
  limitation?: string;
}

export interface BusinessWriteRepository {
  appendAudit(audit: OperationAudit): boolean;
  persistCoreBatch(batch: CoreBusinessWriteBatch): boolean;
  persistFollowNode(node: FollowNode): boolean;
  persistScriptTemplate(template: ScriptTemplate): boolean;
  persistKnowledgeItem(item: KnowledgeItem): boolean;
  appendAuditAsync(audit: OperationAudit): Promise<boolean>;
  persistCoreBatchAsync(batch: CoreBusinessWriteBatch): Promise<boolean>;
  persistFollowNodeAsync(node: FollowNode): Promise<boolean>;
  persistScriptTemplateAsync(template: ScriptTemplate): Promise<boolean>;
  persistKnowledgeItemAsync(item: KnowledgeItem): Promise<boolean>;
}

class NoopBusinessWriteRepository implements BusinessWriteRepository {
  appendAudit() {
    return false;
  }

  persistCoreBatch() {
    return false;
  }

  persistFollowNode() {
    return false;
  }

  persistScriptTemplate() {
    return false;
  }

  persistKnowledgeItem() {
    return false;
  }

  async appendAuditAsync() {
    return false;
  }

  async persistCoreBatchAsync() {
    return false;
  }

  async persistFollowNodeAsync() {
    return false;
  }

  async persistScriptTemplateAsync() {
    return false;
  }

  async persistKnowledgeItemAsync() {
    return false;
  }
}

class SqliteBusinessWriteRepository implements BusinessWriteRepository {
  appendAudit(audit: OperationAudit) {
    return appendSqliteOperationAudit(audit);
  }

  persistCoreBatch(batch: CoreBusinessWriteBatch) {
    return upsertSqliteCoreBusinessRecords(batch);
  }

  persistFollowNode(node: FollowNode) {
    return upsertSqliteFollowNode(node);
  }

  persistScriptTemplate(template: ScriptTemplate) {
    return upsertSqliteScriptTemplate(template);
  }

  persistKnowledgeItem(item: KnowledgeItem) {
    return upsertSqliteKnowledgeItem(item);
  }

  async appendAuditAsync(audit: OperationAudit) {
    return this.appendAudit(audit);
  }

  async persistCoreBatchAsync(batch: CoreBusinessWriteBatch) {
    return this.persistCoreBatch(batch);
  }

  async persistFollowNodeAsync(node: FollowNode) {
    return this.persistFollowNode(node);
  }

  async persistScriptTemplateAsync(template: ScriptTemplate) {
    return this.persistScriptTemplate(template);
  }

  async persistKnowledgeItemAsync(item: KnowledgeItem) {
    return this.persistKnowledgeItem(item);
  }
}

class PostgresTableBusinessWriteRepository implements BusinessWriteRepository {
  appendAudit() {
    return false;
  }

  persistCoreBatch() {
    return false;
  }

  persistFollowNode() {
    return false;
  }

  persistScriptTemplate() {
    return false;
  }

  persistKnowledgeItem() {
    return false;
  }

  appendAuditAsync(audit: OperationAudit) {
    return appendPostgresOperationAudit(audit);
  }

  persistCoreBatchAsync(batch: CoreBusinessWriteBatch) {
    return persistPostgresCoreBusinessWriteBatch(batch);
  }

  persistFollowNodeAsync(node: FollowNode) {
    return persistPostgresFollowNode(node);
  }

  persistScriptTemplateAsync(template: ScriptTemplate) {
    return persistPostgresScriptTemplate(template);
  }

  persistKnowledgeItemAsync(item: KnowledgeItem) {
    return persistPostgresKnowledgeItem(item);
  }
}

function getBusinessWriteRepository(): BusinessWriteRepository {
  const database = getDatabaseBackendConfig();
  if (database.backend === 'postgres') return new PostgresTableBusinessWriteRepository();
  return resolveSqliteFile() ? new SqliteBusinessWriteRepository() : new NoopBusinessWriteRepository();
}

export function getBusinessWriteRepositoryStatus(): BusinessWriteRepositoryStatus {
  const enabled = Boolean(resolveSqliteFile());
  const database = getDatabaseBackendConfig();
  if (database.backend === 'postgres') {
    return {
      backend: 'postgres',
      implementation: 'PostgresTableBusinessWriteRepository',
      enabled: true,
      adapterStatus: 'contract_only',
      auditWrites: true,
      coreBatchWrites: true,
      configAssetWrites: true,
      snapshotPersistence: true,
      limitation: '当前PostgreSQL已接入核心写批次、审计和配置资产的表级upsert；写请求会把表级写入并入快照持久化同一事务。任务生成已接原子调度锁，报表聚合、复杂分页和更多纯表级DAO仍需继续拆分。'
    };
  }
  return {
    backend: enabled ? 'sqlite' : 'none',
    implementation: enabled ? 'SqliteBusinessWriteRepository' : 'NoopBusinessWriteRepository',
    enabled,
    adapterStatus: enabled ? 'active' : 'inactive',
    auditWrites: enabled,
    coreBatchWrites: enabled,
    configAssetWrites: enabled
  };
}

export function appendOperationAuditRecord(audit: OperationAudit) {
  return getBusinessWriteRepository().appendAudit(audit);
}

export function persistBusinessWriteBatch(batch: CoreBusinessWriteBatch) {
  return getBusinessWriteRepository().persistCoreBatch(batch);
}

export function persistFollowNodeRecord(node: FollowNode) {
  return getBusinessWriteRepository().persistFollowNode(node);
}

export function persistScriptTemplateRecord(template: ScriptTemplate) {
  return getBusinessWriteRepository().persistScriptTemplate(template);
}

export function persistKnowledgeItemRecord(item: KnowledgeItem) {
  return getBusinessWriteRepository().persistKnowledgeItem(item);
}

export function appendOperationAuditRecordAsync(audit: OperationAudit) {
  return getBusinessWriteRepository().appendAuditAsync(audit);
}

export function persistBusinessWriteBatchAsync(batch: CoreBusinessWriteBatch) {
  return getBusinessWriteRepository().persistCoreBatchAsync(batch);
}

export function persistFollowNodeRecordAsync(node: FollowNode) {
  return getBusinessWriteRepository().persistFollowNodeAsync(node);
}

export function persistScriptTemplateRecordAsync(template: ScriptTemplate) {
  return getBusinessWriteRepository().persistScriptTemplateAsync(template);
}

export function persistKnowledgeItemRecordAsync(item: KnowledgeItem) {
  return getBusinessWriteRepository().persistKnowledgeItemAsync(item);
}
