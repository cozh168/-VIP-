import dayjs from 'dayjs';
import { Channel, FollowResult, FollowTask, FollowTaskStatus, InteractionRecord, ManagerTaskAction, ManagerTaskActionPayload, SmsSendRecord, User, WecomMessage } from '../../src/types';
import { generateAiSuggestion } from '../../src/utils/aiSuggestion';
import { calculateRiskLevel } from '../../src/utils/risk';
import { getFollowTaskIdentity } from '../../src/utils/taskEngine';
import { canTransitionTaskStatus, terminalTaskStatuses, validateTaskCompletion } from '../../src/utils/taskStateMachine';
import { createAudit } from '../audit';
import { canAccessCustomer } from '../auth';
import { sendSmsProviderMessage, sendWecomProviderMessage } from '../providers/externalProviders';
import { ServerDB } from '../repository';
import { validateSmsSend } from './smsDomain';

export interface CompleteFollowTaskPayload {
  result?: FollowResult;
  channel?: Channel;
  content?: string;
  nextFollowTime?: string;
  ticNoteId?: string;
  smsTemplateId?: string;
  smsSendRecordId?: string;
  skipSmsSend?: boolean;
  sendChannelMessage?: boolean;
}

export type CompleteFollowTaskResult =
  | {
      ok: true;
      task: FollowTask;
      interaction: InteractionRecord;
      retryTask?: FollowTask;
      smsRecord?: SmsSendRecord;
      wecomMessage?: WecomMessage;
    }
  | {
      ok: false;
      httpStatus: number;
      errorCode: 'NOT_FOUND' | 'FORBIDDEN' | 'VALIDATION_ERROR' | 'STATE_TRANSITION_DENIED' | 'PROVIDER_ERROR';
      message: string;
    };

export type FollowTaskWorkflowResult =
  | {
      ok: true;
      task: FollowTask;
      existed?: boolean;
    }
  | {
      ok: false;
      httpStatus: number;
      errorCode: 'NOT_FOUND' | 'FORBIDDEN' | 'VALIDATION_ERROR' | 'STATE_TRANSITION_DENIED';
      message: string;
    };

export type ManagerTaskActionResult =
  | {
      ok: true;
      task: FollowTask;
      interaction: InteractionRecord;
    }
  | {
      ok: false;
      httpStatus: number;
      errorCode: 'NOT_FOUND' | 'FORBIDDEN' | 'VALIDATION_ERROR' | 'STATE_TRANSITION_DENIED';
      message: string;
    };

function normalizeString(value: unknown) {
  return typeof value === 'string' ? value.trim() : '';
}

function isValidFutureTime(value: string) {
  return Boolean(value && dayjs(value).isValid() && dayjs(value).isAfter(dayjs()));
}

function canMaintainCustomer(db: ServerDB, user: User, customerId: string) {
  const customer = db.customers.find((item) => item.id === customerId);
  if (!customer || !canAccessCustomer(user, customer)) return false;
  return ['boss', 'admin', 'store_manager', 'sales', 'system_admin'].includes(user.role);
}

function canManageFollowTask(user: User, task: FollowTask) {
  if (['boss', 'admin', 'system_admin'].includes(user.role)) return true;
  if (user.role === 'store_manager') return task.storeId === user.storeId;
  if (user.role === 'sales') return task.assignedSalesId === user.id;
  return false;
}

function canSuperviseFollowTask(user: User, task: FollowTask) {
  if (['boss', 'admin', 'system_admin'].includes(user.role)) return true;
  return user.role === 'store_manager' && task.storeId === user.storeId;
}

