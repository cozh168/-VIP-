import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { resolveSqliteFileFromEnv } from './databaseConfig';
import type {
  Coupon,
  ConversationAnalysisResult,
  CrmMember,
  Customer,
  CustomerTag,
  CustomerTransferRecord,
  DataMappingVersion,
  FollowNode,
  FollowTask,
  InteractionRecord,
  KnowledgeItem,
  Membership,
  OperationAudit,
  PaymentOrder,
  PointRecord,
  PosOrder,
  ProviderCallbackEvent,
  ProviderRequestLog,
  Role,
  SalesActionReview,
  SmsConsent,
  SmsSendRecord,
  SmsTemplate,
  ScriptTemplate,
  Store,
  StoredValueRecord,
  TicNoteRecord,
  User,
  WecomMessage
} from '../../src/types';

const require = createRequire(import.meta.url);

type StatementSync = {
  get: (...params: unknown[]) => unknown;
  all: (...params: unknown[]) => unknown[];
  run: (...params: unknown[]) => unknown;
};

type DatabaseSyncInstance = {
  exec: (sql: string) => void;
  prepare: (sql: string) => StatementSync;
  close: () => void;
};

type DatabaseSyncConstructor = new (filename: string) => DatabaseSyncInstance;

const SCHEMA_VERSION = '2026-06-06-business-v14';
let DatabaseSync: DatabaseSyncConstructor | undefined;

interface SnapshotRow {
  data_json: string;
}

export interface SqliteIntegrityReport {
  ok: boolean;
  schemaVersion?: string;
  integrityCheck: string;
  foreignKeyViolationCount: number;
  snapshotUpdatedAt?: string;
  coreTableCounts: Record<string, number>;
  checkedAt: string;
}

export interface SqliteOperationalEvidenceReadModel {
  operationAudits: OperationAudit[];
  providerRequestLogs: ProviderRequestLog[];
  providerCallbackEvents: ProviderCallbackEvent[];
  dataMappingVersions: DataMappingVersion[];
}

export interface SqliteCoreOperationsReadModel {
  stores: Store[];
  users: User[];
  customers: Customer[];
  crmMembers: CrmMember[];
  posOrders: PosOrder[];
  coupons: Coupon[];
  pointRecords: PointRecord[];
  storedValueRecords: StoredValueRecord[];
  followNodes: FollowNode[];
  scriptTemplates: ScriptTemplate[];
  knowledgeItems: KnowledgeItem[];
  followTasks: FollowTask[];
  interactions: InteractionRecord[];
  wecomMessages: WecomMessage[];
  ticNoteRecords: TicNoteRecord[];
  conversationAnalysisResults: ConversationAnalysisResult[];
  customerTransfers: CustomerTransferRecord[];
  memberships: Membership[];
  paymentOrders: PaymentOrder[];
  smsTemplates: SmsTemplate[];
  smsSendRecords: SmsSendRecord[];
  smsConsents: SmsConsent[];
}

type PersistedState = Record<string, any> & {
  stores?: any[];
  users?: any[];
  customers?: any[];
  crmMembers?: any[];
  posOrders?: any[];
  coupons?: any[];
  pointRecords?: any[];
  storedValueRecords?: any[];
  wecomContacts?: any[];
  scriptTemplates?: any[];
  knowledgeItems?: any[];
  followNodes?: any[];
  followTasks?: any[];
  interactions?: any[];
  wecomMessages?: any[];
  ticNoteRecords?: any[];
  conversationAnalysisResults?: any[];
  customerTransfers?: any[];
  memberships?: any[];
  paymentOrders?: any[];
  smsSendRecords?: any[];
  smsConfig?: any;
  smsTemplates?: any[];
  smsConsents?: any[];
  syncConfigs?: any[];
  syncLogs?: any[];
  providerRequestLogs?: any[];
  providerCallbackEvents?: any[];
  dataMappingVersions?: any[];
  taskGenerationRuns?: any[];
  schedulerLocks?: any[];
  taskGenerationRetryJobs?: any[];
  customerTags?: any[];
  salesActionReviews?: any[];
  salesCapabilityProfiles?: any[];
  trainingScenarios?: any[];
  operationAudits?: any[];
  fieldPermissions?: any[];
  permissionPolicies?: any[];
  systemSettings?: any;
};

export function resolveSqliteFile() {
  return resolveSqliteFileFromEnv();
}

function openDatabase(file: string) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const Database = getDatabaseSync();
  const db = new Database(file);
  db.exec('pragma foreign_keys = on;');
  db.exec('pragma journal_mode = wal;');
  return db;
}

function getDatabaseSync() {
  if (DatabaseSync) return DatabaseSync;
  try {
    DatabaseSync = (require('node:sqlite') as { DatabaseSync: DatabaseSyncConstructor }).DatabaseSync;
    return DatabaseSync;
  } catch (error) {
    throw new Error(`当前 Node.js 运行时不支持 node:sqlite，无法启用 SERVER_SQLITE_FILE。请使用 Node 22.5+ / 25+，或改用 SERVER_DATA_FILE。原始错误：${error instanceof Error ? error.message : String(error)}`);
  }
}

function applySnapshotSchema(db: DatabaseSyncInstance) {
  db.exec(`
    create table if not exists app_meta (
      key text primary key,
      value text not null
    );

    create table if not exists app_snapshots (
      id text primary key,
      version integer not null,
      data_json text not null,
      created_at text not null,
      updated_at text not null
    );
  `);
}

function ensureColumn(db: DatabaseSyncInstance, table: string, column: string, definition: string) {
  const columns = db.prepare(`pragma table_info(${table})`).all() as Array<{ name?: string }>;
  if (columns.some((item) => item.name === column)) return;
  db.exec(`alter table ${table} add column ${column} ${definition}`);
}

function ensureAccountSecurityColumns(db: DatabaseSyncInstance) {
  ensureColumn(db, 'users', 'password_updated_at', 'text');
  ensureColumn(db, 'users', 'password_reset_at', 'text');
  ensureColumn(db, 'users', 'failed_login_count', 'integer not null default 0');
  ensureColumn(db, 'users', 'last_login_at', 'text');
  ensureColumn(db, 'users', 'last_login_failed_at', 'text');
  ensureColumn(db, 'users', 'locked_until', 'text');
  ensureColumn(db, 'users', 'must_change_password', 'integer not null default 0');
}

function ensureSalesReviewGovernanceColumns(db: DatabaseSyncInstance) {
  ensureColumn(db, 'sales_action_reviews', 'review_status', "text not null default '待复核'");
  ensureColumn(db, 'sales_action_reviews', 'rubric_version', "text not null default 'sales-review-rubric-v1.0'");
  ensureColumn(db, 'sales_action_reviews', 'model_version', "text not null default 'rule-ai-coach-review-v1.2'");
  ensureColumn(db, 'sales_action_reviews', 'evidence_time_range', "text not null default ''");
  ensureColumn(db, 'sales_action_reviews', 'confidence', 'integer not null default 70');
  ensureColumn(db, 'sales_action_reviews', 'reviewer_id', 'text');
  ensureColumn(db, 'sales_action_reviews', 'reviewed_at', 'text');
  ensureColumn(db, 'sales_action_reviews', 'review_comment', 'text');
  ensureColumn(db, 'sales_action_reviews', 'appeal_status', "text not null default '未申诉'");
  ensureColumn(db, 'sales_action_reviews', 'appeal_reason', 'text');
  ensureColumn(db, 'sales_action_reviews', 'appealed_at', 'text');
  ensureColumn(db, 'sales_action_reviews', 'appeal_handled_at', 'text');
}

function ensureKnowledgeGovernanceColumns(db: DatabaseSyncInstance) {
  ensureColumn(db, 'knowledge_items', 'version', "text not null default 'v1.0'");
  ensureColumn(db, 'knowledge_items', 'revision', 'integer not null default 1');
  ensureColumn(db, 'knowledge_items', 'reviewer_id', 'text');
  ensureColumn(db, 'knowledge_items', 'reviewed_at', 'text');
  ensureColumn(db, 'knowledge_items', 'review_comment', 'text');
  ensureColumn(db, 'knowledge_items', 'publisher_id', 'text');
  ensureColumn(db, 'knowledge_items', 'published_at', 'text');
  ensureColumn(db, 'knowledge_items', 'disabled_by_id', 'text');
  ensureColumn(db, 'knowledge_items', 'disabled_at', 'text');
  ensureColumn(db, 'knowledge_items', 'reference_count', 'integer not null default 0');
  ensureColumn(db, 'knowledge_items', 'last_referenced_at', 'text');
  ensureColumn(db, 'knowledge_items', 'last_referenced_by', 'text');
  ensureColumn(db, 'knowledge_items', 'last_reference_source', 'text');
  ensureColumn(db, 'knowledge_items', 'change_reason', 'text');
}

function applyBusinessSchema(db: DatabaseSyncInstance) {
  applySnapshotSchema(db);
  const current = db.prepare('select value from app_meta where key = ?').get('business_schema_version') as { value?: string } | undefined;
  if (current?.value === SCHEMA_VERSION) {
    ensureAccountSecurityColumns(db);
    ensureSalesReviewGovernanceColumns(db);
    ensureKnowledgeGovernanceColumns(db);
    return;
  }
  const schemaSql = fs.readFileSync(new URL('schema.sql', import.meta.url), 'utf8');
  db.exec(schemaSql);
  ensureAccountSecurityColumns(db);
  ensureSalesReviewGovernanceColumns(db);
  ensureKnowledgeGovernanceColumns(db);
  db.prepare(`
    insert into app_meta(key, value)
    values(?, ?)
    on conflict(key) do update set value = excluded.value
  `).run('business_schema_version', SCHEMA_VERSION);
}

export function loadSqliteSnapshot<T>(file: string): T | null {
  const db = openDatabase(file);
  try {
    applyBusinessSchema(db);
    const row = db.prepare('select data_json from app_snapshots where id = ?').get('current') as SnapshotRow | undefined;
    if (!row?.data_json) return null;
    const parsed = JSON.parse(row.data_json) as { data?: T };
    if (!parsed.data) return null;
    return hydrateCoreStateFromBusinessTables(db, parsed.data);
  } finally {
    db.close();
  }
}

export function persistSqliteSnapshot<T>(file: string, data: T) {
  const db = openDatabase(file);
  try {
    applyBusinessSchema(db);
    db.exec('begin immediate transaction;');
    const now = new Date().toISOString();
    const previousSnapshot = loadSnapshotDataFromOpenDatabase<T>(db);
    preserveExternalBusinessRows(db, data, previousSnapshot);
    const payload = JSON.stringify({
      version: 1,
      schemaVersion: SCHEMA_VERSION,
      savedAt: now,
      data
    });
    db.prepare(`
      insert into app_snapshots(id, version, data_json, created_at, updated_at)
      values(?, ?, ?, ?, ?)
      on conflict(id) do update set
        version = excluded.version,
        data_json = excluded.data_json,
        updated_at = excluded.updated_at
    `).run('current', 1, payload, now, now);
    syncBusinessTables(db, data, now);
    db.exec('commit;');
  } catch (error) {
    try {
      db.exec('rollback;');
    } catch {
      // Ignore rollback failures when SQLite already closed the transaction.
    }
    throw error;
  } finally {
    db.close();
  }
}

function loadSnapshotDataFromOpenDatabase<T>(db: DatabaseSyncInstance): T | undefined {
  const row = db.prepare('select data_json from app_snapshots where id = ?').get('current') as SnapshotRow | undefined;
  if (!row?.data_json) return undefined;
  try {
    const parsed = JSON.parse(row.data_json) as { data?: T };
    return parsed.data;
  } catch {
    return undefined;
  }
}

function firstColumnValue(row: unknown) {
  if (!row || typeof row !== 'object') return undefined;
  return Object.values(row as Record<string, unknown>)[0];
}

function countTable(db: DatabaseSyncInstance, table: string) {
  const row = db.prepare(`select count(*) as count from ${table}`).get() as { count?: number } | undefined;
  return Number(row?.count || 0);
}

export function getSqliteIntegrityReport(file = resolveSqliteFile()): SqliteIntegrityReport | undefined {
  if (!file) return undefined;
  const db = openDatabase(file);
  try {
    applyBusinessSchema(db);
    const meta = db.prepare('select value from app_meta where key = ?').get('business_schema_version') as { value?: string } | undefined;
    const snapshot = db.prepare('select updated_at from app_snapshots where id = ?').get('current') as { updated_at?: string } | undefined;
    const integrityRow = db.prepare('pragma integrity_check').get();
    const integrityCheck = String(firstColumnValue(integrityRow) || 'unknown');
    const foreignKeyViolations = db.prepare('pragma foreign_key_check').all();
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
      'data_mapping_versions',
      'task_generation_runs',
      'scheduler_locks',
      'task_generation_retry_jobs'
    ];
    const coreTableCounts = Object.fromEntries(coreTables.map((table) => [table, countTable(db, table)]));
    return {
      ok: integrityCheck === 'ok' && foreignKeyViolations.length === 0,
      schemaVersion: meta?.value,
      integrityCheck,
      foreignKeyViolationCount: foreignKeyViolations.length,
      snapshotUpdatedAt: snapshot?.updated_at,
      coreTableCounts,
      checkedAt: new Date().toISOString()
    };
  } finally {
    db.close();
  }
}

function nullable(value: unknown) {
  return value === undefined ? null : value;
}

function json(value: unknown) {
  return JSON.stringify(value ?? null);
}

function bool(value: unknown) {
  return value ? 1 : 0;
}

function ensureDefaultTenant(db: DatabaseSyncInstance, now: string) {
  db.prepare(`
    insert into tenants(id, name, status, created_at, updated_at)
    values(?, ?, ?, ?, ?)
    on conflict(id) do update set
      name = excluded.name,
      status = excluded.status,
      updated_at = excluded.updated_at
  `).run('tenant-laoyou', '老友批萨集团', 'active', now, now);
}

export function appendSqliteOperationAudit(audit: OperationAudit, file = resolveSqliteFile()) {
  if (!file) return false;
  const db = openDatabase(file);
  try {
    applyBusinessSchema(db);
    ensureDefaultTenant(db, audit.createdAt || new Date().toISOString());
    db.prepare(`
      insert into operation_audits(
        id, tenant_id, module, action, operator_id, operator_name,
        operator_role, operator_role_name, store_id, target_type, target_id,
        target_name, before_value, after_value, summary, result, ip, user_agent, created_at
      ) values(?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      on conflict(id) do update set
        module = excluded.module,
        action = excluded.action,
        operator_id = excluded.operator_id,
        operator_name = excluded.operator_name,
        operator_role = excluded.operator_role,
        operator_role_name = excluded.operator_role_name,
        store_id = excluded.store_id,
        target_type = excluded.target_type,
        target_id = excluded.target_id,
        target_name = excluded.target_name,
        before_value = excluded.before_value,
        after_value = excluded.after_value,
        summary = excluded.summary,
        result = excluded.result,
        ip = excluded.ip,
        user_agent = excluded.user_agent,
        created_at = excluded.created_at
    `).run(
      audit.id,
      'tenant-laoyou',
      audit.module,
      audit.action,
      audit.operatorId,
      audit.operatorName,
      audit.operatorRole,
      audit.operatorRoleName,
      nullable(audit.storeId),
      audit.targetType,
      nullable(audit.targetId),
      nullable(audit.targetName),
      nullable(audit.before),
      nullable(audit.after),
      audit.summary,
      audit.result,
      nullable(audit.ip),
      nullable(audit.userAgent),
      audit.createdAt
    );
    return true;
  } finally {
    db.close();
  }
}

export function upsertSqliteFollowNode(node: FollowNode, file = resolveSqliteFile()) {
  if (!file) return false;
  const db = openDatabase(file);
  try {
    applyBusinessSchema(db);
    const now = new Date().toISOString();
    ensureDefaultTenant(db, now);
    db.prepare(`
      insert into follow_nodes(
        id, tenant_id, name, type, trigger_condition, trigger_days, enabled, remind_time,
        default_channel, script_template_id, auto_generate_task, required, allow_skip,
        need_manager_audit, need_ai_suggestion, version, updated_at
      ) values(?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      on conflict(id) do update set
        name = excluded.name,
        type = excluded.type,
        trigger_condition = excluded.trigger_condition,
        trigger_days = excluded.trigger_days,
        enabled = excluded.enabled,
        remind_time = excluded.remind_time,
        default_channel = excluded.default_channel,
        script_template_id = excluded.script_template_id,
        auto_generate_task = excluded.auto_generate_task,
        required = excluded.required,
        allow_skip = excluded.allow_skip,
        need_manager_audit = excluded.need_manager_audit,
        need_ai_suggestion = excluded.need_ai_suggestion,
        version = follow_nodes.version + 1,
        updated_at = excluded.updated_at
    `).run(
      node.id,
      'tenant-laoyou',
      node.name,
      node.type,
      node.triggerCondition,
      nullable(node.triggerDays),
      bool(node.enabled),
      nullable(node.remindTime),
      nullable(node.defaultChannel),
      nullable(node.scriptTemplateId),
      bool(node.autoGenerateTask),
      bool(node.required),
      bool(node.allowSkip),
      bool(node.needManagerAudit),
      node.needAiSuggestion === undefined ? 1 : bool(node.needAiSuggestion),
      1,
      now
    );
    return true;
  } finally {
    db.close();
  }
}

