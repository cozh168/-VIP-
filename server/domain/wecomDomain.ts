import dayjs from 'dayjs';
import { PaymentOrder, User, WecomMessage } from '../../src/types';
import { createAudit } from '../audit';
import { canAccessCustomer } from '../auth';
import { recordProviderRequest } from './integrationDomain';
import { sendWecomProviderMessage } from '../providers/externalProviders';
import { ServerDB } from '../repository';

export interface SendWecomMessagePayload {
  customerId?: string;
  content?: string;
  templateId?: string;
}

export type WecomSendResult =
  | {
      ok: true;
      message: WecomMessage;
    }
  | {
      ok: false;
      httpStatus: number;
      errorCode: 'NOT_FOUND' | 'FORBIDDEN' | 'VALIDATION_ERROR' | 'NOT_CONFIGURED' | 'PROVIDER_ERROR';
      messageText: string;
      message?: WecomMessage;
    };

export type PaymentWecomSendResult =
  | {
      ok: true;
      order: PaymentOrder;
      message: WecomMessage;
    }
  | {
      ok: false;
      httpStatus: number;
      errorCode: 'NOT_FOUND' | 'FORBIDDEN' | 'VALIDATION_ERROR' | 'NOT_CONFIGURED' | 'PROVIDER_ERROR';
      messageText: string;
      order?: PaymentOrder;
      message?: WecomMessage;
    };

function hasMessageSendPermission(db: ServerDB, user: User) {
  const policy = db.fieldPermissions.find((item) => item.role === user.role);
  if (policy) return policy.messageAction === '可触达';
  return user.role === 'sales';
}

function canSendWecom(db: ServerDB, user: User, customerId: string) {
  const customer = db.customers.find((item) => item.id === customerId);
  if (!customer || !canAccessCustomer(user, customer)) return false;
  return hasMessageSendPermission(db, user);
}

async function createWecomMessageRecord(db: ServerDB, user: User, customerId: string, content: string, templateId?: string): Promise<WecomMessage> {
  const now = dayjs().format('YYYY-MM-DD HH:mm:ss');
  const customer = db.customers.find((item) => item.id === customerId);
  const providerResult = await sendWecomProviderMessage(content, {
    customerId,
    externalUserId: customer?.externalUserId,
    templateId,
    operation: content.includes('/pay/renewal/') ? '发送企微支付链接' : '发送企微消息'
  });
  const config = db.syncConfigs.find((item) => item.provider === '企业微信');
  const message: WecomMessage = {
    id: `wecom-srv-msg-${Date.now()}-${db.wecomMessages.length + 1}`,
    customerId,
    salesId: user.id,
    content,
    templateId,
    status: providerResult.status,
    failedReason: providerResult.status === '失败' ? providerResult.failureReason || '企业微信provider发送失败' : undefined,
    sentAt: now
  };
  db.wecomMessages.unshift(message);
  recordProviderRequest(db, {
    provider: '企业微信',
    direction: 'outbound',
    operation: content.includes('/pay/renewal/') ? '发送企微支付链接' : '发送企微消息',
    endpoint: config?.endpoint || '企业微信provider',
    method: 'POST',
    status: providerResult.status === '已发送' ? 'success' : 'failed',
    httpStatus: providerResult.status === '已发送' ? 200 : providerResult.errorCode === 'NOT_CONFIGURED' ? 503 : 502,
    requestId: providerResult.providerMessageId || message.id,
    requestSummary: `向${customer?.name || customerId}发送企业微信消息`,
    responseSummary: providerResult.status === '已发送' ? '企业微信provider已受理' : message.failedReason,
    errorMessage: providerResult.status === '已发送' ? undefined : message.failedReason
  });
  return message;
}

