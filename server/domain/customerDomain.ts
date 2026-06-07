import dayjs from 'dayjs';
import {
  Channel,
  CrmMember,
  Customer,
  CustomerTag,
  CustomerTransferRecord,
  FollowResult,
  FollowTask,
  InteractionRecord,
  KnowledgeItem,
  Membership,
  PaymentOrder,
  PosOrder,
  SmsConsent,
  SmsSendRecord,
  Store,
  TicNoteRecord,
  User,
  WecomMessage
} from '../../src/types';
import { calculateRiskLevel } from '../../src/utils/risk';
import { createAudit } from '../audit';
import { canAccessCustomer, canViewAll, requireRoles } from '../auth';
import { ServerDB } from '../repository';

type CustomerErrorCode = 'NOT_FOUND' | 'FORBIDDEN' | 'VALIDATION_ERROR' | 'CONFLICT';

export type CustomerWorkflowResult<T> =
  | {
      ok: true;
      data: T;
    }
  | {
      ok: false;
      httpStatus: number;
      errorCode: CustomerErrorCode;
      message: string;
    };

export interface CustomerDetailDomainData {
  customer: Customer;
  store?: Store;
  sales?: User;
  crmMember?: CrmMember;
  orders: PosOrder[];
  tasks: FollowTask[];
  interactions: InteractionRecord[];
  ticNotes: TicNoteRecord[];
  transfers: CustomerTransferRecord[];
  wecomMessages: WecomMessage[];
  memberships: Membership[];
  paymentOrders: PaymentOrder[];
  smsRecords: SmsSendRecord[];
  smsConsent?: SmsConsent;
}

export interface FollowUpContextDomainData {
  customer: Customer;
  orders: PosOrder[];
  ticNotes: TicNoteRecord[];
  wecomMessages: WecomMessage[];
  memberships: Membership[];
  paymentOrders: PaymentOrder[];
  smsRecords: SmsSendRecord[];
  smsConsent?: SmsConsent;
}

export interface DepositFollowMaterialPayload {
  materialId?: string;
  source?: '企微' | 'TicNote' | '短信' | '手动';
  communication?: string;
  preference?: string;
  nextAction?: string;
}

export interface CreateManualInteractionPayload {
  channel?: Channel;
  content?: string;
  summary?: string;
  result?: FollowResult;
  occurredAt?: string;
}

const closedTaskStatuses = ['已完成', '已取消'];
const communicationChannels: Channel[] = ['企业微信', '短信', '电话', '到店', 'TicNote听记', '手动记录'];
const followResults: FollowResult[] = ['成功跟进', '需再跟进', '无回应', '客户拒绝', '等待客户回复', '需要店长处理'];

function taskUrgency(task: FollowTask) {
  if (task.status === '已逾期') return 4;
  if (task.status === '等待店长处理') return 3;
  if (task.status === '需再跟进' || task.status === '无回应') return 2;
  return 1;
}

function sortFollowTasksForDetail(tasks: FollowTask[]) {
  return [...tasks].sort((a, b) => {
    const aClosed = closedTaskStatuses.includes(a.status) ? 1 : 0;
    const bClosed = closedTaskStatuses.includes(b.status) ? 1 : 0;
    return aClosed - bClosed || taskUrgency(b) - taskUrgency(a) || dayjs(a.dueAt).valueOf() - dayjs(b.dueAt).valueOf();
  });
}

function sortMembershipsForDetail(memberships: Membership[]) {
  return [...memberships].sort((a, b) => {
    const activeWeight = (item: Membership) => (['active', 'expiring', 'renewed', 'pending_renewal'].includes(item.status) ? 0 : 1);
    const futureWeight = (item: Membership) => (dayjs(item.expireAt).isAfter(dayjs()) ? 0 : 1);
    return activeWeight(a) - activeWeight(b) || futureWeight(a) - futureWeight(b) || dayjs(a.expireAt).valueOf() - dayjs(b.expireAt).valueOf();
  });
}

interface CommunicationEvidence {
  evidenceType: '企业微信' | 'TicNote' | '短信' | '手动记录';
  evidenceId: string;
  evidenceSummary: string;
}

export interface MergeCustomerPayload {
  sourceCustomerId?: string;
  targetCustomerId?: string;
  reason?: string;
}

