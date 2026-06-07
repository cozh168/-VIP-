import { User } from '../types';
import { apiRequest, getApiToken, isBackendApiEnabled, unwrapApiResponse } from './apiClient';
import { wait } from './timing';

async function getDemoData() {
  return import('./demoDataGateway');
}

export async function getUsers(role?: User['role']) {
  if (isBackendApiEnabled() && !getApiToken()) return unwrapApiResponse(apiRequest<User[]>('/api/auth/login-options', { auth: false, query: { role } }));
  if (isBackendApiEnabled()) return unwrapApiResponse(apiRequest<User[]>('/api/users', { query: { role } }));
  const { mockDB } = await getDemoData();
  return wait(role ? mockDB.users.filter((item) => item.role === role) : mockDB.users);
}

export async function updateUser(userId: string, patch: Partial<User>) {
  if (isBackendApiEnabled()) return unwrapApiResponse(apiRequest<User | null>(`/api/users/${userId}`, { method: 'PATCH', body: patch }));
  const { mockDB } = await getDemoData();
  const target = mockDB.users.find((item) => item.id === userId);
  if (target) Object.assign(target, patch);
  return wait(target || null);
}

export async function resetUserPassword(userId: string, newPassword: string, mustChangePassword = true) {
  if (isBackendApiEnabled()) {
    return unwrapApiResponse(apiRequest<User | null>(`/api/users/${userId}/reset-password`, {
      method: 'POST',
      body: { newPassword, mustChangePassword }
    }));
  }
  const { mockDB } = await getDemoData();
  const target = mockDB.users.find((item) => item.id === userId);
  if (target) {
    target.failedLoginCount = 0;
    target.lockedUntil = undefined;
    target.passwordResetAt = new Date().toISOString();
    target.mustChangePassword = mustChangePassword;
  }
  return wait(target || null);
}

export const userService = { getUsers, updateUser, resetUserPassword };
