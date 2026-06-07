import dayjs from 'dayjs';
import { CustomerAssignmentDecision, CustomerTransferRecord, FollowTask, InteractionRecord, User } from '../../src/types';
import { generateAiSuggestion } from '../../src/utils/aiSuggestion';
import { createAudit } from '../audit';
import { ServerDB } from '../repository';

export interface AssignCustomerPayload {
  customerId: string;
  salesId?: string;
  reason?: string;
  source?: CustomerAssignmentDecision['source'];
}

export type AssignCustomerResult =
  | {
      ok: true;
      customer: ServerDB['customers'][number];
      sales: User;
      transfer?: CustomerTransferRecord;
      task?: FollowTask;
      interaction: InteractionRecord;
    }
  | {
      ok: false;
      httpStatus: number;
      errorCode: 'NOT_FOUND' | 'FORBIDDEN' | 'CONFLICT' | 'VALIDATION_ERROR';
      message: string;
    };

function normalizeReason(value: unknown) {
  return typeof value === 'string' ? value.trim() : '';
}

function canManagerAssign(user: User, customerStoreId: string, salesStoreId?: string) {
  if (user.role === 'store_manager') return user.storeId === customerStoreId && user.storeId === salesStoreId;
  return ['boss', 'admin', 'system_admin'].includes(user.role);
}

function updateCustomerOwnership(db: ServerDB, customerId: string, salesId: string) {
  db.followTasks.forEach((task) => {
    if (task.customerId === customerId && !['已完成', '已取消'].includes(task.status)) task.assignedSalesId = salesId;
  });
  db.memberships.forEach((membership) => {
    if (membership.customerId === customerId) membership.assignedSalesId = salesId;
  });
}

function createAcceptanceTask(db: ServerDB, customer: ServerDB['customers'][number], sales: User, now: string) {
  const node = db.followNodes.find((item) => item.id === 'node-manual') || db.followNodes[0];
  const hasAcceptanceTask = db.followTasks.some(
    (task) =>
      task.customerId === customer.id &&
      task.assignedSalesId === sales.id &&
      task.source === '老板或店长指派' &&
      !['已完成', '已取消'].includes(task.status) &&
      task.lastInteractionSummary?.includes('销售承接')
  );
  if (hasAcceptanceTask) return undefined;

  const task: FollowTask = {
    id: `task-srv-assign-${Date.now()}`,
    customerId: customer.id,
    nodeId: node.id,
    source: '老板或店长指派',
    status: '待跟进',
    dueAt: dayjs().add(1, 'day').hour(18).minute(0).second(0).format('YYYY-MM-DD HH:mm:ss'),
    createdAt: now,
    assignedSalesId: sales.id,
    storeId: customer.storeId,
    priority: customer.riskLevel === '高风险' || customer.totalSpend >= 50000 ? '高' : '中',
    lastInteractionSummary: '新客户销售承接：查看客户画像、历史互动和会员权益，24小时内完成首次触达。',
    recommendedScriptId: node.scriptTemplateId,
    aiSuggestion: generateAiSuggestion(customer, db.posOrders, db.interactions, db.ticNoteRecords, db.knowledgeItems, undefined, db.memberships, db.paymentOrders, db.smsConsents)
  };
  db.followTasks.unshift(task);
  return task;
}

export function assignCustomerToSales(db: ServerDB, user: User, payload: AssignCustomerPayload): AssignCustomerResult {
  const reason = normalizeReason(payload.reason);
  const customer = db.customers.find((item) => item.id === payload.customerId);
  const sales = payload.salesId ? db.users.find((item) => item.id === payload.salesId && item.role === 'sales' && item.status === '在职') : undefined;
  if (!customer || !sales) return { ok: false, httpStatus: 404, errorCode: 'NOT_FOUND', message: '客户或目标销售不存在' };
  if (customer.vipLevel === '非VIP') return { ok: false, httpStatus: 409, errorCode: 'CONFLICT', message: '非VIP客户不能分配专属销售' };
  if (!canManagerAssign(user, customer.storeId, sales.storeId)) {
    return { ok: false, httpStatus: 403, errorCode: 'FORBIDDEN', message: '店长只能分配本店客户给本店销售' };
  }
  if (reason.length < 8) return { ok: false, httpStatus: 422, errorCode: 'VALIDATION_ERROR', message: '分配或转交必须填写明确原因' };

  const now = dayjs().format('YYYY-MM-DD HH:mm:ss');
  const fromSalesId = customer.salesId;
  customer.salesId = sales.id;
  updateCustomerOwnership(db, customer.id, sales.id);

  const transfer: CustomerTransferRecord | undefined =
    fromSalesId === sales.id
      ? undefined
      : {
          id: `transfer-srv-${Date.now()}`,
          customerId: customer.id,
          fromSalesId: fromSalesId || 'unassigned',
          toSalesId: sales.id,
          reason: `${payload.source || '店长手动'}：${reason}`,
          transferredAt: now,
          approvedBy: user.id
        };
  if (transfer) db.customerTransfers.unshift(transfer);

  const task = createAcceptanceTask(db, customer, sales, now);
  const interaction: InteractionRecord = {
    id: `interaction-srv-assignment-${Date.now()}`,
    customerId: customer.id,
    taskId: task?.id,
    salesId: sales.id,
    channel: '手动记录',
    type: '系统事件',
    summary: `客户已分配给${sales.name}，${task ? '已生成销售承接任务' : '已有未完成承接任务'}`,
    content: reason,
    createdAt: now,
    relatedId: transfer?.id
  };
  db.interactions.unshift(interaction);

  createAudit(db, user, {
    module: '客户分配',
    action: fromSalesId === sales.id ? '确认销售承接' : fromSalesId ? '客户销售转交' : '分配专属销售',
    targetType: '客户',
    targetId: customer.id,
    targetName: customer.name,
    before: fromSalesId || '未分配',
    after: sales.id,
    summary: `客户${customer.name}已分配给${sales.name}，${task ? '已生成承接任务' : '复用已有承接任务'}。原因：${reason}`,
    storeId: customer.storeId
  });

  return { ok: true, customer, sales, transfer, task, interaction };
}