function scopedCustomers(db: ServerDB, user: User) {
  if (canViewAll(user)) return db.customers;
  if (user.role === 'store_manager' || user.role === 'frontdesk') return db.customers.filter((customer) => customer.storeId === user.storeId);
  if (user.role === 'sales') return db.customers.filter((customer) => customer.salesId === user.id);
  return [];
}

function canMaintainCustomerProfile(user: User, customer: Customer) {
  if (!canAccessCustomer(user, customer)) return false;
  if (['boss', 'admin', 'store_manager', 'sales', 'system_admin'].includes(user.role)) return true;
  return false;
}

function canManageMasterData(user: User, customer: Customer) {
  if (!canAccessCustomer(user, customer)) return false;
  return ['boss', 'admin', 'store_manager', 'system_admin'].includes(user.role);
}

function defaultProfile(): Customer['profile'] {
  return {
    gender: '未知',
    familyBirthdays: [],
    attachmentUrls: []
  };
}

function defaultPreference(): Customer['preference'] {
  return {
    taste: [],
    allergies: [],
    avoidFood: [],
    favoriteDishes: [],
    companions: [],
    serviceRequests: []
  };
}

function normalizeCustomerPhone(value: unknown) {
  return String(value || '').trim().replace(/[^\d+]/g, '');
}

function normalizeOptionalText(value: unknown) {
  const text = String(value || '').trim();
  return text || undefined;
}

function interactionTypeForChannel(channel: Channel): InteractionRecord['type'] {
  if (channel === '企业微信') return '企微消息';
  if (channel === '短信') return '短信记录';
  if (channel === '电话') return '电话记录';
  if (channel === 'TicNote听记') return 'TicNote摘要';
  if (channel === '到店') return '到店接待';
  return '跟进记录';
}

function parseCommunicationChannel(value: unknown): Channel | undefined {
  return communicationChannels.includes(value as Channel) ? (value as Channel) : undefined;
}

function parseFollowResult(value: unknown): FollowResult | undefined {
  return followResults.includes(value as FollowResult) ? (value as FollowResult) : undefined;
}

function createCustomerFromPayload(db: ServerDB, payload: Partial<Customer>): Customer {
  const totalSpend = Number(payload.totalSpend || 0);
  const consumeCount = Number(payload.consumeCount || 0);
  const now = dayjs().format('YYYY-MM-DD HH:mm:ss');
  return {
    id: payload.id || `customer-srv-${Date.now()}-${db.customers.length + 1}`,
    name: String(payload.name || '').trim(),
    phone: normalizeCustomerPhone(payload.phone),
    memberId: normalizeOptionalText(payload.memberId),
    externalUserId: normalizeOptionalText(payload.externalUserId),
    storeId: String(payload.storeId || '').trim(),
    salesId: payload.salesId,
    source: payload.source || '手动录入',
    tags: Array.isArray(payload.tags) ? payload.tags : [],
    vipLevel: payload.vipLevel || '非VIP',
    manualVipLevel: payload.manualVipLevel,
    isEnterprise: Boolean(payload.isEnterprise),
    companyName: normalizeOptionalText(payload.companyName),
    totalSpend,
    consumeCount,
    avgOrderAmount: payload.avgOrderAmount ?? (consumeCount ? Math.round(totalSpend / consumeCount) : 0),
    storedValueBalance: Number(payload.storedValueBalance || 0),
    points: Number(payload.points || 0),
    couponCount: Number(payload.couponCount || 0),
    recentConsumeAt: payload.recentConsumeAt,
    wecomAddedAt: payload.wecomAddedAt,
    createdAt: payload.createdAt || now,
    crmStatus: payload.crmStatus || '待确认',
    wecomStatus: payload.wecomStatus || '未添加',
    riskLevel: payload.riskLevel || '低风险',
    profile: { ...defaultProfile(), ...(payload.profile || {}) },
    preference: { ...defaultPreference(), ...(payload.preference || {}) }
  };
}

function normalizeMaterialId(materialId: string, prefixes: string[]) {
  const trimmed = materialId.trim();
  for (const prefix of prefixes) {
    if (trimmed.startsWith(prefix)) return trimmed.slice(prefix.length);
  }
  return trimmed;
}

