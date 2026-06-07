import dayjs from 'dayjs';
import { DataMappingVersion, ProviderCallbackEvent, ProviderContract, ProviderRequestLog, SyncConfig, SyncLog, SyncProvider } from '../types';
import { createOperationAudit } from './auditService';
import { apiRequest, isBackendApiEnabled, unwrapApiResponse } from './apiClient';
import { getDemoRuntime } from './demoRuntime';
import { wait } from './timing';

export async function getIntegrationStatus() {
  if (isBackendApiEnabled()) return unwrapApiResponse(apiRequest<SyncConfig[]>('/api/integrations'));
  const { mockDB } = await getDemoRuntime();
  return wait(mockDB.syncConfigs);
}

export async function getProviderContracts() {
  if (isBackendApiEnabled()) return unwrapApiResponse(apiRequest<ProviderContract[]>('/api/integrations/provider-contracts'));
  return wait<ProviderContract[]>([
    {
      provider: 'POS',
      tier: 'core',
      envKey: 'REAL_POS_PROVIDER_ENABLED',
      requiredCapabilities: ['testConnection', 'sync'],
      optionalCapabilities: [],
      configChecklist: ['接口地址', '门店映射', '字段映射版本', '同步频率', '后端密钥引用'],
      inboundObjects: ['消费订单', '菜品明细', '储值余额', '积分', '券包'],
      outboundOperations: ['连接测试', '手动同步'],
      idempotencyKey: 'provider + orderNo + storeId',
      evidenceTables: ['sync_logs', 'provider_request_logs', 'data_mapping_versions', 'pos_orders'],
      notConfiguredBehavior: '生产模式返回 NOT_CONFIGURED，不写入成功同步日志。'
    },
    {
      provider: 'CRM',
      tier: 'core',
      envKey: 'REAL_CRM_PROVIDER_ENABLED',
      requiredCapabilities: ['testConnection', 'sync'],
      optionalCapabilities: [],
      configChecklist: ['会员系统地址', '会员ID字段', '手机号字段', '客户合并规则', '后端密钥引用'],
      inboundObjects: ['CRM会员', '会员等级', '生日权益', '企业客户标记', '历史备注'],
      outboundOperations: ['连接测试', '手动同步'],
      idempotencyKey: 'provider + memberId，缺 memberId 时用手机号',
      evidenceTables: ['sync_logs', 'provider_request_logs', 'data_mapping_versions', 'crm_members', 'customers'],
      notConfiguredBehavior: '生产模式返回 NOT_CONFIGURED，客户合并和会员同步不假成功。'
    },
    {
      provider: '企业微信',
      tier: 'core',
      envKey: 'REAL_WECOM_PROVIDER_ENABLED',
      requiredCapabilities: ['testConnection', 'sync', 'sendWecomMessage'],
      optionalCapabilities: [],
      configChecklist: ['CorpID', 'AgentID', 'Secret后端引用', '回调token', '回调aes key'],
      inboundObjects: ['客户好友', '聊天消息', '发送状态', '客户回复'],
      outboundOperations: ['连接测试', '手动同步', '发送企微消息', '发送企微支付链接'],
      idempotencyKey: 'provider + external_userid + msgId',
      evidenceTables: ['sync_logs', 'provider_request_logs', 'data_mapping_versions', 'wecom_messages', 'interactions'],
      notConfiguredBehavior: '生产模式返回 NOT_CONFIGURED，不把企微消息标记为已发送。'
    },
    {
      provider: 'TicNote',
      tier: 'core',
      envKey: 'REAL_TICNOTE_PROVIDER_ENABLED',
      requiredCapabilities: ['testConnection', 'sync'],
      optionalCapabilities: [],
      configChecklist: ['项目ID', 'API Key后端引用', '同步频率', '回调地址'],
      inboundObjects: ['通话记录', '转写文本', 'AI摘要', '客户意向', '下次跟进时间'],
      outboundOperations: ['连接测试', '手动同步'],
      idempotencyKey: 'provider + recordId',
      evidenceTables: ['sync_logs', 'provider_request_logs', 'data_mapping_versions', 'ticnote_records', 'interactions'],
      notConfiguredBehavior: '生产模式返回 NOT_CONFIGURED，不生成听记跟进记录。'
    },
    {
      provider: '短信',
      tier: 'core',
      envKey: 'REAL_SMS_PROVIDER_ENABLED',
      requiredCapabilities: ['testConnection', 'sendSmsMessage'],
      optionalCapabilities: [],
      configChecklist: ['短信服务商', '短信签名', '模板编码', 'AccessKey后端引用', '回调地址'],
      inboundObjects: ['短信状态回执', '退订事件', '失败原因'],
      outboundOperations: ['连接测试', '发送短信', '发送支付短信'],
      idempotencyKey: 'provider + providerMessageId，未返回前用 taskId + customerId + templateId + date',
      evidenceTables: ['provider_request_logs', 'provider_callback_events', 'sms_send_records', 'sms_consents'],
      notConfiguredBehavior: '生产模式返回 NOT_CONFIGURED，不把短信记录标记为 sent。'
    },
    {
      provider: '支付',
      tier: 'core',
      envKey: 'REAL_PAYMENT_PROVIDER_ENABLED',
      requiredCapabilities: ['testConnection', 'createPaymentOrder'],
      optionalCapabilities: ['queryPaymentStatus'],
      configChecklist: ['微信/支付宝/企微支付链接provider', '商户号', '证书密钥引用', '回调token'],
      inboundObjects: ['支付状态回调', '退款状态', '交易流水号'],
      outboundOperations: ['连接测试', '创建支付订单', '查询支付状态'],
      idempotencyKey: 'provider + paymentOrderId，回调用 transactionNo 去重',
      evidenceTables: ['provider_request_logs', 'provider_callback_events', 'payment_orders', 'memberships', 'interactions'],
      notConfiguredBehavior: '生产模式返回 NOT_CONFIGURED，线上支付订单不创建成功链接。'
    }
  ]);
}

