import dayjs from 'dayjs';
import { Customer, CustomerTag, KnowledgeItem, Membership, PaymentOrder, PosOrder, SmsConsent, SmsSendRecord, TicNoteRecord, WecomMessage } from '../types';
import { TemplateContext } from '../utils/template';
import { getCustomerValueSummary } from '../utils/vip';
import { apiRequest, isBackendApiEnabled, unwrapApiResponse } from './apiClient';
import { createOperationAudit } from './auditService';
import { buildDemoTemplateContext, getDemoRuntime, scopeCustomersForUser } from './demoRuntime';
import { wait } from './timing';

export interface FollowUpContextData {
  customer: Customer;
  orders: PosOrder[];
  ticNotes: TicNoteRecord[];
  wecomMessages: WecomMessage[];
  memberships: Membership[];
  paymentOrders: PaymentOrder[];
  smsRecords: SmsSendRecord[];
  smsConsent?: SmsConsent;
  templateContext: TemplateContext;
}

export interface DepositFollowMaterialPayload {
  materialId: string;
  source: '企微' | 'TicNote' | '短信' | '手动';
  communication: string;
  preference: string;
  nextAction: string;
}

export async function getFollowUpContext(customerId: string) {
  if (isBackendApiEnabled()) return unwrapApiResponse(apiRequest<FollowUpContextData>(`/api/customers/${customerId}/follow-up-context`));
  const { mockDB, mockSession } = await getDemoRuntime();
  const customer = scopeCustomersForUser(mockDB.customers, mockSession.currentUser).find((item) => item.id === customerId);
  if (!customer) return wait(null);
  const orders = mockDB.posOrders
    .filter((item) => item.customerId === customer.id)
    .sort((a, b) => dayjs(b.consumedAt).valueOf() - dayjs(a.consumedAt).valueOf());
  const ticNotes = mockDB.ticNoteRecords
    .filter((item) => item.customerId === customer.id || !item.customerId)
    .sort((a, b) => dayjs(b.callTime).valueOf() - dayjs(a.callTime).valueOf());
  const wecomMessages = mockDB.wecomMessages
    .filter((item) => item.customerId === customer.id)
    .sort((a, b) => dayjs(b.sentAt).valueOf() - dayjs(a.sentAt).valueOf());
  const memberships = mockDB.memberships
    .filter((item) => item.customerId === customer.id)
    .sort((a, b) => dayjs(a.expireAt).valueOf() - dayjs(b.expireAt).valueOf());
  const paymentOrders = mockDB.paymentOrders
    .filter((item) => item.customerId === customer.id)
    .sort((a, b) => dayjs(b.createdAt).valueOf() - dayjs(a.createdAt).valueOf());
  const smsRecords = mockDB.smsSendRecords
    .filter((item) => item.customerId === customer.id)
    .sort((a, b) => dayjs(b.createdAt).valueOf() - dayjs(a.createdAt).valueOf());
  return wait({
    customer,
    orders,
    ticNotes,
    wecomMessages,
    memberships,
    paymentOrders,
    smsRecords,
    smsConsent: mockDB.smsConsents.find((item) => item.customerId === customer.id),
    templateContext: await buildDemoTemplateContext(customer.id)
  });
}

export async function depositFollowMaterial(customerId: string, payload: DepositFollowMaterialPayload) {
  if (isBackendApiEnabled()) {
    return unwrapApiResponse(apiRequest<{ tag: CustomerTag; knowledge: KnowledgeItem }>(`/api/customers/${customerId}/follow-materials/deposit`, { method: 'POST', body: payload }));
  }
  const { mockDB, mockSession } = await getDemoRuntime();
  const customer = scopeCustomersForUser(mockDB.customers, mockSession.currentUser).find((item) => item.id === customerId);
  if (!customer) return wait(null);
  const now = dayjs().format('YYYY-MM-DD HH:mm:ss');
  const tagId = `ctag-follow-${payload.materialId}`;
  let tag = mockDB.customerTags.find((item) => item.id === tagId);
  if (!tag) {
    tag = {
      id: tagId,
      customerId,
      category: payload.communication.includes('不满') || payload.communication.includes('投诉') ? '服务风险' : '喜好忌口',
      name: `${payload.source === 'TicNote' ? 'TicNote' : '企业微信'}提取`,
      value: (payload.preference || payload.communication || payload.nextAction).slice(0, 60),
      source: payload.source === 'TicNote' ? 'TicNote' : '企业微信',
      confidence: payload.source === 'TicNote' ? 92 : 84,
      editable: true,
      usedByAi: true,
      updatedAt: now,
      description: '写跟进时从客户互动摘要更新'
    };
    mockDB.customerTags.unshift(tag);
  }
  const knowledgeId = `knowledge-follow-${payload.materialId}`;
  let knowledge = mockDB.knowledgeItems.find((item) => item.id === knowledgeId);
  if (!knowledge) {
    knowledge = {
      id: knowledgeId,
      category: payload.source === 'TicNote' ? 'TicNote语音摘要知识库' : '客户标签规则库',
      title: `${customer.name}${payload.source === 'TicNote' ? 'TicNote' : '企业微信'}沟通沉淀`,
      content: `本次沟通：${payload.communication || '-'}。客户偏好：${payload.preference || '-'}。下次提醒：${payload.nextAction || '-'}`,
      source: payload.source === 'TicNote' ? 'TicNote沉淀' : '企微互动',
      status: '待审核',
      tags: [payload.source, getCustomerValueSummary(customer)],
      usageCount: 0,
      updatedAt: now,
      version: 'v1.0',
      revision: 1,
      referenceCount: 0,
      changeReason: '写跟进沟通材料沉淀为知识候选，等待审核',
      meta: { customerId, materialId: payload.materialId }
    };
    mockDB.knowledgeItems.unshift(knowledge);
  }
  const knowledgeRecord = knowledge as NonNullable<typeof knowledge>;
  createOperationAudit({
    module: 'AI知识库',
    action: '沟通沉淀标签/知识',
    targetType: '客户',
    targetId: customer.id,
    targetName: customer.name,
    after: '已生成客户标签和待审核知识',
    summary: `${payload.source}沟通材料已沉淀为客户标签和知识候选`,
    storeId: customer.storeId
  });
  return wait({ tag, knowledge: knowledgeRecord });
}

export const followUpContextService = {
  getFollowUpContext,
  depositFollowMaterial
};
