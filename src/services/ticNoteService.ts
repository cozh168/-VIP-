import dayjs from 'dayjs';
import { createInteractionFromTicNote, createKnowledgeFromTicNote } from '../utils/ticNote';
import { createOperationAudit } from './auditService';
import { conversationAnalysisService } from './conversationAnalysisService';
import { InteractionRecord, KnowledgeItem, SyncConfig, SyncLog, TicNoteRecord, User } from '../types';
import { apiRequest, isBackendApiEnabled, unwrapApiResponse } from './apiClient';
import { getDemoRuntime, scopeCustomersForUser } from './demoRuntime';
import { wait } from './timing';

type DemoDB = Awaited<ReturnType<typeof getDemoRuntime>>['mockDB'];

export async function getTicNoteConfig() {
  if (isBackendApiEnabled()) return unwrapApiResponse(apiRequest<SyncConfig | null>('/api/ticnote/config'));
  const { mockDB } = await getDemoRuntime();
  return wait(mockDB.syncConfigs.find((item) => item.provider === 'TicNote') || null);
}

export async function saveTicNoteConfig(config: { projectId: string; apiKey?: string; syncFrequency: string }) {
  if (isBackendApiEnabled()) return unwrapApiResponse(apiRequest<SyncConfig | null>('/api/ticnote/config', { method: 'PUT', body: { projectId: config.projectId, syncFrequency: config.syncFrequency } }));
  const { mockDB } = await getDemoRuntime();
  const target = mockDB.syncConfigs.find((item) => item.provider === 'TicNote');
  if (target) {
    target.configured = true;
    target.syncFrequency = config.syncFrequency;
    target.maskedCredential = `project ${config.projectId} / apiKey ****`;
  }
  return wait(target || null);
}

export async function syncTicNoteRecords() {
  if (isBackendApiEnabled()) return unwrapApiResponse(apiRequest<SyncLog>('/api/ticnote/sync', { method: 'POST' }));
  const { mockDB } = await getDemoRuntime();
  const log = {
    id: `ticnote-log-${Date.now()}`,
    provider: 'TicNote' as const,
    startedAt: dayjs().format('YYYY-MM-DD HH:mm:ss'),
    finishedAt: dayjs().format('YYYY-MM-DD HH:mm:ss'),
    status: '成功' as const,
    successCount: mockDB.ticNoteRecords.length,
    failedCount: 0
  };
  mockDB.syncLogs.unshift(log);
  return wait(log);
}

export async function getTicNoteRecords() {
  if (isBackendApiEnabled()) return unwrapApiResponse(apiRequest<TicNoteRecord[]>('/api/ticnote/records'));
  const { mockDB, mockSession } = await getDemoRuntime();
  const user = mockSession.currentUser;
  const scopedCustomerIds = new Set(scopeCustomersForUser(mockDB.customers, user).map((customer) => customer.id));
  const canViewUnlinked = Boolean(user && ['boss', 'admin', 'system_admin'].includes(user.role));
  return wait(mockDB.ticNoteRecords.filter((record) => (record.customerId ? scopedCustomerIds.has(record.customerId) : canViewUnlinked)));
}

function canAccessTicNoteRecord(mockDB: DemoDB, user: User | null, customerId?: string) {
  if (!customerId) return Boolean(user && ['boss', 'admin', 'system_admin'].includes(user.role));
  return scopeCustomersForUser(mockDB.customers, user).some((customer) => customer.id === customerId);
}

function canAddTicNoteKnowledge(user: User | null) {
  return Boolean(user && ['boss', 'admin', 'store_manager', 'system_admin'].includes(user.role));
}

export async function getTicNoteDetail(id: string) {
  if (isBackendApiEnabled()) return unwrapApiResponse(apiRequest<TicNoteRecord | null>(`/api/ticnote/records/${id}`));
  const { mockDB, mockSession } = await getDemoRuntime();
  const record = mockDB.ticNoteRecords.find((item) => item.id === id);
  return wait(record && canAccessTicNoteRecord(mockDB, mockSession.currentUser, record.customerId) ? record : null);
}

export async function linkTicNoteToCustomer(ticNoteId: string, customerId: string) {
  if (isBackendApiEnabled()) return unwrapApiResponse(apiRequest<TicNoteRecord | null>(`/api/ticnote/records/${ticNoteId}/link`, { method: 'POST', body: { customerId } }));
  const { mockDB, mockSession } = await getDemoRuntime();
  const user = mockSession.currentUser;
  if (!user || !['boss', 'admin', 'store_manager', 'system_admin'].includes(user.role)) return wait(null);
  const customer = scopeCustomersForUser(mockDB.customers, user).find((item) => item.id === customerId);
  if (!customer) return wait(null);
  const record = mockDB.ticNoteRecords.find((item) => item.id === ticNoteId);
  if (record) {
    record.customerId = customerId;
    record.syncStatus = '已同步';
  }
  return wait(record || null);
}

export async function createFollowRecordFromTicNote(ticNoteId: string) {
  if (isBackendApiEnabled()) return unwrapApiResponse(apiRequest<InteractionRecord | null>(`/api/ticnote/records/${ticNoteId}/follow-record`, { method: 'POST' }));
  const { mockDB, mockSession } = await getDemoRuntime();
  const record = mockDB.ticNoteRecords.find((item) => item.id === ticNoteId);
  if (!record || !record.customerId) return wait(null);
  if (!canAccessTicNoteRecord(mockDB, mockSession.currentUser, record.customerId)) return wait(null);
  const interaction = createInteractionFromTicNote(record);
  mockDB.interactions.unshift(interaction);
  createOperationAudit({
    module: 'TicNote',
    action: '听记转跟进记录',
    targetType: '客户',
    targetId: record.customerId,
    targetName: record.recordId,
    after: '已写入客户时间线',
    summary: `TicNote听记${record.recordId}已转为跟进记录`
  });
  return wait(interaction);
}

export async function addTicNoteToKnowledgeBase(ticNoteId: string) {
  if (isBackendApiEnabled()) return unwrapApiResponse(apiRequest<KnowledgeItem | null>(`/api/ticnote/records/${ticNoteId}/knowledge`, { method: 'POST' }));
  const { mockDB, mockSession } = await getDemoRuntime();
  const record = mockDB.ticNoteRecords.find((item) => item.id === ticNoteId);
  if (!record || !record.customerId) return wait(null);
  if (!canAccessTicNoteRecord(mockDB, mockSession.currentUser, record.customerId) || !canAddTicNoteKnowledge(mockSession.currentUser)) return wait(null);
  const knowledge = createKnowledgeFromTicNote(record);
  const existed = mockDB.knowledgeItems.find((item) => item.id === knowledge.id);
  if (existed) return wait(existed);
  mockDB.knowledgeItems.unshift(knowledge);
  createOperationAudit({
    module: 'TicNote',
    action: '听记加入知识库',
    targetType: '知识',
    targetId: knowledge.id,
    targetName: knowledge.title,
    after: '待审核',
    summary: `TicNote听记${record.recordId}已生成待审核知识`
  });
  return wait(knowledge);
}

export const ticNoteService = {
  getTicNoteConfig,
  saveTicNoteConfig,
  syncTicNoteRecords,
  getTicNoteRecords,
  getTicNoteDetail,
  linkTicNoteToCustomer,
  createFollowRecordFromTicNote,
  addTicNoteToKnowledgeBase,
  analyzeTicNoteRecord: conversationAnalysisService.analyzeTicNoteRecord
};
