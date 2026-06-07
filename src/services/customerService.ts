import dayjs from 'dayjs';
import {
  Channel,
  CrmMember,
  Customer,
  CustomerFinancialLedger,
  CustomerTransferRecord,
  FollowResult,
  FollowTask,
  InteractionRecord,
  Membership,
  PageResult,
  PaymentOrder,
  PosOrder,
  SmsConsent,
  SmsSendRecord,
  Store,
  TicNoteRecord,
  User,
  WecomMessage
} from '../types';
import { calculateRiskLevel } from '../utils/risk';
import { dedupeFollowTasks } from '../utils/taskEngine';
import { apiRequest, isBackendApiEnabled, toList, toPageResult, unwrapApiResponse } from './apiClient';
import { getDemoCurrentUser, getDemoRuntime, getDemoScopedCustomers, scopeCustomersForUser } from './demoRuntime';
import { wait } from './timing';

export interface CustomerQuery {
  page?: number;
  pageSize?: number;
  keyword?: string;
  storeId?: string;
  vipLevel?: string;
  salesId?: string;
  riskLevel?: string;
}

export interface CustomerDetailData {
  customer: Customer;
  store?: Store;
  sales?: User;
  crmMember?: CrmMember;
  orders: PosOrder[];
  tasks: FollowTask[];
  interactions: InteractionRecord[];
  ticNotes: TicNoteRecord[];
  transfers: CustomerTransferRecord[];
  wecomMessages: WecomMessage[];
  memberships: Membership[];
  paymentOrders: PaymentOrder[];
  smsRecords: SmsSendRecord[];
  smsConsent?: SmsConsent;
}

export interface CreateInteractionRecordPayload {
  channel: Channel;
  content: string;
  summary?: string;
  result?: FollowResult;
  occurredAt?: string;
}

function paginateCustomers(list: Customer[], query: CustomerQuery = {}): PageResult<Customer> {
  return toPageResult(list, Number(query.page || 1), Number(query.pageSize || 20));
}

export async function getCustomers(query: CustomerQuery = {}) {
  if (isBackendApiEnabled()) {
    const data = await unwrapApiResponse(apiRequest<Customer[] | PageResult<Customer>>('/api/customers', { query }));
    return toList(data);
  }
  let list = await getDemoScopedCustomers();
  if (query.keyword) {
    const keyword = query.keyword.trim();
    list = list.filter(
      (item) =>
        item.name.includes(keyword) ||
        item.phone.includes(keyword) ||
        item.memberId?.includes(keyword) ||
        item.companyName?.includes(keyword)
    );
  }
  if (query.storeId) list = list.filter((item) => item.storeId === query.storeId);
  if (query.vipLevel) list = list.filter((item) => item.vipLevel === query.vipLevel);
  if (query.salesId) list = list.filter((item) => item.salesId === query.salesId);
  if (query.riskLevel) list = list.filter((item) => item.riskLevel === query.riskLevel);
  return wait(query.page || query.pageSize ? paginateCustomers(list, query).list : list);
}

export async function getCustomersPage(query: CustomerQuery = {}) {
  if (isBackendApiEnabled()) {
    const data = await unwrapApiResponse(apiRequest<Customer[] | PageResult<Customer>>('/api/customers', { query: { ...query, page: query.page || 1, pageSize: query.pageSize || 20 } }));
    return toPageResult(data, Number(query.page || 1), Number(query.pageSize || 20));
  }
  const list = await getCustomers({ ...query, page: undefined, pageSize: undefined });
  return wait(paginateCustomers(list, query));
}

