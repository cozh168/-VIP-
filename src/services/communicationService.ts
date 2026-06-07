import {
  Customer,
  ConversationAnalysisResult,
  FollowNode,
  InteractionRecord,
  KnowledgeItem,
  Membership,
  PaymentOrder,
  PosOrder,
  SmsConsent,
  SmsSendRecord,
  SmsTemplate,
  Store,
  SyncLog,
  TicNoteRecord,
  User,
  WecomMessage
} from '../types';
import { apiRequest, isBackendApiEnabled, unwrapApiResponse } from './apiClient';
import { getDemoRuntime, scopeCustomersForUser } from './demoRuntime';
import { wait } from './timing';

export interface CommunicationContextData {
  customers: Customer[];
  users: User[];
  stores: Store[];
  wecomMessages: WecomMessage[];
  ticNoteRecords: TicNoteRecord[];
  conversationAnalysisResults: ConversationAnalysisResult[];
  smsSendRecords: SmsSendRecord[];
  smsTemplates: SmsTemplate[];
  interactions: InteractionRecord[];
  posOrders: PosOrder[];
  knowledgeItems: KnowledgeItem[];
  memberships: Membership[];
  paymentOrders: PaymentOrder[];
  smsConsents: SmsConsent[];
  followNodes: FollowNode[];
  syncLogs: SyncLog[];
}

const emptyCommunicationContext: CommunicationContextData = {
  customers: [],
  users: [],
  stores: [],
  wecomMessages: [],
  ticNoteRecords: [],
  conversationAnalysisResults: [],
  smsSendRecords: [],
  smsTemplates: [],
  interactions: [],
  posOrders: [],
  knowledgeItems: [],
  memberships: [],
  paymentOrders: [],
  smsConsents: [],
  followNodes: [],
  syncLogs: []
};

export async function getCommunicationContext(): Promise<CommunicationContextData> {
  if (isBackendApiEnabled()) return unwrapApiResponse(apiRequest<CommunicationContextData>('/api/communications/context'));
  const { mockDB, mockSession } = await getDemoRuntime();
  const user = mockSession.currentUser;
  const customers = scopeCustomersForUser(mockDB.customers, user);
  const customerIds = new Set(customers.map((customer) => customer.id));
  const canViewUnmatched = Boolean(user && ['boss', 'admin', 'system_admin'].includes(user.role));

  return wait({
    ...emptyCommunicationContext,
    customers,
    users: mockDB.users,
    stores: mockDB.stores,
    wecomMessages: mockDB.wecomMessages.filter((item) => customerIds.has(item.customerId)),
    ticNoteRecords: mockDB.ticNoteRecords.filter((item) => (item.customerId ? customerIds.has(item.customerId) : canViewUnmatched)),
    conversationAnalysisResults: mockDB.conversationAnalysisResults.filter((item) => (item.customerId ? customerIds.has(item.customerId) : canViewUnmatched)),
    smsSendRecords: mockDB.smsSendRecords.filter((item) => customerIds.has(item.customerId)),
    smsTemplates: mockDB.smsTemplates,
    interactions: mockDB.interactions.filter((item) => customerIds.has(item.customerId)),
    posOrders: mockDB.posOrders.filter((item) => customerIds.has(item.customerId)),
    knowledgeItems: mockDB.knowledgeItems,
    memberships: mockDB.memberships.filter((item) => customerIds.has(item.customerId)),
    paymentOrders: mockDB.paymentOrders.filter((item) => customerIds.has(item.customerId)),
    smsConsents: mockDB.smsConsents.filter((item) => customerIds.has(item.customerId)),
    followNodes: mockDB.followNodes,
    syncLogs: mockDB.syncLogs.filter((log) => ['企业微信', '短信', 'TicNote'].includes(log.provider))
  });
}

export const communicationService = {
  getCommunicationContext
};
