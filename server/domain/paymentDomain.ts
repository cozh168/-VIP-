import dayjs from 'dayjs';
import { FollowResult, Membership, PaymentChannel, PaymentOrder, PaymentStatus, User } from '../../src/types';
import { PaymentTransitionSource, validatePaymentTransition } from '../../src/utils/paymentStateMachine';
import { createAudit } from '../audit';
import { canAccessCustomer } from '../auth';
import { recordProviderRequest } from './integrationDomain';
import { createPaymentProviderOrder } from '../providers/externalProviders';
import { ServerDB } from '../repository';

export interface PaymentStatusUpdateResult {
  ok: boolean;
  reason?: string;
}

export interface CreatePaymentOrderPayload {
  customerId?: string;
  membershipId?: string;
  productName?: string;
  amount?: number;
  discountAmount?: number;
  paymentChannel?: PaymentChannel;
  remark?: string;
}

export type PaymentWorkflowResult =
  | {
      ok: true;
      order: PaymentOrder;
    }
  | {
      ok: false;
      httpStatus: number;
      errorCode: 'NOT_FOUND' | 'FORBIDDEN' | 'VALIDATION_ERROR' | 'STATE_TRANSITION_DENIED' | 'NOT_CONFIGURED' | 'PROVIDER_ERROR';
      message: string;
    };

function isProductionServerMode() {
  return process.env.APP_MODE === 'production' || process.env.VITE_APP_MODE === 'production' || process.env.NODE_ENV === 'production';
}

export function canConfirmPayment(user: User, order: PaymentOrder) {
  if (['boss', 'admin', 'finance', 'system_admin'].includes(user.role)) return true;
  return false;
}

function canMaintainPaymentCustomer(db: ServerDB, user: User, customerId: string) {
  const customer = db.customers.find((item) => item.id === customerId);
  if (!customer || !canAccessCustomer(user, customer)) return false;
  return ['boss', 'admin', 'store_manager', 'sales', 'system_admin'].includes(user.role);
}

function parsePaymentChannel(value?: string): PaymentChannel {
  const channels: PaymentChannel[] = ['wechat_pay', 'alipay', 'wecom_payment_link', 'offline_transfer', 'store_cashier', 'other'];
  return channels.includes(value as PaymentChannel) ? (value as PaymentChannel) : 'wecom_payment_link';
}

export function applyMembershipRenewal(db: ServerDB, membership: Membership, months: number, operator: User | null, paymentOrder?: PaymentOrder) {
  const previousExpireAt = membership.expireAt;
  const baseExpireAt = dayjs(membership.expireAt).isAfter(dayjs()) ? dayjs(membership.expireAt) : dayjs();
  membership.expireAt = baseExpireAt.add(months, 'month').format('YYYY-MM-DD HH:mm:ss');
  membership.status = 'renewed';
  membership.lastRenewAt = dayjs().format('YYYY-MM-DD HH:mm:ss');
  membership.updatedAt = membership.lastRenewAt;
  const customer = db.customers.find((item) => item.id === membership.customerId);
  db.interactions.unshift({
    id: `interaction-srv-renew-${Date.now()}`,
    customerId: membership.customerId,
    salesId: operator?.id || membership.assignedSalesId || customer?.salesId || 'system',
    channel: '手动记录',
    type: '续费记录',
    summary: `${membership.membershipName}续费成功`,
    content: `原到期日${previousExpireAt}，新到期日${membership.expireAt}${paymentOrder ? `，关联支付订单${paymentOrder.id}` : ''}`,
    result: '成功跟进',
    createdAt: membership.updatedAt,
    relatedId: paymentOrder?.id || membership.id
  });
  // 续费成功后关闭仍开放的到期 / 支付跟进任务，避免出现"已续费却仍在催续费"的待办。
  db.followTasks
    .filter(
      (task) =>
        task.membershipId === membership.id &&
        !['已完成', '已取消'].includes(task.status) &&
        (task.source === '会员到期触发' || task.source === '权益到期触发' || task.source === '支付状态触发')
    )
    .forEach((task) => {
      task.status = '已完成';
      task.completedAt = membership.updatedAt;
      task.result = '成功跟进';
      task.lastInteractionSummary = `${membership.membershipName}续费成功，已自动关闭到期跟进任务`;
    });
  return membership;
}

export function addPaymentInteraction(db: ServerDB, order: PaymentOrder, operator: User | null, summary: string, result: FollowResult = '等待客户回复') {
  const now = dayjs().format('YYYY-MM-DD HH:mm:ss');
  db.interactions.unshift({
    id: `interaction-srv-pay-${Date.now()}-${db.interactions.length + 1}`,
    customerId: order.customerId,
    salesId: operator?.id || order.operatorId,
    channel: '手动记录',
    type: order.paymentStatus === 'success' ? '续费记录' : '支付记录',
    summary,
    content: `${order.productName} / ${order.actualAmount}元 / 状态：${order.paymentStatus}`,
    result,
    createdAt: now,
    relatedId: order.id
  });
}