export async function getCustomerDetail(customerId: string): Promise<CustomerDetailData | null> {
  if (isBackendApiEnabled()) return unwrapApiResponse(apiRequest<CustomerDetailData>(`/api/customers/${customerId}`));
  const { mockDB } = await getDemoRuntime();
  const user = await getDemoCurrentUser();
  if (user?.role === 'finance' || user?.role === 'frontdesk') return wait(null);
  const scopedCustomerIds = new Set(scopeCustomersForUser(mockDB.customers, user).map((item) => item.id));
  if (!scopedCustomerIds.has(customerId)) return wait(null);
  const customer = mockDB.customers.find((item) => item.id === customerId);
  if (!customer) return wait(null);
  return wait({
    customer,
    store: mockDB.stores.find((item) => item.id === customer.storeId),
    sales: mockDB.users.find((item) => item.id === customer.salesId),
    crmMember: mockDB.crmMembers.find((item) => item.customerId === customer.id),
    orders: mockDB.posOrders
      .filter((item) => item.customerId === customer.id)
      .sort((a, b) => dayjs(b.consumedAt).valueOf() - dayjs(a.consumedAt).valueOf()),
    tasks: dedupeFollowTasks(mockDB.followTasks)
      .filter((item) => item.customerId === customer.id)
      .sort((a, b) => {
        const weight = (task: typeof a) => (['已完成', '已取消'].includes(task.status) ? 1 : 0);
        return weight(a) - weight(b) || dayjs(a.dueAt).valueOf() - dayjs(b.dueAt).valueOf();
      }),
    interactions: mockDB.interactions
      .filter((item) => item.customerId === customer.id)
      .sort((a, b) => dayjs(b.createdAt).valueOf() - dayjs(a.createdAt).valueOf()),
    ticNotes: mockDB.ticNoteRecords
      .filter((item) => item.customerId === customer.id)
      .sort((a, b) => dayjs(b.callTime).valueOf() - dayjs(a.callTime).valueOf()),
    transfers: mockDB.customerTransfers
      .filter((item) => item.customerId === customer.id)
      .sort((a, b) => dayjs(b.transferredAt).valueOf() - dayjs(a.transferredAt).valueOf()),
    wecomMessages: mockDB.wecomMessages
      .filter((item) => item.customerId === customer.id)
      .sort((a, b) => dayjs(b.sentAt).valueOf() - dayjs(a.sentAt).valueOf()),
    memberships: mockDB.memberships
      .filter((item) => item.customerId === customer.id)
      .sort((a, b) => dayjs(a.expireAt).valueOf() - dayjs(b.expireAt).valueOf()),
    paymentOrders: mockDB.paymentOrders
      .filter((item) => item.customerId === customer.id)
      .sort((a, b) => dayjs(b.createdAt).valueOf() - dayjs(a.createdAt).valueOf()),
    smsRecords: mockDB.smsSendRecords
      .filter((item) => item.customerId === customer.id)
      .sort((a, b) => dayjs(b.createdAt).valueOf() - dayjs(a.createdAt).valueOf()),
    smsConsent: mockDB.smsConsents.find((item) => item.customerId === customer.id)
  });
}

export async function getCustomerFinancialLedger(customerId: string): Promise<CustomerFinancialLedger | null> {
  if (isBackendApiEnabled()) return unwrapApiResponse(apiRequest<CustomerFinancialLedger>(`/api/customers/${customerId}/financial-ledger`));
  const { mockDB } = await getDemoRuntime();
  const user = await getDemoCurrentUser();
  if (user?.role === 'frontdesk') return wait(null);
  const scopedCustomerIds = new Set(scopeCustomersForUser(mockDB.customers, user).map((item) => item.id));
  if (!scopedCustomerIds.has(customerId)) return wait(null);
  return wait({
    customerId,
    coupons: (mockDB.coupons || [])
      .filter((item) => item.customerId === customerId)
      .sort((a, b) => dayjs(a.expireAt).valueOf() - dayjs(b.expireAt).valueOf()),
    pointRecords: (mockDB.pointRecords || [])
      .filter((item) => item.customerId === customerId)
      .sort((a, b) => dayjs(b.createdAt).valueOf() - dayjs(a.createdAt).valueOf()),
    storedValueRecords: (mockDB.storedValueRecords || [])
      .filter((item) => item.customerId === customerId)
      .sort((a, b) => dayjs(b.createdAt).valueOf() - dayjs(a.createdAt).valueOf())
  });
}