function resolveCommunicationEvidence(
  db: ServerDB,
  customerId: string,
  source: '企业微信' | 'TicNote' | '短信' | '手动',
  materialId: string
): CustomerWorkflowResult<CommunicationEvidence> {
  if (source === '企业微信') {
    const evidenceId = normalizeMaterialId(materialId, ['comm-wecom-']);
    const message = db.wecomMessages.find((item) => item.id === evidenceId);
    if (!message) return { ok: false, httpStatus: 422, errorCode: 'VALIDATION_ERROR', message: '企业微信沟通证据不存在，不能沉淀为客户标签或知识' };
    if (message.customerId !== customerId) return { ok: false, httpStatus: 409, errorCode: 'CONFLICT', message: '企业微信沟通证据不属于当前客户，不能错挂沉淀' };
    return { ok: true, data: { evidenceType: '企业微信', evidenceId: message.id, evidenceSummary: message.replyContent || message.content || message.status } };
  }

  if (source === 'TicNote') {
    const evidenceId = normalizeMaterialId(materialId, ['comm-ticnote-']);
    const record = db.ticNoteRecords.find((item) => item.id === evidenceId || item.recordId === evidenceId);
    if (!record) return { ok: false, httpStatus: 422, errorCode: 'VALIDATION_ERROR', message: 'TicNote听记证据不存在，不能沉淀为客户标签或知识' };
    if (!record.customerId) return { ok: false, httpStatus: 422, errorCode: 'VALIDATION_ERROR', message: 'TicNote听记尚未关联客户，不能沉淀到客户画像' };
    if (record.customerId !== customerId) return { ok: false, httpStatus: 409, errorCode: 'CONFLICT', message: 'TicNote听记证据不属于当前客户，不能错挂沉淀' };
    return { ok: true, data: { evidenceType: 'TicNote', evidenceId: record.id, evidenceSummary: record.summary } };
  }

  if (source === '短信') {
    const evidenceId = normalizeMaterialId(materialId, ['comm-sms-']);
    const record = db.smsSendRecords.find((item) => item.id === evidenceId);
    if (!record) return { ok: false, httpStatus: 422, errorCode: 'VALIDATION_ERROR', message: '短信触达证据不存在，不能沉淀为客户标签或知识' };
    if (record.customerId !== customerId) return { ok: false, httpStatus: 409, errorCode: 'CONFLICT', message: '短信触达证据不属于当前客户，不能错挂沉淀' };
    return { ok: true, data: { evidenceType: '短信', evidenceId: record.id, evidenceSummary: record.content } };
  }

  const evidenceId = normalizeMaterialId(materialId, ['comm-interaction-']);
  const interaction = db.interactions.find((item) => item.id === evidenceId);
  if (interaction && interaction.customerId !== customerId) {
    return { ok: false, httpStatus: 409, errorCode: 'CONFLICT', message: '手动跟进证据不属于当前客户，不能错挂沉淀' };
  }
  return {
    ok: true,
    data: {
      evidenceType: '手动记录',
      evidenceId: interaction?.id || materialId,
      evidenceSummary: interaction?.summary || '销售手动沉淀'
    }
  };
}

export function getCustomersWorkflow(db: ServerDB, user: User, query: URLSearchParams): CustomerWorkflowResult<Customer[]> {
  let list = scopedCustomers(db, user);
  const keyword = (query.get('keyword') || '').trim();
  const storeId = (query.get('storeId') || '').trim();
  const salesId = (query.get('salesId') || '').trim();
  const vipLevel = (query.get('vipLevel') || '').trim();
  const riskLevel = (query.get('riskLevel') || '').trim();
  if (keyword) list = list.filter((item) => item.name.includes(keyword) || item.phone.includes(keyword) || item.memberId?.includes(keyword) || item.companyName?.includes(keyword));
  if (storeId) list = list.filter((item) => item.storeId === storeId);
  if (salesId) list = list.filter((item) => item.salesId === salesId);
  if (vipLevel) list = list.filter((item) => item.vipLevel === vipLevel);
  if (riskLevel) list = list.filter((item) => item.riskLevel === riskLevel);
  return { ok: true, data: list };
}

