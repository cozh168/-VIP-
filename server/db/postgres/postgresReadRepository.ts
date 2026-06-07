import {
  mapCouponRow,
  mapConversationAnalysisResultRow,
  mapCrmMemberRow,
  mapCustomerRow,
  mapCustomerTransferRow,
  mapDataMappingVersionRow,
  mapFollowNodeRow,
  mapFollowTaskRow,
  mapInteractionRow,
  mapKnowledgeItemRow,
  mapMembershipRow,
  mapOperationAuditRow,
  mapPaymentOrderRow,
  mapPointRecordRow,
  mapPosOrderRow,
  mapProviderCallbackEventRow,
  mapProviderRequestLogRow,
  mapScriptTemplateRow,
  mapSmsConsentRow,
  mapSmsSendRecordRow,
  mapSmsTemplateRow,
  mapStoreRow,
  mapStoredValueRecordRow,
  mapTicNoteRecordRow,
  mapUserRow,
  mapWecomMessageRow,
  type SqliteCoreOperationsReadModel,
  type SqliteOperationalEvidenceReadModel
} from '../sqliteRepository';
import { createPostgresClient, type PostgresQueryable } from './postgresExecutor';

const tenantId = 'tenant-laoyou';

const castsByTable: Record<string, string[]> = {
  customers: ['recent_consume_at', 'wecom_added_at', 'profile_json', 'preference_json', 'tags_json', 'created_at', 'updated_at'],
  crm_members: ['registered_at', 'tags_json', 'benefits_json'],
  pos_orders: ['consumed_at', 'dishes_json'],
  coupons: ['expire_at'],
  point_records: ['created_at'],
  stored_value_records: ['created_at'],
  follow_nodes: ['updated_at'],
  script_templates: ['vip_levels_json', 'variables_json', 'updated_at'],
  knowledge_items: ['applicable_vip_levels_json', 'applicable_stores_json', 'tags_json', 'meta_json', 'updated_at'],
  follow_tasks: ['due_at', 'created_at', 'completed_at'],
  interactions: ['created_at'],
  wecom_messages: ['sent_at', 'read_at', 'replied_at'],
  ticnote_records: ['call_time', 'keywords_json', 'follow_up_time'],
  conversation_analysis_results: [
    'risk_signals_json',
    'objections_json',
    'preferences_json',
    'next_actions_json',
    'quality_dimensions_json',
    'suggested_tags_json',
    'suggested_task_json',
    'suggested_knowledge_json',
    'created_at',
    'updated_at'
  ],
  customer_transfers: ['transferred_at'],
  memberships: ['start_at', 'expire_at', 'benefits_json', 'last_renew_at', 'created_at', 'updated_at'],
  payment_orders: ['created_at', 'paid_at', 'expired_at'],
  sms_templates: ['variables_json', 'created_at', 'updated_at'],
  sms_send_records: ['variables_json', 'sent_at', 'delivered_at', 'created_at'],
  sms_consents: ['last_consent_at', 'unsubscribe_at', 'updated_at'],
  operation_audits: ['created_at'],
  provider_request_logs: ['created_at'],
  provider_callback_events: ['processed_at'],
  data_mapping_versions: ['mapping_rules_json', 'created_at']
};

function selectList(table: string) {
  const casts = castsByTable[table] || [];
  if (!casts.length) return '*';
  return ['*', ...casts.map((column) => `${column}::text as ${column}`)].join(', ');
}

async function tableRows<T extends Record<string, unknown>>(
  client: PostgresQueryable,
  table: string,
  orderBy?: string
): Promise<T[]> {
  const result = await client.query(
    `select ${selectList(table)} from ${table} where tenant_id = $1${orderBy ? ` order by ${orderBy}` : ''}`,
    [tenantId]
  );
  return result.rows as T[];
}

async function withPostgresClient<T>(options: { client?: PostgresQueryable } | undefined, run: (client: PostgresQueryable) => Promise<T>) {
  if (options?.client) return run(options.client);
  const client = await createPostgresClient();
  try {
    return await run(client);
  } finally {
    await client.end();
  }
}

