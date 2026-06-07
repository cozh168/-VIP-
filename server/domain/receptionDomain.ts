import dayjs from 'dayjs';
import { FollowTask, User } from '../../src/types';
import { generateAiSuggestion } from '../../src/utils/aiSuggestion';
import { getMembershipDaysLeft } from '../../src/utils/membership';
import { createAudit } from '../audit';
import { requireRoles } from '../auth';
import { ServerDB } from '../repository';

type ReceptionErrorCode = 'FORBIDDEN' | 'NOT_FOUND' | 'VALIDATION_ERROR';

export type ReceptionWorkflowResult =
  | {
      ok: true;
      task: FollowTask;
      created: boolean;
    }
  | {
      ok: false;
      httpStatus: number;
      errorCode: ReceptionErrorCode;
      message: string;
    };

function canNotifyArrival(user: User | null) {
  return requireRoles(user, ['frontdesk', 'store_manager', 'boss', 'admin', 'system_admin']);
}

function isLocalReceptionRole(user: User) {
  return user.role === 'frontdesk' || user.role === 'store_manager';
}

export function notifyCustomerArrivalWorkflow(db: ServerDB, user: User, customerId?: string): ReceptionWorkflowResult {
  if (!canNotifyArrival(user)) return { ok: false, httpStatus: 403, errorCode: 'FORBIDDEN', message: '当前角色不能发起到店通知' };
  if (!customerId) return { ok: false, httpStatus: 422, errorCode: 'VALIDATION_ERROR', message: '客户不能为空' };
  const customer = db.customers.find((item) => item.id === customerId);
  if (!customer) return { ok: false, httpStatus: 404, errorCode: 'NOT_FOUND', message: '客户不存在' };
  if (!customer.salesId) return { ok: false, httpStatus: 404, errorCode: 'NOT_FOUND', message: '客户未分配专属销售，不能发起到店通知' };
  if (isLocalReceptionRole(user) && customer.storeId !== user.storeId) {
    return { ok: false, httpStatus: 403, errorCode: 'FORBIDDEN', message: '只能通知本店客户' };
  }
  const sales = db.users.find((item) => item.id === customer.salesId && item.role === 'sales' && item.status === '在职');
  if (!sales) return { ok: false, httpStatus: 404, errorCode: 'NOT_FOUND', message: '客户专属销售不存在或已停用' };

  const activeArrivalTask = db.followTasks.find((task) => task.customerId === customer.id && task.source === '前台到店通知' && !['已完成', '已取消'].includes(task.status));
  if (activeArrivalTask) return { ok: true, task: activeArrivalTask, created: false };

  const now = dayjs().format('YYYY-MM-DD HH:mm:ss');
  const node = db.followNodes.find((item) => item.id === 'node-manual') || db.followNodes[0];
  const membership = db.memberships.find((item) => item.customerId === customer.id);
  const membershipDaysLeft = getMembershipDaysLeft(membership);

  const interaction = {
    id: `interaction-srv-frontdesk-${Date.now()}`,
    customerId: customer.id,
    salesId: customer.salesId,
    channel: '到店' as const,
    type: '到店接待' as const,
    summary: '前台已通知专属销售客户到店',
    content: `${customer.name} 已到店，请确认接待并关注忌口、座位、停车和会员权益状态。`,
    createdAt: now
  };
  db.interactions.unshift(interaction);

  const task: FollowTask = {
    id: `task-srv-frontdesk-${customer.id}-${Date.now()}`,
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
    aiSuggestion: generateAiSuggestion(customer, db.posOrders, db.interactions, db.ticNoteRecords, db.knowledgeItems, undefined, db.memberships, db.paymentOrders, db.smsConsents)
  };
  db.followTasks.unshift(task);
  createAudit(db, user, {
    module: '客户运营',
    action: '前台通知销售到店',
    targetType: '客户',
    targetId: customer.id,
    targetName: customer.name,
    after: task.id,
    summary: '客户到店后已生成销售待确认任务',
    storeId: customer.storeId
  });
  return { ok: true, task, created: true };
}