export async function createCustomer(customer: Partial<Customer>) {
  if (isBackendApiEnabled()) {
    return unwrapApiResponse(apiRequest<Customer>('/api/customers', { method: 'POST', body: customer }));
  }
  const { mockDB } = await getDemoRuntime();
  const now = dayjs().format('YYYY-MM-DD HH:mm:ss');
  const totalSpend = Number(customer.totalSpend || 0);
  const consumeCount = Number(customer.consumeCount || 0);
  const created: Customer = {
    id: customer.id || `customer-demo-${Date.now()}`,
    name: customer.name || '',
    phone: customer.phone || '',
    memberId: customer.memberId,
    externalUserId: customer.externalUserId,
    storeId: customer.storeId || '',
    salesId: customer.salesId,
    source: customer.source || '手动录入',
    tags: customer.tags || [],
    vipLevel: customer.vipLevel || '非VIP',
    manualVipLevel: customer.manualVipLevel,
    isEnterprise: Boolean(customer.isEnterprise),
    companyName: customer.companyName,
    totalSpend,
    consumeCount,
    avgOrderAmount: customer.avgOrderAmount ?? (consumeCount ? Math.round(totalSpend / consumeCount) : 0),
    storedValueBalance: Number(customer.storedValueBalance || 0),
    points: Number(customer.points || 0),
    couponCount: Number(customer.couponCount || 0),
    recentConsumeAt: customer.recentConsumeAt,
    wecomAddedAt: customer.wecomAddedAt,
    createdAt: customer.createdAt || now,
    crmStatus: customer.crmStatus || '待确认',
    wecomStatus: customer.wecomStatus || '未添加',
    riskLevel: customer.riskLevel || '低风险',
    profile: {
      gender: '未知',
      familyBirthdays: [],
      attachmentUrls: [],
      ...(customer.profile || {})
    },
    preference: {
      taste: [],
      allergies: [],
      avoidFood: [],
      favoriteDishes: [],
      companions: [],
      serviceRequests: [],
      ...(customer.preference || {})
    }
  };
  created.riskLevel = calculateRiskLevel(created, mockDB.interactions, mockDB.posOrders);
  mockDB.customers.unshift(created);
  return wait(created);
}

export async function updateCustomer(customerId: string, patch: Partial<Customer>) {
  if (isBackendApiEnabled()) {
    return unwrapApiResponse(apiRequest<Customer | null>(`/api/customers/${customerId}`, { method: 'PATCH', body: patch }));
  }
  const { mockDB } = await getDemoRuntime();
  const target = mockDB.customers.find((item) => item.id === customerId);
  if (target) {
    Object.assign(target, patch);
    target.riskLevel = calculateRiskLevel(target, mockDB.interactions, mockDB.posOrders);
  }
  return wait(target || null);
}

export async function mergeCustomer(sourceCustomerId: string, targetCustomerId: string, reason = '客户主数据重复，按CRM/POS/手机号规则合并') {
  if (isBackendApiEnabled()) {
    return unwrapApiResponse(
      apiRequest<Customer | null>('/api/customers/merge', {
        method: 'POST',
        body: { sourceCustomerId, targetCustomerId, reason }
      })
    );
  }
  const { mockDB } = await getDemoRuntime();
  const source = mockDB.customers.find((item) => item.id === sourceCustomerId);
  const target = mockDB.customers.find((item) => item.id === targetCustomerId);
  if (source && target) {
    target.tags = Array.from(new Set([...target.tags, ...source.tags, '已合并客户']));
    target.totalSpend += source.totalSpend;
    target.consumeCount += source.consumeCount;
    target.avgOrderAmount = target.consumeCount ? Math.round(target.totalSpend / target.consumeCount) : 0;
    target.storedValueBalance += source.storedValueBalance;
    target.points += source.points;
    target.couponCount += source.couponCount;
    const rewriteCustomerId = <T extends { customerId?: string }>(items: T[]) => {
      items.forEach((item) => {
        if (item.customerId === source.id) item.customerId = target.id;
      });
    };
    rewriteCustomerId(mockDB.crmMembers);
    rewriteCustomerId(mockDB.posOrders);
    rewriteCustomerId(mockDB.interactions);
    rewriteCustomerId(mockDB.ticNoteRecords);
    rewriteCustomerId(mockDB.followTasks);
    rewriteCustomerId(mockDB.memberships);
    rewriteCustomerId(mockDB.paymentOrders);
    rewriteCustomerId(mockDB.smsSendRecords);
    rewriteCustomerId(mockDB.smsConsents);
    rewriteCustomerId(mockDB.wecomMessages);
    rewriteCustomerId(mockDB.customerTransfers);
    rewriteCustomerId(mockDB.customerTags);
    mockDB.customers.splice(mockDB.customers.indexOf(source), 1);
  }
  return wait(target || null);
}

