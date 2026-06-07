import dayjs from 'dayjs';
import { CrmMember, DataMappingRule, SyncConfig, SyncLog } from '../types';
import { mapCrmFields as mapCrmFieldsUtil } from '../utils/dataMapping';
import { apiRequest, isBackendApiEnabled, unwrapApiResponse } from './apiClient';
import { getDemoRuntime } from './demoRuntime';
import { wait } from './timing';

export async function getCrmConfig() {
  if (isBackendApiEnabled()) return unwrapApiResponse(apiRequest<SyncConfig | null>('/api/crm/config'));
  const { mockDB } = await getDemoRuntime();
  return wait(mockDB.syncConfigs.find((item) => item.provider === 'CRM') || null);
}

export async function saveCrmConfig(patch: { endpoint: string; syncFrequency: string }) {
  if (isBackendApiEnabled()) return unwrapApiResponse(apiRequest<SyncConfig | null>('/api/crm/config', { method: 'PUT', body: patch }));
  const { mockDB } = await getDemoRuntime();
  const target = mockDB.syncConfigs.find((item) => item.provider === 'CRM');
  if (target) Object.assign(target, patch, { configured: true, enabled: true });
  return wait(target || null);
}

export async function syncCrmMembers() {
  if (isBackendApiEnabled()) return unwrapApiResponse(apiRequest<SyncLog>('/api/crm/sync', { method: 'POST' }));
  const { mockDB } = await getDemoRuntime();
  const log = {
    id: `crm-log-${Date.now()}`,
    provider: 'CRM' as const,
    startedAt: dayjs().format('YYYY-MM-DD HH:mm:ss'),
    finishedAt: dayjs().format('YYYY-MM-DD HH:mm:ss'),
    status: '成功' as const,
    successCount: mockDB.crmMembers.length,
    failedCount: 0
  };
  mockDB.syncLogs.unshift(log);
  return wait(log);
}

export async function getCrmMembers() {
  if (isBackendApiEnabled()) return unwrapApiResponse(apiRequest<CrmMember[]>('/api/crm/members'));
  const { mockDB } = await getDemoRuntime();
  return wait(mockDB.crmMembers);
}

export function mapCrmFields(importData: Record<string, unknown>[], mappingRules: DataMappingRule[]) {
  if (isBackendApiEnabled()) {
    return unwrapApiResponse(apiRequest<ReturnType<typeof mapCrmFieldsUtil>>('/api/crm/map-fields', { method: 'POST', body: { importData, mappingRules } }));
  }
  return mapCrmFieldsUtil(importData, mappingRules);
}

export async function mergeCrmCustomer(crmMemberId: string, customerId: string) {
  if (isBackendApiEnabled()) return unwrapApiResponse(apiRequest<CrmMember | null>(`/api/crm/members/${crmMemberId}/merge`, { method: 'POST', body: { customerId } }));
  const { mockDB } = await getDemoRuntime();
  const member = mockDB.crmMembers.find((item) => item.id === crmMemberId);
  if (member) {
    member.customerId = customerId;
    const customer = mockDB.customers.find((item) => item.id === customerId);
    if (customer) customer.crmStatus = '已同步';
  }
  return wait(member || null);
}

export async function getCrmSyncLogs() {
  if (isBackendApiEnabled()) return unwrapApiResponse(apiRequest<SyncLog[]>('/api/crm/logs'));
  const { mockDB } = await getDemoRuntime();
  return wait(mockDB.syncLogs.filter((item) => item.provider === 'CRM'));
}

export interface CrmUploadResult {
  fileName: string;
  rows: number;
  successCount: number;
  failedCount: number;
  createdCustomerCount?: number;
  matchedCustomerCount?: number;
  pendingCustomerCount?: number;
  errorRows: Array<{ row: number; reason: string }>;
  log?: SyncLog;
  preview: CrmMember[];
}

export async function uploadCrmFile(payload: { fileName: string; rows: Record<string, unknown>[]; createMissingCustomers?: boolean }) {
  if (isBackendApiEnabled()) {
    return unwrapApiResponse(apiRequest<CrmUploadResult>('/api/crm/upload', { method: 'POST', body: payload }));
  }
  const { mockDB } = await getDemoRuntime();
  const errorRows: Array<{ row: number; reason: string }> = [];
  let successCount = 0;
  payload.rows.forEach((row, index) => {
    const name = String(row.name ?? row['姓名'] ?? '').trim();
    const memberNo = String(row.memberNo ?? row['会员编号'] ?? '').trim();
    const phone = String(row.phone ?? row['手机号'] ?? '').trim();
    if (!name) {
      errorRows.push({ row: index + 2, reason: '缺少会员姓名' });
      return;
    }
    if (!memberNo && !phone) {
      errorRows.push({ row: index + 2, reason: '会员编号与手机号至少填一项' });
      return;
    }
    successCount += 1;
  });
  return wait({
    fileName: payload.fileName,
    rows: payload.rows.length,
    successCount,
    failedCount: errorRows.length,
    createdCustomerCount: payload.createMissingCustomers ? successCount : 0,
    matchedCustomerCount: mockDB.crmMembers.filter((member) => member.customerId).length,
    pendingCustomerCount: mockDB.crmMembers.filter((member) => !member.customerId).length,
    errorRows,
    preview: mockDB.crmMembers.slice(0, 5)
  });
}

export const crmService = {
  getCrmConfig,
  saveCrmConfig,
  syncCrmMembers,
  getCrmMembers,
  mergeCrmCustomer,
  getCrmSyncLogs,
  mapCrmFields,
  uploadCrmFile
};