export function upsertSqliteScriptTemplate(template: ScriptTemplate, file = resolveSqliteFile()) {
  if (!file) return false;
  const db = openDatabase(file);
  try {
    applyBusinessSchema(db);
    const now = template.updatedAt || new Date().toISOString();
    ensureDefaultTenant(db, now);
    db.prepare(`
      insert into script_templates(
        id, tenant_id, name, node_id, vip_levels_json, channel, content,
        variables_json, scene, provider_template_code, sign_name, audit_status,
        allow_sales_edit, need_manager_audit, enabled, usage_count, reply_rate,
        updated_at
      ) values(?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      on conflict(id) do update set
        name = excluded.name,
        node_id = excluded.node_id,
        vip_levels_json = excluded.vip_levels_json,
        channel = excluded.channel,
        content = excluded.content,
        variables_json = excluded.variables_json,
        scene = excluded.scene,
        provider_template_code = excluded.provider_template_code,
        sign_name = excluded.sign_name,
        audit_status = excluded.audit_status,
        allow_sales_edit = excluded.allow_sales_edit,
        need_manager_audit = excluded.need_manager_audit,
        enabled = excluded.enabled,
        usage_count = excluded.usage_count,
        reply_rate = excluded.reply_rate,
        updated_at = excluded.updated_at
    `).run(
      template.id,
      'tenant-laoyou',
      template.name,
      nullable(template.nodeId),
      json(template.vipLevels),
      template.channel,
      template.content,
      json(template.variables),
      nullable(template.scene),
      nullable(template.providerTemplateCode),
      nullable(template.signName),
      nullable(template.auditStatus),
      bool(template.allowSalesEdit),
      bool(template.needManagerAudit),
      bool(template.enabled),
      template.usageCount,
      template.replyRate,
      now
    );
    return true;
  } finally {
    db.close();
  }
}

export function upsertSqliteKnowledgeItem(item: KnowledgeItem, file = resolveSqliteFile()) {
  if (!file) return false;
  const db = openDatabase(file);
  try {
    applyBusinessSchema(db);
    const now = item.updatedAt || new Date().toISOString();
    ensureDefaultTenant(db, now);
    db.prepare(`
      insert into knowledge_items(
        id, tenant_id, category, title, content, source, status, applicable_node,
        applicable_vip_levels_json, applicable_stores_json, tags_json, usage_count,
        updated_at, version, revision, reviewer_id, reviewed_at, review_comment,
        publisher_id, published_at, disabled_by_id, disabled_at, reference_count,
        last_referenced_at, last_referenced_by, last_reference_source, change_reason,
        meta_json
      ) values(?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      on conflict(id) do update set
        category = excluded.category,
        title = excluded.title,
        content = excluded.content,
        source = excluded.source,
        status = excluded.status,
        applicable_node = excluded.applicable_node,
        applicable_vip_levels_json = excluded.applicable_vip_levels_json,
        applicable_stores_json = excluded.applicable_stores_json,
        tags_json = excluded.tags_json,
        usage_count = excluded.usage_count,
        updated_at = excluded.updated_at,
        version = excluded.version,
        revision = excluded.revision,
        reviewer_id = excluded.reviewer_id,
        reviewed_at = excluded.reviewed_at,
        review_comment = excluded.review_comment,
        publisher_id = excluded.publisher_id,
        published_at = excluded.published_at,
        disabled_by_id = excluded.disabled_by_id,
        disabled_at = excluded.disabled_at,
        reference_count = excluded.reference_count,
        last_referenced_at = excluded.last_referenced_at,
        last_referenced_by = excluded.last_referenced_by,
        last_reference_source = excluded.last_reference_source,
        change_reason = excluded.change_reason,
        meta_json = excluded.meta_json
    `).run(
      item.id,
      'tenant-laoyou',
      item.category,
      item.title,
      item.content,
      item.source,
      item.status,
      nullable(item.applicableNode),
      json(item.applicableVipLevels || []),
      json(item.applicableStores || []),
      json(item.tags),
      item.usageCount,
      now,
      item.version || 'v1.0',
      item.revision || 1,
      nullable(item.reviewerId),
      nullable(item.reviewedAt),
      nullable(item.reviewComment),
      nullable(item.publisherId),
      nullable(item.publishedAt),
      nullable(item.disabledById),
      nullable(item.disabledAt),
      item.referenceCount || item.usageCount || 0,
      nullable(item.lastReferencedAt),
      nullable(item.lastReferencedBy),
      nullable(item.lastReferenceSource),
      nullable(item.changeReason),
      json(item.meta || {})
    );
    return true;
  } finally {
    db.close();
  }
}

export function upsertSqliteCoreBusinessRecords(records: {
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
}, file = resolveSqliteFile()) {
  if (!file) return false;
  const db = openDatabase(file);
  try {
    applyBusinessSchema(db);
    const now = new Date().toISOString();
    ensureDefaultTenant(db, now);

    const upsertCustomer = db.prepare(`
      insert into customers(
        id, tenant_id, store_id, sales_id, name, phone, member_id, external_user_id, source,
        vip_level, manual_vip_level, risk_level, is_enterprise, company_name, total_spend,
        consume_count, avg_order_amount, stored_value_balance, points, coupon_count,
        recent_consume_at, wecom_added_at, crm_status, wecom_status, profile_json,
        preference_json, tags_json, created_at, updated_at
      ) values(?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      on conflict(id) do update set
        store_id = excluded.store_id,
        sales_id = excluded.sales_id,
        name = excluded.name,
        phone = excluded.phone,
        member_id = excluded.member_id,
        external_user_id = excluded.external_user_id,
        source = excluded.source,
        vip_level = excluded.vip_level,
        manual_vip_level = excluded.manual_vip_level,
        risk_level = excluded.risk_level,
        is_enterprise = excluded.is_enterprise,
        company_name = excluded.company_name,
        total_spend = excluded.total_spend,
        consume_count = excluded.consume_count,
        avg_order_amount = excluded.avg_order_amount,
        stored_value_balance = excluded.stored_value_balance,
        points = excluded.points,
        coupon_count = excluded.coupon_count,
        recent_consume_at = excluded.recent_consume_at,
        wecom_added_at = excluded.wecom_added_at,
        crm_status = excluded.crm_status,
        wecom_status = excluded.wecom_status,
        profile_json = excluded.profile_json,
        preference_json = excluded.preference_json,
        tags_json = excluded.tags_json,
        updated_at = excluded.updated_at
    `);
	    (records.customers || []).forEach((customer) => {
      upsertCustomer.run(
        customer.id,
        'tenant-laoyou',
        customer.storeId,
        nullable(customer.salesId),
        customer.name,
        customer.phone,
        nullable(customer.memberId),
        nullable(customer.externalUserId),
        customer.source,
        customer.vipLevel,
        nullable(customer.manualVipLevel),
        customer.riskLevel,
        bool(customer.isEnterprise),
        nullable(customer.companyName),
        customer.totalSpend,
        customer.consumeCount,
        customer.avgOrderAmount,
        customer.storedValueBalance,
        customer.points,
        customer.couponCount,
        nullable(customer.recentConsumeAt),
        nullable(customer.wecomAddedAt),
        customer.crmStatus,
        customer.wecomStatus,
        json(customer.profile),
        json(customer.preference),
        json(customer.tags),
        customer.createdAt || now,
        now
	      );
	    });
	    const upsertCrmMember = db.prepare(`
      insert into crm_members(
        id, tenant_id, customer_id, name, phone, member_no, member_level,
        registered_at, store_id, source, is_enterprise, company_name, tags_json,
        birthday, benefits_json, stored_card_info, history_remark, status
      ) values(?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      on conflict(id) do update set
        customer_id = excluded.customer_id,
        name = excluded.name,
        phone = excluded.phone,
        member_no = excluded.member_no,
        member_level = excluded.member_level,
        registered_at = excluded.registered_at,
        store_id = excluded.store_id,
        source = excluded.source,
        is_enterprise = excluded.is_enterprise,
        company_name = excluded.company_name,
        tags_json = excluded.tags_json,
        birthday = excluded.birthday,
        benefits_json = excluded.benefits_json,
        stored_card_info = excluded.stored_card_info,
        history_remark = excluded.history_remark,
        status = excluded.status
    `);
    (records.crmMembers || []).forEach((member) => {
      upsertCrmMember.run(
        member.id,
        'tenant-laoyou',
        nullable(member.customerId),
        member.name,
        member.phone,
        member.memberNo,
        member.memberLevel,
        member.registeredAt,
        member.storeId,
        member.source,
        bool(member.isEnterprise),
        nullable(member.companyName),
        json(member.tags),
        nullable(member.birthday),
        json(member.benefits),
        member.storedCardInfo,
        member.historyRemark,
        member.status
      );
    });

    const upsertPosOrder = db.prepare(`
      insert into pos_orders(
        id, tenant_id, order_no, customer_id, member_id, phone, store_id,
        consumed_at, amount, paid_amount, dishes_json, guest_unit_price,
        payment_method, table_no, cashier
      ) values(?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      on conflict(id) do update set
        order_no = excluded.order_no,
        customer_id = excluded.customer_id,
        member_id = excluded.member_id,
        phone = excluded.phone,
        store_id = excluded.store_id,
        consumed_at = excluded.consumed_at,
        amount = excluded.amount,
        paid_amount = excluded.paid_amount,
        dishes_json = excluded.dishes_json,
        guest_unit_price = excluded.guest_unit_price,
        payment_method = excluded.payment_method,
        table_no = excluded.table_no,
        cashier = excluded.cashier
    `);
    (records.posOrders || []).forEach((order) => {
      upsertPosOrder.run(
        order.id,
        'tenant-laoyou',
        order.orderNo,
        order.customerId,
        nullable(order.memberId),
        order.phone,
        order.storeId,
        order.consumedAt,
        order.amount,
        order.paidAmount,
        json(order.dishes),
        order.guestUnitPrice,
        order.paymentMethod,
        order.tableNo,
        order.cashier
      );
    });

    const upsertTask = db.prepare(`
      insert into follow_tasks(
        id, tenant_id, customer_id, node_id, source, status, due_at, created_at, completed_at,
        assigned_sales_id, store_id, priority, last_interaction_summary, recommended_script_id,
        membership_id, payment_order_id, sms_template_id, result, remark, idempotency_key
      ) values(?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      on conflict(id) do update set
        customer_id = excluded.customer_id,
        node_id = excluded.node_id,
        source = excluded.source,
        status = excluded.status,
        due_at = excluded.due_at,
        completed_at = excluded.completed_at,
        assigned_sales_id = excluded.assigned_sales_id,
        store_id = excluded.store_id,
        priority = excluded.priority,
        last_interaction_summary = excluded.last_interaction_summary,
        recommended_script_id = excluded.recommended_script_id,
        membership_id = excluded.membership_id,
        payment_order_id = excluded.payment_order_id,
        sms_template_id = excluded.sms_template_id,
        result = excluded.result,
        remark = excluded.remark,
        idempotency_key = excluded.idempotency_key
    `);
    (records.followTasks || []).forEach((task) => {
      upsertTask.run(
        task.id,
        'tenant-laoyou',
        task.customerId,
        task.nodeId,
        task.source,
        task.status,
        task.dueAt,
        task.createdAt,
        nullable(task.completedAt),
        task.assignedSalesId,
        task.storeId,
        task.priority,
        nullable(task.lastInteractionSummary),
        nullable(task.recommendedScriptId),
        nullable(task.membershipId),
        nullable(task.paymentOrderId),
        nullable(task.smsTemplateId),
        nullable(task.result),
        nullable(task.remark),
        nullable((task as FollowTask & { idempotencyKey?: string }).idempotencyKey)
      );
    });

    const upsertInteraction = db.prepare(`
      insert into interactions(id, tenant_id, customer_id, task_id, sales_id, channel, type, summary, content, result, related_id, created_at)
      values(?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      on conflict(id) do update set
        customer_id = excluded.customer_id,
        task_id = excluded.task_id,
        sales_id = excluded.sales_id,
        channel = excluded.channel,
        type = excluded.type,
        summary = excluded.summary,
        content = excluded.content,
        result = excluded.result,
        related_id = excluded.related_id,
        created_at = excluded.created_at
    `);
    (records.interactions || []).forEach((interaction) => {
      upsertInteraction.run(
        interaction.id,
        'tenant-laoyou',
        interaction.customerId,
        nullable(interaction.taskId),
        interaction.salesId,
        interaction.channel,
        interaction.type,
        interaction.summary,
        interaction.content,
        nullable(interaction.result),
        nullable(interaction.relatedId),
        interaction.createdAt
      );
    });

    const upsertTransfer = db.prepare(`
      insert into customer_transfers(
        id, tenant_id, customer_id, from_sales_id, to_sales_id, reason, transferred_at, approved_by
      ) values(?, ?, ?, ?, ?, ?, ?, ?)
      on conflict(id) do update set
        customer_id = excluded.customer_id,
        from_sales_id = excluded.from_sales_id,
        to_sales_id = excluded.to_sales_id,
        reason = excluded.reason,
        transferred_at = excluded.transferred_at,
        approved_by = excluded.approved_by
    `);
    (records.customerTransfers || []).forEach((transfer) => {
      upsertTransfer.run(
        transfer.id,
        'tenant-laoyou',
        transfer.customerId,
        transfer.fromSalesId,
        transfer.toSalesId,
        transfer.reason,
        transfer.transferredAt,
        transfer.approvedBy
      );
    });

    const upsertMembership = db.prepare(`
      insert into memberships(
        id, tenant_id, customer_id, membership_type, membership_name, vip_level, start_at,
        expire_at, status, benefits_json, auto_remind, last_renew_at, assigned_sales_id,
        store_id, created_at, updated_at
      ) values(?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      on conflict(id) do update set
        customer_id = excluded.customer_id,
        membership_type = excluded.membership_type,
        membership_name = excluded.membership_name,
        vip_level = excluded.vip_level,
        start_at = excluded.start_at,
        expire_at = excluded.expire_at,
        status = excluded.status,
        benefits_json = excluded.benefits_json,
        auto_remind = excluded.auto_remind,
        last_renew_at = excluded.last_renew_at,
        assigned_sales_id = excluded.assigned_sales_id,
        store_id = excluded.store_id,
        updated_at = excluded.updated_at
    `);
    (records.memberships || []).forEach((membership) => {
      upsertMembership.run(
        membership.id,
        'tenant-laoyou',
        membership.customerId,
        membership.membershipType,
        membership.membershipName,
        membership.vipLevel,
        membership.startAt,
        membership.expireAt,
        membership.status,
        json(membership.benefits),
        bool(membership.autoRemind),
        nullable(membership.lastRenewAt),
        nullable(membership.assignedSalesId),
        membership.storeId,
        membership.createdAt,
        membership.updatedAt
      );
    });

    const upsertPayment = db.prepare(`
      insert into payment_orders(
        id, tenant_id, customer_id, membership_id, order_type, product_name, amount,
        discount_amount, actual_amount, payment_channel, payment_status, payment_url,
        qr_code_url, transaction_no, created_at, paid_at, expired_at, refund_status,
        operator_id, store_id, remark
      ) values(?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      on conflict(id) do update set
        customer_id = excluded.customer_id,
        membership_id = excluded.membership_id,
        order_type = excluded.order_type,
        product_name = excluded.product_name,
        amount = excluded.amount,
        discount_amount = excluded.discount_amount,
        actual_amount = excluded.actual_amount,
        payment_channel = excluded.payment_channel,
        payment_status = excluded.payment_status,
        payment_url = excluded.payment_url,
        qr_code_url = excluded.qr_code_url,
        transaction_no = excluded.transaction_no,
        paid_at = excluded.paid_at,
        expired_at = excluded.expired_at,
        refund_status = excluded.refund_status,
        operator_id = excluded.operator_id,
        store_id = excluded.store_id,
        remark = excluded.remark
    `);
    (records.paymentOrders || []).forEach((order) => {
      upsertPayment.run(
        order.id,
        'tenant-laoyou',
        order.customerId,
        nullable(order.membershipId),
        order.orderType,
        order.productName,
        order.amount,
        order.discountAmount,
        order.actualAmount,
        order.paymentChannel,
        order.paymentStatus,
        nullable(order.paymentUrl),
        nullable(order.qrCodeUrl),
        nullable(order.transactionNo),
        order.createdAt,
        nullable(order.paidAt),
        order.expiredAt,
        nullable(order.refundStatus),
        order.operatorId,
        order.storeId,
        nullable(order.remark)
      );
    });

    const upsertSmsRecord = db.prepare(`
      insert into sms_send_records(
        id, tenant_id, customer_id, task_id, template_id, phone_masked, content,
        variables_json, sender_id, store_id, status, provider_message_id,
        failure_reason, sent_at, delivered_at, created_at
      ) values(?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      on conflict(id) do update set
        customer_id = excluded.customer_id,
        task_id = excluded.task_id,
        template_id = excluded.template_id,
        phone_masked = excluded.phone_masked,
        content = excluded.content,
        variables_json = excluded.variables_json,
        sender_id = excluded.sender_id,
        store_id = excluded.store_id,
        status = excluded.status,
        provider_message_id = excluded.provider_message_id,
        failure_reason = excluded.failure_reason,
        sent_at = excluded.sent_at,
        delivered_at = excluded.delivered_at,
        created_at = excluded.created_at
    `);
    (records.smsSendRecords || []).forEach((record) => {
      upsertSmsRecord.run(
        record.id,
        'tenant-laoyou',
        record.customerId,
        nullable(record.taskId),
        nullable(record.templateId),
        record.phoneMasked,
        record.content,
        json(record.variables),
        record.senderId,
        record.storeId,
        record.status,
        nullable(record.providerMessageId),
        nullable(record.failureReason),
        nullable(record.sentAt),
        nullable(record.deliveredAt),
        record.createdAt
      );
    });

    const upsertConsent = db.prepare(`
      insert into sms_consents(
        customer_id, tenant_id, phone, sms_allowed, unsubscribed, blacklisted,
        last_consent_at, unsubscribe_at, reason, updated_at
      ) values(?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      on conflict(customer_id) do update set
        phone = excluded.phone,
        sms_allowed = excluded.sms_allowed,
        unsubscribed = excluded.unsubscribed,
        blacklisted = excluded.blacklisted,
        last_consent_at = excluded.last_consent_at,
        unsubscribe_at = excluded.unsubscribe_at,
        reason = excluded.reason,
        updated_at = excluded.updated_at
    `);
    (records.smsConsents || []).forEach((consent) => {
      upsertConsent.run(
        consent.customerId,
        'tenant-laoyou',
        consent.phone,
        bool(consent.smsAllowed),
        bool(consent.unsubscribed),
        bool(consent.blacklisted),
        nullable(consent.lastConsentAt),
        nullable(consent.unsubscribeAt),
        nullable(consent.reason),
        now
      );
    });

    const upsertWecomMessage = db.prepare(`
      insert into wecom_messages(
        id, tenant_id, customer_id, sales_id, content, template_id, status,
        reply_content, failed_reason, sent_at, read_at, replied_at
      ) values(?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      on conflict(id) do update set
        customer_id = excluded.customer_id,
        sales_id = excluded.sales_id,
        content = excluded.content,
        template_id = excluded.template_id,
        status = excluded.status,
        reply_content = excluded.reply_content,
        failed_reason = excluded.failed_reason,
        sent_at = excluded.sent_at,
        read_at = excluded.read_at,
        replied_at = excluded.replied_at
    `);
    (records.wecomMessages || []).forEach((message) => {
      upsertWecomMessage.run(
        message.id,
        'tenant-laoyou',
        message.customerId,
        message.salesId,
        message.content,
        nullable(message.templateId),
        message.status,
        nullable(message.replyContent),
        nullable(message.failedReason),
        message.sentAt,
        nullable(message.readAt),
        nullable(message.repliedAt)
      );
    });

    const upsertTicNoteRecord = db.prepare(`
      insert into ticnote_records(
        id, tenant_id, record_id, customer_id, call_time, caller, callee, duration,
        transcript, summary, sentiment, keywords_json, next_action, follow_up_time,
        related_task_id, audio_url, sync_status
      ) values(?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      on conflict(id) do update set
        record_id = excluded.record_id,
        customer_id = excluded.customer_id,
        call_time = excluded.call_time,
        caller = excluded.caller,
        callee = excluded.callee,
        duration = excluded.duration,
        transcript = excluded.transcript,
        summary = excluded.summary,
        sentiment = excluded.sentiment,
        keywords_json = excluded.keywords_json,
        next_action = excluded.next_action,
        follow_up_time = excluded.follow_up_time,
        related_task_id = excluded.related_task_id,
        audio_url = excluded.audio_url,
        sync_status = excluded.sync_status
    `);
    (records.ticNoteRecords || []).forEach((record) => {
      upsertTicNoteRecord.run(
        record.id,
        'tenant-laoyou',
        record.recordId,
        nullable(record.customerId),
        record.callTime,
        record.caller,
        record.callee,
        record.duration,
        record.transcript,
        record.summary,
        record.sentiment,
        json(record.keywords),
        record.nextAction,
        nullable(record.followUpTime),
        nullable(record.relatedTaskId),
        nullable(record.audioUrl),
        record.syncStatus
      );
    });

    const upsertCustomerTag = db.prepare(`
      insert into customer_tags(
        id, tenant_id, customer_id, category, name, value, source, confidence,
        editable, used_by_ai, updated_at, description
      ) values(?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      on conflict(id) do update set
        customer_id = excluded.customer_id,
        category = excluded.category,
        name = excluded.name,
        value = excluded.value,
        source = excluded.source,
        confidence = excluded.confidence,
        editable = excluded.editable,
        used_by_ai = excluded.used_by_ai,
        updated_at = excluded.updated_at,
        description = excluded.description
    `);
    (records.customerTags || []).forEach((tag) => {
      upsertCustomerTag.run(
        tag.id,
        'tenant-laoyou',
        tag.customerId,
        tag.category,
        tag.name,
        tag.value,
        tag.source,
        tag.confidence,
        bool(tag.editable),
        bool(tag.usedByAi),
        tag.updatedAt,
        nullable(tag.description)
      );
    });

    const upsertSalesReview = db.prepare(`
      insert into sales_action_reviews(
        id, tenant_id, task_id, customer_id, sales_id, store_id, action_type,
        channel, node_name, action_summary, how, why, ai_advice, score,
        dimensions_json, problems_json, suggestions_json, cited_knowledge_ids_json,
        created_at, training_scenario_id, review_status, rubric_version, model_version,
        evidence_time_range, confidence, reviewer_id, reviewed_at, review_comment,
        appeal_status, appeal_reason, appealed_at, appeal_handled_at
      ) values(?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      on conflict(id) do update set
        task_id = excluded.task_id,
        customer_id = excluded.customer_id,
        sales_id = excluded.sales_id,
        store_id = excluded.store_id,
        action_type = excluded.action_type,
        channel = excluded.channel,
        node_name = excluded.node_name,
        action_summary = excluded.action_summary,
        how = excluded.how,
        why = excluded.why,
        ai_advice = excluded.ai_advice,
        score = excluded.score,
        dimensions_json = excluded.dimensions_json,
        problems_json = excluded.problems_json,
        suggestions_json = excluded.suggestions_json,
        cited_knowledge_ids_json = excluded.cited_knowledge_ids_json,
        training_scenario_id = excluded.training_scenario_id,
        review_status = excluded.review_status,
        rubric_version = excluded.rubric_version,
        model_version = excluded.model_version,
        evidence_time_range = excluded.evidence_time_range,
        confidence = excluded.confidence,
        reviewer_id = excluded.reviewer_id,
        reviewed_at = excluded.reviewed_at,
        review_comment = excluded.review_comment,
        appeal_status = excluded.appeal_status,
        appeal_reason = excluded.appeal_reason,
        appealed_at = excluded.appealed_at,
        appeal_handled_at = excluded.appeal_handled_at
    `);
    (records.salesActionReviews || []).forEach((review) => {
      upsertSalesReview.run(
        review.id,
        'tenant-laoyou',
        nullable(review.taskId),
        review.customerId,
        review.salesId,
        review.storeId,
        review.actionType,
        review.channel,
        review.nodeName,
        review.actionSummary,
        review.how,
        review.why,
        review.aiAdvice,
        review.score,
        json(review.dimensions),
        json(review.problems),
        json(review.suggestions),
        json(review.citedKnowledgeIds),
        review.createdAt,
        nullable(review.trainingScenarioId),
        review.reviewStatus,
        review.rubricVersion,
        review.modelVersion,
        review.evidenceTimeRange,
        review.confidence,
        nullable(review.reviewerId),
        nullable(review.reviewedAt),
        nullable(review.reviewComment),
        review.appealStatus,
        nullable(review.appealReason),
        nullable(review.appealedAt),
        nullable(review.appealHandledAt)
      );
    });

    const upsertConversationAnalysisResult = db.prepare(`
      insert into conversation_analysis_results(
        id, tenant_id, source_type, source_id, customer_id, sales_id, store_id,
        provider, analysis_status, provider_task_id, customer_intent, emotion,
        risk_signals_json, objections_json, preferences_json, next_actions_json,
        quality_score, quality_dimensions_json, suggested_tags_json,
        suggested_task_json, suggested_knowledge_json, confidence, model_version,
        raw_result_masked, failure_reason, applied_task_id, applied_knowledge_id,
        applied_review_id, created_at, updated_at
      ) values(?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      on conflict(id) do update set
        source_type = excluded.source_type,
        source_id = excluded.source_id,
        customer_id = excluded.customer_id,
        sales_id = excluded.sales_id,
        store_id = excluded.store_id,
        provider = excluded.provider,
        analysis_status = excluded.analysis_status,
        provider_task_id = excluded.provider_task_id,
        customer_intent = excluded.customer_intent,
        emotion = excluded.emotion,
        risk_signals_json = excluded.risk_signals_json,
        objections_json = excluded.objections_json,
        preferences_json = excluded.preferences_json,
        next_actions_json = excluded.next_actions_json,
        quality_score = excluded.quality_score,
        quality_dimensions_json = excluded.quality_dimensions_json,
        suggested_tags_json = excluded.suggested_tags_json,
        suggested_task_json = excluded.suggested_task_json,
        suggested_knowledge_json = excluded.suggested_knowledge_json,
        confidence = excluded.confidence,
        model_version = excluded.model_version,
        raw_result_masked = excluded.raw_result_masked,
        failure_reason = excluded.failure_reason,
        applied_task_id = excluded.applied_task_id,
        applied_knowledge_id = excluded.applied_knowledge_id,
        applied_review_id = excluded.applied_review_id,
        updated_at = excluded.updated_at
    `);
    (records.conversationAnalysisResults || []).forEach((result) => {
      upsertConversationAnalysisResult.run(
        result.id,
        'tenant-laoyou',
        result.sourceType,
        result.sourceId,
        nullable(result.customerId),
        nullable(result.salesId),
        nullable(result.storeId),
        result.provider,
        result.analysisStatus,
        nullable(result.providerTaskId),
        result.customerIntent,
        result.emotion,
        json(result.riskSignals),
        json(result.objections),
        json(result.preferences),
        json(result.nextActions),
        result.qualityScore,
        json(result.qualityDimensions),
        json(result.suggestedTags),
        json(result.suggestedTask),
        json(result.suggestedKnowledge),
        result.confidence,
        result.modelVersion,
        nullable(result.rawResultMasked),
        nullable(result.failureReason),
        nullable(result.appliedTaskId),
        nullable(result.appliedKnowledgeId),
        nullable(result.appliedReviewId),
        result.createdAt,
        result.updatedAt
      );
    });

    const upsertCallbackEvent = db.prepare(`
      insert into provider_callback_events(
        id, tenant_id, provider, event_type, event_id, related_id, status,
        signature_status, raw_payload_masked, processed_at, error_message
      ) values(?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      on conflict(id) do update set
        provider = excluded.provider,
        event_type = excluded.event_type,
        event_id = excluded.event_id,
        related_id = excluded.related_id,
        status = excluded.status,
        signature_status = excluded.signature_status,
        raw_payload_masked = excluded.raw_payload_masked,
        processed_at = excluded.processed_at,
        error_message = excluded.error_message
    `);
    (records.providerCallbackEvents || []).forEach((event) => {
      upsertCallbackEvent.run(
        event.id,
        'tenant-laoyou',
        event.provider,
        event.eventType,
        nullable(event.eventId),
        nullable(event.relatedId),
        event.status,
        event.signatureStatus,
        event.rawPayloadMasked,
        event.processedAt,
        nullable(event.errorMessage)
      );
    });

    const deleteCustomer = db.prepare('delete from customers where tenant_id = ? and id = ?');
    (records.deletedCustomerIds || []).forEach((customerId) => {
      deleteCustomer.run('tenant-laoyou', customerId);
    });

    return true;
  } finally {
    db.close();
  }
}

