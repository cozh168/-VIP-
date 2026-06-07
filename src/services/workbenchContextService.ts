import { CrmMember, CustomerTransferRecord, InteractionRecord, PosOrder, SmsSendRecord, Store, SyncLog, User } from '../types';
import { apiRequest, isBackendApiEnabled, unwrapApiResponse } from './apiClient';
import { getDemoRuntime, scopeCustomersForUser } from './demoRuntime';
import { wait } from './timing';

export interface WorkbenchContextData {
  orders: PosOrder[];
  interactions: InteractionRecord[];
  smsRecords: SmsSendRecord[];
  syncLogs: SyncLog[];
  crmMembers: CrmMember[];
  transfers: CustomerTransferRecord[];
  stores: Store[];
  users: User[];
}

export async function getWorkbenchContext(): Promise<WorkbenchContextData> {
  if (isBackendApiEnabled()) return unwrapApiResponse(apiRequest<WorkbenchContextData>('/api/workbench/context'));
  const { mockDB, mockSession } = await getDemoRuntime();
  const user = mockSession.currentUser;
  const customers = scopeCustomersForUser(mockDB.customers, user);
  const customerIds = new Set(customers.map((customer) => customer.id));
  const storeIds = new Set(customers.map((customer) => customer.storeId));
  if (user?.storeId) storeIds.add(user.storeId);
  const canViewAll = !user || ['boss', 'admin', 'finance', 'system_admin'].includes(user.role);
  const canViewLogs = !user || ['boss', 'admin', 'store_manager', 'finance', 'system_admin'].includes(user.role);
  const users = canViewAll
    ? mockDB.users
    : ['store_manager', 'frontdesk'].includes(user.role)
      ? mockDB.users.filter((item) => item.storeId === user.storeId || item.id === user.id)
      : mockDB.users.filter((item) => item.id === user.id || Boolean(item.storeId && storeIds.has(item.storeId)));
  return wait({
    orders: mockDB.posOrders.filter((order) => customerIds.has(order.customerId)),
    interactions: mockDB.interactions.filter((interaction) => customerIds.has(interaction.customerId)),
    smsRecords: mockDB.smsSendRecords.filter((record) => customerIds.has(record.customerId)),
    syncLogs: canViewLogs ? mockDB.syncLogs : [],
    crmMembers: mockDB.crmMembers.filter((member) => canViewAll || customerIds.has(member.customerId || '') || storeIds.has(member.storeId)),
    transfers: mockDB.customerTransfers.filter((record) => customerIds.has(record.customerId)),
    stores: canViewAll ? mockDB.stores : mockDB.stores.filter((store) => storeIds.has(store.id)),
    users
  });
}

export const workbenchContextService = {
  getWorkbenchContext
};
