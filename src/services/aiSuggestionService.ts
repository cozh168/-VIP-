import { AiSuggestion } from '../types';
import { generateAiSuggestion } from '../utils/aiSuggestion';
import { apiRequest, isBackendApiEnabled, unwrapApiResponse } from './apiClient';
import { getDemoRuntime } from './demoRuntime';
import { wait } from './timing';

export async function getAiSuggestion(customerId: string, taskId?: string) {
  if (isBackendApiEnabled()) {
    return unwrapApiResponse(apiRequest<AiSuggestion | null>('/api/ai/suggestions', { query: { customerId, taskId } }));
  }
  const { mockDB } = await getDemoRuntime();
  const customer = mockDB.customers.find((item) => item.id === customerId);
  if (!customer) return wait(null);
  const task = taskId ? mockDB.followTasks.find((item) => item.id === taskId) : mockDB.followTasks.find((item) => item.customerId === customerId);
  return wait(generateAiSuggestion(customer, mockDB.posOrders, mockDB.interactions, mockDB.ticNoteRecords, mockDB.knowledgeItems, task, mockDB.memberships, mockDB.paymentOrders, mockDB.smsConsents));
}

export const aiSuggestionService = {
  getAiSuggestion
};
