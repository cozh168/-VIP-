import { FollowNode, Membership, PaymentOrder, Store, User } from '../types';
import { apiRequest, isBackendApiEnabled, unwrapApiResponse } from './apiClient';
import { getDemoRuntime, scopeCustomersForUser } from './demoRuntime';
import { wait } from './timing';

export interface FollowTaskContextData {
  nodes: FollowNode[];
  memberships: Membership[];
  payments: PaymentOrder[];
  stores: Store[];
  users: User[];
}

export async function getFollowTaskContext() {
  if (isBackendApiEnabled()) return unwrapApiResponse(apiRequest<FollowTaskContextData>('/api/follow-task-context'));
  const { mockDB, mockSession } = await getDemoRuntime();
  const user = mockSession.currentUser;
  const customers = scopeCustomersForUser(mockDB.customers, user);
  const customerIds = new Set(customers.map((item) => item.id));
  const storeIds = new Set(customers.map((item) => item.storeId));
  const scopedTasks = !user
    ? []
    : ['boss', 'admin', 'system_admin', 'finance'].includes(user.role)
      ? mockDB.followTasks
      : user.role === 'store_manager'
        ? mockDB.followTasks.filter((task) => task.storeId === user.storeId)
        : user.role === 'sales'
          ? mockDB.followTasks.filter((task) => task.assignedSalesId === user.id)
          : mockDB.followTasks.filter((task) => task.storeId === user.storeId);
  const userIds = new Set(scopedTasks.map((task) => task.assignedSalesId));
  if (user?.storeId) storeIds.add(user.storeId);
  if (user?.id) userIds.add(user.id);
  const users = !user || ['boss', 'admin', 'finance', 'system_admin'].includes(user.role)
    ? mockDB.users
    : user.role === 'store_manager' || user.role === 'frontdesk'
      ? mockDB.users.filter((item) => item.storeId === user.storeId || item.id === user.id)
      : mockDB.users.filter((item) => userIds.has(item.id));
  const stores = !user || ['boss', 'admin', 'finance', 'system_admin'].includes(user.role)
    ? mockDB.stores
    : mockDB.stores.filter((item) => storeIds.has(item.id));
  return wait({
    nodes: mockDB.followNodes,
    memberships: mockDB.memberships.filter((item) => customerIds.has(item.customerId)),
    payments: mockDB.paymentOrders.filter((item) => customerIds.has(item.customerId)),
    stores,
    users
  });
}

export const followTaskContextService = { getFollowTaskContext };