export function getCustomerDetailWorkflow(db: ServerDB, user: User, customerId: string): CustomerWorkflowResult<CustomerDetailDomainData> {
  if (['finance', 'frontdesk'].includes(user.role)) return { ok: false, httpStatus: 403, errorCode: 'FORBIDDEN', message: '当前角色不能查看完整客户作战页' };
  const customer = db.customers.find((item) => item.id === customerId);
  if (!customer) return { ok: false, httpStatus: 404, errorCode: 'NOT_FOUND', message: '客户不存在' };
  if (!canAccessCustomer(user, customer)) return { ok: false, httpStatus: 403, errorCode: 'FORBIDDEN', message: '无权查看该客户' };
  return {
    ok: true,
    data: {
      customer,
      store: db.stores.find((item) => item.id === customer.storeId),
      sales: db.users.find((item) => item.id === customer.salesId),
      crmMember: db.crmMembers.find((item) => item.customerId === customer.id),
      orders: db.posOrders.filter((item) => item.customerId === customer.id).sort((a, b) => dayjs(b.consumedAt).valueOf() - dayjs(a.consumedAt).valueOf()),
	      tasks: sortFollowTasksForDetail(db.followTasks.filter((task) => task.customerId === customer.id)),
      interactions: db.interactions.filter((item) => item.customerId === customer.id).sort((a, b) => dayjs(b.createdAt).valueOf() - dayjs(a.createdAt).valueOf()),
      ticNotes: db.ticNoteRecords.filter((item) => item.customerId === customer.id).sort((a, b) => dayjs(b.callTime).valueOf() - dayjs(a.callTime).valueOf()),
      transfers: db.customerTransfers.filter((item) => item.customerId === customer.id).sort((a, b) => dayjs(b.transferredAt).valueOf() - dayjs(a.transferredAt).valueOf()),
      wecomMessages: db.wecomMessages.filter((item) => item.customerId === customer.id).sort((a, b) => dayjs(b.sentAt).valueOf() - dayjs(a.sentAt).valueOf()),
	      memberships: sortMembershipsForDetail(db.memberships.filter((item) => item.customerId === customer.id)),
	      paymentOrders: db.paymentOrders.filter((item) => item.customerId === customer.id).sort((a, b) => dayjs(b.createdAt).valueOf() - dayjs(a.createdAt).valueOf()),
	      smsRecords: db.smsSendRecords.filter((item) => item.customerId === customer.id).sort((a, b) => dayjs(b.createdAt).valueOf() - dayjs(a.createdAt).valueOf()),
      smsConsent: db.smsConsents.find((item) => item.customerId === customer.id)
    }
  };
}

export function getCustomerTimelineWorkflow(db: ServerDB, user: User, customerId: string): CustomerWorkflowResult<InteractionRecord[]> {
  if (!requireRoles(user, ['boss', 'admin', 'store_manager', 'sales', 'system_admin'])) {
    return { ok: false, httpStatus: 403, errorCode: 'FORBIDDEN', message: '当前角色不能查看客户沟通时间线' };
  }
  const customer = db.customers.find((item) => item.id === customerId);
  if (!customer) return { ok: false, httpStatus: 404, errorCode: 'NOT_FOUND', message: '客户不存在' };
  if (!canAccessCustomer(user, customer)) return { ok: false, httpStatus: 403, errorCode: 'FORBIDDEN', message: '无权查看该客户时间线' };
  return {
    ok: true,
    data: db.interactions.filter((item) => item.customerId === customer.id).sort((a, b) => dayjs(b.createdAt).valueOf() - dayjs(a.createdAt).valueOf())
  };
}