function createTaskBlockedAudit(db: ServerDB, user: User, task: FollowTask, summary: string, before?: string, after?: string) {
  createAudit(db, user, {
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

function parseTaskStatus(value: unknown): FollowTaskStatus | undefined {
  const statuses: FollowTaskStatus[] = ['待跟进', '已完成', '已逾期', '需再跟进', '无回应', '客户拒绝', '已取消', '等待客户回复', '等待店长处理'];
  return statuses.includes(value as FollowTaskStatus) ? (value as FollowTaskStatus) : undefined;
}

function parseManagerTaskAction(value: unknown): ManagerTaskAction | undefined {
  const actions: ManagerTaskAction[] = ['督办销售', '退回销售处理', '店长已处理', '取消任务'];
  return actions.includes(value as ManagerTaskAction) ? (value as ManagerTaskAction) : undefined;
}

function nextStatusForManagerAction(task: FollowTask, action: ManagerTaskAction, nextDueAt?: string): FollowTaskStatus {
  if (action === '督办销售') return task.status;
  if (action === '退回销售处理') return nextDueAt ? '需再跟进' : '待跟进';
  if (action === '店长已处理') return '已完成';
  return '已取消';
}

export function createRetryTask(db: ServerDB, task: FollowTask, dueAt: string) {
  const retryTask: FollowTask = {
    id: `task-srv-retry-${Date.now()}`,
    customerId: task.customerId,
    nodeId: task.nodeId,
    source: '销售手动创建',
    status: '待跟进',
    dueAt,
    createdAt: dayjs().format('YYYY-MM-DD HH:mm:ss'),
    assignedSalesId: task.assignedSalesId,
    storeId: task.storeId,
    priority: task.priority,
    lastInteractionSummary: '上次跟进需要继续处理，系统已生成后续提醒。'
  };
  db.followTasks.unshift(retryTask);
  return retryTask;
}

export function handleManagerTaskActionWorkflow(db: ServerDB, user: User, taskId: string, payload: ManagerTaskActionPayload): ManagerTaskActionResult {
  const task = db.followTasks.find((item) => item.id === taskId);
  if (!task) return { ok: false, httpStatus: 404, errorCode: 'NOT_FOUND', message: '任务不存在' };
  if (!canSuperviseFollowTask(user, task)) {
    return { ok: false, httpStatus: 403, errorCode: 'FORBIDDEN', message: '当前角色不能督办或处理该任务' };
  }
  const action = parseManagerTaskAction(payload.action);
  if (!action) return { ok: false, httpStatus: 422, errorCode: 'VALIDATION_ERROR', message: '店长处理动作不合法' };
  const reason = normalizeString(payload.reason);
  if (reason.length < 8) return { ok: false, httpStatus: 422, errorCode: 'VALIDATION_ERROR', message: '督办或处理原因至少8个字' };
  if (terminalTaskStatuses.includes(task.status)) {
    const message = `终态任务不能继续督办或处理：${task.status}`;
    createTaskBlockedAudit(db, user, task, message, task.status);
    return { ok: false, httpStatus: 409, errorCode: 'STATE_TRANSITION_DENIED', message };
  }
  const nextDueAt = normalizeString(payload.nextDueAt);
  if (nextDueAt && !isValidFutureTime(nextDueAt)) {
    createTaskBlockedAudit(db, user, task, '重新指定的截止时间必须晚于当前时间', task.dueAt, nextDueAt);
    return { ok: false, httpStatus: 422, errorCode: 'VALIDATION_ERROR', message: '重新指定的截止时间必须晚于当前时间' };
  }
  if (action === '退回销售处理' && task.status !== '等待店长处理') {
    const message = '只有等待店长处理的任务才能退回销售继续处理';
    createTaskBlockedAudit(db, user, task, message, task.status, '待跟进');
    return { ok: false, httpStatus: 409, errorCode: 'STATE_TRANSITION_DENIED', message };
  }

  const beforeStatus = task.status;
  const beforeDueAt = task.dueAt;
  const nextStatus = nextStatusForManagerAction(task, action, nextDueAt);
  if (nextStatus !== task.status && !canTransitionTaskStatus(task.status, nextStatus)) {
    const message = `不允许从“${task.status}”流转到“${nextStatus}”`;
    createTaskBlockedAudit(db, user, task, message, task.status, nextStatus);
    return { ok: false, httpStatus: 409, errorCode: 'STATE_TRANSITION_DENIED', message };
  }

  const now = dayjs().format('YYYY-MM-DD HH:mm:ss');
  if (action === '督办销售') {
    task.priority = '高';
    task.lastInteractionSummary = `管理督办：${reason}`;
  } else if (action === '退回销售处理') {
    task.status = nextStatus;
    task.dueAt = nextDueAt || dayjs().add(1, 'day').hour(18).minute(0).second(0).format('YYYY-MM-DD HH:mm:ss');
    task.lastInteractionSummary = `店长退回销售处理：${reason}`;
  } else if (action === '店长已处理') {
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
    id: `interaction-srv-manager-${Date.now()}`,
    customerId: task.customerId,
    taskId: task.id,
    salesId: task.assignedSalesId,
    channel: '手动记录',
    type: '系统事件',
    summary: action,
    content: reason,
    result: action === '店长已处理' ? '成功跟进' : action === '取消任务' ? '客户拒绝' : '需再跟进',
    createdAt: now,
    relatedId: task.id
  };
  db.interactions.unshift(interaction);

  const customer = db.customers.find((item) => item.id === task.customerId);
  if (customer) customer.riskLevel = calculateRiskLevel(customer, db.interactions, db.posOrders);

  createAudit(db, user, {
    module: '跟进任务',
    action,
    targetType: '任务',
    targetId: task.id,
    targetName: task.source,
    before: `${beforeStatus} / ${beforeDueAt}`,
    after: `${task.status} / ${task.dueAt}`,
    summary: reason,
    storeId: task.storeId
  });

  return { ok: true, task, interaction };
}

export function createFollowTaskWorkflow(db: ServerDB, user: User, payload: Partial<FollowTask>): FollowTaskWorkflowResult {
  const customer = payload.customerId ? db.customers.find((item) => item.id === payload.customerId) : undefined;
  const node = payload.nodeId ? db.followNodes.find((item) => item.id === payload.nodeId) : undefined;
  if (!customer || !node) return { ok: false, httpStatus: 404, errorCode: 'NOT_FOUND', message: '客户或服务节点不存在' };
  if (!canMaintainCustomer(db, user, customer.id)) return { ok: false, httpStatus: 403, errorCode: 'FORBIDDEN', message: '当前角色不能为该客户创建任务' };
  if (user.role === 'sales' && payload.assignedSalesId && payload.assignedSalesId !== user.id) {
    return { ok: false, httpStatus: 403, errorCode: 'FORBIDDEN', message: '销售只能给本人创建任务' };
  }
  const assignedSalesId = payload.assignedSalesId || customer.salesId || user.id;
  const sales = db.users.find((item) => item.id === assignedSalesId && item.role === 'sales' && item.status === '在职');
  if (!sales) return { ok: false, httpStatus: 422, errorCode: 'VALIDATION_ERROR', message: '任务必须分配给在职销售' };
  if (sales.storeId !== customer.storeId && !['boss', 'admin', 'system_admin'].includes(user.role)) {
    return { ok: false, httpStatus: 403, errorCode: 'FORBIDDEN', message: '只能给本店销售创建任务' };
  }
  const dueAt = normalizeString(payload.dueAt);
  if (!dueAt || !dayjs(dueAt).isValid()) return { ok: false, httpStatus: 422, errorCode: 'VALIDATION_ERROR', message: '任务截止时间不合法' };
  const task: FollowTask = {
    ...payload,
    id: payload.id || `task-srv-${Date.now()}`,
    customerId: customer.id,
    nodeId: node.id,
    source: payload.source || '销售手动创建',
    status: parseTaskStatus(payload.status) || '待跟进',
    dueAt,
    createdAt: payload.createdAt || dayjs().format('YYYY-MM-DD HH:mm:ss'),
    assignedSalesId,
    storeId: customer.storeId,
    priority: payload.priority || (customer.riskLevel === '高风险' ? '高' : '中'),
    recommendedScriptId: payload.recommendedScriptId || node.scriptTemplateId,
    aiSuggestion: payload.aiSuggestion || generateAiSuggestion(customer, db.posOrders, db.interactions, db.ticNoteRecords, db.knowledgeItems)
  };
  const identity = getFollowTaskIdentity(task);
  const existed = db.followTasks.find((item) => getFollowTaskIdentity(item) === identity && !terminalTaskStatuses.includes(item.status));
  if (existed) return { ok: true, task: existed, existed: true };
  db.followTasks.unshift(task);
  createAudit(db, user, {
    module: '跟进任务',
    action: '创建任务',
    targetType: '任务',
    targetId: task.id,
    targetName: task.source,
    after: task.status,
    summary: `已创建${task.source}任务`,
    storeId: task.storeId
  });
  return { ok: true, task };
}

export function updateFollowTaskWorkflow(db: ServerDB, user: User, taskId: string, payload: Partial<FollowTask>): FollowTaskWorkflowResult {
  const task = db.followTasks.find((item) => item.id === taskId);
  if (!task) return { ok: false, httpStatus: 404, errorCode: 'NOT_FOUND', message: '任务不存在' };
  if (!canManageFollowTask(user, task)) return { ok: false, httpStatus: 403, errorCode: 'FORBIDDEN', message: '当前角色不能修改该任务' };
  const nextStatus = parseTaskStatus(payload.status);
  if (nextStatus && !canTransitionTaskStatus(task.status, nextStatus)) {
    const message = `不允许从“${task.status}”流转到“${nextStatus}”`;
    createTaskBlockedAudit(db, user, task, message, task.status, nextStatus);
    return { ok: false, httpStatus: 409, errorCode: 'STATE_TRANSITION_DENIED', message };
  }
  if (payload.dueAt !== undefined && (!normalizeString(payload.dueAt) || !dayjs(payload.dueAt).isValid())) {
    return { ok: false, httpStatus: 422, errorCode: 'VALIDATION_ERROR', message: '任务截止时间不合法' };
  }
  if (payload.assignedSalesId && payload.assignedSalesId !== task.assignedSalesId) {
    const customer = db.customers.find((item) => item.id === task.customerId);
    const sales = db.users.find((item) => item.id === payload.assignedSalesId && item.role === 'sales' && item.status === '在职');
    if (!customer || !sales || sales.storeId !== customer.storeId) {
      return { ok: false, httpStatus: 422, errorCode: 'VALIDATION_ERROR', message: '任务只能转给客户所属门店的在职销售' };
    }
    if (user.role === 'sales') return { ok: false, httpStatus: 403, errorCode: 'FORBIDDEN', message: '销售不能自行转派任务' };
  }
  const beforeStatus = task.status;
  const patch: Partial<FollowTask> = {};
  const patchableFields: (keyof FollowTask)[] = [
    'nodeId',
    'source',
    'status',
    'dueAt',
    'assignedSalesId',
    'priority',
    'recommendedScriptId',
    'aiSuggestion',
    'lastInteractionSummary',
    'result',
    'remark',
    'completedAt'
  ];
  patchableFields.forEach((field) => {
    if (field in payload) Object.assign(patch, { [field]: payload[field] });
  });
  if (nextStatus) patch.status = nextStatus;
  Object.assign(task, patch, { id: task.id, customerId: task.customerId, storeId: task.storeId, createdAt: task.createdAt });
  if (task.status !== beforeStatus) {
    createAudit(db, user, {
      module: '跟进任务',
      action: '更新任务状态',
      targetType: '任务',
      targetId: task.id,
      targetName: task.source,
      before: beforeStatus,
      after: task.status,
      summary: `任务状态从${beforeStatus}更新为${task.status}`,
      storeId: task.storeId
    });
  }
  return { ok: true, task };
}

export function delayFollowTaskWorkflow(db: ServerDB, user: User, taskId: string, nextTime?: string): FollowTaskWorkflowResult {
  const task = db.followTasks.find((item) => item.id === taskId);
  if (!task) return { ok: false, httpStatus: 404, errorCode: 'NOT_FOUND', message: '任务不存在' };
  if (!canManageFollowTask(user, task)) return { ok: false, httpStatus: 403, errorCode: 'FORBIDDEN', message: '当前角色不能延期该任务' };
  const normalizedNextTime = normalizeString(nextTime);
  if (terminalTaskStatuses.includes(task.status)) {
    const message = `终态任务不能延期：${task.status}`;
    createTaskBlockedAudit(db, user, task, message, task.status);
    return { ok: false, httpStatus: 409, errorCode: 'STATE_TRANSITION_DENIED', message };
  }
  if (!isValidFutureTime(normalizedNextTime)) {
    createTaskBlockedAudit(db, user, task, '延期时间必须晚于当前时间', task.dueAt, normalizedNextTime);
    return { ok: false, httpStatus: 422, errorCode: 'VALIDATION_ERROR', message: '延期时间必须晚于当前时间' };
  }
  if (!canTransitionTaskStatus(task.status, '需再跟进')) {
    const message = `不允许从“${task.status}”延期为“需再跟进”`;
    createTaskBlockedAudit(db, user, task, message, task.status, '需再跟进');
    return { ok: false, httpStatus: 409, errorCode: 'STATE_TRANSITION_DENIED', message };
  }
  const beforeDueAt = task.dueAt;
  task.dueAt = normalizedNextTime;
  task.status = '需再跟进';
  createAudit(db, user, {
    module: '跟进任务',
    action: '延期跟进任务',
    targetType: '任务',
    targetId: task.id,
    targetName: task.source,
    before: beforeDueAt,
    after: normalizedNextTime,
    summary: `任务已延期到${normalizedNextTime}`,
    storeId: task.storeId
  });
  return { ok: true, task };
}

export function createManualRetryTaskWorkflow(db: ServerDB, user: User, payload: { customerId?: string; dueAt?: string }): FollowTaskWorkflowResult {
  const customer = payload.customerId ? db.customers.find((item) => item.id === payload.customerId) : undefined;
  if (!customer || !customer.salesId) return { ok: false, httpStatus: 404, errorCode: 'NOT_FOUND', message: '客户不存在或未分配销售' };
  if (!canMaintainCustomer(db, user, customer.id)) return { ok: false, httpStatus: 403, errorCode: 'FORBIDDEN', message: '当前角色不能给该客户创建后续任务' };
  const dueAt = normalizeString(payload.dueAt);
  if (!isValidFutureTime(dueAt)) return { ok: false, httpStatus: 422, errorCode: 'VALIDATION_ERROR', message: '下次跟进时间必须晚于当前时间' };
  const node = db.followNodes.find((item) => item.id === 'node-manual') || db.followNodes[0];
  const task: FollowTask = {
    id: `task-srv-retry-${Date.now()}`,
    customerId: customer.id,
    nodeId: node.id,
    source: '销售手动创建',
    status: '待跟进',
    dueAt,
    createdAt: dayjs().format('YYYY-MM-DD HH:mm:ss'),
    assignedSalesId: customer.salesId,
    storeId: customer.storeId,
    priority: customer.riskLevel === '高风险' ? '高' : '中',
    recommendedScriptId: node.scriptTemplateId,
    aiSuggestion: generateAiSuggestion(customer, db.posOrders, db.interactions, db.ticNoteRecords, db.knowledgeItems)
  };
  db.followTasks.unshift(task);
  createAudit(db, user, {
    module: '跟进任务',
    action: '创建后续跟进任务',
    targetType: '任务',
    targetId: task.id,
    targetName: task.source,
    after: dueAt,
    summary: `已为${customer.name}创建后续跟进任务`,
    storeId: task.storeId
  });
  return { ok: true, task };
}

function defaultNoReplyRetryTime() {
  return dayjs().add(2, 'day').hour(18).minute(0).second(0).format('YYYY-MM-DD HH:mm:ss');
}

function interactionType(channel: Channel): InteractionRecord['type'] {
  if (channel === '企业微信') return '企微消息';
  if (channel === '短信') return '短信记录';
  if (channel === '电话') return '电话记录';
  return '跟进记录';
}

function maskPhone(phone?: string) {
  if (!phone) return '-';
  if (phone.length < 7) return phone;
  return `${phone.slice(0, 3)}****${phone.slice(-4)}`;
}

function validateRelatedEvidence(db: ServerDB, task: FollowTask, payload: CompleteFollowTaskPayload) {
  if (payload.ticNoteId) {
    const ticNote = db.ticNoteRecords.find((item) => item.id === payload.ticNoteId);
    if (!ticNote || ticNote.customerId !== task.customerId) return '关联的TicNote听记不属于该客户';
  }
  if (payload.smsSendRecordId) {
    if (payload.channel !== '短信') return '只有短信渠道可以关联短信发送记录';
    const smsRecord = db.smsSendRecords.find((item) => item.id === payload.smsSendRecordId);
    if (!smsRecord || smsRecord.customerId !== task.customerId) return '关联的短信记录不属于该客户';
    if (!['sent', 'delivered'].includes(smsRecord.status)) return '短信记录未发送成功，不能作为完成跟进证据';
  }
  return '';
}

async function createChannelEvidence(db: ServerDB, user: User, task: FollowTask, payload: CompleteFollowTaskPayload) {
  if (!payload.channel || !payload.content) return {};
  const customer = db.customers.find((item) => item.id === task.customerId);
  if (!customer) return {};
  const now = dayjs().format('YYYY-MM-DD HH:mm:ss');

  if (payload.channel === '企业微信' && payload.sendChannelMessage) {
    const providerResult = await sendWecomProviderMessage(payload.content, {
      customerId: customer.id,
      externalUserId: customer.externalUserId,
      taskId: task.id,
      operation: '发送企微跟进消息'
    });
    const message: WecomMessage = {
      id: `wecom-srv-follow-${Date.now()}-${db.wecomMessages.length + 1}`,
      customerId: customer.id,
      salesId: user.id,
      content: payload.content,
      status: providerResult.status,
      failedReason: providerResult.status === '失败' ? providerResult.failureReason || '企业微信provider发送失败' : undefined,
      sentAt: now
    };
    db.wecomMessages.unshift(message);
    createAudit(db, user, {
      module: '企业微信',
      action: providerResult.status === '已发送' ? '发送企微跟进消息' : '企微跟进消息发送失败',
      targetType: '任务',
      targetId: task.id,
      targetName: task.source,
      after: providerResult.status,
      summary: providerResult.status === '已发送' ? `已向${customer.name}发送企微跟进消息` : `${customer.name}企微跟进消息发送失败`,
      result: providerResult.status === '已发送' ? '成功' : '失败',
      storeId: task.storeId
    });
    return providerResult.status === '已发送'
      ? { wecomMessage: message, relatedId: message.id }
      : { error: message.failedReason || '企业微信provider发送失败', wecomMessage: message };
  }

  if (payload.channel === '短信' && payload.sendChannelMessage && !payload.skipSmsSend && !payload.smsSendRecordId) {
    const validation = validateSmsSend(db, user, customer.id, payload.content);
    const providerResult = validation.allowed ? await sendSmsProviderMessage(payload.content, {
      customerId: customer.id,
      phone: customer.phone,
      taskId: task.id,
      templateId: payload.smsTemplateId,
      operation: '发送短信跟进'
    }) : undefined;
    const status: SmsSendRecord['status'] = providerResult?.status || (validation.reason.includes('黑名单') ? 'blocked' : validation.reason.includes('退订') ? 'unsubscribed' : 'rejected');
    const record: SmsSendRecord = {
      id: `sms-srv-follow-${Date.now()}-${db.smsSendRecords.length + 1}`,
      customerId: customer.id,
      taskId: task.id,
      templateId: payload.smsTemplateId,
      phoneMasked: maskPhone(customer.phone),
      content: payload.content,
      variables: {},
      senderId: user.id,
      storeId: customer.storeId,
      status,
      providerMessageId: providerResult?.providerMessageId,
      failureReason: status === 'sent' ? undefined : (providerResult ? providerResult.failureReason || '短信provider发送失败' : validation.reason),
      sentAt: status === 'sent' ? now : undefined,
      deliveredAt: providerResult?.deliveredAt,
      createdAt: now
    };
    db.smsSendRecords.unshift(record);
    createAudit(db, user, {
      module: '短信',
      action: status === 'sent' ? '发送短信跟进' : '短信跟进发送拦截',
      targetType: '任务',
      targetId: task.id,
      targetName: task.source,
      after: status,
      summary: status === 'sent' ? `已向${customer.name}发送短信跟进` : `${customer.name}短信跟进未发送：${record.failureReason}`,
      result: status === 'sent' ? '成功' : (providerResult ? '失败' : '拦截'),
      storeId: task.storeId
    });
    return status === 'sent'
      ? { smsRecord: record, relatedId: record.id }
      : { error: record.failureReason || validation.reason, smsRecord: record };
  }

  return {
    relatedId: payload.ticNoteId || (payload.channel === '短信' ? payload.smsSendRecordId : undefined)
  };
}

export async function completeFollowTask(
  db: ServerDB,
  user: User,
  taskId: string,
  payload: CompleteFollowTaskPayload
): Promise<CompleteFollowTaskResult> {
  const task = db.followTasks.find((item) => item.id === taskId);
  if (!task) {
    return { ok: false, httpStatus: 404, errorCode: 'NOT_FOUND', message: '任务不存在' };
  }
  if (user.role !== 'sales' || task.assignedSalesId !== user.id) {
    return { ok: false, httpStatus: 403, errorCode: 'FORBIDDEN', message: '只能由责任销售完成自己的任务' };
  }
  if (!payload.result || !payload.channel || !payload.content) {
    return { ok: false, httpStatus: 422, errorCode: 'VALIDATION_ERROR', message: '跟进结果、渠道和内容不能为空' };
  }

  const validation = validateTaskCompletion(task, {
    result: payload.result,
    content: payload.content,
    nextFollowTime: payload.nextFollowTime
  });
  if (!validation.ok) {
    createAudit(db, user, {
      module: '跟进任务',
      action: '任务状态流转拦截',
      targetType: '任务',
      targetId: task.id,
      targetName: task.source,
      before: task.status,
      after: validation.nextStatus,
      summary: validation.reason || '任务状态流转不合法',
      result: '拦截',
      storeId: task.storeId
    });
    return { ok: false, httpStatus: 409, errorCode: 'STATE_TRANSITION_DENIED', message: validation.reason || '任务状态流转不合法' };
  }
  const evidenceError = validateRelatedEvidence(db, task, payload);
  if (evidenceError) {
    return { ok: false, httpStatus: 422, errorCode: 'VALIDATION_ERROR', message: evidenceError };
  }

  const channelEvidence = await createChannelEvidence(db, user, task, payload);
  if (channelEvidence.error) {
    return {
      ok: false,
      httpStatus: 502,
      errorCode: channelEvidence.wecomMessage ? 'PROVIDER_ERROR' : 'VALIDATION_ERROR',
      message: channelEvidence.error
    };
  }

  const now = dayjs().format('YYYY-MM-DD HH:mm:ss');
  const beforeStatus = task.status;
  task.status = validation.nextStatus!;
  task.result = payload.result;
  task.remark = payload.content;
  task.completedAt = payload.result === '成功跟进' ? now : undefined;

  const interaction: InteractionRecord = {
    id: `interaction-srv-${Date.now()}`,
    customerId: task.customerId,
    taskId: task.id,
    salesId: task.assignedSalesId,
    channel: payload.channel,
    type: interactionType(payload.channel),
    summary: `${payload.channel}：${payload.result}`,
    content: payload.content,
    result: payload.result,
    createdAt: now,
    relatedId: channelEvidence.relatedId
  };
  db.interactions.unshift(interaction);

  const customer = db.customers.find((item) => item.id === task.customerId);
  if (customer) customer.riskLevel = calculateRiskLevel(customer, db.interactions, db.posOrders);

  const shouldCreateRetryTask = payload.result === '需再跟进' || payload.result === '无回应';
  const retryTask = shouldCreateRetryTask ? createRetryTask(db, task, payload.nextFollowTime || defaultNoReplyRetryTime()) : undefined;

  createAudit(db, user, {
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

  return { ok: true, task, interaction, retryTask, smsRecord: channelEvidence.smsRecord, wecomMessage: channelEvidence.wecomMessage };
}
