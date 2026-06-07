import dayjs from 'dayjs';
import { PageResult, PaymentChannel, PaymentOrder, PaymentStatus, SmsSendRecord, User } from '../types';
import { canSendCustomerMessage } from '../utils/fieldAccess';
import { isProductionMode } from '../utils/appMode';
import { PaymentTransitionSource, validatePaymentTransition } from '../utils/paymentStateMachine';
import { apiRequest, isBackendApiEnabled, toList, toPageResult, unwrapApiResponse } from './apiClient';
import { getDemoCurrentUser, getDemoRuntime, scopeCustomersForUser } from './demoRuntime';
import { wait } from './timing';

const PAYMENT_LINK_BASE = import.meta.env.VITE_PAYMENT_LINK_BASE || '/pay/renewal';

export interface PaymentOrderPayload {
  customerId: string;
  membershipId?: string;
  productName: string;
  amount: number;
  discountAmount?: number;
  paymentChannel?: PaymentChannel;
  remark?: string;
}

type DemoDB = Awaited<ReturnType<typeof getDemoRuntime>>['mockDB'];

function canAccessCustomer(db: DemoDB, user: User | null | undefined, customerId: string) {
  return scopeCustomersForUser(db.customers, user).some((customer) => customer.id === customerId);
}

function canCreatePayment(db: DemoDB, user: User | null | undefined, customerId: string) {
  return Boolean(user && ['boss', 'admin', 'store_manager', 'sales', 'system_admin'].includes(user.role) && canAccessCustomer(db, user, customerId));
}

function canSendPaymentLink(db: DemoDB, user: User | null | undefined, customerId: string) {
  return Boolean(user && canSendCustomerMessage(user) && canAccessCustomer(db, user, customerId));
}

function canConfirmPayment(db: DemoDB, user: User | null | undefined, customerId: string) {
  return Boolean(user && ['boss', 'admin', 'finance', 'system_admin'].includes(user.role) && canAccessCustomer(db, user, customerId));
}

async function createPaymentAudit(...args: Parameters<typeof import('./auditService')['createOperationAudit']>) {
  const { createOperationAudit } = await import('./auditService');
  createOperationAudit(...args);
}

export async function createPaymentOrder(payload: PaymentOrderPayload) {
  if (isBackendApiEnabled()) {
    return unwrapApiResponse(apiRequest<PaymentOrder | null>('/api/payments', { method: 'POST', body: payload }));
  }
  const { mockDB } = await getDemoRuntime();
  const user = await getDemoCurrentUser();
  const customer = mockDB.customers.find((item) => item.id === payload.customerId);
  if (!customer || !canCreatePayment(mockDB, user, customer.id)) return wait(null);
  const now = dayjs().format('YYYY-MM-DD HH:mm:ss');
  const id = `pay-${Date.now()}`;
  const order: PaymentOrder = {
    id,
    customerId: payload.customerId,
    membershipId: payload.membershipId,
    orderType: '会员续费',
    productName: payload.productName,
    amount: payload.amount,
    discountAmount: payload.discountAmount || 0,
    actualAmount: payload.amount - (payload.discountAmount || 0),
    paymentChannel: payload.paymentChannel || 'wecom_payment_link',
    paymentStatus: payload.paymentChannel === 'offline_transfer' ? 'offline_pending_confirm' : 'pending',
    paymentUrl: `${PAYMENT_LINK_BASE}/${id}`,
    qrCodeUrl: `${PAYMENT_LINK_BASE}/qr/${id}`,
    createdAt: now,
    expiredAt: dayjs().add(48, 'hour').format('YYYY-MM-DD HH:mm:ss'),
    refundStatus: '无退款',
    operatorId: user?.id || customer.salesId || 'system',
    storeId: customer.storeId,
    remark: payload.remark
  };
  mockDB.paymentOrders.unshift(order);
  mockDB.interactions.unshift({
    id: `interaction-pay-${Date.now()}`,
    customerId: customer.id,
    salesId: order.operatorId,
    channel: '企业微信',
    type: '支付记录',
    summary: '续费支付订单已创建',
    content: `${order.productName} / ${order.actualAmount}元 / ${order.paymentUrl}`,
    result: '等待客户回复',
    createdAt: now,
    relatedId: order.id
  });
  await createPaymentAudit({
    module: '支付',
    action: '创建续费支付订单',
    targetType: '支付订单',
    targetId: order.id,
    targetName: order.productName,
    after: order.paymentStatus,
    summary: `${customer.name}创建${order.productName}支付订单，金额${order.actualAmount}元`,
    storeId: customer.storeId
  });
  return wait(order);
}

