import dayjs from 'dayjs';
import { Channel, FollowResult, FollowTask, FollowTaskStatus, InteractionRecord, ManagerTaskActionPayload, PageResult, TaskGenerationRun, User } from '../types';
import { generateAiSuggestion } from '../utils/aiSuggestion';
import { dedupeFollowTasks, getFollowTaskIdentity, generateFollowTasks } from '../utils/taskEngine';
import { calculateRiskLevel } from '../utils/risk';
import { apiRequest, isBackendApiEnabled, toList, toPageResult, unwrapApiResponse } from './apiClient';
import { canTransitionTaskStatus, resultStatusMap, terminalTaskStatuses, validateTaskCompletion } from '../utils/taskStateMachine';
import { getDemoCurrentUser, getDemoRuntime, getDemoScopedTasks } from './demoRuntime';
import { wait } from './timing';

export interface TaskQuery {
  page?: number;
  pageSize?: number;
  status?: FollowTaskStatus;
  nodeId?: string;
  keyword?: string;
  storeId?: string;
  salesId?: string;
}

type DemoDB = Awaited<ReturnType<typeof getDemoRuntime>>['mockDB'];

function refreshOverdueStatuses(db: DemoDB) {
  const now = dayjs();
  db.followTasks.forEach((task) => {
    if (!terminalTaskStatuses.includes(task.status) && dayjs(task.dueAt).isBefore(now) && task.status !== '已逾期') {
      task.status = '已逾期';
    }
  });
}

function canManageTask(task: FollowTask, user: User | null | undefined) {
  if (!user) return false;
  if (['boss', 'admin', 'system_admin'].includes(user.role)) return true;
  if (user.role === 'store_manager') return task.storeId === user.storeId;
  if (user.role === 'sales') return task.assignedSalesId === user.id;
  return false;
}

async function auditTaskBlocked(task: FollowTask, summary: string, before?: string, after?: string) {
  const { createOperationAudit } = await import('./auditService');
  createOperationAudit({
    module: '跟进任务',
    action: '任务操作拦截',
    targetType: '任务',
    targetId: task.id,
    targetName: task.source,
    before,
    after,
    summary,
    result: '拦截',
    storeId: task.storeId
  });
}

export async function getTasks(query: TaskQuery = {}) {
  if (isBackendApiEnabled()) {
    const data = await unwrapApiResponse(apiRequest<FollowTask[] | PageResult<FollowTask>>('/api/follow-tasks', { query }));
    return toList(data);
  }
  const { mockDB } = await getDemoRuntime();
  refreshOverdueStatuses(mockDB);
  let list = dedupeFollowTasks(await getDemoScopedTasks());
  if (query.status) list = list.filter((task) => task.status === query.status);
  if (query.nodeId) list = list.filter((task) => task.nodeId === query.nodeId);
  if (query.storeId) list = list.filter((task) => task.storeId === query.storeId);
  if (query.salesId) list = list.filter((task) => task.assignedSalesId === query.salesId);
  if (query.keyword) {
    const keyword = query.keyword.trim();
    list = list.filter((task) => {
      const customer = mockDB.customers.find((item) => item.id === task.customerId);
      return customer?.name.includes(keyword) || customer?.phone.includes(keyword);
    });
  }
  const sorted = list.sort((a, b) => dayjs(a.dueAt).valueOf() - dayjs(b.dueAt).valueOf());
  return wait(query.page || query.pageSize ? toPageResult(sorted, query.page || 1, query.pageSize || 20).list : sorted);
}

export async function getTasksPage(query: TaskQuery = {}) {
  if (isBackendApiEnabled()) {
    const data = await unwrapApiResponse(apiRequest<FollowTask[] | PageResult<FollowTask>>('/api/follow-tasks', { query: { ...query, page: query.page || 1, pageSize: query.pageSize || 20 } }));
    return toPageResult(data, Number(query.page || 1), Number(query.pageSize || 20));
  }
  const list = await getTasks({ ...query, page: undefined, pageSize: undefined });
  return wait(toPageResult(list, query.page || 1, query.pageSize || 20));
}

function canGenerateServiceTasks(user: User | null | undefined) {
  return Boolean(user && ['boss', 'admin', 'store_manager', 'system_admin'].includes(user.role));
}

function scopedTaskCustomers(db: DemoDB, user: User | null | undefined) {
  if (!user) return [];
  if (['boss', 'admin', 'system_admin'].includes(user.role)) return db.customers;
  if (user.role === 'store_manager') return db.customers.filter((customer) => customer.storeId === user.storeId);
  return [];
}

