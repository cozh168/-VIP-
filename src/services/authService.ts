import { Role, User } from '../types';
import { isProductionMode } from '../utils/appMode';
import { apiRequest, clearApiToken, getApiToken, isBackendApiEnabled, setApiToken, unwrapApiResponse } from './apiClient';
import { wait } from './timing';

const SESSION_USER_KEY = 'laoyou-vip-current-user-id';

async function getDemoData() {
  return import('./demoDataGateway');
}

async function getStoredUser() {
  const storedUserId = window.localStorage.getItem(SESSION_USER_KEY);
  const { users, mockSession } = await getDemoData();
  const storedUser = storedUserId ? users.find((item) => item.id === storedUserId) : undefined;
  if (storedUser) {
    mockSession.currentUser = storedUser;
    return storedUser;
  }
  mockSession.currentUser = null;
  return null;
}

export async function login(role: Role, userId?: string, password?: string) {
  if (isProductionMode() && !password?.trim()) {
    throw new Error('正式模式必须输入登录密码');
  }
  if (isBackendApiEnabled()) {
    const data = await unwrapApiResponse(apiRequest<{ token: string; user: User }>('/api/auth/login', {
      method: 'POST',
      auth: false,
      body: { role, userId, password }
    }));
    setApiToken(data.token);
    return data.user;
  }
  const { users, mockSession } = await getDemoData();
  const user = (userId ? users.find((item) => item.id === userId) : users.find((item) => item.role === role)) || users[0];
  mockSession.currentUser = user;
  window.localStorage.setItem(SESSION_USER_KEY, user.id);
  return wait(user);
}

export async function logout() {
  if (isBackendApiEnabled()) {
    clearApiToken();
    window.localStorage.removeItem(SESSION_USER_KEY);
    return wait(true);
  }
  const { mockSession } = await getDemoData();
  mockSession.currentUser = null;
  window.localStorage.removeItem(SESSION_USER_KEY);
  return wait(true);
}

export async function getCurrentUser(): Promise<User | null> {
  if (isBackendApiEnabled()) {
    if (!getApiToken()) return null;
    try {
      return await unwrapApiResponse(apiRequest<User>('/api/auth/me'));
    } catch {
      clearApiToken();
      return null;
    }
  }
  return wait(await getStoredUser());
}

export async function changePassword(currentPassword: string, newPassword: string) {
  if (isBackendApiEnabled()) {
    return unwrapApiResponse(apiRequest<User>('/api/auth/change-password', {
      method: 'POST',
      body: { currentPassword, newPassword }
    }));
  }
  const user = await getStoredUser();
  if (!user) throw new Error('未登录，无法修改密码');
  user.mustChangePassword = false;
  return wait(user);
}

export const authService = { login, logout, getCurrentUser, changePassword };