export async function getPaymentOrder(orderId: string) {
  if (isBackendApiEnabled()) {
    return unwrapApiResponse(apiRequest<PaymentOrder | null>(`/api/payments/${orderId}`));
  }
  const { mockDB } = await getDemoRuntime();
  const user = await getDemoCurrentUser();
  const order = mockDB.paymentOrders.find((item) => item.id === orderId);
  return wait(order && canAccessCustomer(mockDB, user, order.customerId) ? order : null);
}

export async function queryPaymentStatus(orderId: string) {
  if (isBackendApiEnabled()) {
    return unwrapApiResponse(apiRequest<PaymentStatus | null>(`/api/payments/${orderId}/status`));
  }
  const { mockDB } = await getDemoRuntime();
  const user = await getDemoCurrentUser();
  const order = mockDB.paymentOrders.find((item) => item.id === orderId);
  return wait(order && canAccessCustomer(mockDB, user, order.customerId) ? order.paymentStatus : null);
}

export async function cancelPaymentOrder(orderId: string) {
  if (isBackendApiEnabled()) {
    return unwrapApiResponse(apiRequest<PaymentOrder | null>(`/api/payments/${orderId}/cancel`, { method: 'POST' }));
  }
  const { mockDB } = await getDemoRuntime();
  const user = await getDemoCurrentUser();
  const order = mockDB.paymentOrders.find((item) => item.id === orderId);
  if (order && canCreatePayment(mockDB, user, order.customerId)) {
    const validation = validatePaymentTransition(order.paymentStatus, 'cancelled', {
      production: isProductionMode(),
      source: 'operator'
    });
    if (!validation.ok) {
      await createPaymentAudit({
        module: '支付',
        action: '支付状态流转拦截',
        targetType: '支付订单',
        targetId: order.id,
        targetName: order.productName,
        before: order.paymentStatus,
        after: 'cancelled',
        summary: validation.reason || '支付订单取消被状态机拦截',
        result: '拦截',
        storeId: order.storeId
      });
      return wait(null);
    }
    order.paymentStatus = 'cancelled';
    mockDB.interactions.unshift({
      id: `interaction-pay-cancel-${Date.now()}`,
      customerId: order.customerId,
      salesId: user?.id || order.operatorId,
      channel: '手动记录',
      type: '支付记录',
      summary: '支付订单已取消',
      content: `${order.productName} / ${order.actualAmount}元`,
      createdAt: dayjs().format('YYYY-MM-DD HH:mm:ss'),
      relatedId: order.id
    });
    await createPaymentAudit({
      module: '支付',
      action: '取消支付订单',
      targetType: '支付订单',
      targetId: order.id,
      targetName: order.productName,
      before: '待支付',
      after: '已取消',
      summary: `${order.productName}支付订单已取消`,
      storeId: order.storeId
    });
  }
  return wait(order || null);
}