function canCompleteTask(task: FollowTask, user: User | null | undefined) {
  return Boolean(user && user.role === 'sales' && task.assignedSalesId === user.id);
}

export async function createTask(task: FollowTask) {
  if (isBackendApiEnabled()) return unwrapApiResponse(apiRequest<FollowTask>('/api/follow-tasks', { method: 'POST', body: task }));
  const { mockDB } = await getDemoRuntime();
  const identity = getFollowTaskIdentity(task);
  const existed = mockDB.followTasks.find((item) => getFollowTaskIdentity(item) === identity && !['已完成', '已取消'].includes(item.status));
  if (existed) return wait(existed);
  mockDB.followTasks.unshift(task);
  const { createOperationAudit } = await import('./auditService');
  createOperationAudit({
    module: '跟进任务',
    action: '创建任务',
    targetType: '任务',
    targetId: task.id,
    targetName: task.source,
    after: task.status,
    summary: `已创建${task.source}任务`,
    storeId: task.storeId
  });
  return wait(task);
}

export async function updateTask(taskId: string, patch: Partial<FollowTask>) {
  if (isBackendApiEnabled()) return unwrapApiResponse(apiRequest<FollowTask | null>(`/api/follow-tasks/${taskId}`, { method: 'PATCH', body: patch }));
  const { mockDB } = await getDemoRuntime();
  const user = await getDemoCurrentUser();
  const target = mockDB.followTasks.find((task) => task.id === taskId);
  if (!target) return wait(null);
  if (!canManageTask(target, user)) {
    await auditTaskBlocked(target, '当前角色没有权限修改该任务', target.status, patch.status);
    return wait(null);
  }
  if (patch.status && !canTransitionTaskStatus(target.status, patch.status)) {
    await auditTaskBlocked(target, `不允许从“${target.status}”流转到“${patch.status}”`, target.status, patch.status);
    return wait(null);
  }
  const before = target.status;
  Object.assign(target, patch);
  if (patch.status && patch.status !== before) {
    const { createOperationAudit } = await import('./auditService');
    createOperationAudit({
      module: '跟进任务',
      action: '更新任务状态',
      targetType: '任务',
      targetId: target.id,
      targetName: target.source,
      before,
      after: patch.status,
      summary: `任务状态从${before}更新为${patch.status}`,
      storeId: target.storeId
    });
  }
  return wait(target || null);
}