export async function sendWecomMessageWorkflow(db: ServerDB, user: User, payload: SendWecomMessagePayload): Promise<WecomSendResult> {
  if (!payload.customerId || !payload.content) {
    return { ok: false, httpStatus: 422, errorCode: 'VALIDATION_ERROR', messageText: '客户和消息内容不能为空' };
  }
  const customer = db.customers.find((item) => item.id === payload.customerId);
  if (!customer) return { ok: false, httpStatus: 404, errorCode: 'NOT_FOUND', messageText: '客户不存在' };
  if (!canSendWecom(db, user, customer.id)) {
    return { ok: false, httpStatus: 403, errorCode: 'FORBIDDEN', messageText: '无权触达该客户' };
  }

  const message = await createWecomMessageRecord(db, user, customer.id, payload.content, payload.templateId);
  db.interactions.unshift({
    id: `interaction-${message.id}`,
    customerId: customer.id,
    salesId: user.id,
    channel: '企业微信',
    type: '企微消息',
    summary: message.status === '已发送' ? '已发送企业微信消息' : '企业微信消息发送失败',
    content: payload.content,
    result: message.status === '已发送' ? '等待客户回复' : '需再跟进',
    createdAt: message.sentAt,
    relatedId: message.id
  });
  createAudit(db, user, {
    module: '企业微信',
    action: message.status === '已发送' ? '发送企微消息' : '企微消息发送失败',
    targetType: '客户',
    targetId: customer.id,
    targetName: customer.name,
    after: message.status,
    summary: message.status === '已发送' ? `已向${customer.name}发送企微消息` : `${customer.name}企微消息发送失败`,
    result: message.status === '已发送' ? '成功' : '失败',
    storeId: customer.storeId
  });

  if (message.status === '失败') {
    const notConfigured = message.failedReason?.includes('未配置');
    return { ok: false, httpStatus: notConfigured ? 409 : 502, errorCode: notConfigured ? 'NOT_CONFIGURED' : 'PROVIDER_ERROR', messageText: message.failedReason || '企业微信provider发送失败', message };
  }
  return { ok: true, message };
}

export async function sendPaymentLinkByWecomWorkflow(db: ServerDB, user: User, orderId: string): Promise<PaymentWecomSendResult> {
  const order = db.paymentOrders.find((item) => item.id === orderId);
  const customer = order ? db.customers.find((item) => item.id === order.customerId) : undefined;
  if (!order || !customer) return { ok: false, httpStatus: 404, errorCode: 'NOT_FOUND', messageText: '支付订单或客户不存在' };
  if (!canSendWecom(db, user, customer.id)) {
    return { ok: false, httpStatus: 403, errorCode: 'FORBIDDEN', messageText: '无权向该客户发送支付链接', order };
  }
  if (!order.paymentUrl) {
    return { ok: false, httpStatus: 409, errorCode: 'VALIDATION_ERROR', messageText: '该订单没有线上支付链接，请走线下收款确认', order };
  }

  const content = `${customer.name}您好，这是您的${order.productName}续费链接：${order.paymentUrl}，有效期至${dayjs(order.expiredAt).format('MM-DD HH:mm')}。`;
  const message = await createWecomMessageRecord(db, user, customer.id, content);
  db.interactions.unshift({
    id: `interaction-srv-wecom-pay-${Date.now()}-${db.interactions.length + 1}`,
    customerId: customer.id,
    salesId: user.id,
    channel: '企业微信',
    type: '支付记录',
    summary: message.status === '已发送' ? '已通过企微发送支付链接' : '企微支付链接发送失败',
    content,
    result: message.status === '已发送' ? '等待客户回复' : '需再跟进',
    createdAt: message.sentAt,
    relatedId: order.id
  });
  createAudit(db, user, {
    module: '支付',
    action: '发送企微支付链接',
    targetType: '支付订单',
    targetId: order.id,
    targetName: order.productName,
    after: message.status,
    summary: message.status === '已发送'
      ? `已向${customer.name}发送${order.productName}企微支付链接`
      : `${customer.name}企微支付链接发送失败`,
    result: message.status === '已发送' ? '成功' : '失败',
    storeId: customer.storeId
  });

  if (message.status === '失败') {
    const notConfigured = message.failedReason?.includes('未配置');
    return { ok: false, httpStatus: notConfigured ? 409 : 502, errorCode: notConfigured ? 'NOT_CONFIGURED' : 'PROVIDER_ERROR', messageText: message.failedReason || '企业微信provider发送失败', order, message };
  }
  return { ok: true, order, message };
}