function fromDbBool(value: unknown) {
  return value === true || value === 1 || value === '1';
}

function fromDbJson<T>(value: unknown, fallback: T): T {
  if (value !== null && value !== undefined && typeof value === 'object') return value as T;
  if (typeof value !== 'string') return fallback;
  try {
    return JSON.parse(value) as T;
  } catch {
    return fallback;
  }
}

function optionalString(value: unknown) {
  if (value instanceof Date) return value.toISOString();
  return value === null || value === undefined ? undefined : String(value);
}

function numberValue(value: unknown) {
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : 0;
}

function rows<T extends Record<string, unknown>>(db: DatabaseSyncInstance, table: string): T[] {
  return db.prepare(`select * from ${table}`).all() as T[];
}

export function loadSqliteOperationalEvidenceReadModel(file = resolveSqliteFile()): SqliteOperationalEvidenceReadModel | undefined {
  if (!file) return undefined;
  const db = openDatabase(file);
  try {
    applyBusinessSchema(db);
    return {
      operationAudits: rows<Record<string, unknown>>(db, 'operation_audits').map(mapOperationAuditRow),
      providerRequestLogs: rows<Record<string, unknown>>(db, 'provider_request_logs').map(mapProviderRequestLogRow),
      providerCallbackEvents: rows<Record<string, unknown>>(db, 'provider_callback_events').map(mapProviderCallbackEventRow),
      dataMappingVersions: rows<Record<string, unknown>>(db, 'data_mapping_versions').map(mapDataMappingVersionRow)
    };
  } finally {
    db.close();
  }
}

export function loadSqliteCoreOperationsReadModel(file = resolveSqliteFile()): SqliteCoreOperationsReadModel | undefined {
  if (!file) return undefined;
  const db = openDatabase(file);
  try {
    applyBusinessSchema(db);
    return {
      stores: rows<Record<string, unknown>>(db, 'stores').map(mapStoreRow),
      users: rows<Record<string, unknown>>(db, 'users').map(mapUserRow),
      customers: rows<Record<string, unknown>>(db, 'customers').map(mapCustomerRow),
      crmMembers: rows<Record<string, unknown>>(db, 'crm_members').map(mapCrmMemberRow),
      posOrders: rows<Record<string, unknown>>(db, 'pos_orders').map(mapPosOrderRow),
      coupons: rows<Record<string, unknown>>(db, 'coupons').map(mapCouponRow),
      pointRecords: rows<Record<string, unknown>>(db, 'point_records').map(mapPointRecordRow),
      storedValueRecords: rows<Record<string, unknown>>(db, 'stored_value_records').map(mapStoredValueRecordRow),
      followNodes: rows<Record<string, unknown>>(db, 'follow_nodes').map(mapFollowNodeRow),
      scriptTemplates: rows<Record<string, unknown>>(db, 'script_templates').map(mapScriptTemplateRow),
      knowledgeItems: rows<Record<string, unknown>>(db, 'knowledge_items').map(mapKnowledgeItemRow),
      followTasks: rows<Record<string, unknown>>(db, 'follow_tasks').map(mapFollowTaskRow),
      interactions: rows<Record<string, unknown>>(db, 'interactions').map(mapInteractionRow),
      wecomMessages: rows<Record<string, unknown>>(db, 'wecom_messages').map(mapWecomMessageRow),
      ticNoteRecords: rows<Record<string, unknown>>(db, 'ticnote_records').map(mapTicNoteRecordRow),
      conversationAnalysisResults: rows<Record<string, unknown>>(db, 'conversation_analysis_results').map(mapConversationAnalysisResultRow),
      customerTransfers: rows<Record<string, unknown>>(db, 'customer_transfers').map(mapCustomerTransferRow),
      memberships: rows<Record<string, unknown>>(db, 'memberships').map(mapMembershipRow),
      paymentOrders: rows<Record<string, unknown>>(db, 'payment_orders').map(mapPaymentOrderRow),
      smsTemplates: rows<Record<string, unknown>>(db, 'sms_templates').map(mapSmsTemplateRow),
      smsSendRecords: rows<Record<string, unknown>>(db, 'sms_send_records').map(mapSmsSendRecordRow),
      smsConsents: rows<Record<string, unknown>>(db, 'sms_consents').map(mapSmsConsentRow)
    };
  } finally {
    db.close();
  }
}

export function mapStoreRow(row: Record<string, unknown>): Store {
  return {
    id: String(row.id),
    name: String(row.name),
    city: String(row.city || ''),
    address: String(row.address || ''),
    managerId: optionalString(row.manager_id),
    status: row.status as Store['status']
  };
}

export function mapUserRow(row: Record<string, unknown>): User {
  const user = {
    id: String(row.id),
    name: String(row.name),
    role: row.role as User['role'],
    roleName: String(row.role_name),
    storeId: optionalString(row.store_id),
    phone: String(row.phone),
    status: row.status as User['status'],
    passwordUpdatedAt: optionalString(row.password_updated_at),
    passwordResetAt: optionalString(row.password_reset_at),
    failedLoginCount: numberValue(row.failed_login_count),
    lastLoginAt: optionalString(row.last_login_at),
    lastLoginFailedAt: optionalString(row.last_login_failed_at),
    lockedUntil: optionalString(row.locked_until),
    mustChangePassword: Boolean(row.must_change_password)
  } as User & { passwordHash?: string };
  user.passwordHash = optionalString(row.password_hash);
  return user;
}