export async function assignSales(customerIds: string[], salesId: string) {
  if (isBackendApiEnabled()) {
    const results = await Promise.all(
      customerIds.map((customerId) =>
        apiRequest<{ customer: Customer }>(`/api/customers/${customerId}/assign`, {
          method: 'POST',
          body: { salesId, reason: '从VIP客户池批量分配专属销售' }
        }).then((response) => (response.success ? response.data : null))
      )
    );
    return results.some(Boolean);
  }
  const { mockDB } = await getDemoRuntime();
  const operator = await getDemoCurrentUser();
  if (!operator || !['boss', 'admin', 'store_manager', 'system_admin'].includes(operator.role)) return wait(false);
  const targetSales = mockDB.users.find((item) => item.id === salesId && item.role === 'sales');
  if (!targetSales) return wait(false);
  if (operator.role === 'store_manager' && targetSales.storeId !== operator.storeId) return wait(false);
  const allowedCustomerIds = new Set(scopeCustomersForUser(mockDB.customers, operator).map((customer) => customer.id));
  const finalCustomerIds = customerIds.filter((id) => {
    const customer = mockDB.customers.find((item) => item.id === id);
    return Boolean(customer && allowedCustomerIds.has(id) && customer.vipLevel !== '非VIP');
  });
  mockDB.customers.forEach((customer) => {
    if (finalCustomerIds.includes(customer.id)) customer.salesId = salesId;
  });
  mockDB.followTasks.forEach((task) => {
    if (finalCustomerIds.includes(task.customerId)) task.assignedSalesId = salesId;
  });
  if (finalCustomerIds.length) {
    const { createOperationAudit } = await import('./auditService');
    createOperationAudit({
      module: '客户分配',
      action: '批量分配专属销售',
      targetType: '客户',
      after: salesId,
      summary: `已批量分配${finalCustomerIds.length}个VIP客户给${targetSales.name}`,
      storeId: operator.role === 'store_manager' ? operator.storeId : undefined
    });
  }
  return wait(finalCustomerIds.length > 0);
}