export async function completeTask(
  taskId: string,
  payload: {
    result: FollowResult;
    channel: Channel;
    content: string;
    nextFollowTime?: string;
    ticNoteId?: string;
    smsTemplateId?: string;
    skipSmsSend?: boolean;
    smsSendRecordId?: string;
    sendChannelMessage?: boolean;
  }
) {
  if (isBackendApiEnabled()) {
    return unwrapApiResponse(
      apiRequest<{ task: FollowTask; interaction: InteractionRecord; retryTask?: FollowTask }>(`/api/follow-tasks/${taskId}/complete`, {
        method: 'POST',
        body: {
          result: payload.result,
          channel: payload.channel,
          content: payload.content,
          nextFollowTime: payload.nextFollowTime,
          ticNoteId: payload.ticNoteId,
          smsTemplateId: payload.smsTemplateId,
          smsSendRecordId: payload.smsSendRecordId,
          skipSmsSend: payload.skipSmsSend,
          sendChannelMessage: payload.sendChannelMessage
        }
      })
    );
  }
  const { mockDB } = await getDemoRuntime();
  const user = await getDemoCurrentUser();
  const task = mockDB.followTasks.find((item) => item.id === taskId);
  if (!task) return wait(null);
  if (!canCompleteTask(task, user)) return wait(null);
  if (terminalTaskStatuses.includes(task.status)) {
    await auditTaskBlocked(task, `终态任务不能重复提交跟进结果：${task.status}`, task.status);
    return wait(null);
  }
  const now = dayjs().format('YYYY-MM-DD HH:mm:ss');
  const beforeStatus = task.status;
  const validation = validateTaskCompletion(task, payload);
  const nextStatus = validation.nextStatus || resultStatusMap[payload.result];
  if (!validation.ok) {
    await auditTaskBlocked(task, validation.reason || '任务状态流转校验未通过', beforeStatus, nextStatus);
    return wait(null);
  }
  if (payload.smsSendRecordId) {
    if (payload.channel !== '短信') {
      await auditTaskBlocked(task, '只有短信渠道可以关联短信发送记录', beforeStatus, nextStatus);
      return wait(null);
    }
    const smsRecord = mockDB.smsSendRecords.find((item) => item.id === payload.smsSendRecordId);
    if (!smsRecord || smsRecord.customerId !== task.customerId || !['sent', 'delivered'].includes(smsRecord.status)) {
      await auditTaskBlocked(task, '短信记录未发送成功，不能作为完成跟进证据', beforeStatus, nextStatus);
      return wait(null);
    }
  }
  if (!canTransitionTaskStatus(beforeStatus, nextStatus)) {
    await auditTaskBlocked(task, `不允许从“${beforeStatus}”提交为“${nextStatus}”`, beforeStatus, nextStatus);
    return wait(null);
  }
  task.status = nextStatus;
  task.result = payload.result;
  task.completedAt = payload.result === '成功跟进' ? now : undefined;
  task.remark = payload.content;

  const interaction: InteractionRecord = {
    id: `interaction-${Date.now()}`,
    customerId: task.customerId,
    taskId,
    salesId: task.assignedSalesId,
    channel: payload.channel,
    type: payload.channel === '企业微信' ? '企微消息' : payload.channel === '短信' ? '短信记录' : payload.channel === '电话' ? '电话记录' : '跟进记录',
    summary: `${payload.channel}：${payload.result}`,
    content: payload.content,
    result: payload.result,
    createdAt: now,
    relatedId: payload.ticNoteId || (payload.channel === '短信' ? payload.smsSendRecordId : undefined)
  };
  mockDB.interactions.unshift(interaction);

  if (payload.channel === '企业微信' && payload.sendChannelMessage) {
    mockDB.wecomMessages.unshift({
      id: `wecom-msg-${Date.now()}`,
      customerId: task.customerId,
      salesId: task.assignedSalesId,
      content: payload.content,
      status: '已发送',
      sentAt: now
    });
  }

  if (payload.channel === '短信' && payload.sendChannelMessage && !payload.skipSmsSend && !payload.smsSendRecordId) {
    const { sendSmsMessage } = await import('./smsService');
    await sendSmsMessage({
      customerId: task.customerId,
      taskId,
      templateId: payload.smsTemplateId,
      content: payload.content,
      variables: {}
    });
  }

  const customer = mockDB.customers.find((item) => item.id === task.customerId);
  if (customer) customer.riskLevel = calculateRiskLevel(customer, mockDB.interactions, mockDB.posOrders);

  if (payload.result === '需再跟进' || payload.result === '无回应') {
    await createRetryTask(task.customerId, payload.nextFollowTime || dayjs().add(2, 'day').hour(18).format('YYYY-MM-DD HH:mm:ss'));
  }

  const { createOperationAudit } = await import('./auditService');
  createOperationAudit({
    module: '跟进任务',
    action: '完成/更新跟进',
    targetType: '任务',
    targetId: task.id,
    targetName: task.source,
    before: beforeStatus,
    after: task.status,
    summary: `${payload.channel}跟进结果：${payload.result}`,
    storeId: task.storeId
  });

  return wait({ task, interaction });
}