export function getFollowUpContextWorkflow(db: ServerDB, user: User, customerId: string): CustomerWorkflowResult<FollowUpContextDomainData> {
  if (!requireRoles(user, ['boss', 'admin', 'store_manager', 'sales', 'system_admin'])) {
    return { ok: false, httpStatus: 403, errorCode: 'FORBIDDEN', message: '当前角色不能查看客户跟进上下文' };
  }
  const customer = db.customers.find((item) => item.id === customerId);
  if (!customer) return { ok: false, httpStatus: 404, errorCode: 'NOT_FOUND', message: '客户不存在' };
  if (!canAccessCustomer(user, customer)) return { ok: false, httpStatus: 403, errorCode: 'FORBIDDEN', message: '无权查看该客户跟进上下文' };
  const canViewUnlinkedTicNote = requireRoles(user, ['boss', 'admin', 'system_admin']);
  return {
    ok: true,
    data: {
      customer,
      orders: db.posOrders.filter((item) => item.customerId === customer.id).sort((a, b) => dayjs(b.consumedAt).valueOf() - dayjs(a.consumedAt).valueOf()),
      ticNotes: db.ticNoteRecords.filter((item) => item.customerId === customer.id || (!item.customerId && canViewUnlinkedTicNote)).sort((a, b) => dayjs(b.callTime).valueOf() - dayjs(a.callTime).valueOf()),
      wecomMessages: db.wecomMessages.filter((item) => item.customerId === customer.id).sort((a, b) => dayjs(b.sentAt).valueOf() - dayjs(a.sentAt).valueOf()),
      memberships: db.memberships.filter((item) => item.customerId === customer.id).sort((a, b) => dayjs(a.expireAt).valueOf() - dayjs(b.expireAt).valueOf()),
      paymentOrders: db.paymentOrders.filter((item) => item.customerId === customer.id).sort((a, b) => dayjs(b.createdAt).valueOf() - dayjs(a.createdAt).valueOf()),
      smsRecords: db.smsSendRecords.filter((item) => item.customerId === customer.id).sort((a, b) => dayjs(b.createdAt).valueOf() - dayjs(a.createdAt).valueOf()),
      smsConsent: db.smsConsents.find((item) => item.customerId === customer.id)
    }
  };
}

export function createCustomerWorkflow(db: ServerDB, user: User, payload: Partial<Customer>): CustomerWorkflowResult<Customer> {
  if (!requireRoles(user, ['boss', 'admin', 'store_manager', 'system_admin'])) {
    return { ok: false, httpStatus: 403, errorCode: 'FORBIDDEN', message: '当前角色不能创建客户主档案' };
  }
  const customer = createCustomerFromPayload(db, payload);
  if (!customer.name || !customer.phone || !customer.storeId) {
    return { ok: false, httpStatus: 422, errorCode: 'VALIDATION_ERROR', message: '客户姓名、手机号和所属门店不能为空' };
  }
  if (user.role === 'store_manager' && customer.storeId !== user.storeId) {
    return { ok: false, httpStatus: 403, errorCode: 'FORBIDDEN', message: '店长只能创建本店客户' };
  }
  if (!db.stores.some((store) => store.id === customer.storeId)) {
    return { ok: false, httpStatus: 404, errorCode: 'NOT_FOUND', message: '所属门店不存在' };
  }
  const duplicate = db.customers.find((item) => item.id !== customer.id && (normalizeCustomerPhone(item.phone) === customer.phone || (customer.memberId && item.memberId === customer.memberId)));
  if (duplicate) return { ok: false, httpStatus: 409, errorCode: 'CONFLICT', message: '手机号或会员编号已存在，请进入客户合并流程' };
  customer.riskLevel = calculateRiskLevel(customer, db.interactions, db.posOrders);
  db.customers.unshift(customer);
  createAudit(db, user, {
    module: '客户主档案',
    action: '创建客户主档案',
    targetType: '客户',
    targetId: customer.id,
    targetName: customer.name,
    after: `${customer.storeId} / ${customer.vipLevel}`,
    summary: `${customer.name}客户主档案已创建`,
    storeId: customer.storeId
  });
  return { ok: true, data: customer };
}

