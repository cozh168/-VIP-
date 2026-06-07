import dayjs from 'dayjs';
import { Customer, FollowTask } from '../types';
import { generateAiSuggestion } from '../utils/aiSuggestion';
import { getMembershipDaysLeft } from '../utils/membership';
import { createOperationAudit } from './auditService';
import { createTask } from './followTaskService';
import { apiRequest, isBackendApiEnabled, unwrapApiResponse } from './apiClient';
import { getDemoRuntime } from './demoRuntime';
import { wait } from './timing';

export async function notifySalesArrival(customer: Customer) {
  if (isBackendApiEnabled()) return unwrapApiResponse(apiRequest<{ task: FollowTask; created: boolean } | null>('/api/reception/arrival', { method: 'POST', body: { customerId: customer.id } }));
  if (!customer.salesId) return wait(null);
  const { mockDB } = await getDemoRuntime();

  const activeArrivalTask = mockDB.followTasks.find(
    (task) => task.customerId === customer.id && task.source === '前台到店通知' && !['已完成', '已取消'].includes(task.status)
  );
  if (activeArrivalTask) return wait({ task: activeArrivalTask, created: false });

  const now = dayjs().format('YYYY-MM-DD HH:mm:ss');
  const node = mockDB.followNodes.find((item) => item.id === 'node-manual') || mockDB.followNodes[0];
  const membership = mockDB.memberships.find((item) => item.customerId === customer.id);
  const membershipDaysLeft = getMembershipDaysLeft(membership);

  mockDB.interactions.unshift({
    id: `interaction-frontdesk-${Date.now()}`,
    customerId: customer.id,
    salesId: customer.salesId,
    channel: '到店',
    type: '到店接待',
    summary: '前台已通知专属销售客户到店',
    content: `${customer.name} 已到店，请确认接待并关注忌口、座位、停车和会员权益状态。`,
    createdAt: now
  });

  const task: FollowTask = {
    id: `task-frontdesk-${customer.id}-${Date.now()}`,
    customerId: customer.id,
    nodeId: node.id,
    source: '前台到店通知',
    status: '待跟进',
    dueAt: dayjs().add(30, 'minute').format('YYYY-MM-DD HH:mm:ss'),
    createdAt: now,
    assignedSalesId: customer.salesId,
    storeId: customer.storeId,
    priority: customer.riskLevel === '高风险' || (membershipDaysLeft !== undefined && membershipDaysLeft <= 7) ? '高' : '中',
    lastInteractionSummary: '客户已到店，前台请求销售确认接待',
    recommendedScriptId: node.scriptTemplateId,
    aiSuggestion: generateAiSuggestion(customer, mockDB.posOrders, mockDB.interactions, mockDB.ticNoteRecords, mockDB.knowledgeItems)
  };

  const createdTask = await createTask(task);
  createOperationAudit({
    module: '客户运营',
    action: '前台通知销售到店',
    targetType: '客户',
    targetId: customer.id,
    targetName: customer.name,
    summary: '客户到店后已生成销售待确认任务',
    storeId: customer.storeId
  });

  return wait({ task: createdTask || task, created: true });
}

export const receptionService = {
  notifySalesArrival
};
