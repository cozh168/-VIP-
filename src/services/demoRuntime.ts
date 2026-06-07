import { Customer, User } from '../types';
import { buildCustomerTemplateContext } from '../utils/templateContext';

let demoDataPromise: Promise<typeof import('./demoDataGateway')> | undefined;

export async function getDemoRuntime() {
  demoDataPromise ||= import('./demoDataGateway');
  return demoDataPromise;
}

export async function getDemoCurrentUser() {
  const { mockSession } = await getDemoRuntime();
  return mockSession.currentUser;
}

export function scopeCustomersForUser(customers: Customer[], user: User | null | undefined) {
  if (!user) return [];
  if (['boss', 'admin', 'system_admin', 'finance'].includes(user.role)) return customers;
  if (['store_manager', 'frontdesk'].includes(user.role)) return customers.filter((customer) => customer.storeId === user.storeId);
  if (user.role === 'sales') return customers.filter((customer) => customer.salesId === user.id);
  return customers;
}

export async function getDemoScopedCustomers() {
  const { mockDB, mockSession } = await getDemoRuntime();
  return scopeCustomersForUser(mockDB.customers, mockSession.currentUser);
}

export async function getDemoScopedTasks() {
  const { mockDB, mockSession } = await getDemoRuntime();
  const user = mockSession.currentUser;
  if (!user) return [];
  if (['boss', 'admin', 'system_admin', 'finance'].includes(user.role)) return mockDB.followTasks;
  if (user.role === 'store_manager') return mockDB.followTasks.filter((task) => task.storeId === user.storeId);
  if (user.role === 'sales') return mockDB.followTasks.filter((task) => task.assignedSalesId === user.id);
  return mockDB.followTasks.filter((task) => task.storeId === user.storeId);
}

export async function buildDemoTemplateContext(customerId: string) {
  const { mockDB } = await getDemoRuntime();
  return buildCustomerTemplateContext(mockDB, customerId, {}, { storePhoneFallback: '0571-88886666' });
}