export function updateCustomerWorkflow(db: ServerDB, user: User, customerId: string, patch: Partial<Customer>): CustomerWorkflowResult<Customer> {
  const customer = db.customers.find((item) => item.id === customerId);
  if (!customer) return { ok: false, httpStatus: 404, errorCode: 'NOT_FOUND', message: '客户不存在' };
  if (!canMaintainCustomerProfile(user, customer)) return { ok: false, httpStatus: 403, errorCode: 'FORBIDDEN', message: '当前角色不能维护该客户资料' };
  const before = `${customer.vipLevel} / ${customer.riskLevel}`;
  const protectedForSales: Array<keyof Customer> = ['id', 'storeId', 'salesId', 'totalSpend', 'consumeCount', 'avgOrderAmount', 'storedValueBalance', 'points', 'couponCount', 'vipLevel', 'manualVipLevel', 'createdAt'];
  const nextPatch: Partial<Customer> = { ...patch };
  protectedForSales.forEach((key) => {
    if (user.role === 'sales' || key === 'id' || key === 'createdAt') delete nextPatch[key];
  });
  if (user.role === 'store_manager') {
    delete nextPatch.storeId;
    delete nextPatch.salesId;
  }
  if (nextPatch.phone !== undefined) nextPatch.phone = normalizeCustomerPhone(nextPatch.phone);
  if (nextPatch.memberId !== undefined) nextPatch.memberId = normalizeOptionalText(nextPatch.memberId);
  if (nextPatch.name !== undefined) nextPatch.name = String(nextPatch.name || '').trim();
  if (nextPatch.companyName !== undefined) nextPatch.companyName = normalizeOptionalText(nextPatch.companyName);
  const nextPhone = nextPatch.phone !== undefined ? nextPatch.phone : customer.phone;
  const nextMemberId = nextPatch.memberId !== undefined ? nextPatch.memberId : customer.memberId;
  if (!nextPatch.name && nextPatch.name !== undefined) return { ok: false, httpStatus: 422, errorCode: 'VALIDATION_ERROR', message: '客户姓名不能为空' };
  if (!nextPhone) return { ok: false, httpStatus: 422, errorCode: 'VALIDATION_ERROR', message: '客户手机号不能为空' };
  const duplicate = db.customers.find((item) => item.id !== customer.id && (normalizeCustomerPhone(item.phone) === nextPhone || (nextMemberId && item.memberId === nextMemberId)));
  if (duplicate) return { ok: false, httpStatus: 409, errorCode: 'CONFLICT', message: '手机号或会员编号已存在，请进入客户合并流程' };
  Object.assign(customer, nextPatch);
  customer.riskLevel = calculateRiskLevel(customer, db.interactions, db.posOrders);
  createAudit(db, user, {
    module: '客户主档案',
    action: '更新客户主档案',
    targetType: '客户',
    targetId: customer.id,
    targetName: customer.name,
    before,
    after: `${customer.vipLevel} / ${customer.riskLevel}`,
    summary: `${customer.name}客户资料已更新`,
    storeId: customer.storeId
  });
  return { ok: true, data: customer };
}

export function createManualInteractionWorkflow(
  db: ServerDB,
  user: User,
  customerId: string,
  payload: CreateManualInteractionPayload
): CustomerWorkflowResult<{ customer: Customer; interaction: InteractionRecord }> {
  const customer = db.customers.find((item) => item.id === customerId);
  if (!customer) return { ok: false, httpStatus: 404, errorCode: 'NOT_FOUND', message: '客户不存在' };
  if (!canMaintainCustomerProfile(user, customer)) return { ok: false, httpStatus: 403, errorCode: 'FORBIDDEN', message: '当前角色不能补记该客户沟通' };
  const channel = parseCommunicationChannel(payload.channel) || '手动记录';
  const content = String(payload.content || '').trim();
  if (content.length < 2) return { ok: false, httpStatus: 422, errorCode: 'VALIDATION_ERROR', message: '补记沟通内容不能为空' };
  const occurredAt = payload.occurredAt && dayjs(payload.occurredAt).isValid() ? dayjs(payload.occurredAt) : dayjs();
  if (occurredAt.isAfter(dayjs().add(5, 'minute'))) {
    return { ok: false, httpStatus: 422, errorCode: 'VALIDATION_ERROR', message: '补记沟通时间不能晚于当前时间' };
  }
  const result = parseFollowResult(payload.result);
  const summary = String(payload.summary || '').trim() || `${channel}：补记沟通`;
  const interaction: InteractionRecord = {
    id: `interaction-manual-${Date.now()}-${db.interactions.length + 1}`,
    customerId: customer.id,
    salesId: customer.salesId || user.id,
    channel,
    type: interactionTypeForChannel(channel),
    summary,
    content,
    result,
    createdAt: occurredAt.format('YYYY-MM-DD HH:mm:ss')
  };
  db.interactions.unshift(interaction);
  customer.riskLevel = calculateRiskLevel(customer, db.interactions, db.posOrders);
  createAudit(db, user, {
    module: '客户主档案',
    action: '补记沟通',
    targetType: '客户',
    targetId: customer.id,
    targetName: customer.name,
    after: `${channel} / ${result || '无任务状态变更'}`,
    summary: content.slice(0, 120),
    storeId: customer.storeId
  });
  return { ok: true, data: { customer, interaction } };
}

