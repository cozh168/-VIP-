import dayjs from 'dayjs';
import { OperationAudit, OperationAuditModule, OperationAuditResult, PageResult } from '../types';
import { useAuthStore } from '../store/authStore';
import { apiRequest, isBackendApiEnabled, toList, toPageResult, unwrapApiResponse } from './apiClient';
import { getDemoRuntime } from './demoRuntime';
import { wait } from './timing';

export interface AuditPayload {
  module: OperationAuditModule;
  action: string;
  targetType: OperationAudit['targetType'];
  targetId?: string;
  targetName?: string;
  before?: string;
  after?: string;
  summary: string;
  result?: OperationAuditResult;
  storeId?: string;
}

export interface AuditQuery {
  page?: number;
  pageSize?: number;
  module?: OperationAuditModule;
  targetType?: OperationAudit['targetType'];
  targetId?: string;
  operatorId?: string;
  storeId?: string;
  keyword?: string;
  from?: string;
  to?: string;
  result?: OperationAuditResult;
}

const clientAuditBuffer: OperationAudit[] = [];

export function createOperationAudit(payload: AuditPayload) {
  const operator = useAuthStore.getState().currentUser;
  const audit: OperationAudit = {
    id: `audit-client-${Date.now()}-${clientAuditBuffer.length + 1}`,
    module: payload.module,
    action: payload.action,
    operatorId: operator?.id || 'system',
    operatorName: operator?.name || '系统',
    operatorRole: operator?.role || 'system_admin',
    operatorRoleName: operator?.roleName || '系统',
    storeId: payload.storeId || operator?.storeId,
    targetType: payload.targetType,
    targetId: payload.targetId,
    targetName: payload.targetName,
    before: payload.before,
    after: payload.after,
    summary: payload.summary,
    result: payload.result || '成功',
    ip: 'browser-demo',
    userAgent: typeof navigator === 'undefined' ? undefined : navigator.userAgent,
    createdAt: dayjs().format('YYYY-MM-DD HH:mm:ss')
  };
  clientAuditBuffer.unshift(audit);
  return audit;
}

export async function getOperationAudits(query: AuditQuery = {}) {
  if (isBackendApiEnabled()) {
    const data = await unwrapApiResponse(apiRequest<OperationAudit[] | PageResult<OperationAudit>>('/api/audits', { query }));
    return toList(data);
  }
  const { mockDB } = await getDemoRuntime();
  let list = [...clientAuditBuffer, ...mockDB.operationAudits];
  if (query.module) list = list.filter((item) => item.module === query.module);
  if (query.targetType) list = list.filter((item) => item.targetType === query.targetType);
  if (query.targetId) list = list.filter((item) => item.targetId === query.targetId);
  if (query.operatorId) list = list.filter((item) => item.operatorId === query.operatorId);
  if (query.storeId) list = list.filter((item) => item.storeId === query.storeId);
  if (query.result) list = list.filter((item) => item.result === query.result);
  if (query.from) list = list.filter((item) => dayjs(item.createdAt).isAfter(dayjs(query.from).subtract(1, 'second')));
  if (query.to) list = list.filter((item) => dayjs(item.createdAt).isBefore(dayjs(query.to).add(1, 'second')));
  if (query.keyword) {
    list = list.filter((item) =>
      [item.action, item.operatorName, item.targetName, item.targetId, item.summary, item.ip].some((value) => String(value || '').includes(query.keyword || ''))
    );
  }
  return wait(query.page || query.pageSize ? toPageResult(list, query.page || 1, query.pageSize || 20).list : list);
}

export async function getOperationAuditsPage(query: AuditQuery = {}) {
  if (isBackendApiEnabled()) {
    const data = await unwrapApiResponse(apiRequest<OperationAudit[] | PageResult<OperationAudit>>('/api/audits', { query: { ...query, page: query.page || 1, pageSize: query.pageSize || 20 } }));
    return toPageResult(data, Number(query.page || 1), Number(query.pageSize || 20));
  }
  const list = await getOperationAudits({ ...query, page: undefined, pageSize: undefined });
  return wait(toPageResult(list, query.page || 1, query.pageSize || 20));
}

export const auditService = {
  createOperationAudit,
  getOperationAudits,
  getOperationAuditsPage
};
