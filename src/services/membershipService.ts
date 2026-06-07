import dayjs from 'dayjs';
import { FollowTask, Membership, MembershipStatus, PageResult, User } from '../types';
import { generateAiSuggestion } from '../utils/aiSuggestion';
import { getFollowTaskIdentity } from '../utils/taskEngine';
import { apiRequest, isBackendApiEnabled, toList, toPageResult, unwrapApiResponse } from './apiClient';
import { getDemoCurrentUser, getDemoRuntime, scopeCustomersForUser } from './demoRuntime';
import { wait } from './timing';

export interface MembershipQuery {
  page?: number;
  pageSize?: number;
  status?: MembershipStatus;
  storeId?: string;
  salesId?: string;
  keyword?: string;
}

type DemoDB = Awaited<ReturnType<typeof getDemoRuntime>>['mockDB'];

function scopedMemberships(db: DemoDB, user: User | null | undefined) {
  const customerIds = new Set(scopeCustomersForUser(db.customers, user).map((customer) => customer.id));
  return db.memberships.filter((membership) => customerIds.has(membership.customerId));
}

function canAccessMembership(db: DemoDB, user: User | null | undefined, membership: Membership) {
  return scopeCustomersForUser(db.customers, user).some((customer) => customer.id === membership.customerId);
}

function canMaintainMembership(db: DemoDB, user: User | null | undefined, customerId: string) {
  return Boolean(user && ['boss', 'admin', 'store_manager', 'sales', 'system_admin'].includes(user.role) && scopeCustomersForUser(db.customers, user).some((customer) => customer.id === customerId));
}

function canGenerateMembershipTasks(user: User | null | undefined) {
  return Boolean(user && ['boss', 'admin', 'store_manager', 'system_admin'].includes(user.role));
}

export async function getMemberships(query: MembershipQuery = {}) {
  if (isBackendApiEnabled()) {
    const data = await unwrapApiResponse(apiRequest<Membership[] | PageResult<Membership>>('/api/memberships', { query }));
    return toList(data);
  }
  const { mockDB } = await getDemoRuntime();
  const user = await getDemoCurrentUser();
  let list = scopedMemberships(mockDB, user);
  if (query.status) list = list.filter((item) => item.status === query.status);
  if (query.storeId) list = list.filter((item) => item.storeId === query.storeId);
  if (query.salesId) list = list.filter((item) => item.assignedSalesId === query.salesId);
  if (query.keyword) {
    const keyword = query.keyword.trim();
    list = list.filter((item) => {
      const customer = mockDB.customers.find((customer) => customer.id === item.customerId);
      return item.membershipName.includes(keyword) || customer?.name.includes(keyword) || customer?.phone.includes(keyword);
    });
  }
  return wait(query.page || query.pageSize ? toPageResult(list, query.page || 1, query.pageSize || 20).list : list);
}

export async function getMembershipsPage(query: MembershipQuery = {}) {
  if (isBackendApiEnabled()) {
    const data = await unwrapApiResponse(apiRequest<Membership[] | PageResult<Membership>>('/api/memberships', { query: { ...query, page: query.page || 1, pageSize: query.pageSize || 20 } }));
    return toPageResult(data, Number(query.page || 1), Number(query.pageSize || 20));
  }
  const list = await getMemberships({ ...query, page: undefined, pageSize: undefined });
  return wait(toPageResult(list, query.page || 1, query.pageSize || 20));
}

export async function getCustomerMembership(customerId: string) {
  if (isBackendApiEnabled()) {
    return unwrapApiResponse(apiRequest<Membership | null>(`/api/customers/${customerId}/membership`));
  }
  const { mockDB } = await getDemoRuntime();
  const user = await getDemoCurrentUser();
  if (!scopeCustomersForUser(mockDB.customers, user).some((customer) => customer.id === customerId)) return wait(null);
  return wait(
    mockDB.memberships
      .filter((membership) => membership.customerId === customerId)
      .sort((a, b) => {
        const activeWeight = (item: typeof a) => (['active', 'expiring', 'renewed', 'pending_renewal'].includes(item.status) ? 0 : 1);
        const futureWeight = (item: typeof a) => (dayjs(item.expireAt).isAfter(dayjs()) ? 0 : 1);
        return activeWeight(a) - activeWeight(b) || futureWeight(a) - futureWeight(b) || dayjs(a.expireAt).valueOf() - dayjs(b.expireAt).valueOf();
      })[0] || null
  );
}