export async function generateTasks() {
  if (isBackendApiEnabled()) return unwrapApiResponse(apiRequest<FollowTask[]>('/api/follow-tasks/generate', { method: 'POST' }));
  const { mockDB } = await getDemoRuntime();
  const user = await getDemoCurrentUser();
  if (!canGenerateServiceTasks(user)) return wait([]);
  const startedAt = dayjs().format('YYYY-MM-DD HH:mm:ss');
  const customers = scopedTaskCustomers(mockDB, user);
  const generated = generateFollowTasks(
    customers,
    mockDB.followNodes,
    mockDB.interactions,
    mockDB.ticNoteRecords,
    mockDB.posOrders,
    mockDB.memberships,
    mockDB.paymentOrders,
    mockDB.smsConsents,
    mockDB.knowledgeItems
  );
  const { generateMembershipExpiryTasks } = await import('./membershipService');
  const membershipGenerated = await generateMembershipExpiryTasks();
  const existed = new Set(mockDB.followTasks.map(getFollowTaskIdentity));
  let insertedCount = 0;
  const insertedIdentities: string[] = [];
  generated.forEach((task) => {
    const identity = getFollowTaskIdentity(task);
    if (!existed.has(identity)) {
      mockDB.followTasks.unshift(task);
      existed.add(identity);
      insertedCount += 1;
      insertedIdentities.push(identity);
    }
  });
  mockDB.followTasks = dedupeFollowTasks(mockDB.followTasks);
  mockDB.taskGenerationRuns.unshift({
    id: `task-gen-run-service_nodes-${Date.now()}-${mockDB.taskGenerationRuns.length + 1}`,
    generationType: 'service_nodes',
    triggerSource: 'manual',
    status: insertedCount > 0 && insertedCount < generated.length ? 'partial_success' : insertedCount > 0 ? 'success' : 'skipped',
    operatorId: user?.id || 'demo',
    operatorRole: user?.role || 'sales',
    storeId: user?.storeId,
    scope: user?.role === 'store_manager' ? 'store' : 'all',
    candidateCount: customers.length,
    generatedCount: insertedCount,
    skippedDuplicateCount: Math.max(generated.length - insertedCount, 0),
    skippedOutOfScopeCount: 0,
    missingNodeCount: 0,
    idempotencyKeys: insertedIdentities,
    startedAt,
    finishedAt: dayjs().format('YYYY-MM-DD HH:mm:ss')
  });
  const { createOperationAudit } = await import('./auditService');
  createOperationAudit({
    module: '跟进任务',
    action: '生成服务节点任务',
    targetType: '任务',
    after: `${dedupeFollowTasks([...generated, ...membershipGenerated]).length}个`,
    summary: '系统已按当前角色数据范围校验服务节点、会员到期、支付和沟通任务',
    result: '成功'
  });
  return wait(dedupeFollowTasks([...generated, ...membershipGenerated]));
}

export async function getTaskGenerationRuns() {
  if (isBackendApiEnabled()) return unwrapApiResponse(apiRequest<TaskGenerationRun[]>('/api/follow-tasks/generation-runs'));
  const { mockDB } = await getDemoRuntime();
  const user = await getDemoCurrentUser();
  if (!canGenerateServiceTasks(user)) return wait([]);
  return wait(
    (mockDB.taskGenerationRuns || [])
      .filter((run) => user?.role !== 'store_manager' || run.storeId === user.storeId)
      .sort((a, b) => dayjs(b.startedAt).valueOf() - dayjs(a.startedAt).valueOf())
  );
}

export async function delayTask(taskId: string, nextTime: string) {
  if (isBackendApiEnabled()) return unwrapApiResponse(apiRequest<FollowTask | null>(`/api/follow-tasks/${taskId}/delay`, { method: 'POST', body: { nextTime } }));
  const { mockDB } = await getDemoRuntime();
  const task = mockDB.followTasks.find((item) => item.id === taskId);
  if (!task) return wait(null);
  if (terminalTaskStatuses.includes(task.status)) {
    await auditTaskBlocked(task, `终态任务不能延期：${task.status}`, task.status);
    return wait(null);
  }
  if (!dayjs(nextTime).isValid() || dayjs(nextTime).isBefore(dayjs())) {
    await auditTaskBlocked(task, '延期时间不能早于当前时间', task.dueAt, nextTime);
    return wait(null);
  }
  const beforeDueAt = task.dueAt;
  const updated = await updateTask(taskId, { dueAt: nextTime, status: '需再跟进' });
  if (updated) {
    const { createOperationAudit } = await import('./auditService');
    createOperationAudit({
      module: '跟进任务',
      action: '延期跟进任务',
      targetType: '任务',
      targetId: task.id,
      targetName: task.source,
      before: beforeDueAt,
      after: nextTime,
      summary: `任务已延期到${nextTime}`,
      storeId: task.storeId
    });
  }
  return updated;
}

