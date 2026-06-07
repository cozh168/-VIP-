import { Customer, PageResult, VipLevel } from '../types';
import { CustomerQuery } from './customerService';
import { calculateVipLevel as calculateVipLevelUtil } from '../utils/vip';
import { assignmentService } from './assignmentService';
import { apiRequest, isBackendApiEnabled, toPageResult, unwrapApiResponse } from './apiClient';
import { getDemoRuntime, scopeCustomersForUser } from './demoRuntime';
import { wait } from './timing';

export interface BatchAssignVipResult {
  success: boolean;
  successCount: number;
  failedCount: number;
  skippedCustomerIds: string[];
}

export function calculateVipLevel(customer: Customer) {
  return calculateVipLevelUtil(customer);
}

export async function getVipCustomers() {
  if (isBackendApiEnabled()) {
    const data = await unwrapApiResponse(apiRequest<Customer[] | PageResult<Customer>>('/api/vip/customers'));
    return Array.isArray(data) ? data : data.list;
  }
  const { mockDB, mockSession } = await getDemoRuntime();
  return wait(scopeCustomersForUser(mockDB.customers, mockSession.currentUser).filter((item) => item.vipLevel !== '非VIP'));
}

export async function getVipCustomersPage(query: CustomerQuery = {}) {
  if (isBackendApiEnabled()) {
    const page = query.page || 1;
    const pageSize = query.pageSize || 20;
    const data = await unwrapApiResponse(
      apiRequest<Customer[] | PageResult<Customer>>('/api/vip/customers', {
        query: { keyword: query.keyword, storeId: query.storeId, salesId: query.salesId, vipLevel: query.vipLevel, page, pageSize }
      })
    );
    return toPageResult(data, page, pageSize);
  }
  const list = await getVipCustomers();
  let filtered = list;
  if (query.keyword) {
    const keyword = query.keyword.trim();
    filtered = filtered.filter(
      (item) => item.name.includes(keyword) || item.phone.includes(keyword) || item.companyName?.includes(keyword)
    );
  }
  if (query.storeId) filtered = filtered.filter((item) => item.storeId === query.storeId);
  if (query.salesId) filtered = filtered.filter((item) => item.salesId === query.salesId);
  if (query.vipLevel) filtered = filtered.filter((item) => item.vipLevel === query.vipLevel);
  const page = query.page || 1;
  const pageSize = query.pageSize || 20;
  const start = (page - 1) * pageSize;
  return wait({
    list: filtered.slice(start, start + pageSize),
    page,
    pageSize,
    total: filtered.length
  });
}

export async function manualMarkVip(customerId: string, vipLevel: VipLevel) {
  if (isBackendApiEnabled()) return unwrapApiResponse(apiRequest<Customer | null>(`/api/vip/customers/${customerId}/mark`, { method: 'POST', body: { vipLevel } }));
  const { mockDB } = await getDemoRuntime();
  const customer = mockDB.customers.find((item) => item.id === customerId);
  if (customer) {
    customer.manualVipLevel = vipLevel;
    customer.vipLevel = vipLevel;
    if (!customer.tags.includes('手动指定VIP')) customer.tags.push('手动指定VIP');
  }
  return wait(customer || null);
}

export async function batchAssignSales(customerIds: string[], salesId: string) {
  if (isBackendApiEnabled()) {
    return unwrapApiResponse(apiRequest<BatchAssignVipResult>('/api/vip/customers/batch-assign', { method: 'POST', body: { customerIds, salesId } }));
  }
  const results = await assignmentService.batchConfirmAssignments(
    customerIds.map((customerId) => ({
      customerId,
      salesId,
      source: '批量分配',
      reason: '从VIP客户池批量分配专属销售'
    }))
  );
  const successIds = new Set(results.map((result) => result.customer.id));
  return wait({
    success: results.length > 0,
    successCount: results.length,
    failedCount: Math.max(0, customerIds.length - results.length),
    skippedCustomerIds: customerIds.filter((id) => !successIds.has(id))
  });
}

export const vipService = { calculateVipLevel, getVipCustomers, getVipCustomersPage, manualMarkVip, batchAssignSales };