export function mapCustomerRow(row: Record<string, unknown>): Customer {
  return {
    id: String(row.id),
    storeId: String(row.store_id),
    salesId: optionalString(row.sales_id),
    name: String(row.name),
    phone: String(row.phone),
    memberId: optionalString(row.member_id),
    externalUserId: optionalString(row.external_user_id),
    source: String(row.source || ''),
    tags: fromDbJson(row.tags_json, []),
    vipLevel: row.vip_level as Customer['vipLevel'],
    manualVipLevel: optionalString(row.manual_vip_level) as Customer['manualVipLevel'],
    riskLevel: row.risk_level as Customer['riskLevel'],
    isEnterprise: fromDbBool(row.is_enterprise),
    companyName: optionalString(row.company_name),
    totalSpend: numberValue(row.total_spend),
    consumeCount: numberValue(row.consume_count),
    avgOrderAmount: numberValue(row.avg_order_amount),
    storedValueBalance: numberValue(row.stored_value_balance),
    points: numberValue(row.points),
    couponCount: numberValue(row.coupon_count),
    recentConsumeAt: optionalString(row.recent_consume_at),
    wecomAddedAt: optionalString(row.wecom_added_at),
    crmStatus: row.crm_status as Customer['crmStatus'],
    wecomStatus: row.wecom_status as Customer['wecomStatus'],
    profile: fromDbJson(row.profile_json, { familyBirthdays: [], attachmentUrls: [] }),
    preference: fromDbJson(row.preference_json, {
      taste: [],
      allergies: [],
      avoidFood: [],
      favoriteDishes: [],
      companions: [],
      serviceRequests: []
    }),
    createdAt: String(row.created_at)
  };
}

export function mapCrmMemberRow(row: Record<string, unknown>): CrmMember {
  return {
    id: String(row.id),
    customerId: optionalString(row.customer_id),
    name: String(row.name),
    phone: String(row.phone),
    memberNo: String(row.member_no),
    memberLevel: String(row.member_level),
    registeredAt: String(row.registered_at),
    storeId: String(row.store_id),
    source: String(row.source),
    isEnterprise: fromDbBool(row.is_enterprise),
    companyName: optionalString(row.company_name),
    tags: fromDbJson(row.tags_json, []),
    birthday: optionalString(row.birthday),
    benefits: fromDbJson(row.benefits_json, []),
    storedCardInfo: String(row.stored_card_info || ''),
    historyRemark: String(row.history_remark || ''),
    status: row.status as CrmMember['status']
  };
}

export function mapPosOrderRow(row: Record<string, unknown>): PosOrder {
  return {
    id: String(row.id),
    orderNo: String(row.order_no),
    customerId: String(row.customer_id),
    memberId: optionalString(row.member_id),
    phone: String(row.phone),
    storeId: String(row.store_id),
    consumedAt: String(row.consumed_at),
    amount: numberValue(row.amount),
    paidAmount: numberValue(row.paid_amount),
    dishes: fromDbJson(row.dishes_json, []),
    guestUnitPrice: numberValue(row.guest_unit_price),
    paymentMethod: String(row.payment_method || ''),
    tableNo: String(row.table_no || ''),
    cashier: String(row.cashier || '')
  };
}

export function mapCouponRow(row: Record<string, unknown>): Coupon {
  return {
    id: String(row.id),
    customerId: String(row.customer_id),
    name: String(row.name),
    count: numberValue(row.count),
    expireAt: String(row.expire_at),
    status: row.status as Coupon['status']
  };
}

export function mapPointRecordRow(row: Record<string, unknown>): PointRecord {
  return {
    id: String(row.id),
    customerId: String(row.customer_id),
    points: numberValue(row.points),
    type: row.type as PointRecord['type'],
    reason: String(row.reason),
    createdAt: String(row.created_at)
  };
}

export function mapStoredValueRecordRow(row: Record<string, unknown>): StoredValueRecord {
  return {
    id: String(row.id),
    customerId: String(row.customer_id),
    amount: numberValue(row.amount),
    balance: numberValue(row.balance),
    type: row.type as StoredValueRecord['type'],
    createdAt: String(row.created_at)
  };
}

export function mapFollowNodeRow(row: Record<string, unknown>): FollowNode {
  return {
    id: String(row.id),
    name: String(row.name),
    type: row.type as FollowNode['type'],
    triggerCondition: String(row.trigger_condition),
    triggerDays: row.trigger_days === null || row.trigger_days === undefined ? undefined : numberValue(row.trigger_days),
    enabled: fromDbBool(row.enabled),
    remindTime: String(row.remind_time || ''),
    defaultChannel: row.default_channel as FollowNode['defaultChannel'],
    scriptTemplateId: optionalString(row.script_template_id),
    autoGenerateTask: fromDbBool(row.auto_generate_task),
    required: fromDbBool(row.required),
    allowSkip: fromDbBool(row.allow_skip),
    needManagerAudit: fromDbBool(row.need_manager_audit),
    needAiSuggestion: fromDbBool(row.need_ai_suggestion)
  };
}

export function mapScriptTemplateRow(row: Record<string, unknown>): ScriptTemplate {
  return {
    id: String(row.id),
    name: String(row.name),
    nodeId: optionalString(row.node_id),
    vipLevels: fromDbJson(row.vip_levels_json, []),
    channel: row.channel as ScriptTemplate['channel'],
    content: String(row.content),
    variables: fromDbJson(row.variables_json, []),
    scene: optionalString(row.scene) as ScriptTemplate['scene'],
    providerTemplateCode: optionalString(row.provider_template_code),
    signName: optionalString(row.sign_name),
    auditStatus: optionalString(row.audit_status) as ScriptTemplate['auditStatus'],
    allowSalesEdit: fromDbBool(row.allow_sales_edit),
    needManagerAudit: fromDbBool(row.need_manager_audit),
    enabled: fromDbBool(row.enabled),
    usageCount: numberValue(row.usage_count),
    replyRate: numberValue(row.reply_rate),
    updatedAt: String(row.updated_at)
  };
}

export function mapKnowledgeItemRow(row: Record<string, unknown>): KnowledgeItem {
  return {
    id: String(row.id),
    category: row.category as KnowledgeItem['category'],
    title: String(row.title),
    content: String(row.content),
    source: row.source as KnowledgeItem['source'],
    status: row.status as KnowledgeItem['status'],
    applicableNode: optionalString(row.applicable_node),
    applicableVipLevels: fromDbJson(row.applicable_vip_levels_json, []),
    applicableStores: fromDbJson(row.applicable_stores_json, []),
    tags: fromDbJson(row.tags_json, []),
    usageCount: numberValue(row.usage_count),
    updatedAt: String(row.updated_at),
    version: String(row.version || 'v1.0'),
    revision: numberValue(row.revision || 1),
    reviewerId: optionalString(row.reviewer_id),
    reviewedAt: optionalString(row.reviewed_at),
    reviewComment: optionalString(row.review_comment),
    publisherId: optionalString(row.publisher_id),
    publishedAt: optionalString(row.published_at),
    disabledById: optionalString(row.disabled_by_id),
    disabledAt: optionalString(row.disabled_at),
    referenceCount: numberValue(row.reference_count || row.usage_count || 0),
    lastReferencedAt: optionalString(row.last_referenced_at),
    lastReferencedBy: optionalString(row.last_referenced_by),
    lastReferenceSource: optionalString(row.last_reference_source),
    changeReason: optionalString(row.change_reason),
    meta: fromDbJson(row.meta_json, {})
  };
}

export function mapFollowTaskRow(row: Record<string, unknown>): FollowTask {
  return {
    id: String(row.id),
    customerId: String(row.customer_id),
    nodeId: String(row.node_id),
    source: row.source as FollowTask['source'],
    status: row.status as FollowTask['status'],
    dueAt: String(row.due_at),
    createdAt: String(row.created_at),
    completedAt: optionalString(row.completed_at),
    assignedSalesId: String(row.assigned_sales_id),
    storeId: String(row.store_id),
    priority: row.priority as FollowTask['priority'],
    lastInteractionSummary: optionalString(row.last_interaction_summary),
    recommendedScriptId: optionalString(row.recommended_script_id),
    membershipId: optionalString(row.membership_id),
    paymentOrderId: optionalString(row.payment_order_id),
    smsTemplateId: optionalString(row.sms_template_id),
    result: optionalString(row.result) as FollowTask['result'],
    remark: optionalString(row.remark)
  };
}

export function mapInteractionRow(row: Record<string, unknown>): InteractionRecord {
  return {
    id: String(row.id),
    customerId: String(row.customer_id),
    taskId: optionalString(row.task_id),
    salesId: String(row.sales_id),
    channel: row.channel as InteractionRecord['channel'],
    type: row.type as InteractionRecord['type'],
    summary: String(row.summary),
    content: String(row.content),
    result: optionalString(row.result) as InteractionRecord['result'],
    relatedId: optionalString(row.related_id),
    createdAt: String(row.created_at)
  };
}

export function mapWecomMessageRow(row: Record<string, unknown>): WecomMessage {
  return {
    id: String(row.id),
    customerId: String(row.customer_id),
    salesId: String(row.sales_id),
    content: String(row.content),
    templateId: optionalString(row.template_id),
    status: row.status as WecomMessage['status'],
    replyContent: optionalString(row.reply_content),
    failedReason: optionalString(row.failed_reason),
    sentAt: String(row.sent_at),
    readAt: optionalString(row.read_at),
    repliedAt: optionalString(row.replied_at)
  };
}

export function mapTicNoteRecordRow(row: Record<string, unknown>): TicNoteRecord {
  return {
    id: String(row.id),
    recordId: String(row.record_id),
    customerId: optionalString(row.customer_id),
    callTime: String(row.call_time),
    caller: String(row.caller),
    callee: String(row.callee),
    duration: numberValue(row.duration),
    transcript: String(row.transcript),
    summary: String(row.summary),
    sentiment: row.sentiment as TicNoteRecord['sentiment'],
    keywords: fromDbJson(row.keywords_json, []),
    nextAction: String(row.next_action),
    followUpTime: optionalString(row.follow_up_time),
    relatedTaskId: optionalString(row.related_task_id),
    audioUrl: optionalString(row.audio_url),
    syncStatus: row.sync_status as TicNoteRecord['syncStatus']
  };
}

export function mapConversationAnalysisResultRow(row: Record<string, unknown>): ConversationAnalysisResult {
  return {
    id: String(row.id),
    sourceType: row.source_type as ConversationAnalysisResult['sourceType'],
    sourceId: String(row.source_id),
    customerId: optionalString(row.customer_id),
    salesId: optionalString(row.sales_id),
    storeId: optionalString(row.store_id),
    provider: row.provider as ConversationAnalysisResult['provider'],
    analysisStatus: row.analysis_status as ConversationAnalysisResult['analysisStatus'],
    providerTaskId: optionalString(row.provider_task_id),
    customerIntent: String(row.customer_intent || ''),
    emotion: row.emotion as ConversationAnalysisResult['emotion'],
    riskSignals: fromDbJson(row.risk_signals_json, []),
    objections: fromDbJson(row.objections_json, []),
    preferences: fromDbJson(row.preferences_json, []),
    nextActions: fromDbJson(row.next_actions_json, []),
    qualityScore: numberValue(row.quality_score),
    qualityDimensions: fromDbJson(row.quality_dimensions_json, []),
    suggestedTags: fromDbJson(row.suggested_tags_json, []),
    suggestedTask: fromDbJson(row.suggested_task_json, undefined),
    suggestedKnowledge: fromDbJson(row.suggested_knowledge_json, undefined),
    confidence: numberValue(row.confidence),
    modelVersion: String(row.model_version || ''),
    rawResultMasked: optionalString(row.raw_result_masked),
    failureReason: optionalString(row.failure_reason),
    appliedTaskId: optionalString(row.applied_task_id),
    appliedKnowledgeId: optionalString(row.applied_knowledge_id),
    appliedReviewId: optionalString(row.applied_review_id),
    createdAt: String(row.created_at),
    updatedAt: String(row.updated_at)
  };
}

export function mapCustomerTransferRow(row: Record<string, unknown>): CustomerTransferRecord {
  return {
    id: String(row.id),
    customerId: String(row.customer_id),
    fromSalesId: String(row.from_sales_id),
    toSalesId: String(row.to_sales_id),
    reason: String(row.reason),
    transferredAt: String(row.transferred_at),
    approvedBy: String(row.approved_by)
  };
}

export function mapMembershipRow(row: Record<string, unknown>): Membership {
  return {
    id: String(row.id),
    customerId: String(row.customer_id),
    membershipType: row.membership_type as Membership['membershipType'],
    membershipName: String(row.membership_name),
    vipLevel: row.vip_level as Membership['vipLevel'],
    startAt: String(row.start_at),
    expireAt: String(row.expire_at),
    status: row.status as Membership['status'],
    benefits: fromDbJson(row.benefits_json, []),
    autoRemind: fromDbBool(row.auto_remind),
    lastRenewAt: optionalString(row.last_renew_at),
    assignedSalesId: optionalString(row.assigned_sales_id),
    storeId: String(row.store_id),
    createdAt: String(row.created_at),
    updatedAt: String(row.updated_at)
  };
}

export function mapPaymentOrderRow(row: Record<string, unknown>): PaymentOrder {
  return {
    id: String(row.id),
    customerId: String(row.customer_id),
    membershipId: optionalString(row.membership_id),
    orderType: row.order_type as PaymentOrder['orderType'],
    productName: String(row.product_name),
    amount: numberValue(row.amount),
    discountAmount: numberValue(row.discount_amount),
    actualAmount: numberValue(row.actual_amount),
    paymentChannel: row.payment_channel as PaymentOrder['paymentChannel'],
    paymentStatus: row.payment_status as PaymentOrder['paymentStatus'],
    paymentUrl: optionalString(row.payment_url),
    qrCodeUrl: optionalString(row.qr_code_url),
    transactionNo: optionalString(row.transaction_no),
    createdAt: String(row.created_at),
    paidAt: optionalString(row.paid_at),
    expiredAt: String(row.expired_at),
    refundStatus: optionalString(row.refund_status) as PaymentOrder['refundStatus'],
    operatorId: String(row.operator_id),
    storeId: String(row.store_id),
    remark: optionalString(row.remark)
  };
}

export function mapSmsTemplateRow(row: Record<string, unknown>): SmsTemplate {
  return {
    id: String(row.id),
    templateName: String(row.template_name),
    providerTemplateCode: String(row.provider_template_code || ''),
    scene: row.scene as SmsTemplate['scene'],
    content: String(row.content),
    variables: fromDbJson(row.variables_json, []),
    signName: String(row.sign_name),
    auditStatus: row.audit_status as SmsTemplate['auditStatus'],
    enabled: fromDbBool(row.enabled),
    createdAt: String(row.created_at),
    updatedAt: String(row.updated_at)
  };
}

export function mapSmsSendRecordRow(row: Record<string, unknown>): SmsSendRecord {
  return {
    id: String(row.id),
    customerId: String(row.customer_id),
    taskId: optionalString(row.task_id),
    templateId: optionalString(row.template_id),
    phoneMasked: String(row.phone_masked),
    content: String(row.content),
    variables: fromDbJson(row.variables_json, {}),
    senderId: String(row.sender_id),
    storeId: String(row.store_id),
    status: row.status as SmsSendRecord['status'],
    providerMessageId: optionalString(row.provider_message_id),
    failureReason: optionalString(row.failure_reason),
    sentAt: optionalString(row.sent_at),
    deliveredAt: optionalString(row.delivered_at),
    createdAt: String(row.created_at)
  };
}

export function mapSmsConsentRow(row: Record<string, unknown>): SmsConsent {
  return {
    customerId: String(row.customer_id),
    phone: String(row.phone),
    smsAllowed: fromDbBool(row.sms_allowed),
    unsubscribed: fromDbBool(row.unsubscribed),
    blacklisted: fromDbBool(row.blacklisted),
    lastConsentAt: optionalString(row.last_consent_at),
    unsubscribeAt: optionalString(row.unsubscribe_at),
    reason: optionalString(row.reason)
  };
}

export function mapOperationAuditRow(row: Record<string, unknown>): OperationAudit {
  return {
    id: String(row.id),
    module: row.module as OperationAudit['module'],
    action: String(row.action),
    operatorId: String(row.operator_id),
    operatorName: String(row.operator_name),
    operatorRole: row.operator_role as Role,
    operatorRoleName: String(row.operator_role_name),
    storeId: optionalString(row.store_id),
    targetType: row.target_type as OperationAudit['targetType'],
    targetId: optionalString(row.target_id),
    targetName: optionalString(row.target_name),
    before: optionalString(row.before_value),
    after: optionalString(row.after_value),
    summary: String(row.summary),
    result: row.result as OperationAudit['result'],
    ip: optionalString(row.ip),
    userAgent: optionalString(row.user_agent),
    createdAt: String(row.created_at)
  };
}

export function mapProviderRequestLogRow(row: Record<string, unknown>): ProviderRequestLog {
  return {
    id: String(row.id),
    provider: row.provider as ProviderRequestLog['provider'],
    direction: row.direction as ProviderRequestLog['direction'],
    operation: String(row.operation),
    endpoint: String(row.endpoint),
    method: row.method as ProviderRequestLog['method'],
    status: row.status as ProviderRequestLog['status'],
    httpStatus: row.http_status === null ? undefined : numberValue(row.http_status),
    requestId: optionalString(row.request_id),
    traceId: optionalString(row.trace_id),
    durationMs: numberValue(row.duration_ms),
    requestSummary: String(row.request_summary),
    responseSummary: optionalString(row.response_summary),
    errorMessage: optionalString(row.error_message),
    createdAt: String(row.created_at)
  };
}