export function mergeCustomerWorkflow(db: ServerDB, user: User, payload: MergeCustomerPayload): CustomerWorkflowResult<Customer> {
  const source = db.customers.find((item) => item.id === payload.sourceCustomerId);
  const target = db.customers.find((item) => item.id === payload.targetCustomerId);
  if (!source || !target) return { ok: false, httpStatus: 404, errorCode: 'NOT_FOUND', message: '源客户或目标客户不存在' };
  if (source.id === target.id) return { ok: false, httpStatus: 422, errorCode: 'VALIDATION_ERROR', message: '源客户和目标客户不能相同' };
  if (!canManageMasterData(user, source) || !canManageMasterData(user, target)) return { ok: false, httpStatus: 403, errorCode: 'FORBIDDEN', message: '当前角色不能合并该客户主档案' };
  if (user.role === 'store_manager' && source.storeId !== target.storeId) return { ok: false, httpStatus: 403, errorCode: 'FORBIDDEN', message: '店长不能跨门店合并客户' };
  const reason = String(payload.reason || '').trim();
  if (reason.length < 6) return { ok: false, httpStatus: 422, errorCode: 'VALIDATION_ERROR', message: '客户合并原因至少6个字' };

  const before = `${target.name}: ${target.totalSpend}元 / ${target.consumeCount}次`;
  target.tags = Array.from(new Set([...target.tags, ...source.tags, '已合并客户']));
  target.totalSpend += source.totalSpend;
  target.consumeCount += source.consumeCount;
  target.avgOrderAmount = target.consumeCount ? Math.round(target.totalSpend / target.consumeCount) : 0;
  target.storedValueBalance += source.storedValueBalance;
  target.points += source.points;
  target.couponCount += source.couponCount;
  target.riskLevel = calculateRiskLevel(target, db.interactions, db.posOrders);

  const rewriteCustomerId = <T extends { customerId?: string }>(items: T[]) => {
    items.forEach((item) => {
      if (item.customerId === source.id) item.customerId = target.id;
    });
  };
  rewriteCustomerId(db.crmMembers);
  rewriteCustomerId(db.posOrders);
  rewriteCustomerId(db.interactions);
  rewriteCustomerId(db.ticNoteRecords);
  rewriteCustomerId(db.followTasks);
  rewriteCustomerId(db.memberships);
  rewriteCustomerId(db.paymentOrders);
  rewriteCustomerId(db.smsSendRecords);
  rewriteCustomerId(db.smsConsents);
  rewriteCustomerId(db.wecomMessages);
  rewriteCustomerId(db.customerTransfers);
  rewriteCustomerId(db.customerTags);

  db.customers.splice(db.customers.indexOf(source), 1);
  const now = dayjs().format('YYYY-MM-DD HH:mm:ss');
  db.interactions.unshift({
    id: `interaction-merge-${Date.now()}`,
    customerId: target.id,
    salesId: target.salesId || user.id,
    channel: '手动记录',
    type: '系统事件',
    summary: '客户主档案已合并',
    content: reason,
    createdAt: now
  });
  createAudit(db, user, {
    module: '客户主档案',
    action: '合并客户主档案',
    targetType: '客户',
    targetId: target.id,
    targetName: target.name,
    before,
    after: `${target.name}: ${target.totalSpend}元 / ${target.consumeCount}次`,
    summary: reason,
    storeId: target.storeId
  });
  return { ok: true, data: target };
}

