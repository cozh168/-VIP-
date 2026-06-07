import dayjs from 'dayjs';
import { DataMappingRule, PosOrder, SyncConfig, SyncLog } from '../types';
import { mapPosFields as mapPosFieldsUtil } from '../utils/dataMapping';
import { apiRequest, isBackendApiEnabled, unwrapApiResponse } from './apiClient';
import { getDemoRuntime } from './demoRuntime';
import { wait } from './timing';

export async function getPosConfig() {
  if (isBackendApiEnabled()) return unwrapApiResponse(apiRequest<SyncConfig | null>('/api/pos/config'));
  const { mockDB } = await getDemoRuntime();
  return wait(mockDB.syncConfigs.find((item) => item.provider === 'POS') || null);
}

export async function savePosConfig(patch: { endpoint: string; syncFrequency: string }) {
  if (isBackendApiEnabled()) return unwrapApiResponse(apiRequest<SyncConfig | null>('/api/pos/config', { method: 'PUT', body: patch }));
  const { mockDB } = await getDemoRuntime();
  const target = mockDB.syncConfigs.find((item) => item.provider === 'POS');
  if (target) Object.assign(target, patch, { configured: true, enabled: true });
  return wait(target || null);
}

export interface PosUploadResult {
  fileName: string;
  rows: number;
  successCount: number;
  failedCount: number;
  errorRows: Array<{ row: number; reason: string }>;
  log?: SyncLog;
  preview: PosOrder[];
}

export async function uploadPosFile(payload: { fileName: string; rows: Record<string, unknown>[] }) {
  if (isBackendApiEnabled()) {
    return unwrapApiResponse(apiRequest<PosUploadResult>('/api/pos/upload', { method: 'POST', body: payload }));
  }
  const { mockDB } = await getDemoRuntime();
  const errorRows: Array<{ row: number; reason: string }> = [];
  let successCount = 0;
  payload.rows.forEach((row, index) => {
    const orderNo = String(row.orderNo ?? row['订单号'] ?? '').trim();
    if (!orderNo) {
      errorRows.push({ row: index + 2, reason: '缺少订单号' });
      return;
    }
    successCount += 1;
  });
  return wait({
    fileName: payload.fileName,
    rows: payload.rows.length,
    successCount,
    failedCount: errorRows.length,
    errorRows,
    preview: mockDB.posOrders.slice(0, 5)
  });
}

export function mapPosFields(importData: Record<string, unknown>[], mappingRules: DataMappingRule[]) {
  if (isBackendApiEnabled()) {
    return unwrapApiResponse(apiRequest<ReturnType<typeof mapPosFieldsUtil>>('/api/pos/map-fields', { method: 'POST', body: { importData, mappingRules } }));
  }
  return mapPosFieldsUtil(importData, mappingRules);
}

export async function syncPosOrders() {
  if (isBackendApiEnabled()) return unwrapApiResponse(apiRequest<SyncLog>('/api/pos/sync', { method: 'POST' }));
  const { mockDB } = await getDemoRuntime();
  const log = {
    id: `pos-log-${Date.now()}`,
    provider: 'POS' as const,
    startedAt: dayjs().format('YYYY-MM-DD HH:mm:ss'),
    finishedAt: dayjs().format('YYYY-MM-DD HH:mm:ss'),
    status: '成功' as const,
    successCount: mockDB.posOrders.length,
    failedCount: 0
  };
  mockDB.syncLogs.unshift(log);
  return wait(log);
}

export async function getPosOrders(customerId?: string) {
  if (isBackendApiEnabled()) return unwrapApiResponse(apiRequest<PosOrder[]>('/api/pos/orders', { query: { customerId } }));
  const { mockDB } = await getDemoRuntime();
  return wait(customerId ? mockDB.posOrders.filter((item) => item.customerId === customerId) : mockDB.posOrders);
}

export async function getPosSyncLogs() {
  if (isBackendApiEnabled()) return unwrapApiResponse(apiRequest<SyncLog[]>('/api/pos/logs'));
  const { mockDB } = await getDemoRuntime();
  return wait(mockDB.syncLogs.filter((item) => item.provider === 'POS'));
}

export const posService = { getPosConfig, savePosConfig, uploadPosFile, mapPosFields, syncPosOrders, getPosOrders, getPosSyncLogs };