export function applyPaymentStatusUpdate(
  db: ServerDB,
  user: User | null,
  order: PaymentOrder,
  status: PaymentStatus,
  source: PaymentTransitionSource,
  remark?: string
): PaymentStatusUpdateResult {
  const validation = validatePaymentTransition(order.paymentStatus, status, { production: isProductionServerMode(), source });
  if (!validation.ok) return { ok: false, reason: validation.reason || '支付状态流转不合法' };
  if (status === 'success' && source === 'finance_confirm' && user && !canConfirmPayment(user, order)) {
    return { ok: false, reason: '当前角色没有线下支付确认权限' };
  }

  const previousStatus = order.paymentStatus;
  const now = dayjs().format('YYYY-MM-DD HH:mm:ss');
  order.paymentStatus = status;
  order.remark = remark || order.remark;

  if (status === 'success') {
    order.paidAt = now;
    order.transactionNo = order.transactionNo || `TX${Date.now()}`;
    if (order.membershipId) {
      const membership = db.memberships.find((item) => item.id === order.membershipId);
      if (membership) applyMembershipRenewal(db, membership, 12, user, order);
    }
  }

  addPaymentInteraction(
    db,
    order,
    user,
    status === 'success' ? '支付成功并更新会员权益' : status === 'failed' ? '支付失败回传' : `支付状态更新为${status}`,
    status === 'success' ? '成功跟进' : '需再跟进'
  );
  createAudit(db, user, {
    module: status === 'success' ? '会员续费' : '支付',
    action: status === 'success' ? '支付成功并续费' : '支付状态更新',
    targetType: '支付订单',
    targetId: order.id,
    targetName: order.productName,
    before: previousStatus,
    after: status,
    summary: remark || `支付订单状态从${previousStatus}更新为${status}`,
    result: status === 'failed' ? '失败' : '成功',
    storeId: order.storeId
  });

  return { ok: true };
}

export async function createPaymentOrderWorkflow(db: ServerDB, user: User, payload: CreatePaymentOrderPayload): Promise<PaymentWorkflowResult> {
  if (!payload.customerId || !payload.productName || !payload.amount) {
    return { ok: false, httpStatus: 422, errorCode: 'VALIDATION_ERROR', message: '客户、产品名称和金额不能为空' };
  }
  const customer = db.customers.find((item) => item.id === payload.customerId);
  if (!customer || !canMaintainPaymentCustomer(db, user, customer.id)) {
    return { ok: false, httpStatus: 403, errorCode: 'FORBIDDEN', message: '无权为该客户创建支付订单' };
  }
  const now = dayjs().format('YYYY-MM-DD HH:mm:ss');
  const id = `pay-srv-${Date.now()}`;
  const channel = parsePaymentChannel(payload.paymentChannel);
  const providerOrder = await createPaymentProviderOrder(id, channel);
  const onlinePayment = channel !== 'offline_transfer' && channel !== 'store_cashier';
  if (onlinePayment) {
    const config = db.syncConfigs.find((item) => item.provider === '支付');
    recordProviderRequest(db, {
      provider: '支付',
      direction: 'outbound',
      operation: '创建支付订单',
      endpoint: config?.endpoint || '支付provider',
      method: 'POST',
      status: providerOrder.errorCode ? 'failed' : 'success',
      httpStatus: providerOrder.errorCode === 'NOT_CONFIGURED' ? 503 : providerOrder.errorCode ? 502 : 200,
      requestId: providerOrder.transactionNo || id,
      requestSummary: `${customer.name}创建${payload.productName}线上支付订单，渠道${channel}`,
      responseSummary: providerOrder.errorCode ? providerOrder.failureReason : `支付状态${providerOrder.paymentStatus}`,
      errorMessage: providerOrder.errorCode ? providerOrder.failureReason : undefined
    });
  }
  if (providerOrder.errorCode) {
    createAudit(db, user, {
      module: '支付',
      action: '创建支付订单拦截',
      targetType: '客户',
      targetId: customer.id,
      targetName: customer.name,
      after: providerOrder.errorCode,
      summary: providerOrder.failureReason || '支付provider未配置',
      result: '拦截',
      storeId: customer.storeId
    });
    return {
      ok: false,
      httpStatus: providerOrder.errorCode === 'NOT_CONFIGURED' ? 409 : 502,
      errorCode: providerOrder.errorCode === 'NOT_CONFIGURED' ? 'NOT_CONFIGURED' : 'PROVIDER_ERROR',
      message: providerOrder.failureReason || '支付provider创建订单失败'
    };
  }
  const order: PaymentOrder = {
    id,
    customerId: customer.id,
    membershipId: payload.membershipId,
    orderType: '会员续费',
    productName: payload.productName,
    amount: payload.amount,
    discountAmount: payload.discountAmount || 0,
    actualAmount: payload.amount - (payload.discountAmount || 0),
    paymentChannel: channel,
    paymentStatus: providerOrder.paymentStatus,
    paymentUrl: providerOrder.paymentUrl,
    qrCodeUrl: providerOrder.qrCodeUrl,
    transactionNo: providerOrder.transactionNo,
    createdAt: now,
    expiredAt: dayjs().add(48, 'hour').format('YYYY-MM-DD HH:mm:ss'),
    refundStatus: '无退款',
    operatorId: user.id,
    storeId: customer.storeId,
    remark: payload.remark
  };
  db.paymentOrders.unshift(order);
  addPaymentInteraction(db, order, user, '续费支付订单已创建');
  createAudit(db, user, {
    module: '支付',
    action: '创建续费支付订单',
    targetType: '支付订单',
    targetId: order.id,
    targetName: order.productName,
    after: order.paymentStatus,
    summary: `${customer.name}创建${order.productName}支付订单，金额${order.actualAmount}元`,
    storeId: customer.storeId
  });
  return { ok: true, order };
}

