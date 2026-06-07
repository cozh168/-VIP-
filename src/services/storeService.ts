import { Store } from '../types';
import { apiRequest, getApiToken, isBackendApiEnabled, unwrapApiResponse } from './apiClient';
import { wait } from './timing';

async function getDemoData() {
  return import('./demoDataGateway');
}

export async function getStores() {
  if (isBackendApiEnabled() && !getApiToken()) return wait([]);
  if (isBackendApiEnabled()) return unwrapApiResponse(apiRequest<Store[]>('/api/stores'));
  const { mockDB } = await getDemoData();
  return wait(mockDB.stores);
}

export async function updateStore(storeId: string, patch: Partial<Store>) {
  if (isBackendApiEnabled()) return unwrapApiResponse(apiRequest<Store | null>(`/api/stores/${storeId}`, { method: 'PATCH', body: patch }));
  const { mockDB } = await getDemoData();
  const target = mockDB.stores.find((item) => item.id === storeId);
  if (target) Object.assign(target, patch);
  return wait(target || null);
}

export const storeService = { getStores, updateStore };