export function mapProviderCallbackEventRow(row: Record<string, unknown>): ProviderCallbackEvent {
  return {
    id: String(row.id),
    provider: row.provider as ProviderCallbackEvent['provider'],
    eventType: row.event_type as ProviderCallbackEvent['eventType'],
    eventId: optionalString(row.event_id),
    relatedId: optionalString(row.related_id),
    status: row.status as ProviderCallbackEvent['status'],
    signatureStatus: row.signature_status as ProviderCallbackEvent['signatureStatus'],
    rawPayloadMasked: String(row.raw_payload_masked),
    processedAt: String(row.processed_at),
    errorMessage: optionalString(row.error_message)
  };
}

export function mapDataMappingVersionRow(row: Record<string, unknown>): DataMappingVersion {
  return {
    id: String(row.id),
    provider: row.provider as DataMappingVersion['provider'],
    version: numberValue(row.version),
    mappingRules: fromDbJson(row.mapping_rules_json, []),
    changeSummary: String(row.change_summary),
    createdBy: String(row.created_by),
    createdAt: String(row.created_at),
    active: fromDbBool(row.active)
  };
}

function mergeAuthoritativeRows<T extends { id: string }, R extends Record<string, unknown>>(
  snapshotRows: T[] | undefined,
  tableRows: R[],
  mapRow: (row: R, existing?: T) => T
) {
  const byId = new Map((snapshotRows || []).map((item) => [item.id, item]));
  return tableRows.map((row) => mapRow(row, byId.get(String(row.id))));
}

function mergeAuthoritativeRowsByKey<T, R extends Record<string, unknown>>(
  snapshotRows: T[] | undefined,
  tableRows: R[],
  snapshotKey: (item: T) => string,
  rowKey: (row: R) => string,
  mapRow: (row: R, existing?: T) => T
) {
  const byKey = new Map((snapshotRows || []).map((item) => [snapshotKey(item), item]));
  return tableRows.map((row) => mapRow(row, byKey.get(rowKey(row))));
}

function sameBusinessRow(left: unknown, right: unknown) {
  return JSON.stringify(left ?? null) === JSON.stringify(right ?? null);
}

function mergeExternalRows<T extends { id: string }, R extends Record<string, unknown>>(
  currentRows: T[] | undefined,
  tableRows: R[],
  mapRow: (row: R) => T,
  previousRows?: T[]
) {
  const current = currentRows || [];
  const previousById = new Map((previousRows || []).map((item) => [item.id, item]));
  const tableItems = tableRows.map((row) => mapRow(row));
  const tableById = new Map(tableItems.map((item) => [item.id, item]));
  const currentIds = new Set(current.map((item) => item.id));
  const merged = current.map((item) => {
    const previous = previousById.get(item.id);
    const tableItem = tableById.get(item.id);
    if (previous && tableItem && sameBusinessRow(item, previous) && !sameBusinessRow(tableItem, item)) return tableItem;
    return item;
  });
  const missingRows = tableItems.filter((item) => !currentIds.has(item.id));
  return missingRows.length ? [...merged, ...missingRows] : merged;
}

function mergeExternalRowsByKey<T, R extends Record<string, unknown>>(
  currentRows: T[] | undefined,
  tableRows: R[],
  snapshotKey: (item: T) => string,
  rowKey: (row: R) => string,
  mapRow: (row: R) => T,
  previousRows?: T[]
) {
  const current = currentRows || [];
  const previousByKey = new Map((previousRows || []).map((item) => [snapshotKey(item), item]));
  const tableItems = tableRows.map((row) => ({ key: rowKey(row), item: mapRow(row) }));
  const tableByKey = new Map(tableItems.map(({ key, item }) => [key, item]));
  const currentKeys = new Set(current.map(snapshotKey));
  const merged = current.map((item) => {
    const key = snapshotKey(item);
    const previous = previousByKey.get(key);
    const tableItem = tableByKey.get(key);
    if (previous && tableItem && sameBusinessRow(item, previous) && !sameBusinessRow(tableItem, item)) return tableItem;
    return item;
  });
  const missingRows = tableItems.filter(({ key }) => !currentKeys.has(key)).map(({ item }) => item);
  return missingRows.length ? [...merged, ...missingRows] : merged;
}

function preserveExternalBusinessRows<T>(db: DatabaseSyncInstance, data: T, previousData?: T): T {
  const state = data as PersistedState;
  const previousState = (previousData || {}) as PersistedState;

  state.stores = mergeExternalRows(state.stores, rows(db, 'stores'), mapStoreRow, previousState.stores);
  state.users = mergeExternalRows(state.users, rows(db, 'users'), mapUserRow, previousState.users);
  state.customers = mergeExternalRows(state.customers, rows(db, 'customers'), mapCustomerRow, previousState.customers);
  state.crmMembers = mergeExternalRows(state.crmMembers, rows(db, 'crm_members'), mapCrmMemberRow, previousState.crmMembers);
  state.posOrders = mergeExternalRows(state.posOrders, rows(db, 'pos_orders'), mapPosOrderRow, previousState.posOrders);
  state.coupons = mergeExternalRows(state.coupons, rows(db, 'coupons'), mapCouponRow, previousState.coupons);
  state.pointRecords = mergeExternalRows(state.pointRecords, rows(db, 'point_records'), mapPointRecordRow, previousState.pointRecords);
  state.storedValueRecords = mergeExternalRows(state.storedValueRecords, rows(db, 'stored_value_records'), mapStoredValueRecordRow, previousState.storedValueRecords);
  state.scriptTemplates = mergeExternalRows(state.scriptTemplates, rows(db, 'script_templates'), mapScriptTemplateRow, previousState.scriptTemplates);
  state.knowledgeItems = mergeExternalRows(state.knowledgeItems, rows(db, 'knowledge_items'), mapKnowledgeItemRow, previousState.knowledgeItems);
  state.followNodes = mergeExternalRows(state.followNodes, rows(db, 'follow_nodes'), mapFollowNodeRow, previousState.followNodes);
  state.followTasks = mergeExternalRows(state.followTasks, rows(db, 'follow_tasks'), mapFollowTaskRow, previousState.followTasks);
  state.interactions = mergeExternalRows(state.interactions, rows(db, 'interactions'), mapInteractionRow, previousState.interactions);
  state.wecomMessages = mergeExternalRows(state.wecomMessages, rows(db, 'wecom_messages'), mapWecomMessageRow, previousState.wecomMessages);
  state.ticNoteRecords = mergeExternalRows(state.ticNoteRecords, rows(db, 'ticnote_records'), mapTicNoteRecordRow, previousState.ticNoteRecords);
  state.conversationAnalysisResults = mergeExternalRows(state.conversationAnalysisResults, rows(db, 'conversation_analysis_results'), mapConversationAnalysisResultRow, previousState.conversationAnalysisResults);
  state.customerTransfers = mergeExternalRows(state.customerTransfers, rows(db, 'customer_transfers'), mapCustomerTransferRow, previousState.customerTransfers);
  state.memberships = mergeExternalRows(state.memberships, rows(db, 'memberships'), mapMembershipRow, previousState.memberships);
  state.paymentOrders = mergeExternalRows(state.paymentOrders, rows(db, 'payment_orders'), mapPaymentOrderRow, previousState.paymentOrders);
  state.smsTemplates = mergeExternalRows(state.smsTemplates, rows(db, 'sms_templates'), mapSmsTemplateRow, previousState.smsTemplates);
  state.smsSendRecords = mergeExternalRows(state.smsSendRecords, rows(db, 'sms_send_records'), mapSmsSendRecordRow, previousState.smsSendRecords);
  state.smsConsents = mergeExternalRowsByKey(state.smsConsents, rows(db, 'sms_consents'), (item) => item.customerId, (row) => String(row.customer_id), mapSmsConsentRow, previousState.smsConsents);
  state.providerRequestLogs = mergeExternalRows(state.providerRequestLogs, rows(db, 'provider_request_logs'), mapProviderRequestLogRow, previousState.providerRequestLogs);
  state.providerCallbackEvents = mergeExternalRows(state.providerCallbackEvents, rows(db, 'provider_callback_events'), mapProviderCallbackEventRow, previousState.providerCallbackEvents);
  state.dataMappingVersions = mergeExternalRows(state.dataMappingVersions, rows(db, 'data_mapping_versions'), mapDataMappingVersionRow, previousState.dataMappingVersions);
  state.operationAudits = mergeExternalRows(state.operationAudits, rows(db, 'operation_audits'), mapOperationAuditRow, previousState.operationAudits);

  return data;
}