export async function retryPaymentOrder(orderId: string) {
  if (isBackendApiEnabled()) {
    const order = await unwrapApiResponse(apiRequest<PaymentOrder | null>(`/api/payments/${orderId}`));
    if (!order || !['failed', 'cancelled', 'closed'].includes(order.paymentStatus)) return order;
    return unwrapApiResponse(apiRequest<PaymentOrder | null>('/api/payments', {
      method: 'POST',
      body: {
        customerId: order.customerId,
        membershipId: order.membershipId,
        productName: order.productName,
        amount: order.amount,
        discountAmount: order.discountAmount,
        paymentChannel: order.paymentChannel,
        remark: '重新发起支付订单'
      }
    }));
  }
  const { mockDB } = await getDemoRuntime();
  const user = await getDemoCurrentUser();
  const order = mockDB.paymentOrders.find((item) => item.id === orderId);
  if (!order || !canCreatePayment(mockDB, user, order.customerId)) return wait(null);
  if (!['failed', 'cancelled', 'closed'].includes(order.paymentStatus)) return wait(order);
  const previousStatus = order.paymentStatus;
  const validation = validatePaymentTransition(previousStatus, 'pending', {
    production: isProductionMode(),
    source: 'operator'
  });
  if (!validation.ok) {
    await createPaymentAudit({
      module: '支付',
      action: '支付状态流转拦截',
      targetType: '支付订单',
      targetId: order.id,
      targetName: order.productName,
      before: previousStatus,
      after: 'pending',
      summary: validation.reason || '重新发起支付被状态机拦截',
      result: '拦截',
      storeId: order.storeId
    });
    return wait(null);
  }
  order.paymentStatus = 'pending';
  order.expiredAt = dayjs().add(48, 'hour').format('YYYY-MM-DD HH:mm:ss');
  mockDB.interactions.unshift({
    id: `interaction-pay-retry-${Date.now()}`,
    customerId: order.customerId,
    salesId: user?.id || order.operatorId,
    channel: '手动记录',
    type: '支付记录',
    summary: '支付订单已重新发起',
    content: `${order.productName} / ${order.actualAmount}元 / 有效期至${order.expiredAt}`,
    result: '等待客户回复',
    createdAt: dayjs().format('YYYY-MM-DD HH:mm:ss'),
    relatedId: order.id
  });
  await createPaymentAudit({
    module: '支付',
    action: '重新发起支付订单',
    targetType: '支付订单',
    targetId: order.id,
    targetName: order.productName,
    before: previousStatus,
    after: 'pending',
    summary: `${order.productName}支付订单已重新发起`,
    storeId: order.storeId
  });
  return wait(order);
}

export async function refundPaymentOrder(orderId: string, amount?: number) {
  if (isBackendApiEnabled()) {
    return unwrapApiResponse(apiRequest<PaymentOrder | null>(`/api/payments/${orderId}/refund`, { method: 'POST', body: { amount } }));
  }
  const { mockDB } = await getDemoRuntime();
  const user = await getDemoCurrentUser();
  const order = mockDB.paymentOrders.find((item) => item.id === orderId);
  if (order && canConfirmPayment(mockDB, user, order.customerId)) {
    order.paymentStatus = amount && amount < order.actualAmount ? 'partial_refunded' : 'refunded';
    order.refundStatus = amount && amount < order.actualAmount ? '部分退款' : '已退款';
  }
  return wait(order || null);
}

export interface PaymentRecordQuery {
  page?: number;
  pageSize?: number;
  customerId?: string;
  status?: PaymentStatus;
  storeId?: string;
  salesId?: string;
}

export async function getPaymentRecords(customerId?: string) {
  if (isBackendApiEnabled()) {
    const data = await unwrapApiResponse(apiRequest<PaymentOrder[] | PageResult<PaymentOrder>>('/api/payments', { query: { customerId } }));
    return toList(data);
  }
  const { mockDB } = await getDemoRuntime();
  const user = await getDemoCurrentUser();
  const customerIds = new Set(scopeCustomersForUser(mockDB.customers, user).map((customer) => customer.id));
  let list = mockDB.paymentOrders.filter((order) => customerIds.has(order.customerId));
  if (customerId) list = list.filter((order) => order.customerId === customerId);
  return wait(list);
}

export async function getPaymentRecordsPage(query: PaymentRecordQuery = {}) {
  if (isBackendApiEnabled()) {
    const data = await unwrapApiResponse(apiRequest<PaymentOrder[] | PageResult<PaymentOrder>>('/api/payments', { query: { ...query, page: query.page || 1, pageSize: query.pageSize || 20 } }));
    return toPageResult(data, Number(query.page || 1), Number(query.pageSize || 20));
  }
  const list = await getPaymentRecords(query.customerId);
  const filtered = list
    .filter((order) => (query.status ? order.paymentStatus === query.status : true))
    .filter((order) => (query.storeId ? order.storeId === query.storeId : true))
    .filter((order) => (query.salesId ? order.operatorId === query.salesId : true));
  return wait(toPageResult(filtered, query.page || 1, query.pageSize || 20));
}

