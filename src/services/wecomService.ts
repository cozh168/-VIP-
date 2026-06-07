import dayjs from 'dayjs';
import { SyncConfig, SyncLog, WecomMessage } from '../types';
import { canSendCustomerMessage } from '../utils/fieldAccess';
import { apiRequest, isBackendApiEnabled, unwrapApiResponse } from './apiClient';
import { getDemoRuntime, scopeCustomersForUser } from './demoRuntime';
import { wait } from './timing';

export async function getWecomConfig() {
  if (isBackendApiEnabled()) return unwrapApiResponse(apiRequest<SyncConfig | null>('/api/wecom/config'));
  const { mockDB } = await getDemoRuntime();
  return wait(mockDB.syncConfigs.find((item) => item.provider === '企业微信') || null);
}

export async function saveWecomConfig(config: { corpId: string; agentId: string; secret?: string; syncFrequency: string }) {
  if (isBackendApiEnabled()) return unwrapApiResponse(apiRequest<SyncConfig | null>('/api/wecom/config', { method: 'PUT', body: { corpId: config.corpId, agentId: config.agentId, syncFrequency: config.syncFrequency } }));
  const { mockDB } = await getDemoRuntime();
  const target = mockDB.syncConfigs.find((item) => item.provider === '企业微信');
  if (target) {
    target.configured = true;
    target.enabled = true;
    target.syncFrequency = config.syncFrequency;
    target.maskedCredential = `CorpID ${config.corpId.slice(0, 2)}**** / AgentID ${config.agentId}`;
  }
  return wait(target || null);
}

export async function syncWecomContacts() {
  if (isBackendApiEnabled()) return unwrapApiResponse(apiRequest<SyncLog>('/api/wecom/contacts/sync', { method: 'POST' }));
  const { mockDB } = await getDemoRuntime();
  const log = {
    id: `wecom-log-${Date.now()}`,
    provider: '企业微信' as const,
    startedAt: dayjs().format('YYYY-MM-DD HH:mm:ss'),
    finishedAt: dayjs().format('YYYY-MM-DD HH:mm:ss'),
    status: '成功' as const,
    successCount: mockDB.wecomContacts.length,
    failedCount: 0
  };
  mockDB.syncLogs.unshift(log);
  return wait(log);
}

export async function syncWecomMessages() {
  if (isBackendApiEnabled()) return unwrapApiResponse(apiRequest<SyncLog>('/api/wecom/messages/sync', { method: 'POST' }));
  return syncWecomContacts();
}

export async function getWecomMessages() {
  if (isBackendApiEnabled()) return unwrapApiResponse(apiRequest<WecomMessage[]>('/api/wecom/messages'));
  const { mockDB, mockSession } = await getDemoRuntime();
  const customerIds = new Set(scopeCustomersForUser(mockDB.customers, mockSession.currentUser).map((customer) => customer.id));
  return wait(mockDB.wecomMessages.filter((item) => customerIds.has(item.customerId)));
}

export async function sendWecomMessage(customerId: string, content: string, templateId?: string) {
  if (isBackendApiEnabled()) return unwrapApiResponse(apiRequest<WecomMessage | null>('/api/wecom/messages', { method: 'POST', body: { customerId, content, templateId } }));
  const { mockDB, mockSession } = await getDemoRuntime();
  const customer = mockDB.customers.find((item) => item.id === customerId);
  const operator = mockSession.currentUser;
  if (!customer || !operator || !canSendCustomerMessage(operator) || !scopeCustomersForUser(mockDB.customers, operator).some((item) => item.id === customerId)) {
    return wait(null);
  }
  const now = dayjs().format('YYYY-MM-DD HH:mm:ss');
  const message: WecomMessage = {
    id: `wecom-msg-${Date.now()}`,
    customerId,
    salesId: operator.id,
    content,
    templateId,
    status: '已发送',
    sentAt: now
  };
  mockDB.wecomMessages.unshift(message);
  mockDB.interactions.unshift({
    id: `interaction-wecom-${Date.now()}`,
    customerId,
    salesId: message.salesId,
    channel: '企业微信',
    type: '企微消息',
    summary: '已发送企业微信消息',
    content,
    result: '等待客户回复',
    createdAt: now,
    relatedId: message.id
  });
  return wait(message);
}

export async function getWecomTimeline(customerId: string) {
  if (isBackendApiEnabled()) return unwrapApiResponse(apiRequest<WecomMessage[]>(`/api/wecom/timeline/${customerId}`));
  const { mockDB } = await getDemoRuntime();
  return wait(mockDB.wecomMessages.filter((item) => item.customerId === customerId));
}

export async function getWecomSyncLogs() {
  if (isBackendApiEnabled()) return unwrapApiResponse(apiRequest<SyncLog[]>('/api/wecom/logs'));
  const { mockDB } = await getDemoRuntime();
  return wait(mockDB.syncLogs.filter((item) => item.provider === '企业微信'));
}

export async function getWecomMessageStatus(messageId: string) {
  if (isBackendApiEnabled()) return unwrapApiResponse(apiRequest<WecomMessage['status']>(`/api/wecom/messages/${messageId}/status`));
  const { mockDB } = await getDemoRuntime();
  return wait(mockDB.wecomMessages.find((item) => item.id === messageId)?.status || '失败');
}

export const wecomService = {
  getWecomConfig,
  saveWecomConfig,
  syncWecomContacts,
  syncWecomMessages,
  getWecomMessages,
  sendWecomMessage,
  getWecomTimeline,
  getWecomSyncLogs,
  getWecomMessageStatus
};
