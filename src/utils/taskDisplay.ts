import dayjs from 'dayjs';
import { Customer, FollowNode, FollowTask, Membership, PaymentOrder } from '../types';
import { getPaymentStatusText } from './membership';

export interface TaskDisplayContext {
  nodes?: FollowNode[];
  memberships?: Membership[];
  payments?: PaymentOrder[];
}

export interface TaskDisplayInfo {
  title: string;
  reason: string;
  dueText: string;
  membershipText?: string;
  paymentText?: string;
  lastRecordText?: string;
  priorityText: string;
}

export function getTaskMembership(task: FollowTask, customer?: Customer, context: TaskDisplayContext = {}) {
  const memberships = context.memberships || [];
  return task.membershipId
    ? memberships.find((item) => item.id === task.membershipId)
    : customer
      ? memberships.find((item) => item.customerId === customer.id)
      : undefined;
}

export function getTaskPayment(task: FollowTask, customer?: Customer, context: TaskDisplayContext = {}) {
  const payments = context.payments || [];
  return task.paymentOrderId
    ? payments.find((item) => item.id === task.paymentOrderId)
    : customer
      ? payments.find((item) => item.customerId === customer.id && ['pending', 'failed', 'offline_pending_confirm'].includes(item.paymentStatus))
      : undefined;
}

export function formatMembershipTiming(membership?: Membership) {
  if (!membership) return undefined;
  const daysLeft = dayjs(membership.expireAt).diff(dayjs(), 'day');
  if (daysLeft < 0) return `会员已到期${Math.abs(daysLeft)}天`;
  if (daysLeft === 0) return '会员今天到期';
  return `会员剩余${daysLeft}天到期`;
}

export function formatTaskDue(task: FollowTask) {
  if (task.status === '已逾期') {
    const overdueDays = Math.max(1, dayjs().diff(dayjs(task.dueAt), 'day'));
    return `跟进任务逾期${overdueDays}天`;
  }
  if (dayjs(task.dueAt).isSame(dayjs(), 'day')) return `今天${dayjs(task.dueAt).format('HH:mm')}前处理`;
  if (dayjs(task.dueAt).isSame(dayjs().add(1, 'day'), 'day')) return `明天${dayjs(task.dueAt).format('HH:mm')}前处理`;
  return `${dayjs(task.dueAt).format('MM-DD HH:mm')}前处理`;
}

export function formatPriority(priority: FollowTask['priority']) {
  return `优先级${priority}`;
}

export function normalizeTaskRecord(text?: string) {
  if (!text) return undefined;
  return text
    .replace(/会员权益剩余-(\d+)天/g, '会员已到期$1天')
    .replace(/剩余-(\d+)天/g, '已到期$1天');
}

function inferTaskTitle(task: FollowTask, membership?: Membership, payment?: PaymentOrder, context: TaskDisplayContext = {}) {
  const node = context.nodes?.find((item) => item.id === task.nodeId);
  const paymentStatus = payment?.paymentStatus || task.paymentStatus;
  if (paymentStatus === 'failed') return '支付失败协助';
  if (paymentStatus === 'offline_pending_confirm') return '线下支付确认';
  if (paymentStatus === 'pending') return '支付待完成提醒';
  if (membership && node?.type === '会员到期') {
    const daysLeft = dayjs(membership.expireAt).diff(dayjs(), 'day');
    return daysLeft < 0 ? '会员续费挽回' : '会员到期提醒';
  }
  if (task.recommendedRenewalPlan && ['会员到期触发', '权益到期触发'].includes(task.source)) return '会员续费跟进';
  if (node?.type === '券包到期') return '券包到期提醒';
  if (node?.type === '储值维护') return '高储值客户维护';
  if (node?.type === 'TicNote下次跟进') return 'TicNote下次跟进';
  return node?.name || task.source;
}

function inferTaskReason(task: FollowTask, customer?: Customer, membership?: Membership, payment?: PaymentOrder, context: TaskDisplayContext = {}) {
  const node = context.nodes?.find((item) => item.id === task.nodeId);
  const paymentStatus = payment?.paymentStatus || task.paymentStatus;
  if (paymentStatus === 'failed') return `${payment?.productName || task.recommendedRenewalPlan || '续费订单'}支付失败，需要协助客户重新支付`;
  if (paymentStatus === 'offline_pending_confirm') return '客户已选择线下支付，等待财务确认';
  if (paymentStatus === 'pending') return `${payment?.productName || task.recommendedRenewalPlan || '支付链接'}已发送，客户尚未完成`;
  if (membership && ['会员到期', '权益到期'].includes(node?.type || '')) return formatMembershipTiming(membership) || '会员权益到期提醒';
  if (task.recommendedRenewalPlan && ['会员到期触发', '权益到期触发'].includes(task.source)) return `${task.recommendedRenewalPlan}需要销售跟进续费`;
  if (node?.type === '券包到期') return '客户券包即将到期，需要提醒使用或续费';
  if (node?.type === '储值维护') return `储值余额${customer?.storedValueBalance.toLocaleString() || '-'}元，近期未消费`;
  if (task.status === '已逾期') return '该跟进任务没有按计划完成，需要补处理';
  return node?.triggerCondition || task.source;
}

export function buildTaskDisplayInfo(task: FollowTask, customer?: Customer, context: TaskDisplayContext = {}): TaskDisplayInfo {
  const membership = getTaskMembership(task, customer, context);
  const payment = getTaskPayment(task, customer, context);
  const lastRecordText = normalizeTaskRecord(task.lastInteractionSummary);
  return {
    title: inferTaskTitle(task, membership, payment, context),
    reason: inferTaskReason(task, customer, membership, payment, context),
    dueText: formatTaskDue(task),
    membershipText: formatMembershipTiming(membership),
    paymentText: payment ? `支付状态：${getPaymentStatusText(payment.paymentStatus)}` : undefined,
    lastRecordText,
    priorityText: formatPriority(task.priority)
  };
}