export function cancelPaymentOrderWorkflow(db: ServerDB, user: User, orderId: string): PaymentWorkflowResult {
  const order = db.paymentOrders.find((item) => item.id === orderId);
  if (!order) return { ok: false, httpStatus: 404, errorCode: 'NOT_FOUND', message: '支付订单不存在' };
  if (!canMaintainPaymentCustomer(db, user, order.customerId)) {
    return { ok: false, httpStatus: 403, errorCode: 'FORBIDDEN', message: '无权取消该支付订单' };
  }
  const updated = applyPaymentStatusUpdate(db, user, order, 'cancelled', 'operator', '操作人员取消支付订单');
  if (!updated.ok) return { ok: false, httpStatus: 409, errorCode: 'STATE_TRANSITION_DENIED', message: updated.reason || '支付状态流转不合法' };
  return { ok: true, order };
}

export function refundPaymentOrderWorkflow(db: ServerDB, user: User, orderId: string, amount?: number): PaymentWorkflowResult {
  const order = db.paymentOrders.find((item) => item.id === orderId);
  if (!order) return { ok: false, httpStatus: 404, errorCode: 'NOT_FOUND', message: '支付订单不存在' };
  if (!canConfirmPayment(user, order)) return { ok: false, httpStatus: 403, errorCode: 'FORBIDDEN', message: '无权处理退款' };
  const status: PaymentStatus = amount && amount < order.actualAmount ? 'partial_refunded' : 'refunded';
  const updated = applyPaymentStatusUpdate(db, user, order, status, 'operator', '财务登记退款');
  if (!updated.ok) return { ok: false, httpStatus: 409, errorCode: 'STATE_TRANSITION_DENIED', message: updated.reason || '支付状态流转不合法' };
  order.refundStatus = status === 'partial_refunded' ? '部分退款' : '已退款';
  return { ok: true, order };
}

export function confirmOfflinePaymentWorkflow(db: ServerDB, user: User, orderId: string): PaymentWorkflowResult {
  const order = db.paymentOrders.find((item) => item.id === orderId);
  if (!order) return { ok: false, httpStatus: 404, errorCode: 'NOT_FOUND', message: '支付订单不存在' };
  if (!canConfirmPayment(user, order)) return { ok: false, httpStatus: 403, errorCode: 'FORBIDDEN', message: '无权确认线下支付' };
  const updated = applyPaymentStatusUpdate(db, user, order, 'success', 'finance_confirm', '财务已确认线下支付');
  if (!updated.ok) return { ok: false, httpStatus: 409, errorCode: 'STATE_TRANSITION_DENIED', message: updated.reason || '支付状态流转不合法' };
  return { ok: true, order };
}

export function applyPaymentProviderCallbackWorkflow(
  db: ServerDB,
  orderId: string,
  status: PaymentStatus,
  remark?: string,
  transactionNo?: string
): PaymentWorkflowResult {
  const order = db.paymentOrders.find((item) => item.id === orderId);
  if (!order) return { ok: false, httpStatus: 404, errorCode: 'NOT_FOUND', message: '支付订单不存在' };
  const previousTransactionNo = order.transactionNo;
  const updated = applyPaymentStatusUpdate(db, null, order, status, 'backend_callback', remark || '支付服务商回调');
  if (!updated.ok) return { ok: false, httpStatus: 409, errorCode: 'STATE_TRANSITION_DENIED', message: updated.reason || '支付状态流转不合法' };
  order.transactionNo = transactionNo || order.transactionNo || previousTransactionNo;
  return { ok: true, order };
}