export async function createMembership(payload: Omit<Membership, 'id' | 'createdAt' | 'updatedAt'>) {
  if (isBackendApiEnabled()) {
    return unwrapApiResponse(apiRequest<Membership | null>('/api/memberships', { method: 'POST', body: payload }));
  }
  const { mockDB } = await getDemoRuntime();
  const user = await getDemoCurrentUser();
  if (!canMaintainMembership(mockDB, user, payload.customerId)) return wait(null);
  const now = dayjs().format('YYYY-MM-DD HH:mm:ss');
  const membership: Membership = {
    id: `membership-${Date.now()}`,
    ...payload,
    createdAt: now,
    updatedAt: now
  };
  mockDB.memberships.unshift(membership);
  return wait(membership);
}

export async function updateMembership(id: string, patch: Partial<Membership>) {
  if (isBackendApiEnabled()) {
    return unwrapApiResponse(apiRequest<Membership | null>(`/api/memberships/${id}`, { method: 'PATCH', body: patch }));
  }
  const { mockDB } = await getDemoRuntime();
  const user = await getDemoCurrentUser();
  const target = mockDB.memberships.find((membership) => membership.id === id);
  if (target && !canMaintainMembership(mockDB, user, target.customerId)) return wait(null);
  if (target) Object.assign(target, patch, { updatedAt: dayjs().format('YYYY-MM-DD HH:mm:ss') });
  return wait(target || null);
}

export async function renewMembership(id: string, months = 12) {
  if (isBackendApiEnabled()) {
    return unwrapApiResponse(apiRequest<Membership | null>(`/api/memberships/${id}/renew`, { method: 'POST', body: { months } }));
  }
  const { mockDB } = await getDemoRuntime();
  const user = await getDemoCurrentUser();
  const target = mockDB.memberships.find((membership) => membership.id === id);
  if (!target || !canMaintainMembership(mockDB, user, target.customerId)) return wait(null);
  return wait(applyMembershipRenewal(mockDB, target, months, user?.id || target.assignedSalesId || 'system'));
}

function applyMembershipRenewal(db: DemoDB, target: Membership, months = 12, operatorId = 'system') {
  const currentExpire = dayjs(target.expireAt).isAfter(dayjs()) ? dayjs(target.expireAt) : dayjs();
  target.expireAt = currentExpire.add(months, 'month').format('YYYY-MM-DD HH:mm:ss');
  target.status = 'renewed';
  target.lastRenewAt = dayjs().format('YYYY-MM-DD HH:mm:ss');
  target.updatedAt = target.lastRenewAt;
  db.interactions.unshift({
    id: `interaction-renew-${Date.now()}`,
    customerId: target.customerId,
    salesId: target.assignedSalesId || operatorId,
    channel: '手动记录',
    type: '续费记录',
    summary: `${target.membershipName}已续费`,
    content: `新的会员权益有效期至${target.expireAt}`,
    result: '成功跟进',
    createdAt: target.updatedAt,
    relatedId: target.id
  });
  return target;
}

export async function applyMembershipRenewalFromPayment(id: string, months = 12, operatorId = 'system') {
  const { mockDB } = await getDemoRuntime();
  const target = mockDB.memberships.find((membership) => membership.id === id);
  if (!target) return wait(null);
  return wait(applyMembershipRenewal(mockDB, target, months, operatorId));
}

export async function getExpiringMemberships(days = 30) {
  if (isBackendApiEnabled()) {
    const memberships = await unwrapApiResponse(apiRequest<Membership[]>('/api/memberships'));
    return memberships.filter((membership) => {
      const left = dayjs(membership.expireAt).diff(dayjs(), 'day');
      return left <= days && left >= 0;
    });
  }
  const { mockDB } = await getDemoRuntime();
  const user = await getDemoCurrentUser();
  const list = scopedMemberships(mockDB, user).filter((membership) => {
    const left = dayjs(membership.expireAt).diff(dayjs(), 'day');
    return left <= days && left >= 0;
  });
  return wait(list);
}