export async function transferCustomer(customerId: string, toSalesId: string, reason: string) {
  if (isBackendApiEnabled()) {
    const result = await unwrapApiResponse(
      apiRequest<{ customer: Customer; sales: unknown }>(`/api/customers/${customerId}/assign`, {
        method: 'POST',
        body: { salesId: toSalesId, reason }
      })
    );
    return {
      id: `transfer-api-${Date.now()}`,
      customerId,
      fromSalesId: 'api',
      toSalesId,
      reason,
      transferredAt: dayjs().format('YYYY-MM-DD HH:mm:ss'),
      approvedBy: result.customer.salesId || toSalesId
    } satisfies CustomerTransferRecord;
  }
  const { mockDB } = await getDemoRuntime();
  const operator = await getDemoCurrentUser();
  if (!operator || !['boss', 'admin', 'store_manager', 'system_admin'].includes(operator.role)) return wait(null);
  const customer = mockDB.customers.find((item) => item.id === customerId);
  const targetSales = mockDB.users.find((item) => item.id === toSalesId && item.role === 'sales' && item.status === '在职');
  const normalizedReason = reason.trim();
  if (!customer || !customer.salesId || !targetSales || customer.vipLevel === '非VIP' || normalizedReason.length < 8) return wait(null);
  if (operator.role === 'store_manager' && (customer.storeId !== operator.storeId || targetSales.storeId !== operator.storeId)) return wait(null);
  const record: CustomerTransferRecord = {
    id: `transfer-${Date.now()}`,
    customerId,
    fromSalesId: customer.salesId,
    toSalesId,
    reason: normalizedReason,
    transferredAt: dayjs().format('YYYY-MM-DD HH:mm:ss'),
    approvedBy: operator.id
  };
  customer.salesId = toSalesId;
  mockDB.followTasks.forEach((task) => {
    if (task.customerId === customer.id && !['已完成', '已取消'].includes(task.status)) task.assignedSalesId = toSalesId;
  });
  mockDB.customerTransfers.unshift(record);
  mockDB.interactions.unshift({
    id: `interaction-transfer-${Date.now()}`,
    customerId,
    salesId: toSalesId,
    channel: '手动记录',
    type: '系统事件',
    summary: '客户已完成销售转交，历史互动和任务保留',
    content: normalizedReason,
    createdAt: record.transferredAt
  });
  const { createOperationAudit } = await import('./auditService');
  createOperationAudit({
    module: '客户分配',
    action: '客户销售转交',
    targetType: '客户',
    targetId: customer.id,
    targetName: customer.name,
    before: record.fromSalesId,
    after: record.toSalesId,
    summary: normalizedReason,
    storeId: customer.storeId
  });
  return wait(record);
}

export async function getCustomerTimeline(customerId: string): Promise<InteractionRecord[]> {
  if (isBackendApiEnabled()) return unwrapApiResponse(apiRequest<InteractionRecord[]>(`/api/customers/${customerId}/timeline`));
  const { mockDB } = await getDemoRuntime();
  return wait(
    mockDB.interactions
      .filter((item) => item.customerId === customerId)
      .sort((a, b) => dayjs(b.createdAt).valueOf() - dayjs(a.createdAt).valueOf())
  );
}

export async function createInteractionRecord(customerId: string, payload: CreateInteractionRecordPayload) {
  if (isBackendApiEnabled()) {
    return unwrapApiResponse(apiRequest<InteractionRecord>(`/api/customers/${customerId}/interactions`, { method: 'POST', body: payload }));
  }
  const { mockDB, mockSession } = await getDemoRuntime();
  const customer = scopeCustomersForUser(mockDB.customers, mockSession.currentUser).find((item) => item.id === customerId);
  if (!customer) return wait(null);
  const content = payload.content.trim();
  if (!content) return wait(null);
  const createdAt = payload.occurredAt && dayjs(payload.occurredAt).isValid() ? dayjs(payload.occurredAt).format('YYYY-MM-DD HH:mm:ss') : dayjs().format('YYYY-MM-DD HH:mm:ss');
  const type: InteractionRecord['type'] =
    payload.channel === '企业微信'
      ? '企微消息'
      : payload.channel === '短信'
        ? '短信记录'
        : payload.channel === '电话'
          ? '电话记录'
          : payload.channel === 'TicNote听记'
            ? 'TicNote摘要'
            : payload.channel === '到店'
              ? '到店接待'
              : '跟进记录';
  const interaction: InteractionRecord = {
    id: `interaction-manual-${Date.now()}`,
    customerId,
    salesId: customer.salesId || mockSession.currentUser?.id || 'system',
    channel: payload.channel || '手动记录',
    type,
    summary: payload.summary?.trim() || `${payload.channel}：补记沟通`,
    content,
    result: payload.result,
    createdAt
  };
  mockDB.interactions.unshift(interaction);
  customer.riskLevel = calculateRiskLevel(customer, mockDB.interactions, mockDB.posOrders);
  return wait(interaction);
}

export const customerService = {
  getCustomers,
  getCustomersPage,
  getCustomerDetail,
  getCustomerFinancialLedger,
  createCustomer,
  updateCustomer,
  mergeCustomer,
  assignSales,
  transferCustomer,
  getCustomerTimeline,
  createInteractionRecord
};