export async function testConnection(provider: SyncProvider) {
  if (isBackendApiEnabled()) return unwrapApiResponse(apiRequest<{ provider: SyncProvider; ok: boolean; message: string }>(`/api/integrations/${encodeURIComponent(provider)}/test`, { method: 'POST' }));
  const { mockDB } = await getDemoRuntime();
  const config = mockDB.syncConfigs.find((item) => item.provider === provider);
  return wait({ provider, ok: Boolean(config?.configured), message: config?.configured ? '连接校验通过' : '尚未完成配置' }, 500);
}

export async function saveIntegrationConfig(provider: SyncProvider, patch: Partial<SyncConfig>) {
  if (isBackendApiEnabled()) return unwrapApiResponse(apiRequest<SyncConfig | null>(`/api/integrations/${encodeURIComponent(provider)}`, { method: 'PATCH', body: patch }));
  const { mockDB } = await getDemoRuntime();
  const target = mockDB.syncConfigs.find((item) => item.provider === provider);
  if (target) Object.assign(target, patch, { configured: true });
  return wait(target || null);
}

export async function getSyncLogs(provider?: SyncProvider) {
  if (isBackendApiEnabled()) return unwrapApiResponse(apiRequest<SyncLog[]>('/api/integrations/logs', { query: { provider } }));
  const { mockDB } = await getDemoRuntime();
  return wait(provider ? mockDB.syncLogs.filter((item) => item.provider === provider) : mockDB.syncLogs);
}

export async function getProviderRequestLogs(provider?: SyncProvider) {
  if (isBackendApiEnabled()) return unwrapApiResponse(apiRequest<ProviderRequestLog[]>('/api/integrations/provider-requests', { query: { provider } }));
  const { mockDB } = await getDemoRuntime();
  return wait(provider ? mockDB.providerRequestLogs.filter((item) => item.provider === provider) : mockDB.providerRequestLogs);
}

export async function getProviderCallbackEvents(provider?: SyncProvider) {
  if (isBackendApiEnabled()) return unwrapApiResponse(apiRequest<ProviderCallbackEvent[]>('/api/integrations/callback-events', { query: { provider } }));
  const { mockDB } = await getDemoRuntime();
  return wait(provider ? mockDB.providerCallbackEvents.filter((item) => item.provider === provider) : mockDB.providerCallbackEvents);
}

export async function getDataMappingVersions(provider?: SyncProvider) {
  if (isBackendApiEnabled()) return unwrapApiResponse(apiRequest<DataMappingVersion[]>('/api/integrations/mapping-versions', { query: { provider } }));
  const { mockDB } = await getDemoRuntime();
  return wait(provider ? mockDB.dataMappingVersions.filter((item) => item.provider === provider) : mockDB.dataMappingVersions);
}

export async function runManualSync(provider: SyncProvider) {
  if (isBackendApiEnabled()) return unwrapApiResponse(apiRequest<SyncLog>(`/api/integrations/${encodeURIComponent(provider)}/sync`, { method: 'POST' }));
  const { mockDB } = await getDemoRuntime();
  const successCountByProvider: Record<SyncProvider, number> = {
    POS: mockDB.posOrders.length,
    CRM: mockDB.crmMembers.length,
    企业微信: mockDB.wecomMessages.length,
    TicNote: mockDB.ticNoteRecords.length,
    短信: mockDB.smsSendRecords.length,
    支付: mockDB.paymentOrders.length,
    评价: mockDB.syncLogs.filter((item) => item.provider === '评价').reduce((sum, item) => sum + item.successCount, 0)
  };
  const latestSameProviderLog = mockDB.syncLogs.find((item) => item.provider === provider && item.failedCount > 0);
  const log = {
    id: `${provider}-log-${Date.now()}`,
    provider,
    startedAt: dayjs().format('YYYY-MM-DD HH:mm:ss'),
    finishedAt: dayjs().format('YYYY-MM-DD HH:mm:ss'),
    status: '成功' as const,
    successCount: successCountByProvider[provider],
    failedCount: latestSameProviderLog?.failedCount || 0,
    errorMessage: latestSameProviderLog?.errorMessage
  };
  mockDB.syncLogs.unshift(log);
  const config = mockDB.syncConfigs.find((item) => item.provider === provider);
  if (config) config.lastSyncAt = log.finishedAt;
  createOperationAudit({
    module: '数据集成',
    action: '手动同步',
    targetType: '接口',
    targetId: provider,
    targetName: provider,
    after: `成功${log.successCount} / 失败${log.failedCount}`,
    summary: `${provider}已完成手动同步`,
    result: log.failedCount > 0 ? '失败' : '成功'
  });
  return wait(log, 700);
}

export const integrationService = {
  getIntegrationStatus,
  getProviderContracts,
  testConnection,
  saveIntegrationConfig,
  getSyncLogs,
  getProviderRequestLogs,
  getProviderCallbackEvents,
  getDataMappingVersions,
  runManualSync
};