export async function handleManagerAction(taskId: string, payload: ManagerTaskActionPayload) {
  if (isBackendApiEnabled()) {
    return unwrapApiResponse(apiRequest<{ task: FollowTask; interaction: InteractionRecord }>(`/api/follow-tasks/${taskId}/manager-action`, { method: 'POST', body: payload }));
  }
  const { mockDB } = await getDemoRuntime();
  const user = await getDemoCurrentUser();
  const task = mockDB.followTasks.find((item) => item.id === taskId);
  if (!task) return wait(null);
  if (!user || !['boss', 'admin', 'store_manager', 'system_admin'].includes(user.role) || (user.role === 'store_manager' && task.storeId !== user.storeId)) {
    await auditTaskBlocked(task, '当前角色不能督办或处理该任务', task.status);
    return wait(null);
  }
  const reason = payload.reason.trim();
  if (reason.length < 8 || terminalTaskStatuses.includes(task.status)) {
    await auditTaskBlocked(task, terminalTaskStatuses.includes(task.status) ? `终态任务不能继续督办或处理：${task.status}` : '督办或处理原因至少8个字', task.status);
    return wait(null);
  }
  if (payload.nextDueAt && (!dayjs(payload.nextDueAt).isValid() || !dayjs(payload.nextDueAt).isAfter(dayjs()))) {
    await auditTaskBlocked(task, '重新指定的截止时间必须晚于当前时间', task.dueAt, payload.nextDueAt);
    return wait(null);
  }
  if (payload.action === '退回销售处理' && task.status !== '等待店长处理') {
    await auditTaskBlocked(task, '只有等待店长处理的任务才能退回销售继续处理', task.status, '待跟进');
    return wait(null);
  }

  const before = `${task.status} / ${task.dueAt}`;
  const now = dayjs().format('YYYY-MM-DD HH:mm:ss');
  if (payload.action === '督办销售') {
    task.priority = '高';
    task.lastInteractionSummary = `管理督办：${reason}`;
  } else if (payload.action === '退回销售处理') {
    task.status = payload.nextDueAt ? '需再跟进' : '待跟进';
    task.dueAt = payload.nextDueAt || dayjs().add(1, 'day').hour(18).minute(0).second(0).format('YYYY-MM-DD HH:mm:ss');
    task.lastInteractionSummary = `店长退回销售处理：${reason}`;
  } else if (payload.action === '店长已处理') {
    task.status = '已完成';
    task.completedAt = now;
    task.result = '成功跟进';
    task.remark = reason;
    task.lastInteractionSummary = `店长已处理：${reason}`;
  } else {
    task.status = '已取消';
    task.remark = reason;
    task.lastInteractionSummary = `管理取消任务：${reason}`;
  }

  const interaction: InteractionRecord = {
    id: `interaction-manager-${Date.now()}`,
    customerId: task.customerId,
    taskId,
    salesId: task.assignedSalesId,
    channel: '手动记录',
    type: '系统事件',
    summary: payload.action,
    content: reason,
    result: payload.action === '店长已处理' ? '成功跟进' : payload.action === '取消任务' ? '客户拒绝' : '需再跟进',
    createdAt: now,
    relatedId: task.id
  };
  mockDB.interactions.unshift(interaction);

  const customer = mockDB.customers.find((item) => item.id === task.customerId);
  if (customer) customer.riskLevel = calculateRiskLevel(customer, mockDB.interactions, mockDB.posOrders);

  const { createOperationAudit } = await import('./auditService');
  createOperationAudit({
    module: '跟进任务',
    action: payload.action,
    targetType: '任务',
    targetId: task.id,
    targetName: task.source,
    before,
    after: `${task.status} / ${task.dueAt}`,
    summary: reason,
    storeId: task.storeId
  });
  return wait({ task, interaction });
}

export async function createRetryTask(customerId: string, dueAt: string) {
  if (isBackendApiEnabled()) return unwrapApiResponse(apiRequest<FollowTask | null>('/api/follow-tasks/retry', { method: 'POST', body: { customerId, dueAt } }));
  const { mockDB } = await getDemoRuntime();
  const customer = mockDB.customers.find((item) => item.id === customerId);
  const node = mockDB.followNodes.find((item) => item.id === 'node-manual') || mockDB.followNodes[0];
  if (!customer || !customer.salesId) return wait(null);
  const task: FollowTask = {
    id: `task-retry-${Date.now()}`,
    customerId,
    nodeId: node.id,
    source: '销售手动创建',
    status: '待跟进',
    dueAt,
    createdAt: dayjs().format('YYYY-MM-DD HH:mm:ss'),
    assignedSalesId: customer.salesId,
    storeId: customer.storeId,
    priority: customer.riskLevel === '高风险' ? '高' : '中',
    recommendedScriptId: node.scriptTemplateId,
    aiSuggestion: generateAiSuggestion(customer, mockDB.posOrders, mockDB.interactions, mockDB.ticNoteRecords, mockDB.knowledgeItems)
  };
  return createTask(task);
}

export const followTaskService = {
  getTasks,
  getTasksPage,
  createTask,
  updateTask,
  completeTask,
  generateTasks,
  getTaskGenerationRuns,
  delayTask,
  handleManagerAction,
  createRetryTask
};