export async function generateMembershipExpiryTasks() {
  if (isBackendApiEnabled()) {
    return unwrapApiResponse(apiRequest<FollowTask[]>('/api/memberships/expiry-tasks/generate', { method: 'POST' }));
  }
  const { mockDB } = await getDemoRuntime();
  const user = await getDemoCurrentUser();
  if (!canGenerateMembershipTasks(user)) return wait([]);
  const generated: FollowTask[] = [];
  const startedAt = dayjs().format('YYYY-MM-DD HH:mm:ss');
  let candidateCount = 0;
  let skippedDuplicateCount = 0;
  let missingNodeCount = 0;
  const existed = new Set(mockDB.followTasks.map((task) => `${task.customerId}-${task.nodeId}-${task.membershipId || ''}`));
  scopedMemberships(mockDB, user).forEach((membership) => {
    if (!canAccessMembership(mockDB, user, membership)) return;
    const customer = mockDB.customers.find((item) => item.id === membership.customerId);
    if (!customer?.salesId) return;
    const daysLeft = dayjs(membership.expireAt).diff(dayjs(), 'day');
    if (daysLeft > 30 || daysLeft < -30) return;
    candidateCount += 1;
    const nodeId = daysLeft < 0 ? (daysLeft <= -30 ? 'node-member-expired-30' : 'node-member-expired-7') : daysLeft <= 1 ? 'node-member-expire-1' : daysLeft <= 7 ? 'node-member-expire-7' : daysLeft <= 15 ? 'node-member-expire-15' : 'node-member-expire-30';
    const node = mockDB.followNodes.find((item) => item.id === nodeId);
    if (!node) {
      missingNodeCount += 1;
      return;
    }
    if (existed.has(`${customer.id}-${nodeId}-${membership.id}`)) {
      skippedDuplicateCount += 1;
      return;
    }
    const task: FollowTask = {
      id: `task-renew-gen-${Date.now()}-${generated.length}`,
      customerId: customer.id,
      nodeId,
      source: '会员到期触发',
      status: daysLeft < 0 ? '已逾期' : '待跟进',
      dueAt: daysLeft < 0
        ? dayjs().hour(12).format('YYYY-MM-DD HH:mm:ss')
        : dayjs().hour(daysLeft <= 7 ? 12 : 18).format('YYYY-MM-DD HH:mm:ss'),
      createdAt: dayjs().format('YYYY-MM-DD HH:mm:ss'),
      assignedSalesId: customer.salesId,
      storeId: customer.storeId,
      priority: customer.totalSpend > 50000 || daysLeft <= 7 ? '高' : '中',
      recommendedScriptId: node.scriptTemplateId,
      membershipId: membership.id,
      recommendedRenewalPlan: membership.membershipName,
      aiSuggestion: generateAiSuggestion(customer, mockDB.posOrders, mockDB.interactions, mockDB.ticNoteRecords, mockDB.knowledgeItems, undefined, mockDB.memberships, mockDB.paymentOrders, mockDB.smsConsents)
    };
    if (!mockDB.followTasks.some((item) => getFollowTaskIdentity(item) === getFollowTaskIdentity(task) && !['已完成', '已取消'].includes(item.status))) {
      mockDB.followTasks.unshift(task);
      generated.push(task);
    }
  });
  mockDB.taskGenerationRuns.unshift({
    id: `task-gen-run-membership_expiry-${Date.now()}-${mockDB.taskGenerationRuns.length + 1}`,
    generationType: 'membership_expiry',
    triggerSource: 'manual',
    status: generated.length > 0 && (skippedDuplicateCount > 0 || missingNodeCount > 0) ? 'partial_success' : generated.length > 0 ? 'success' : 'skipped',
    operatorId: user?.id || 'demo',
    operatorRole: user?.role || 'sales',
    storeId: user?.storeId,
    scope: user?.role === 'store_manager' ? 'store' : 'all',
    candidateCount,
    generatedCount: generated.length,
    skippedDuplicateCount,
    skippedOutOfScopeCount: 0,
    missingNodeCount,
    idempotencyKeys: generated.map(getFollowTaskIdentity),
    startedAt,
    finishedAt: dayjs().format('YYYY-MM-DD HH:mm:ss')
  });
  return wait(generated);
}

export async function updateMembershipStatus(id: string, status: MembershipStatus) {
  return updateMembership(id, { status });
}

export const membershipService = {
  getMemberships,
  getMembershipsPage,
  getCustomerMembership,
  createMembership,
  updateMembership,
  renewMembership,
  getExpiringMemberships,
  generateMembershipExpiryTasks,
  updateMembershipStatus
};