function hydrateCoreStateFromBusinessTables<T>(db: DatabaseSyncInstance, data: T): T {
  const state = data as PersistedState;
  const customerRows = rows<Record<string, unknown>>(db, 'customers');
  if (!customerRows.length) return data;

  state.stores = mergeAuthoritativeRows(state.stores, rows(db, 'stores'), (row, existing) => ({
    ...(existing || {}),
    id: String(row.id),
    name: String(row.name),
    city: String(row.city || ''),
    address: String(row.address || ''),
    managerId: optionalString(row.manager_id),
    status: row.status
  }));

  state.users = mergeAuthoritativeRows(state.users, rows(db, 'users'), (row, existing) => ({
    ...(existing || {}),
    id: String(row.id),
    name: String(row.name),
    role: row.role,
    roleName: String(row.role_name),
    storeId: optionalString(row.store_id),
    phone: String(row.phone),
    status: row.status
  }));

  state.customers = mergeAuthoritativeRows(state.customers, customerRows, (row, existing) => ({
    ...(existing || {}),
    id: String(row.id),
    storeId: String(row.store_id),
    salesId: optionalString(row.sales_id),
    name: String(row.name),
    phone: String(row.phone),
    memberId: optionalString(row.member_id),
    externalUserId: optionalString(row.external_user_id),
    source: String(row.source || ''),
    vipLevel: row.vip_level,
    manualVipLevel: optionalString(row.manual_vip_level),
    riskLevel: row.risk_level,
    isEnterprise: fromDbBool(row.is_enterprise),
    companyName: optionalString(row.company_name),
    totalSpend: numberValue(row.total_spend),
    consumeCount: numberValue(row.consume_count),
    avgOrderAmount: numberValue(row.avg_order_amount),
    storedValueBalance: numberValue(row.stored_value_balance),
    points: numberValue(row.points),
    couponCount: numberValue(row.coupon_count),
    recentConsumeAt: optionalString(row.recent_consume_at),
    wecomAddedAt: optionalString(row.wecom_added_at),
    crmStatus: row.crm_status,
    wecomStatus: row.wecom_status,
    profile: fromDbJson(row.profile_json, existing?.profile || {}),
    preference: fromDbJson(row.preference_json, existing?.preference || {}),
    tags: fromDbJson(row.tags_json, existing?.tags || []),
    createdAt: String(row.created_at)
  }));

  state.wecomContacts = mergeAuthoritativeRows(state.wecomContacts, rows(db, 'wecom_contacts'), (row, existing) => ({
    ...(existing || {}),
    id: String(row.id),
    customerId: String(row.customer_id),
    externalUserId: String(row.external_user_id),
    addedAt: String(row.added_at),
    addedBy: String(row.added_by),
    status: row.status
  }));

  state.crmMembers = mergeAuthoritativeRows(state.crmMembers, rows(db, 'crm_members'), (row, existing) => ({
    ...(existing || {}),
    id: String(row.id),
    customerId: optionalString(row.customer_id),
    name: String(row.name),
    phone: String(row.phone),
    memberNo: String(row.member_no),
    memberLevel: String(row.member_level),
    registeredAt: String(row.registered_at),
    storeId: String(row.store_id),
    source: String(row.source),
    isEnterprise: fromDbBool(row.is_enterprise),
    companyName: optionalString(row.company_name),
    tags: fromDbJson(row.tags_json, existing?.tags || []),
    birthday: optionalString(row.birthday),
    benefits: fromDbJson(row.benefits_json, existing?.benefits || []),
    storedCardInfo: String(row.stored_card_info || ''),
    historyRemark: String(row.history_remark || ''),
    status: row.status
  }));

  state.posOrders = mergeAuthoritativeRows(state.posOrders, rows(db, 'pos_orders'), (row, existing) => ({
    ...(existing || {}),
    id: String(row.id),
    orderNo: String(row.order_no),
    customerId: String(row.customer_id),
    memberId: optionalString(row.member_id),
    phone: String(row.phone),
    storeId: String(row.store_id),
    consumedAt: String(row.consumed_at),
    amount: numberValue(row.amount),
    paidAmount: numberValue(row.paid_amount),
    dishes: fromDbJson(row.dishes_json, existing?.dishes || []),
    guestUnitPrice: numberValue(row.guest_unit_price),
    paymentMethod: String(row.payment_method || ''),
    tableNo: String(row.table_no || ''),
    cashier: String(row.cashier || '')
  }));

  state.coupons = mergeAuthoritativeRows(state.coupons, rows(db, 'coupons'), (row, existing) => ({
    ...(existing || {}),
    id: String(row.id),
    customerId: String(row.customer_id),
    name: String(row.name),
    count: numberValue(row.count),
    expireAt: String(row.expire_at),
    status: row.status
  }));

  state.pointRecords = mergeAuthoritativeRows(state.pointRecords, rows(db, 'point_records'), (row, existing) => ({
    ...(existing || {}),
    id: String(row.id),
    customerId: String(row.customer_id),
    points: numberValue(row.points),
    type: row.type,
    reason: String(row.reason),
    createdAt: String(row.created_at)
  }));

  state.storedValueRecords = mergeAuthoritativeRows(state.storedValueRecords, rows(db, 'stored_value_records'), (row, existing) => ({
    ...(existing || {}),
    id: String(row.id),
    customerId: String(row.customer_id),
    amount: numberValue(row.amount),
    balance: numberValue(row.balance),
    type: row.type,
    createdAt: String(row.created_at)
  }));

  state.scriptTemplates = mergeAuthoritativeRows(state.scriptTemplates, rows(db, 'script_templates'), (row, existing) => ({
    ...(existing || {}),
    id: String(row.id),
    name: String(row.name),
    nodeId: optionalString(row.node_id),
    vipLevels: fromDbJson(row.vip_levels_json, existing?.vipLevels || []),
    channel: row.channel,
    content: String(row.content),
    variables: fromDbJson(row.variables_json, existing?.variables || []),
    scene: optionalString(row.scene),
    providerTemplateCode: optionalString(row.provider_template_code),
    signName: optionalString(row.sign_name),
    auditStatus: optionalString(row.audit_status),
    allowSalesEdit: fromDbBool(row.allow_sales_edit),
    needManagerAudit: fromDbBool(row.need_manager_audit),
    enabled: fromDbBool(row.enabled),
    usageCount: numberValue(row.usage_count),
    replyRate: numberValue(row.reply_rate),
    updatedAt: String(row.updated_at)
  }));

  state.knowledgeItems = mergeAuthoritativeRows(state.knowledgeItems, rows(db, 'knowledge_items'), (row, existing) => ({
    ...(existing || {}),
    id: String(row.id),
    category: row.category,
    title: String(row.title),
    content: String(row.content),
    source: row.source,
    status: row.status,
    applicableNode: optionalString(row.applicable_node),
    applicableVipLevels: fromDbJson(row.applicable_vip_levels_json, existing?.applicableVipLevels || []),
    applicableStores: fromDbJson(row.applicable_stores_json, existing?.applicableStores || []),
    tags: fromDbJson(row.tags_json, existing?.tags || []),
    usageCount: numberValue(row.usage_count),
    updatedAt: String(row.updated_at),
    version: String(row.version || existing?.version || 'v1.0'),
    revision: numberValue(row.revision || existing?.revision || 1),
    reviewerId: optionalString(row.reviewer_id),
    reviewedAt: optionalString(row.reviewed_at),
    reviewComment: optionalString(row.review_comment),
    publisherId: optionalString(row.publisher_id),
    publishedAt: optionalString(row.published_at),
    disabledById: optionalString(row.disabled_by_id),
    disabledAt: optionalString(row.disabled_at),
    referenceCount: numberValue(row.reference_count || existing?.referenceCount || row.usage_count || 0),
    lastReferencedAt: optionalString(row.last_referenced_at),
    lastReferencedBy: optionalString(row.last_referenced_by),
    lastReferenceSource: optionalString(row.last_reference_source),
    changeReason: optionalString(row.change_reason),
    meta: fromDbJson(row.meta_json, existing?.meta || {})
  }));

  state.followNodes = mergeAuthoritativeRows(state.followNodes, rows(db, 'follow_nodes'), (row, existing) => ({
    ...(existing || {}),
    id: String(row.id),
    name: String(row.name),
    type: row.type,
    triggerCondition: String(row.trigger_condition),
    triggerDays: row.trigger_days === null ? undefined : numberValue(row.trigger_days),
    enabled: fromDbBool(row.enabled),
    remindTime: String(row.remind_time || ''),
    defaultChannel: row.default_channel || existing?.defaultChannel,
    scriptTemplateId: optionalString(row.script_template_id),
    autoGenerateTask: fromDbBool(row.auto_generate_task),
    required: fromDbBool(row.required),
    allowSkip: fromDbBool(row.allow_skip),
    needManagerAudit: fromDbBool(row.need_manager_audit),
    needAiSuggestion: fromDbBool(row.need_ai_suggestion)
  }));

  state.followTasks = mergeAuthoritativeRows(state.followTasks, rows(db, 'follow_tasks'), (row, existing) => ({
    ...(existing || {}),
    id: String(row.id),
    customerId: String(row.customer_id),
    nodeId: String(row.node_id),
    source: row.source,
    status: row.status,
    dueAt: String(row.due_at),
    createdAt: String(row.created_at),
    completedAt: optionalString(row.completed_at),
    assignedSalesId: String(row.assigned_sales_id),
    storeId: String(row.store_id),
    priority: row.priority,
    lastInteractionSummary: optionalString(row.last_interaction_summary),
    recommendedScriptId: optionalString(row.recommended_script_id),
    membershipId: optionalString(row.membership_id),
    paymentOrderId: optionalString(row.payment_order_id),
    smsTemplateId: optionalString(row.sms_template_id),
    result: optionalString(row.result),
    remark: optionalString(row.remark),
    idempotencyKey: optionalString(row.idempotency_key)
  }));

  state.taskGenerationRuns = mergeAuthoritativeRows(state.taskGenerationRuns, rows(db, 'task_generation_runs'), (row, existing) => ({
    ...(existing || {}),
    id: String(row.id),
    generationType: row.generation_type,
    triggerSource: row.trigger_source,
    status: row.status,
    operatorId: String(row.operator_id),
    operatorRole: row.operator_role,
    storeId: optionalString(row.store_id),
    scope: row.scope,
    candidateCount: numberValue(row.candidate_count),
    generatedCount: numberValue(row.generated_count),
    skippedDuplicateCount: numberValue(row.skipped_duplicate_count),
    skippedOutOfScopeCount: numberValue(row.skipped_out_of_scope_count),
    missingNodeCount: numberValue(row.missing_node_count),
    idempotencyKeys: fromDbJson(row.idempotency_keys_json, existing?.idempotencyKeys || []),
    startedAt: String(row.started_at),
    finishedAt: String(row.finished_at),
    errorMessage: optionalString(row.error_message)
  }));

  state.schedulerLocks = mergeAuthoritativeRowsByKey(
    state.schedulerLocks,
    rows(db, 'scheduler_locks'),
    (item) => item.key,
    (row) => String(row.key),
    (row, existing) => ({
      ...(existing || {}),
      key: row.key,
      ownerId: String(row.owner_id),
      ownerType: row.owner_type,
      status: row.status,
      lockedAt: String(row.locked_at),
      expiresAt: String(row.expires_at),
      releasedAt: optionalString(row.released_at),
      lastError: optionalString(row.last_error)
    })
  );

  state.taskGenerationRetryJobs = mergeAuthoritativeRows(state.taskGenerationRetryJobs, rows(db, 'task_generation_retry_jobs'), (row, existing) => ({
    ...(existing || {}),
    id: String(row.id),
    jobType: row.job_type,
    status: row.status,
    triggerSource: row.trigger_source,
    attempts: numberValue(row.attempts),
    maxAttempts: numberValue(row.max_attempts),
    nextRunAt: String(row.next_run_at),
    lastRunAt: optionalString(row.last_run_at),
    lastError: optionalString(row.last_error),
    sourceOwnerId: optionalString(row.source_owner_id),
    createdAt: String(row.created_at),
    updatedAt: String(row.updated_at)
  }));

  state.interactions = mergeAuthoritativeRows(state.interactions, rows(db, 'interactions'), (row, existing) => ({
    ...(existing || {}),
    id: String(row.id),
    customerId: String(row.customer_id),
    taskId: optionalString(row.task_id),
    salesId: String(row.sales_id),
    channel: row.channel,
    type: row.type,
    summary: String(row.summary),
    content: String(row.content),
    result: optionalString(row.result),
    relatedId: optionalString(row.related_id),
    createdAt: String(row.created_at)
  }));

  state.wecomMessages = mergeAuthoritativeRows(state.wecomMessages, rows(db, 'wecom_messages'), (row, existing) => ({
    ...(existing || {}),
    id: String(row.id),
    customerId: String(row.customer_id),
    salesId: String(row.sales_id),
    content: String(row.content),
    templateId: optionalString(row.template_id),
    status: row.status,
    replyContent: optionalString(row.reply_content),
    failedReason: optionalString(row.failed_reason),
    sentAt: String(row.sent_at),
    readAt: optionalString(row.read_at),
    repliedAt: optionalString(row.replied_at)
  }));

  state.ticNoteRecords = mergeAuthoritativeRows(state.ticNoteRecords, rows(db, 'ticnote_records'), (row, existing) => ({
    ...(existing || {}),
    id: String(row.id),
    recordId: String(row.record_id),
    customerId: optionalString(row.customer_id),
    callTime: String(row.call_time),
    caller: String(row.caller),
    callee: String(row.callee),
    duration: numberValue(row.duration),
    transcript: String(row.transcript),
    summary: String(row.summary),
    sentiment: row.sentiment,
    keywords: fromDbJson(row.keywords_json, existing?.keywords || []),
    nextAction: String(row.next_action),
    followUpTime: optionalString(row.follow_up_time),
    relatedTaskId: optionalString(row.related_task_id),
    audioUrl: optionalString(row.audio_url),
    syncStatus: row.sync_status
  }));

  state.conversationAnalysisResults = mergeAuthoritativeRows(state.conversationAnalysisResults, rows(db, 'conversation_analysis_results'), (row, existing) => ({
    ...(existing || {}),
    id: String(row.id),
    sourceType: row.source_type,
    sourceId: String(row.source_id),
    customerId: optionalString(row.customer_id),
    salesId: optionalString(row.sales_id),
    storeId: optionalString(row.store_id),
    provider: row.provider,
    analysisStatus: row.analysis_status,
    providerTaskId: optionalString(row.provider_task_id),
    customerIntent: String(row.customer_intent || ''),
    emotion: row.emotion,
    riskSignals: fromDbJson(row.risk_signals_json, existing?.riskSignals || []),
    objections: fromDbJson(row.objections_json, existing?.objections || []),
    preferences: fromDbJson(row.preferences_json, existing?.preferences || []),
    nextActions: fromDbJson(row.next_actions_json, existing?.nextActions || []),
    qualityScore: numberValue(row.quality_score),
    qualityDimensions: fromDbJson(row.quality_dimensions_json, existing?.qualityDimensions || []),
    suggestedTags: fromDbJson(row.suggested_tags_json, existing?.suggestedTags || []),
    suggestedTask: fromDbJson(row.suggested_task_json, existing?.suggestedTask),
    suggestedKnowledge: fromDbJson(row.suggested_knowledge_json, existing?.suggestedKnowledge),
    confidence: numberValue(row.confidence),
    modelVersion: String(row.model_version || ''),
    rawResultMasked: optionalString(row.raw_result_masked),
    failureReason: optionalString(row.failure_reason),
    appliedTaskId: optionalString(row.applied_task_id),
    appliedKnowledgeId: optionalString(row.applied_knowledge_id),
    appliedReviewId: optionalString(row.applied_review_id),
    createdAt: String(row.created_at),
    updatedAt: String(row.updated_at)
  }));

  state.customerTransfers = mergeAuthoritativeRows(state.customerTransfers, rows(db, 'customer_transfers'), (row, existing) => ({
    ...(existing || {}),
    id: String(row.id),
    customerId: String(row.customer_id),
    fromSalesId: String(row.from_sales_id),
    toSalesId: String(row.to_sales_id),
    reason: String(row.reason),
    transferredAt: String(row.transferred_at),
    approvedBy: String(row.approved_by)
  }));

  state.memberships = mergeAuthoritativeRows(state.memberships, rows(db, 'memberships'), (row, existing) => ({
    ...(existing || {}),
    id: String(row.id),
    customerId: String(row.customer_id),
    membershipType: row.membership_type,
    membershipName: String(row.membership_name),
    vipLevel: row.vip_level,
    startAt: String(row.start_at),
    expireAt: String(row.expire_at),
    status: row.status,
    benefits: fromDbJson(row.benefits_json, existing?.benefits || []),
    autoRemind: fromDbBool(row.auto_remind),
    lastRenewAt: optionalString(row.last_renew_at),
    assignedSalesId: optionalString(row.assigned_sales_id),
    storeId: String(row.store_id),
    createdAt: String(row.created_at),
    updatedAt: String(row.updated_at)
  }));

  state.paymentOrders = mergeAuthoritativeRows(state.paymentOrders, rows(db, 'payment_orders'), (row, existing) => ({
    ...(existing || {}),
    id: String(row.id),
    customerId: String(row.customer_id),
    membershipId: optionalString(row.membership_id),
    orderType: row.order_type,
    productName: String(row.product_name),
    amount: numberValue(row.amount),
    discountAmount: numberValue(row.discount_amount),
    actualAmount: numberValue(row.actual_amount),
    paymentChannel: row.payment_channel,
    paymentStatus: row.payment_status,
    paymentUrl: optionalString(row.payment_url),
    qrCodeUrl: optionalString(row.qr_code_url),
    transactionNo: optionalString(row.transaction_no),
    createdAt: String(row.created_at),
    paidAt: optionalString(row.paid_at),
    expiredAt: String(row.expired_at),
    refundStatus: optionalString(row.refund_status),
    operatorId: String(row.operator_id),
    storeId: String(row.store_id),
    remark: optionalString(row.remark)
  }));

  state.smsSendRecords = mergeAuthoritativeRows(state.smsSendRecords, rows(db, 'sms_send_records'), (row, existing) => ({
    ...(existing || {}),
    id: String(row.id),
    customerId: String(row.customer_id),
    taskId: optionalString(row.task_id),
    templateId: optionalString(row.template_id),
    phoneMasked: String(row.phone_masked),
    content: String(row.content),
    variables: fromDbJson(row.variables_json, existing?.variables || {}),
    senderId: String(row.sender_id),
    storeId: String(row.store_id),
    status: row.status,
    providerMessageId: optionalString(row.provider_message_id),
    failureReason: optionalString(row.failure_reason),
    sentAt: optionalString(row.sent_at),
    deliveredAt: optionalString(row.delivered_at),
    createdAt: String(row.created_at)
  }));

  const smsConfigRows = rows<Record<string, unknown>>(db, 'sms_config');
  if (smsConfigRows.length) {
    const row = smsConfigRows[0];
    state.smsConfig = {
      ...(state.smsConfig || {}),
      id: String(row.id),
      provider: String(row.provider),
      signName: String(row.sign_name),
      accessKeyMasked: String(row.access_key_masked),
      callbackUrl: String(row.callback_url || ''),
      dailyLimit: numberValue(row.daily_limit),
      singleCustomerDailyLimit: numberValue(row.single_customer_daily_limit),
      enabled: fromDbBool(row.enabled),
      status: row.status,
      lastTestAt: optionalString(row.last_test_at),
      lastSyncAt: optionalString(row.last_sync_at)
    };
  }

  state.smsTemplates = mergeAuthoritativeRows(state.smsTemplates, rows(db, 'sms_templates'), (row, existing) => ({
    ...(existing || {}),
    id: String(row.id),
    templateName: String(row.template_name),
    providerTemplateCode: String(row.provider_template_code || ''),
    scene: row.scene,
    content: String(row.content),
    variables: fromDbJson(row.variables_json, existing?.variables || []),
    signName: String(row.sign_name),
    auditStatus: row.audit_status,
    enabled: fromDbBool(row.enabled),
    createdAt: String(row.created_at),
    updatedAt: String(row.updated_at)
  }));

  state.smsConsents = mergeAuthoritativeRowsByKey(state.smsConsents, rows(db, 'sms_consents'), (item) => item.customerId, (row) => String(row.customer_id), (row, existing) => ({
    ...(existing || {}),
    customerId: String(row.customer_id),
    phone: String(row.phone),
    smsAllowed: fromDbBool(row.sms_allowed),
    unsubscribed: fromDbBool(row.unsubscribed),
    blacklisted: fromDbBool(row.blacklisted),
    lastConsentAt: optionalString(row.last_consent_at),
    unsubscribeAt: optionalString(row.unsubscribe_at),
    reason: optionalString(row.reason)
  }));

  state.syncConfigs = mergeAuthoritativeRows(state.syncConfigs, rows(db, 'sync_configs'), (row, existing) => ({
    ...(existing || {}),
    id: String(row.id),
    provider: row.provider,
    configured: fromDbBool(row.configured),
    endpoint: String(row.endpoint || ''),
    syncFrequency: String(row.sync_frequency || ''),
    lastSyncAt: optionalString(row.last_sync_at),
    maskedCredential: optionalString(row.masked_credential),
    enabled: fromDbBool(row.enabled),
    fieldMappings: fromDbJson(row.field_mappings_json, existing?.fieldMappings || [])
  }));

  state.syncLogs = mergeAuthoritativeRows(state.syncLogs, rows(db, 'sync_logs'), (row, existing) => ({
    ...(existing || {}),
    id: String(row.id),
    provider: row.provider,
    startedAt: String(row.started_at),
    finishedAt: String(row.finished_at),
    status: row.status,
    successCount: numberValue(row.success_count),
    failedCount: numberValue(row.failed_count),
    errorMessage: optionalString(row.error_message)
  }));

  state.providerRequestLogs = mergeAuthoritativeRows(state.providerRequestLogs, rows(db, 'provider_request_logs'), (row, existing) => ({
    ...(existing || {}),
    id: String(row.id),
    provider: row.provider,
    direction: row.direction,
    operation: String(row.operation),
    endpoint: String(row.endpoint),
    method: row.method,
    status: row.status,
    httpStatus: row.http_status === null ? undefined : numberValue(row.http_status),
    requestId: optionalString(row.request_id),
    traceId: optionalString(row.trace_id),
    durationMs: numberValue(row.duration_ms),
    requestSummary: String(row.request_summary),
    responseSummary: optionalString(row.response_summary),
    errorMessage: optionalString(row.error_message),
    createdAt: String(row.created_at)
  }));

  state.providerCallbackEvents = mergeAuthoritativeRows(state.providerCallbackEvents, rows(db, 'provider_callback_events'), (row, existing) => ({
    ...(existing || {}),
    id: String(row.id),
    provider: row.provider,
    eventType: row.event_type,
    eventId: optionalString(row.event_id),
    relatedId: optionalString(row.related_id),
    status: row.status,
    signatureStatus: row.signature_status,
    rawPayloadMasked: String(row.raw_payload_masked),
    processedAt: String(row.processed_at),
    errorMessage: optionalString(row.error_message)
  }));

  state.dataMappingVersions = mergeAuthoritativeRows(state.dataMappingVersions, rows(db, 'data_mapping_versions'), (row, existing) => ({
    ...(existing || {}),
    id: String(row.id),
    provider: row.provider,
    version: numberValue(row.version),
    mappingRules: fromDbJson(row.mapping_rules_json, existing?.mappingRules || []),
    changeSummary: String(row.change_summary),
    createdBy: String(row.created_by),
    createdAt: String(row.created_at),
    active: fromDbBool(row.active)
  }));

  state.customerTags = mergeAuthoritativeRows(state.customerTags, rows(db, 'customer_tags'), (row, existing) => ({
    ...(existing || {}),
    id: String(row.id),
    customerId: String(row.customer_id),
    category: row.category,
    name: String(row.name),
    value: String(row.value),
    source: row.source,
    confidence: numberValue(row.confidence),
    editable: fromDbBool(row.editable),
    usedByAi: fromDbBool(row.used_by_ai),
    updatedAt: String(row.updated_at),
    description: optionalString(row.description)
  }));

  state.trainingScenarios = mergeAuthoritativeRows(state.trainingScenarios, rows(db, 'training_scenarios'), (row, existing) => ({
    ...(existing || {}),
    id: String(row.id),
    name: String(row.name),
    category: row.category,
    difficulty: row.difficulty,
    target: String(row.target),
    opening: String(row.opening),
    recommendedScript: String(row.recommended_script),
    scoreDimensions: fromDbJson(row.score_dimensions_json, existing?.scoreDimensions || []),
    enabled: fromDbBool(row.enabled)
  }));

  state.salesCapabilityProfiles = mergeAuthoritativeRowsByKey(
    state.salesCapabilityProfiles,
    rows(db, 'sales_capability_profiles'),
    (item) => item.salesId,
    (row) => String(row.sales_id),
    (row, existing) => ({
      ...(existing || {}),
      salesId: String(row.sales_id),
      salesName: String(row.sales_name),
      storeId: optionalString(row.store_id),
      totalScore: numberValue(row.total_score),
      reviewCount: numberValue(row.review_count),
      dimensions: fromDbJson(row.dimensions_json, existing?.dimensions || []),
      strengths: fromDbJson(row.strengths_json, existing?.strengths || []),
      weaknesses: fromDbJson(row.weaknesses_json, existing?.weaknesses || []),
      aiTrainingPlan: fromDbJson(row.ai_training_plan_json, existing?.aiTrainingPlan || [])
    })
  );

  state.salesActionReviews = mergeAuthoritativeRows(state.salesActionReviews, rows(db, 'sales_action_reviews'), (row, existing) => ({
    ...(existing || {}),
    id: String(row.id),
    taskId: optionalString(row.task_id),
    customerId: String(row.customer_id),
    salesId: String(row.sales_id),
    storeId: String(row.store_id),
    actionType: row.action_type,
    channel: row.channel,
    nodeName: String(row.node_name),
    actionSummary: String(row.action_summary),
    how: String(row.how),
    why: String(row.why),
    aiAdvice: String(row.ai_advice),
    score: numberValue(row.score),
    dimensions: fromDbJson(row.dimensions_json, existing?.dimensions || []),
    problems: fromDbJson(row.problems_json, existing?.problems || []),
    suggestions: fromDbJson(row.suggestions_json, existing?.suggestions || []),
    citedKnowledgeIds: fromDbJson(row.cited_knowledge_ids_json, existing?.citedKnowledgeIds || []),
    createdAt: String(row.created_at),
    trainingScenarioId: optionalString(row.training_scenario_id),
    reviewStatus: row.review_status || existing?.reviewStatus || '待复核',
    rubricVersion: String(row.rubric_version || existing?.rubricVersion || 'sales-review-rubric-v1.0'),
    modelVersion: String(row.model_version || existing?.modelVersion || 'rule-ai-coach-review-v1.2'),
    evidenceTimeRange: String(row.evidence_time_range || existing?.evidenceTimeRange || ''),
    confidence: numberValue(row.confidence || existing?.confidence || 70),
    reviewerId: optionalString(row.reviewer_id),
    reviewedAt: optionalString(row.reviewed_at),
    reviewComment: optionalString(row.review_comment),
    appealStatus: row.appeal_status || existing?.appealStatus || '未申诉',
    appealReason: optionalString(row.appeal_reason),
    appealedAt: optionalString(row.appealed_at),
    appealHandledAt: optionalString(row.appeal_handled_at)
  }));

  state.operationAudits = mergeAuthoritativeRows(state.operationAudits, rows(db, 'operation_audits'), (row, existing) => ({
    ...(existing || {}),
    id: String(row.id),
    module: row.module,
    action: String(row.action),
    operatorId: String(row.operator_id),
    operatorName: String(row.operator_name),
    operatorRole: row.operator_role,
    operatorRoleName: String(row.operator_role_name),
    storeId: optionalString(row.store_id),
    targetType: row.target_type,
    targetId: optionalString(row.target_id),
    targetName: optionalString(row.target_name),
    before: optionalString(row.before_value),
    after: optionalString(row.after_value),
    summary: String(row.summary),
    result: row.result,
    ip: optionalString(row.ip),
    userAgent: optionalString(row.user_agent),
    createdAt: String(row.created_at)
  }));

  const systemSettingRows = rows<Record<string, unknown>>(db, 'system_settings');
  if (systemSettingRows.length) {
    const row = systemSettingRows[0];
    state.systemSettings = {
      ...(state.systemSettings || {}),
      mode: row.mode,
      dataRetentionDays: numberValue(row.data_retention_days),
      auditRetentionDays: numberValue(row.audit_retention_days),
      demoWritesEnabled: fromDbBool(row.demo_writes_enabled),
      productionWritePolicy: row.production_write_policy
    };
  }

  state.fieldPermissions = mergeAuthoritativeRowsByKey(
    state.fieldPermissions,
    rows(db, 'field_permissions'),
    (item) => item.role,
    (row) => String(row.role),
    (row, existing) => ({
      ...(existing || {}),
      role: row.role,
      roleName: String(row.role_name),
      dataScope: String(row.data_scope),
      customerPhone: row.customer_phone,
      consumptionAmount: row.consumption_amount,
      storedValueAndPoints: row.stored_value_and_points,
      paymentLink: row.payment_link,
      messageAction: row.message_action,
      exportData: row.export_data,
      configAction: row.config_action,
      note: String(row.note || '')
    })
  );

  state.permissionPolicies = mergeAuthoritativeRowsByKey(
    state.permissionPolicies,
    rows(db, 'permission_policies'),
    (item) => item.role,
    (row) => String(row.role),
    (row, existing) => ({
      ...(existing || {}),
      role: row.role,
      routes: fromDbJson(row.routes_json, existing?.routes || []),
      permissions: fromDbJson(row.permissions_json, existing?.permissions || []),
      dataScope: row.data_scope
    })
  );

  return data;
}