export async function loadPostgresOperationalEvidenceReadModel(
  options?: { client?: PostgresQueryable }
): Promise<SqliteOperationalEvidenceReadModel> {
  return withPostgresClient(options, async (client) => ({
    operationAudits: (await tableRows<Record<string, unknown>>(client, 'operation_audits', 'created_at desc')).map(mapOperationAuditRow),
    providerRequestLogs: (await tableRows<Record<string, unknown>>(client, 'provider_request_logs', 'created_at desc')).map(mapProviderRequestLogRow),
    providerCallbackEvents: (await tableRows<Record<string, unknown>>(client, 'provider_callback_events', 'processed_at desc')).map(mapProviderCallbackEventRow),
    dataMappingVersions: (await tableRows<Record<string, unknown>>(client, 'data_mapping_versions', 'created_at desc')).map(mapDataMappingVersionRow)
  }));
}

export async function loadPostgresCoreOperationsReadModel(
  options?: { client?: PostgresQueryable }
): Promise<SqliteCoreOperationsReadModel> {
  return withPostgresClient(options, async (client) => ({
    stores: (await tableRows<Record<string, unknown>>(client, 'stores')).map(mapStoreRow),
    users: (await tableRows<Record<string, unknown>>(client, 'users')).map(mapUserRow),
    customers: (await tableRows<Record<string, unknown>>(client, 'customers')).map(mapCustomerRow),
    crmMembers: (await tableRows<Record<string, unknown>>(client, 'crm_members')).map(mapCrmMemberRow),
    posOrders: (await tableRows<Record<string, unknown>>(client, 'pos_orders', 'consumed_at desc')).map(mapPosOrderRow),
    coupons: (await tableRows<Record<string, unknown>>(client, 'coupons', 'expire_at asc')).map(mapCouponRow),
    pointRecords: (await tableRows<Record<string, unknown>>(client, 'point_records', 'created_at desc')).map(mapPointRecordRow),
    storedValueRecords: (await tableRows<Record<string, unknown>>(client, 'stored_value_records', 'created_at desc')).map(mapStoredValueRecordRow),
    followNodes: (await tableRows<Record<string, unknown>>(client, 'follow_nodes')).map(mapFollowNodeRow),
    scriptTemplates: (await tableRows<Record<string, unknown>>(client, 'script_templates')).map(mapScriptTemplateRow),
    knowledgeItems: (await tableRows<Record<string, unknown>>(client, 'knowledge_items')).map(mapKnowledgeItemRow),
    followTasks: (await tableRows<Record<string, unknown>>(client, 'follow_tasks', 'due_at asc')).map(mapFollowTaskRow),
    interactions: (await tableRows<Record<string, unknown>>(client, 'interactions', 'created_at desc')).map(mapInteractionRow),
    wecomMessages: (await tableRows<Record<string, unknown>>(client, 'wecom_messages', 'sent_at desc')).map(mapWecomMessageRow),
    ticNoteRecords: (await tableRows<Record<string, unknown>>(client, 'ticnote_records', 'call_time desc')).map(mapTicNoteRecordRow),
    conversationAnalysisResults: (await tableRows<Record<string, unknown>>(client, 'conversation_analysis_results', 'created_at desc')).map(mapConversationAnalysisResultRow),
    customerTransfers: (await tableRows<Record<string, unknown>>(client, 'customer_transfers', 'transferred_at desc')).map(mapCustomerTransferRow),
    memberships: (await tableRows<Record<string, unknown>>(client, 'memberships', 'expire_at asc')).map(mapMembershipRow),
    paymentOrders: (await tableRows<Record<string, unknown>>(client, 'payment_orders', 'created_at desc')).map(mapPaymentOrderRow),
    smsTemplates: (await tableRows<Record<string, unknown>>(client, 'sms_templates')).map(mapSmsTemplateRow),
    smsSendRecords: (await tableRows<Record<string, unknown>>(client, 'sms_send_records', 'created_at desc')).map(mapSmsSendRecordRow),
    smsConsents: (await tableRows<Record<string, unknown>>(client, 'sms_consents')).map(mapSmsConsentRow)
  }));
}