export async function sendPaymentLinkByWecom(orderId: string) {
  if (isBackendApiEnabled()) {
    return unwrapApiResponse(apiRequest<PaymentOrder | null>(`/api/payments/${orderId}/send-wecom`, { method: 'POST' }));
  }
  const { mockDB } = await getDemoRuntime();
  const user = await getDemoCurrentUser();
  const order = mockDB.paymentOrders.find((item) => item.id === orderId);
  const customer = order ? mockDB.customers.find((item) => item.id === order.customerId) : undefined;
  if (!order || !customer || !canSendPaymentLink(mockDB, user, customer.id)) return wait(null);
  const now = dayjs().format('YYYY-MM-DD HH:mm:ss');
  const content = `${customer.name}您好，这是您的${order.productName}续费链接：${order.paymentUrl}，有效期至${dayjs(order.expiredAt).format('MM-DD HH:mm')}。`;
  mockDB.wecomMessages.unshift({
    id: `wecom-pay-${Date.now()}`,
    customerId: customer.id,
    salesId: user?.id || order.operatorId,
    content,
    status: '已发送',
    sentAt: now
  });
  mockDB.interactions.unshift({
    id: `interaction-pay-wecom-${Date.now()}`,
    customerId: customer.id,
    salesId: user?.id || order.operatorId,
    channel: '企业微信',
    type: '支付记录',
    summary: '已通过企微发送支付链接',
    content,
    result: '等待客户回复',
    createdAt: now,
    relatedId: order.id
  });
  await createPaymentAudit({
    module: '支付',
    action: '发送企微支付链接',
    targetType: '支付订单',
    targetId: order.id,
    targetName: order.productName,
    after: '已发送',
    summary: `已向${customer.name}发送${order.productName}企微支付链接`,
    storeId: customer.storeId
  });
  return wait(order);
}

export async function sendPaymentLinkBySms(orderId: string) {
  if (isBackendApiEnabled()) {
    return unwrapApiResponse(apiRequest<{ record: SmsSendRecord; validation: { allowed: boolean; reason: string } } | null>(`/api/payments/${orderId}/send-sms`, { method: 'POST' }));
  }
  const { mockDB } = await getDemoRuntime();
  const user = await getDemoCurrentUser();
  const order = mockDB.paymentOrders.find((item) => item.id === orderId);
  const customer = order ? mockDB.customers.find((item) => item.id === order.customerId) : undefined;
  if (!order || !customer || !canSendPaymentLink(mockDB, user, customer.id)) return wait(null);
  const { sendSmsMessage } = await import('./smsService');
  return sendSmsMessage({
    customerId: customer.id,
    templateId: 'sms-tpl-003',
    content: `【老友批萨】${customer.name}您好，您的${order.productName}续费链接：${order.paymentUrl}，有效至${dayjs(order.expiredAt).format('MM-DD HH:mm')}。`,
    variables: { 客户名: customer.name, 支付链接: order.paymentUrl, 支付截止时间: order.expiredAt }
  });
}

export async function confirmOfflinePayment(orderId: string) {
  if (isBackendApiEnabled()) {
    return unwrapApiResponse(apiRequest<PaymentOrder | null>(`/api/payments/${orderId}/confirm-offline`, { method: 'POST' }));
  }
  const { mockDB } = await getDemoRuntime();
  const user = await getDemoCurrentUser();
  const order = mockDB.paymentOrders.find((item) => item.id === orderId);
  if (!order || !canConfirmPayment(mockDB, user, order.customerId)) return wait(null);
  return applyPaymentStatusUpdate(orderId, 'success', '财务已确认线下支付', 'finance_confirm');
}