function syncBusinessTables<T>(db: DatabaseSyncInstance, data: T, now: string) {
  const state = data as PersistedState;
  const tenantId = 'tenant-laoyou';

  [
    'conversation_analysis_results',
    'sales_action_reviews',
    'sales_capability_profiles',
    'training_scenarios',
    'customer_transfers',
    'ticnote_records',
    'wecom_messages',
    'wecom_contacts',
    'customer_tags',
    'data_mapping_versions',
    'provider_callback_events',
    'provider_request_logs',
    'sync_logs',
    'sync_configs',
    'sms_consents',
    'sms_templates',
    'sms_config',
    'sms_send_records',
    'payment_orders',
    'memberships',
    'interactions',
    'task_generation_retry_jobs',
    'scheduler_locks',
    'task_generation_runs',
    'follow_tasks',
    'follow_nodes',
    'script_templates',
    'knowledge_items',
    'stored_value_records',
    'point_records',
    'coupons',
    'pos_orders',
    'crm_members',
    'customers',
    'users',
    'stores',
    'operation_audits',
    'permission_policies',
    'field_permissions',
    'system_settings',
    'tenants'
  ].forEach((table) => db.exec(`delete from ${table};`));

  db.prepare('insert into tenants(id, name, status, created_at, updated_at) values(?, ?, ?, ?, ?)')
    .run(tenantId, '老友批萨集团', 'active', now, now);

  if (state.systemSettings) {
    db.prepare(`
      insert into system_settings(
        id, tenant_id, mode, data_retention_days, audit_retention_days,
        demo_writes_enabled, production_write_policy, updated_at
      ) values(?, ?, ?, ?, ?, ?, ?, ?)
    `).run(
      'default',
      tenantId,
      state.systemSettings.mode,
      state.systemSettings.dataRetentionDays,
      state.systemSettings.auditRetentionDays,
      bool(state.systemSettings.demoWritesEnabled),
      state.systemSettings.productionWritePolicy,
      now
    );
  }

  const insertFieldPermission = db.prepare(`
    insert into field_permissions(
      role, tenant_id, role_name, data_scope, customer_phone, consumption_amount,
      stored_value_and_points, payment_link, message_action, export_data,
      config_action, note, updated_at
    ) values(?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `);
  (state.fieldPermissions || []).forEach((row) => {
    insertFieldPermission.run(
      row.role,
      tenantId,
      row.roleName,
      row.dataScope,
      row.customerPhone,
      row.consumptionAmount,
      row.storedValueAndPoints,
      row.paymentLink,
      row.messageAction,
      row.exportData,
      row.configAction,
      row.note,
      now
    );
  });

  const insertPermissionPolicy = db.prepare(`
    insert into permission_policies(
      role, tenant_id, routes_json, permissions_json, data_scope, updated_at
    ) values(?, ?, ?, ?, ?, ?)
  `);
  (state.permissionPolicies || []).forEach((policy) => {
    insertPermissionPolicy.run(
      policy.role,
      tenantId,
      json(policy.routes || []),
      json(policy.permissions || []),
      policy.dataScope,
      now
    );
  });

  const insertStore = db.prepare(`
    insert into stores(id, tenant_id, name, city, address, manager_id, status)
    values(?, ?, ?, ?, ?, ?, ?)
  `);
  (state.stores || []).forEach((store) => {
    insertStore.run(store.id, tenantId, store.name, nullable(store.city), nullable(store.address), nullable(store.managerId), store.status);
  });

  const insertUser = db.prepare(`
    insert into users(
      id, tenant_id, store_id, name, role, role_name, phone, password_hash, status,
      password_updated_at, password_reset_at, failed_login_count, last_login_at,
      last_login_failed_at, locked_until, must_change_password, created_at, updated_at
    )
    values(?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `);
  (state.users || []).forEach((user) => {
    insertUser.run(
      user.id,
      tenantId,
      nullable(user.storeId),
      user.name,
      user.role,
      user.roleName,
      user.phone,
      nullable((user as User & { passwordHash?: string }).passwordHash),
      user.status,
      nullable(user.passwordUpdatedAt),
      nullable(user.passwordResetAt),
      user.failedLoginCount || 0,
      nullable(user.lastLoginAt),
      nullable(user.lastLoginFailedAt),
      nullable(user.lockedUntil),
      bool(user.mustChangePassword),
      now,
      now
    );
  });

  const insertCustomer = db.prepare(`
    insert into customers(
      id, tenant_id, store_id, sales_id, name, phone, member_id, external_user_id, source,
      vip_level, manual_vip_level, risk_level, is_enterprise, company_name, total_spend,
      consume_count, avg_order_amount, stored_value_balance, points, coupon_count,
      recent_consume_at, wecom_added_at, crm_status, wecom_status, profile_json,
      preference_json, tags_json, created_at, updated_at
    ) values(?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `);
  (state.customers || []).forEach((customer) => {
    insertCustomer.run(
      customer.id,
      tenantId,
      customer.storeId,
      nullable(customer.salesId),
      customer.name,
      customer.phone,
      nullable(customer.memberId),
      nullable(customer.externalUserId),
      customer.source,
      customer.vipLevel,
      nullable(customer.manualVipLevel),
      customer.riskLevel,
      bool(customer.isEnterprise),
      nullable(customer.companyName),
      customer.totalSpend,
      customer.consumeCount,
      customer.avgOrderAmount,
      customer.storedValueBalance,
      customer.points,
      customer.couponCount,
      nullable(customer.recentConsumeAt),
      nullable(customer.wecomAddedAt),
      customer.crmStatus,
      customer.wecomStatus,
      json(customer.profile),
      json(customer.preference),
      json(customer.tags),
      customer.createdAt || now,
      now
    );
  });

  const insertWecomContact = db.prepare(`
    insert into wecom_contacts(id, tenant_id, customer_id, external_user_id, added_at, added_by, status)
    values(?, ?, ?, ?, ?, ?, ?)
  `);
  (state.wecomContacts || []).forEach((contact) => {
    insertWecomContact.run(
      contact.id,
      tenantId,
      contact.customerId,
      contact.externalUserId,
      contact.addedAt,
      contact.addedBy,
      contact.status
    );
  });

  const insertCrmMember = db.prepare(`
    insert into crm_members(
      id, tenant_id, customer_id, name, phone, member_no, member_level,
      registered_at, store_id, source, is_enterprise, company_name, tags_json,
      birthday, benefits_json, stored_card_info, history_remark, status
    ) values(?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `);
  (state.crmMembers || []).forEach((member) => {
    insertCrmMember.run(
      member.id,
      tenantId,
      nullable(member.customerId),
      member.name,
      member.phone,
      member.memberNo,
      member.memberLevel,
      member.registeredAt,
      member.storeId,
      member.source,
      bool(member.isEnterprise),
      nullable(member.companyName),
      json(member.tags),
      nullable(member.birthday),
      json(member.benefits),
      member.storedCardInfo,
      member.historyRemark,
      member.status
    );
  });

  const insertPosOrder = db.prepare(`
    insert into pos_orders(
      id, tenant_id, order_no, customer_id, member_id, phone, store_id,
      consumed_at, amount, paid_amount, dishes_json, guest_unit_price,
      payment_method, table_no, cashier
    ) values(?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `);
  (state.posOrders || []).forEach((order) => {
    insertPosOrder.run(
      order.id,
      tenantId,
      order.orderNo,
      order.customerId,
      nullable(order.memberId),
      order.phone,
      order.storeId,
      order.consumedAt,
      order.amount,
      order.paidAmount,
      json(order.dishes),
      order.guestUnitPrice,
      order.paymentMethod,
      order.tableNo,
      order.cashier
    );
  });

  const insertCoupon = db.prepare(`
    insert into coupons(id, tenant_id, customer_id, name, count, expire_at, status)
    values(?, ?, ?, ?, ?, ?, ?)
  `);
  (state.coupons || []).forEach((coupon) => {
    insertCoupon.run(
      coupon.id,
      tenantId,
      coupon.customerId,
      coupon.name,
      coupon.count,
      coupon.expireAt,
      coupon.status
    );
  });

  const insertPointRecord = db.prepare(`
    insert into point_records(id, tenant_id, customer_id, points, type, reason, created_at)
    values(?, ?, ?, ?, ?, ?, ?)
  `);
  (state.pointRecords || []).forEach((record) => {
    insertPointRecord.run(
      record.id,
      tenantId,
      record.customerId,
      record.points,
      record.type,
      record.reason,
      record.createdAt
    );
  });

  const insertStoredValueRecord = db.prepare(`
    insert into stored_value_records(id, tenant_id, customer_id, amount, balance, type, created_at)
    values(?, ?, ?, ?, ?, ?, ?)
  `);
  (state.storedValueRecords || []).forEach((record) => {
    insertStoredValueRecord.run(
      record.id,
      tenantId,
      record.customerId,
      record.amount,
      record.balance,
      record.type,
      record.createdAt
    );
  });

  const insertScriptTemplate = db.prepare(`
    insert into script_templates(
      id, tenant_id, name, node_id, vip_levels_json, channel, content,
      variables_json, scene, provider_template_code, sign_name, audit_status,
      allow_sales_edit, need_manager_audit, enabled, usage_count, reply_rate,
      updated_at
    ) values(?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `);
  (state.scriptTemplates || []).forEach((template) => {
    insertScriptTemplate.run(
      template.id,
      tenantId,
      template.name,
      nullable(template.nodeId),
      json(template.vipLevels),
      template.channel,
      template.content,
      json(template.variables),
      nullable(template.scene),
      nullable(template.providerTemplateCode),
      nullable(template.signName),
      nullable(template.auditStatus),
      bool(template.allowSalesEdit),
      bool(template.needManagerAudit),
      bool(template.enabled),
      template.usageCount,
      template.replyRate,
      template.updatedAt
    );
  });

  const insertKnowledge = db.prepare(`
    insert into knowledge_items(
      id, tenant_id, category, title, content, source, status, applicable_node,
      applicable_vip_levels_json, applicable_stores_json, tags_json, usage_count,
      updated_at, version, revision, reviewer_id, reviewed_at, review_comment,
      publisher_id, published_at, disabled_by_id, disabled_at, reference_count,
      last_referenced_at, last_referenced_by, last_reference_source, change_reason,
      meta_json
    ) values(?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `);
  (state.knowledgeItems || []).forEach((item) => {
    insertKnowledge.run(
      item.id,
      tenantId,
      item.category,
      item.title,
      item.content,
      item.source,
      item.status,
      nullable(item.applicableNode),
      json(item.applicableVipLevels || []),
      json(item.applicableStores || []),
      json(item.tags),
      item.usageCount,
      item.updatedAt,
      item.version || 'v1.0',
      item.revision || 1,
      nullable(item.reviewerId),
      nullable(item.reviewedAt),
      nullable(item.reviewComment),
      nullable(item.publisherId),
      nullable(item.publishedAt),
      nullable(item.disabledById),
      nullable(item.disabledAt),
      item.referenceCount || item.usageCount || 0,
      nullable(item.lastReferencedAt),
      nullable(item.lastReferencedBy),
      nullable(item.lastReferenceSource),
      nullable(item.changeReason),
      json(item.meta || {})
    );
  });

  const insertNode = db.prepare(`
    insert into follow_nodes(
      id, tenant_id, name, type, trigger_condition, trigger_days, enabled, remind_time,
      default_channel, script_template_id, auto_generate_task, required, allow_skip,
      need_manager_audit, need_ai_suggestion, version, updated_at
    ) values(?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `);
  (state.followNodes || []).forEach((node) => {
    insertNode.run(
      node.id,
      tenantId,
      node.name,
      node.type,
      node.triggerCondition,
      nullable(node.triggerDays),
      bool(node.enabled),
      nullable(node.remindTime),
      nullable(node.defaultChannel),
      nullable(node.scriptTemplateId),
      bool(node.autoGenerateTask),
      bool(node.required),
      bool(node.allowSkip),
      bool(node.needManagerAudit),
      node.needAiSuggestion === undefined ? 1 : bool(node.needAiSuggestion),
      1,
      node.updatedAt || now
    );
  });

  const insertTask = db.prepare(`
    insert into follow_tasks(
      id, tenant_id, customer_id, node_id, source, status, due_at, created_at, completed_at,
      assigned_sales_id, store_id, priority, last_interaction_summary, recommended_script_id,
      membership_id, payment_order_id, sms_template_id, result, remark, idempotency_key
    ) values(?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `);
  (state.followTasks || []).forEach((task) => {
    insertTask.run(
      task.id,
      tenantId,
      task.customerId,
      task.nodeId,
      task.source,
      task.status,
      task.dueAt,
      task.createdAt,
      nullable(task.completedAt),
      task.assignedSalesId,
      task.storeId,
      task.priority,
      nullable(task.lastInteractionSummary),
      nullable(task.recommendedScriptId),
      nullable(task.membershipId),
      nullable(task.paymentOrderId),
      nullable(task.smsTemplateId),
      nullable(task.result),
      nullable(task.remark),
      nullable(task.idempotencyKey)
    );
  });

  const insertTaskGenerationRun = db.prepare(`
    insert into task_generation_runs(
      id, tenant_id, generation_type, trigger_source, status, operator_id,
      operator_role, store_id, scope, candidate_count, generated_count,
      skipped_duplicate_count, skipped_out_of_scope_count, missing_node_count,
      idempotency_keys_json, started_at, finished_at, error_message
    ) values(?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `);
  (state.taskGenerationRuns || []).forEach((run) => {
    insertTaskGenerationRun.run(
      run.id,
      tenantId,
      run.generationType,
      run.triggerSource,
      run.status,
      run.operatorId,
      run.operatorRole,
      nullable(run.storeId),
      run.scope,
      run.candidateCount,
      run.generatedCount,
      run.skippedDuplicateCount,
      run.skippedOutOfScopeCount,
      run.missingNodeCount,
      json(run.idempotencyKeys),
      run.startedAt,
      run.finishedAt,
      nullable(run.errorMessage)
    );
  });

  const insertSchedulerLock = db.prepare(`
    insert into scheduler_locks(
      key, tenant_id, owner_id, owner_type, status, locked_at,
      expires_at, released_at, last_error
    ) values(?, ?, ?, ?, ?, ?, ?, ?, ?)
  `);
  (state.schedulerLocks || []).forEach((lock) => {
    insertSchedulerLock.run(
      lock.key,
      tenantId,
      lock.ownerId,
      lock.ownerType,
      lock.status,
      lock.lockedAt,
      lock.expiresAt,
      nullable(lock.releasedAt),
      nullable(lock.lastError)
    );
  });

  const insertTaskGenerationRetryJob = db.prepare(`
    insert into task_generation_retry_jobs(
      id, tenant_id, job_type, status, trigger_source, attempts,
      max_attempts, next_run_at, last_run_at, last_error, source_owner_id,
      created_at, updated_at
    ) values(?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `);
  (state.taskGenerationRetryJobs || []).forEach((job) => {
    insertTaskGenerationRetryJob.run(
      job.id,
      tenantId,
      job.jobType,
      job.status,
      job.triggerSource,
      job.attempts,
      job.maxAttempts,
      job.nextRunAt,
      nullable(job.lastRunAt),
      nullable(job.lastError),
      nullable(job.sourceOwnerId),
      job.createdAt,
      job.updatedAt
    );
  });

  const insertInteraction = db.prepare(`
    insert into interactions(id, tenant_id, customer_id, task_id, sales_id, channel, type, summary, content, result, related_id, created_at)
    values(?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `);
  (state.interactions || []).forEach((interaction) => {
    insertInteraction.run(
      interaction.id,
      tenantId,
      interaction.customerId,
      nullable(interaction.taskId),
      interaction.salesId,
      interaction.channel,
      interaction.type,
      interaction.summary,
      interaction.content,
      nullable(interaction.result),
      nullable(interaction.relatedId),
      interaction.createdAt
    );
  });

  const insertWecomMessage = db.prepare(`
    insert into wecom_messages(
      id, tenant_id, customer_id, sales_id, content, template_id, status,
      reply_content, failed_reason, sent_at, read_at, replied_at
    ) values(?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `);
  (state.wecomMessages || []).forEach((message) => {
    insertWecomMessage.run(
      message.id,
      tenantId,
      message.customerId,
      message.salesId,
      message.content,
      nullable(message.templateId),
      message.status,
      nullable(message.replyContent),
      nullable(message.failedReason),
      message.sentAt,
      nullable(message.readAt),
      nullable(message.repliedAt)
    );
  });

  const insertTicNote = db.prepare(`
    insert into ticnote_records(
      id, tenant_id, record_id, customer_id, call_time, caller, callee, duration,
      transcript, summary, sentiment, keywords_json, next_action, follow_up_time,
      related_task_id, audio_url, sync_status
    ) values(?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `);
  (state.ticNoteRecords || []).forEach((record) => {
    insertTicNote.run(
      record.id,
      tenantId,
      record.recordId,
      nullable(record.customerId),
      record.callTime,
      record.caller,
      record.callee,
      record.duration,
      record.transcript,
      record.summary,
      record.sentiment,
      json(record.keywords),
      record.nextAction,
      nullable(record.followUpTime),
      nullable(record.relatedTaskId),
      nullable(record.audioUrl),
      record.syncStatus
    );
  });

  const insertConversationAnalysisResult = db.prepare(`
    insert into conversation_analysis_results(
      id, tenant_id, source_type, source_id, customer_id, sales_id, store_id,
      provider, analysis_status, provider_task_id, customer_intent, emotion,
      risk_signals_json, objections_json, preferences_json, next_actions_json,
      quality_score, quality_dimensions_json, suggested_tags_json,
      suggested_task_json, suggested_knowledge_json, confidence, model_version,
      raw_result_masked, failure_reason, applied_task_id, applied_knowledge_id,
      applied_review_id, created_at, updated_at
    ) values(?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `);
  (state.conversationAnalysisResults || []).forEach((result) => {
    insertConversationAnalysisResult.run(
      result.id,
      tenantId,
      result.sourceType,
      result.sourceId,
      nullable(result.customerId),
      nullable(result.salesId),
      nullable(result.storeId),
      result.provider,
      result.analysisStatus,
      nullable(result.providerTaskId),
      result.customerIntent,
      result.emotion,
      json(result.riskSignals),
      json(result.objections),
      json(result.preferences),
      json(result.nextActions),
      result.qualityScore,
      json(result.qualityDimensions),
      json(result.suggestedTags),
      json(result.suggestedTask),
      json(result.suggestedKnowledge),
      result.confidence,
      result.modelVersion,
      nullable(result.rawResultMasked),
      nullable(result.failureReason),
      nullable(result.appliedTaskId),
      nullable(result.appliedKnowledgeId),
      nullable(result.appliedReviewId),
      result.createdAt,
      result.updatedAt
    );
  });

  const insertTransfer = db.prepare(`
    insert into customer_transfers(
      id, tenant_id, customer_id, from_sales_id, to_sales_id, reason, transferred_at, approved_by
    ) values(?, ?, ?, ?, ?, ?, ?, ?)
  `);
  (state.customerTransfers || []).forEach((transfer) => {
    insertTransfer.run(
      transfer.id,
      tenantId,
      transfer.customerId,
      transfer.fromSalesId,
      transfer.toSalesId,
      transfer.reason,
      transfer.transferredAt,
      transfer.approvedBy
    );
  });

  const insertMembership = db.prepare(`
    insert into memberships(
      id, tenant_id, customer_id, membership_type, membership_name, vip_level, start_at,
      expire_at, status, benefits_json, auto_remind, last_renew_at, assigned_sales_id,
      store_id, created_at, updated_at
    ) values(?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `);
  (state.memberships || []).forEach((membership) => {
    insertMembership.run(
      membership.id,
      tenantId,
      membership.customerId,
      membership.membershipType,
      membership.membershipName,
      membership.vipLevel,
      membership.startAt,
      membership.expireAt,
      membership.status,
      json(membership.benefits),
      bool(membership.autoRemind),
      nullable(membership.lastRenewAt),
      nullable(membership.assignedSalesId),
      membership.storeId,
      membership.createdAt,
      membership.updatedAt
    );
  });

  const insertPayment = db.prepare(`
    insert into payment_orders(
      id, tenant_id, customer_id, membership_id, order_type, product_name, amount,
      discount_amount, actual_amount, payment_channel, payment_status, payment_url,
      qr_code_url, transaction_no, created_at, paid_at, expired_at, refund_status,
      operator_id, store_id, remark
    ) values(?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `);
  (state.paymentOrders || []).forEach((order) => {
    insertPayment.run(
      order.id,
      tenantId,
      order.customerId,
      nullable(order.membershipId),
      order.orderType,
      order.productName,
      order.amount,
      order.discountAmount,
      order.actualAmount,
      order.paymentChannel,
      order.paymentStatus,
      nullable(order.paymentUrl),
      nullable(order.qrCodeUrl),
      nullable(order.transactionNo),
      order.createdAt,
      nullable(order.paidAt),
      order.expiredAt,
      nullable(order.refundStatus),
      order.operatorId,
      order.storeId,
      nullable(order.remark)
    );
  });

  const insertSms = db.prepare(`
    insert into sms_send_records(
      id, tenant_id, customer_id, task_id, template_id, phone_masked, content,
      variables_json, sender_id, store_id, status, provider_message_id,
      failure_reason, sent_at, delivered_at, created_at
    ) values(?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `);
  (state.smsSendRecords || []).forEach((record) => {
    insertSms.run(
      record.id,
      tenantId,
      record.customerId,
      nullable(record.taskId),
      nullable(record.templateId),
      record.phoneMasked,
      record.content,
      json(record.variables),
      record.senderId,
      record.storeId,
      record.status,
      nullable(record.providerMessageId),
      nullable(record.failureReason),
      nullable(record.sentAt),
      nullable(record.deliveredAt),
      record.createdAt
    );
  });

  if (state.smsConfig) {
    db.prepare(`
      insert into sms_config(
        id, tenant_id, provider, sign_name, access_key_masked, callback_url,
        daily_limit, single_customer_daily_limit, enabled, status,
        last_test_at, last_sync_at, updated_at
      ) values(?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `).run(
      state.smsConfig.id,
      tenantId,
      state.smsConfig.provider,
      state.smsConfig.signName,
      state.smsConfig.accessKeyMasked,
      nullable(state.smsConfig.callbackUrl),
      state.smsConfig.dailyLimit,
      state.smsConfig.singleCustomerDailyLimit,
      bool(state.smsConfig.enabled),
      state.smsConfig.status,
      nullable(state.smsConfig.lastTestAt),
      nullable(state.smsConfig.lastSyncAt),
      now
    );
  }

  const insertSmsTemplate = db.prepare(`
    insert into sms_templates(
      id, tenant_id, template_name, provider_template_code, scene, content,
      variables_json, sign_name, audit_status, enabled, created_at, updated_at
    ) values(?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `);
  (state.smsTemplates || []).forEach((template) => {
    insertSmsTemplate.run(
      template.id,
      tenantId,
      template.templateName,
      nullable(template.providerTemplateCode),
      template.scene,
      template.content,
      json(template.variables),
      template.signName,
      template.auditStatus,
      bool(template.enabled),
      template.createdAt,
      template.updatedAt
    );
  });

  const insertSmsConsent = db.prepare(`
    insert into sms_consents(
      customer_id, tenant_id, phone, sms_allowed, unsubscribed, blacklisted,
      last_consent_at, unsubscribe_at, reason, updated_at
    ) values(?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `);
  (state.smsConsents || []).forEach((consent) => {
    insertSmsConsent.run(
      consent.customerId,
      tenantId,
      consent.phone,
      bool(consent.smsAllowed),
      bool(consent.unsubscribed),
      bool(consent.blacklisted),
      nullable(consent.lastConsentAt),
      nullable(consent.unsubscribeAt),
      nullable(consent.reason),
      now
    );
  });

  const insertSyncConfig = db.prepare(`
    insert into sync_configs(
      id, tenant_id, provider, configured, endpoint, sync_frequency,
      last_sync_at, masked_credential, enabled, field_mappings_json, updated_at
    ) values(?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `);
  (state.syncConfigs || []).forEach((config) => {
    insertSyncConfig.run(
      config.id,
      tenantId,
      config.provider,
      bool(config.configured),
      config.endpoint,
      config.syncFrequency,
      nullable(config.lastSyncAt),
      nullable(config.maskedCredential),
      bool(config.enabled),
      json(config.fieldMappings),
      now
    );
  });

  const insertSyncLog = db.prepare(`
    insert into sync_logs(
      id, tenant_id, provider, started_at, finished_at, status,
      success_count, failed_count, error_message
    ) values(?, ?, ?, ?, ?, ?, ?, ?, ?)
  `);
  (state.syncLogs || []).forEach((log) => {
    insertSyncLog.run(
      log.id,
      tenantId,
      log.provider,
      log.startedAt,
      log.finishedAt,
      log.status,
      log.successCount,
      log.failedCount,
      nullable(log.errorMessage)
    );
  });

  const insertProviderRequestLog = db.prepare(`
    insert into provider_request_logs(
      id, tenant_id, provider, direction, operation, endpoint, method, status,
      http_status, request_id, trace_id, duration_ms, request_summary,
      response_summary, error_message, created_at
    ) values(?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `);
  (state.providerRequestLogs || []).forEach((log) => {
    insertProviderRequestLog.run(
      log.id,
      tenantId,
      log.provider,
      log.direction,
      log.operation,
      log.endpoint,
      log.method,
      log.status,
      nullable(log.httpStatus),
      nullable(log.requestId),
      nullable(log.traceId),
      log.durationMs,
      log.requestSummary,
      nullable(log.responseSummary),
      nullable(log.errorMessage),
      log.createdAt
    );
  });

  const insertProviderCallbackEvent = db.prepare(`
    insert into provider_callback_events(
      id, tenant_id, provider, event_type, event_id, related_id, status,
      signature_status, raw_payload_masked, processed_at, error_message
    ) values(?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `);
  (state.providerCallbackEvents || []).forEach((event) => {
    insertProviderCallbackEvent.run(
      event.id,
      tenantId,
      event.provider,
      event.eventType,
      nullable(event.eventId),
      nullable(event.relatedId),
      event.status,
      event.signatureStatus,
      event.rawPayloadMasked,
      event.processedAt,
      nullable(event.errorMessage)
    );
  });

  const insertDataMappingVersion = db.prepare(`
    insert into data_mapping_versions(
      id, tenant_id, provider, version, mapping_rules_json, change_summary,
      created_by, created_at, active
    ) values(?, ?, ?, ?, ?, ?, ?, ?, ?)
  `);
  (state.dataMappingVersions || []).forEach((version) => {
    insertDataMappingVersion.run(
      version.id,
      tenantId,
      version.provider,
      version.version,
      json(version.mappingRules),
      version.changeSummary,
      version.createdBy,
      version.createdAt,
      bool(version.active)
    );
  });

  const insertCustomerTag = db.prepare(`
    insert into customer_tags(
      id, tenant_id, customer_id, category, name, value, source, confidence,
      editable, used_by_ai, updated_at, description
    ) values(?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `);
  (state.customerTags || []).forEach((tag) => {
    insertCustomerTag.run(
      tag.id,
      tenantId,
      tag.customerId,
      tag.category,
      tag.name,
      tag.value,
      tag.source,
      tag.confidence,
      bool(tag.editable),
      bool(tag.usedByAi),
      tag.updatedAt,
      nullable(tag.description)
    );
  });

  const insertTrainingScenario = db.prepare(`
    insert into training_scenarios(
      id, tenant_id, name, category, difficulty, target, opening,
      recommended_script, score_dimensions_json, enabled, updated_at
    ) values(?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `);
  (state.trainingScenarios || []).forEach((scenario) => {
    insertTrainingScenario.run(
      scenario.id,
      tenantId,
      scenario.name,
      scenario.category,
      scenario.difficulty,
      scenario.target,
      scenario.opening,
      scenario.recommendedScript,
      json(scenario.scoreDimensions),
      bool(scenario.enabled),
      now
    );
  });

  const insertSalesCapabilityProfile = db.prepare(`
    insert into sales_capability_profiles(
      sales_id, tenant_id, sales_name, store_id, total_score, review_count,
      dimensions_json, strengths_json, weaknesses_json, ai_training_plan_json, updated_at
    ) values(?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `);
  (state.salesCapabilityProfiles || []).forEach((profile) => {
    insertSalesCapabilityProfile.run(
      profile.salesId,
      tenantId,
      profile.salesName,
      nullable(profile.storeId),
      profile.totalScore,
      profile.reviewCount,
      json(profile.dimensions),
      json(profile.strengths),
      json(profile.weaknesses),
      json(profile.aiTrainingPlan),
      now
    );
  });

  const insertSalesReview = db.prepare(`
    insert into sales_action_reviews(
      id, tenant_id, task_id, customer_id, sales_id, store_id, action_type,
      channel, node_name, action_summary, how, why, ai_advice, score,
      dimensions_json, problems_json, suggestions_json, cited_knowledge_ids_json,
      created_at, training_scenario_id, review_status, rubric_version, model_version,
      evidence_time_range, confidence, reviewer_id, reviewed_at, review_comment,
      appeal_status, appeal_reason, appealed_at, appeal_handled_at
    ) values(?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `);
  (state.salesActionReviews || []).forEach((review) => {
    insertSalesReview.run(
      review.id,
      tenantId,
      nullable(review.taskId),
      review.customerId,
      review.salesId,
      review.storeId,
      review.actionType,
      review.channel,
      review.nodeName,
      review.actionSummary,
      review.how,
      review.why,
      review.aiAdvice,
      review.score,
      json(review.dimensions),
      json(review.problems),
      json(review.suggestions),
      json(review.citedKnowledgeIds),
      review.createdAt,
      nullable(review.trainingScenarioId),
      review.reviewStatus || '待复核',
      review.rubricVersion || 'sales-review-rubric-v1.0',
      review.modelVersion || 'rule-ai-coach-review-v1.2',
      review.evidenceTimeRange || '',
      review.confidence || 70,
      nullable(review.reviewerId),
      nullable(review.reviewedAt),
      nullable(review.reviewComment),
      review.appealStatus || '未申诉',
      nullable(review.appealReason),
      nullable(review.appealedAt),
      nullable(review.appealHandledAt)
    );
  });

  const insertAudit = db.prepare(`
    insert into operation_audits(
      id, tenant_id, module, action, operator_id, operator_name, operator_role,
      operator_role_name, store_id, target_type, target_id, target_name,
      before_value, after_value, summary, result, ip, user_agent, created_at
    ) values(?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `);
  (state.operationAudits || []).forEach((audit) => {
    insertAudit.run(
      audit.id,
      tenantId,
      audit.module,
      audit.action,
      audit.operatorId,
      audit.operatorName,
      audit.operatorRole,
      audit.operatorRoleName,
      nullable(audit.storeId),
      audit.targetType,
      nullable(audit.targetId),
      nullable(audit.targetName),
      nullable(audit.before),
      nullable(audit.after),
      audit.summary,
      audit.result,
      nullable(audit.ip),
      nullable(audit.userAgent),
      audit.createdAt
    );
  });
}