export function depositFollowMaterialWorkflow(db: ServerDB, user: User, customerId: string, payload: DepositFollowMaterialPayload): CustomerWorkflowResult<{ tag: CustomerTag; knowledge: KnowledgeItem }> {
  const customer = db.customers.find((item) => item.id === customerId);
  if (!customer) return { ok: false, httpStatus: 404, errorCode: 'NOT_FOUND', message: '客户不存在' };
  if (!canMaintainCustomerProfile(user, customer)) return { ok: false, httpStatus: 403, errorCode: 'FORBIDDEN', message: '当前角色不能沉淀该客户沟通知识' };
  const materialId = String(payload.materialId || '').trim() || `manual-${Date.now()}`;
  const source = payload.source === 'TicNote' ? 'TicNote' : payload.source === '短信' ? '短信' : payload.source === '手动' ? '手动' : '企业微信';
  const tagSource = source === 'TicNote' ? 'TicNote' : source === '企业微信' ? '企业微信' : '销售手动';
  const communication = String(payload.communication || '').trim();
  const preference = String(payload.preference || '').trim();
  const nextAction = String(payload.nextAction || '').trim();
  if (!communication && !preference && !nextAction) return { ok: false, httpStatus: 422, errorCode: 'VALIDATION_ERROR', message: '沟通内容、偏好或下次动作至少填写一项' };
  const evidence = resolveCommunicationEvidence(db, customer.id, source, materialId);
  if (!evidence.ok) {
    createAudit(db, user, {
      module: 'AI知识库',
      action: '沟通沉淀拦截',
      targetType: '客户',
      targetId: customer.id,
      targetName: customer.name,
      before: JSON.stringify({ materialId, source }),
      summary: evidence.message,
      result: '拦截',
      storeId: customer.storeId
    });
    return evidence;
  }
  const now = dayjs().format('YYYY-MM-DD HH:mm:ss');
  const tagId = `ctag-follow-${evidence.data.evidenceType}-${evidence.data.evidenceId}`;
  let tag = db.customerTags.find((item) => item.id === tagId);
  if (!tag) {
    tag = {
      id: tagId,
      customerId: customer.id,
      category: communication.includes('不满') || communication.includes('投诉') ? '服务风险' : '喜好忌口',
      name: `${source}提取`,
      value: (preference || communication || nextAction).slice(0, 60),
      source: tagSource,
      confidence: source === 'TicNote' ? 92 : 84,
      editable: true,
      usedByAi: true,
      updatedAt: now,
      description: `${evidence.data.evidenceType}证据沉淀：${evidence.data.evidenceSummary.slice(0, 80)}`
    };
    db.customerTags.unshift(tag);
  } else {
    Object.assign(tag, {
      value: (preference || communication || nextAction).slice(0, 60),
      updatedAt: now,
      usedByAi: true,
      description: `${evidence.data.evidenceType}证据沉淀：${evidence.data.evidenceSummary.slice(0, 80)}`
    });
  }

  const knowledgeId = `knowledge-follow-${evidence.data.evidenceType}-${evidence.data.evidenceId}`;
  let knowledge = db.knowledgeItems.find((item) => item.id === knowledgeId);
  if (!knowledge) {
    knowledge = {
      id: knowledgeId,
      category: source === 'TicNote' ? 'TicNote语音摘要知识库' : '客户标签规则库',
      title: `${customer.name}${source}沟通沉淀`,
      content: `证据来源：${evidence.data.evidenceType}/${evidence.data.evidenceId}。证据摘要：${evidence.data.evidenceSummary || '-'}。本次沟通：${communication || '-'}。客户偏好：${preference || '-'}。下次提醒：${nextAction || '-'}`,
      source: source === 'TicNote' ? 'TicNote沉淀' : source === '企业微信' ? '企微互动' : '运营录入',
      status: '待审核',
      tags: [source, customer.vipLevel],
      usageCount: 0,
      updatedAt: now,
      version: 'v1.0',
      revision: 1,
      referenceCount: 0,
      changeReason: '沟通材料沉淀为知识候选，等待店长审核',
      meta: { customerId: customer.id, materialId, evidenceType: evidence.data.evidenceType, evidenceId: evidence.data.evidenceId, requiresReview: true }
    };
    db.knowledgeItems.unshift(knowledge);
  }
  const knowledgeRecord = knowledge as KnowledgeItem;

  createAudit(db, user, {
    module: 'AI知识库',
    action: '沟通沉淀标签/知识',
    targetType: '客户',
    targetId: customer.id,
    targetName: customer.name,
    before: JSON.stringify({ materialId, source }),
    after: JSON.stringify({ tagId: tag.id, knowledgeId: knowledgeRecord.id, evidenceType: evidence.data.evidenceType, evidenceId: evidence.data.evidenceId }),
    summary: `${source}沟通材料已沉淀为客户标签和知识候选，证据ID：${evidence.data.evidenceId}`,
    storeId: customer.storeId
  });
  return { ok: true, data: { tag, knowledge: knowledgeRecord } };
}