async function applyPaymentStatusUpdate(orderId: string, status: PaymentStatus, remark: string | undefined, source: PaymentTransitionSource) {
  const { mockDB } = await getDemoRuntime();
  const user = await getDemoCurrentUser();
  const order = mockDB.paymentOrders.find((item) => item.id === orderId);
  if (!order) return wait(null);
  if (order.paymentStatus === 'success' && status === 'success') return wait(order);
  const validation = validatePaymentTransition(order.paymentStatus, status, {
    production: isProductionMode(),
    source
  });
  if (!validation.ok) {
    await createPaymentAudit({
      module: '支付',
      action: '支付状态流转拦截',
      targetType: '支付订单',
      targetId: order.id,
      targetName: order.productName,
      before: order.paymentStatus,
      after: status,
      summary: validation.reason || '支付状态更新被状态机拦截',
      result: '拦截',
      storeId: order.storeId
    });
    return wait(null);
  }
  const allowed = status === 'pending' ? canCreatePayment(mockDB, user, order.customerId) : canConfirmPayment(mockDB, user, order.customerId);
  if (!allowed) return wait(null);
  const now = dayjs().format('YYYY-MM-DD HH:mm:ss');
  const previousStatus = order.paymentStatus;
  order.paymentStatus = status;
  order.remark = remark || order.remark;
  if (status === 'success') {
    order.paidAt = now;
    order.transactionNo = order.transactionNo || `TX${Date.now()}`;
    if (order.membershipId) {
      const { applyMembershipRenewalFromPayment } = await import('./membershipService');
      await applyMembershipRenewalFromPayment(order.membershipId, 12, user?.id || order.operatorId);
    }
  }
  mockDB.interactions.unshift({
    id: `interaction-pay-callback-${Date.now()}`,
    customerId: order.customerId,
    salesId: user?.id || order.operatorId,
    channel: '手动记录',
    type: status === 'success' ? '续费记录' : '支付记录',
    summary: status === 'success' ? '支付成功并更新会员权益' : status === 'failed' ? '支付失败回传' : `支付状态更新为${status}`,
    content: `${order.productName} / ${order.actualAmount}元 / ${remark || ''}`,
    result: status === 'success' ? '成功跟进' : '需再跟进',
    createdAt: now,
    relatedId: order.id
  });
  await createPaymentAudit({
    module: status === 'success' ? '会员续费' : '支付',
    action: status === 'success' ? '支付成功并续费' : '支付状态回传',
    targetType: '支付订单',
    targetId: order.id,
    targetName: order.productName,
    before: previousStatus,
    after: status,
    summary: status === 'success' ? `${order.productName}支付成功，会员权益已更新` : `${order.productName}支付状态更新为${status}`,
    result: status === 'failed' ? '失败' : '成功',
    storeId: order.storeId
  });
  return wait(order);
}

export async function simulatePaymentCallbackForDemo(orderId: string, status: PaymentStatus = 'success', remark?: string) {
  if (isBackendApiEnabled()) {
    return null;
  }
  if (isProductionMode()) {
    const { mockDB } = await getDemoRuntime();
    const order = mockDB.paymentOrders.find((item) => item.id === orderId);
    await createPaymentAudit({
      module: '支付',
      action: '演示支付回调拦截',
      targetType: '支付订单',
      targetId: order?.id,
      targetName: order?.productName,
      before: order?.paymentStatus,
      after: status,
      summary: '正式模式禁止前端模拟支付成功或失败',
      result: '拦截',
      storeId: order?.storeId
    });
    return wait(null);
  }
  return applyPaymentStatusUpdate(orderId, status, remark, 'demo_simulation');
}

export const paymentService = {
  createPaymentOrder,
  getPaymentOrder,
  queryPaymentStatus,
  cancelPaymentOrder,
  retryPaymentOrder,
  refundPaymentOrder,
  getPaymentRecords,
  getPaymentRecordsPage,
  sendPaymentLinkByWecom,
  sendPaymentLinkBySms,
  confirmOfflinePayment,
  simulatePaymentCallbackForDemo
};
