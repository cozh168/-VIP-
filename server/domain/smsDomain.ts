import dayjs from 'dayjs';
import { PaymentOrder, SmsConfig, SmsConsent, SmsSendRecord, SmsTemplate, User } from '../../src/types';
import { replaceTemplateVariables, TemplateContext } from '../../src/utils/template';
import { buildCustomerTemplateContext } from '../../src/utils/templateContext';
import { createAudit } from '../audit';
import { canAccessCustomer, requireRoles } from '../auth';
import { recordProviderRequest } from './integrationDomain';
import { sendSmsProviderMessage, testExternalProviderConnection } from '../providers/externalProviders';
import { ServerDB } from '../repository';

export interface SmsValidationResult {
  allowed: boolean;
  reason: string;
}

export interface SendSmsMessagePayload {
  customerId?: string;
  templateId?: string;
  content?: string;
  variables?: Record<string, string | number | boolean | undefined>;
  taskId?: string;
}

export interface BatchSmsMessageItem extends SendSmsMessagePayload {
  customerId: string;
  content: string;
}

export type SmsSendWorkflowResult =
  | {
      ok: true;
      record: SmsSendRecord;
      validation: SmsValidationResult;
    }
  | {
      ok: false;
      httpStatus: number;
      errorCode: 'NOT_FOUND' | 'VALIDATION_ERROR' | 'NOT_CONFIGURED' | 'PROVIDER_ERROR';
      message: string;
      record?: SmsSendRecord;
      validation?: SmsValidationResult;
    };

export type PaymentSmsSendWorkflowResult =
  | {
      ok: true;
      order: PaymentOrder;
      record: SmsSendRecord;
      validation: SmsValidationResult;
    }
  | {
      ok: false;
      httpStatus: number;
      errorCode: 'NOT_FOUND' | 'VALIDATION_ERROR' | 'NOT_CONFIGURED' | 'PROVIDER_ERROR';
      message: string;
      order?: PaymentOrder;
      record?: SmsSendRecord;
      validation?: SmsValidationResult;
    };

export type SmsConsentWorkflowResult =
  | {
      ok: true;
      consent: SmsConsent | null;
    }
  | {
      ok: false;
      httpStatus: number;
      errorCode: 'NOT_FOUND' | 'FORBIDDEN' | 'VALIDATION_ERROR';
      message: string;
    };

export type SmsConfigWorkflowResult =
  | {
      ok: true;
      config: SmsConfig;
    }
  | {
      ok: false;
      httpStatus: number;
      errorCode: 'FORBIDDEN' | 'VALIDATION_ERROR';
      message: string;
    };

export type SmsProviderTestWorkflowResult =
  | {
      ok: true;
      result: Awaited<ReturnType<typeof testExternalProviderConnection>>;
    }
  | {
      ok: false;
      httpStatus: number;
      errorCode: 'FORBIDDEN';
      message: string;
    };

export type SmsTemplateListWorkflowResult =
  | {
      ok: true;
      templates: SmsTemplate[];
    }
  | {
      ok: false;
      httpStatus: number;
      errorCode: 'FORBIDDEN';
      message: string;
    };

export type SmsTemplateWorkflowResult =
  | {
      ok: true;
      template: SmsTemplate;
    }
  | {
      ok: false;
      httpStatus: number;
      errorCode: 'NOT_FOUND' | 'FORBIDDEN' | 'VALIDATION_ERROR';
      message: string;
    };

export type SmsPreviewWorkflowResult =
  | {
      ok: true;
      content: string;
    }
  | {
      ok: false;
      httpStatus: number;
      errorCode: 'NOT_FOUND' | 'FORBIDDEN' | 'VALIDATION_ERROR';
      message: string;
    };

const smsTemplateScenes: SmsTemplate['scene'][] = [
  '会员权益即将到期',
  '会员已到期未续费',
  '支付链接发送',
  '支付未完成提醒',
  '续费成功通知',
  '券包即将过期',
  '生日关怀',
  '家人生日关怀',
  '结婚纪念日提醒',
  '企业客户活动提醒',
  '企微无回应后短信联系',
  '预约确认',
  '到店提醒',
  '重要服务通知',
  '差评回访提醒',
  '销售手动发送'
];

const smsAuditStatuses: SmsTemplate['auditStatus'][] = ['待审核', '审核通过', '审核拒绝'];
const smsSensitiveWords = ['返现', '稳赚', '最低价', '骚扰'];

function maskPhone(phone?: string) {
  if (!phone) return '-';
  if (phone.length < 7) return phone;
  return `${phone.slice(0, 3)}****${phone.slice(-4)}`;
}

function canSendSms(db: ServerDB, user: User) {
  const policy = db.fieldPermissions.find((item) => item.role === user.role);
  if (policy) return policy.messageAction === '可触达';
  return user.role === 'sales';
}

function canViewSmsConfig(user: User) {
  return requireRoles(user, ['boss', 'admin', 'store_manager', 'system_admin']);
}

function canMaintainSmsConfig(user: User) {
  return requireRoles(user, ['boss', 'admin', 'system_admin']);
}

function canViewSmsTemplates(user: User) {
  return requireRoles(user, ['boss', 'admin', 'store_manager', 'sales', 'system_admin']);
}

function canMaintainSmsTemplates(user: User) {
  return requireRoles(user, ['boss', 'admin', 'store_manager', 'system_admin']);
}

function canMaintainSmsConsent(db: ServerDB, user: User, customerId: string) {
  const customer = db.customers.find((item) => item.id === customerId);
  return Boolean(customer && canAccessCustomer(user, customer) && requireRoles(user, ['boss', 'admin', 'store_manager', 'sales', 'system_admin']));
}

function blockedStatus(reason: string): SmsSendRecord['status'] {
  if (reason.includes('黑名单')) return 'blocked';
  if (reason.includes('退订')) return 'unsubscribed';
  return 'rejected';
}

function normalizeText(value: unknown, fallback = '') {
  if (typeof value !== 'string') return fallback;
  return value.trim();
}

function normalizePositiveInteger(value: unknown, fallback: number, min: number, max: number) {
  const numeric = Number(value);
  if (!Number.isFinite(numeric)) return fallback;
  return Math.max(min, Math.min(max, Math.floor(numeric)));
}

function maskAccessKey(value: string) {
  const trimmed = value.trim();
  if (!trimmed) return '';
  if (trimmed.length <= 8) return `${trimmed.slice(0, 2)}****${trimmed.slice(-2)}`;
  return `${trimmed.slice(0, 4)}****${trimmed.slice(-4)}`;
}

function normalizeVariables(value: unknown) {
  if (!Array.isArray(value)) return [];
  return Array.from(new Set(value.filter((item): item is string => typeof item === 'string').map((item) => item.trim()).filter(Boolean))).slice(0, 30);
}

function buildTemplateContext(db: ServerDB, customerId: string, extra: TemplateContext = {}) {
  return buildCustomerTemplateContext(db, customerId, extra);
}

function getTemplateForUser(db: ServerDB, user: User, templateId?: string) {
  if (!templateId) return { template: undefined, forbidden: false };
  const template = db.smsTemplates.find((item) => item.id === templateId);
  if (!template) return { template: undefined, forbidden: false };
  const visible = getSmsTemplatesWorkflow(db, user);
  if (!visible.ok) return { template, forbidden: true };
  return { template, forbidden: !visible.templates.some((item) => item.id === template.id) };
}

function normalizeSmsTemplatePatch(payload: Partial<SmsTemplate>) {
  const patch: Partial<SmsTemplate> = {};
  if ('templateName' in payload) patch.templateName = normalizeText(payload.templateName);
  if ('providerTemplateCode' in payload) patch.providerTemplateCode = normalizeText(payload.providerTemplateCode);
  if ('scene' in payload && smsTemplateScenes.includes(payload.scene as SmsTemplate['scene'])) patch.scene = payload.scene;
  if ('content' in payload) patch.content = normalizeText(payload.content);
  if ('variables' in payload) patch.variables = normalizeVariables(payload.variables);
  if ('signName' in payload) patch.signName = normalizeText(payload.signName);
  if ('auditStatus' in payload && smsAuditStatuses.includes(payload.auditStatus as SmsTemplate['auditStatus'])) patch.auditStatus = payload.auditStatus;
  if ('enabled' in payload && typeof payload.enabled === 'boolean') patch.enabled = payload.enabled;
  return patch;
}

function validateSmsTemplateInput(template: Partial<SmsTemplate>) {
  if (!template.templateName) return '模板名称不能为空';
  if (!template.content) return '模板内容不能为空';
  if (!template.scene || !smsTemplateScenes.includes(template.scene)) return '短信场景不合法';
  if (!template.signName) return '短信签名不能为空';
  if (template.content.length > 300) return '短信模板内容不能超过300字';
  if (smsSensitiveWords.some((word) => template.content?.includes(word))) return '短信模板包含敏感词，不能保存';
  if (template.enabled && template.auditStatus !== '审核通过') return '未审核通过的短信模板不能启用';
  return '';
}

export function getSmsConfigWorkflow(db: ServerDB, user: User): SmsConfigWorkflowResult {
  if (!canViewSmsConfig(user)) {
    return { ok: false, httpStatus: 403, errorCode: 'FORBIDDEN', message: '当前角色不能查看短信接口配置' };
  }
  return { ok: true, config: db.smsConfig };
}

export function saveSmsConfigWorkflow(db: ServerDB, user: User, payload: Partial<SmsConfig> & { accessKey?: string; accessKeySecret?: string }): SmsConfigWorkflowResult {
  if (!canMaintainSmsConfig(user)) {
    return { ok: false, httpStatus: 403, errorCode: 'FORBIDDEN', message: '当前角色不能修改短信接口配置' };
  }
  const before = { ...db.smsConfig };
  const provider = normalizeText(payload.provider, db.smsConfig.provider);
  const signName = normalizeText(payload.signName, db.smsConfig.signName);
  const callbackUrl = normalizeText(payload.callbackUrl, db.smsConfig.callbackUrl);
  if (!provider) return { ok: false, httpStatus: 422, errorCode: 'VALIDATION_ERROR', message: '短信服务商不能为空' };
  if (!signName) return { ok: false, httpStatus: 422, errorCode: 'VALIDATION_ERROR', message: '短信签名不能为空' };
  if (callbackUrl && !/^https?:\/\//.test(callbackUrl)) {
    return { ok: false, httpStatus: 422, errorCode: 'VALIDATION_ERROR', message: '回调地址必须是http或https地址' };
  }
  const secret = normalizeText(payload.accessKey || payload.accessKeySecret);
  Object.assign(db.smsConfig, {
    provider,
    signName,
    callbackUrl,
    dailyLimit: normalizePositiveInteger(payload.dailyLimit, db.smsConfig.dailyLimit, 1, 100000),
    singleCustomerDailyLimit: normalizePositiveInteger(payload.singleCustomerDailyLimit, db.smsConfig.singleCustomerDailyLimit, 1, 20),
    enabled: typeof payload.enabled === 'boolean' ? payload.enabled : db.smsConfig.enabled,
    status: '已配置' as SmsConfig['status'],
    accessKeyMasked: secret ? maskAccessKey(secret) : db.smsConfig.accessKeyMasked
  });
  createAudit(db, user, {
    module: '短信',
    action: '保存短信配置',
    targetType: '接口',
    targetId: db.smsConfig.id,
    targetName: db.smsConfig.provider,
    before: before.status,
    after: db.smsConfig.status,
    summary: `短信接口配置已更新：${db.smsConfig.provider}`
  });
  return { ok: true, config: db.smsConfig };
}

export async function testSmsConnectionWorkflow(db: ServerDB, user: User): Promise<SmsProviderTestWorkflowResult> {
  if (!canViewSmsConfig(user)) {
    return { ok: false, httpStatus: 403, errorCode: 'FORBIDDEN', message: '当前角色不能测试短信接口' };
  }
  db.smsConfig.lastTestAt = dayjs().format('YYYY-MM-DD HH:mm:ss');
  const result = await testExternalProviderConnection(db, '短信');
  createAudit(db, user, {
    module: '短信',
    action: '测试短信接口',
    targetType: '接口',
    targetId: db.smsConfig.id,
    targetName: db.smsConfig.provider,
    after: result.ok ? '连接正常' : '连接异常',
    summary: `短信接口测试：${result.message}`,
    result: result.ok ? '成功' : '失败'
  });
  return { ok: true, result };
}

export function getSmsTemplatesWorkflow(db: ServerDB, user: User): SmsTemplateListWorkflowResult {
  if (!canViewSmsTemplates(user)) {
    return { ok: false, httpStatus: 403, errorCode: 'FORBIDDEN', message: '当前角色不能查看短信模板库' };
  }
  const templates = user.role === 'sales'
    ? db.smsTemplates.filter((item) => item.enabled && item.auditStatus === '审核通过')
    : db.smsTemplates;
  return { ok: true, templates };
}

export function createSmsTemplateWorkflow(db: ServerDB, user: User, payload: Partial<SmsTemplate>): SmsTemplateWorkflowResult {
  if (!canMaintainSmsTemplates(user)) {
    return { ok: false, httpStatus: 403, errorCode: 'FORBIDDEN', message: '当前角色不能新增短信模板' };
  }
  const patch = normalizeSmsTemplatePatch(payload);
  const templateDraft: Partial<SmsTemplate> = {
    templateName: patch.templateName,
    providerTemplateCode: patch.providerTemplateCode || '',
    scene: patch.scene || '销售手动发送',
    content: patch.content,
    variables: patch.variables || [],
    signName: patch.signName || db.smsConfig.signName,
    auditStatus: patch.auditStatus || '待审核',
    enabled: patch.enabled ?? false
  };
  const error = validateSmsTemplateInput(templateDraft);
  if (error) return { ok: false, httpStatus: 422, errorCode: 'VALIDATION_ERROR', message: error };
  const now = dayjs().format('YYYY-MM-DD HH:mm:ss');
  const template: SmsTemplate = {
    id: `sms-tpl-srv-${Date.now()}`,
    templateName: templateDraft.templateName!,
    providerTemplateCode: templateDraft.providerTemplateCode || '',
    scene: templateDraft.scene!,
    content: templateDraft.content!,
    variables: templateDraft.variables || [],
    signName: templateDraft.signName!,
    auditStatus: templateDraft.auditStatus!,
    enabled: Boolean(templateDraft.enabled),
    createdAt: now,
    updatedAt: now
  };
  db.smsTemplates.unshift(template);
  createAudit(db, user, {
    module: '短信',
    action: '新增短信模板',
    targetType: '模板',
    targetId: template.id,
    targetName: template.templateName,
    after: template.auditStatus,
    summary: `新增短信模板：${template.templateName}`
  });
  return { ok: true, template };
}

export function updateSmsTemplateWorkflow(db: ServerDB, user: User, templateId: string, payload: Partial<SmsTemplate>): SmsTemplateWorkflowResult {
  if (!canMaintainSmsTemplates(user)) {
    return { ok: false, httpStatus: 403, errorCode: 'FORBIDDEN', message: '当前角色不能修改短信模板' };
  }
  const template = db.smsTemplates.find((item) => item.id === templateId);
  if (!template) return { ok: false, httpStatus: 404, errorCode: 'NOT_FOUND', message: '短信模板不存在' };
  const before = { ...template };
  const patch = normalizeSmsTemplatePatch(payload);
  const nextTemplate = { ...template, ...patch };
  const error = validateSmsTemplateInput(nextTemplate);
  if (error) return { ok: false, httpStatus: 422, errorCode: 'VALIDATION_ERROR', message: error };
  Object.assign(template, patch, { updatedAt: dayjs().format('YYYY-MM-DD HH:mm:ss') });
  createAudit(db, user, {
    module: '短信',
    action: '更新短信模板',
    targetType: '模板',
    targetId: template.id,
    targetName: template.templateName,
    before: before.auditStatus,
    after: template.auditStatus,
    summary: `更新短信模板：${template.templateName}`
  });
  return { ok: true, template };
}

export function disableSmsTemplateWorkflow(db: ServerDB, user: User, templateId: string): SmsTemplateWorkflowResult {
  if (!canMaintainSmsTemplates(user)) {
    return { ok: false, httpStatus: 403, errorCode: 'FORBIDDEN', message: '当前角色不能停用短信模板' };
  }
  const template = db.smsTemplates.find((item) => item.id === templateId);
  if (!template) return { ok: false, httpStatus: 404, errorCode: 'NOT_FOUND', message: '短信模板不存在' };
  template.enabled = false;
  template.updatedAt = dayjs().format('YYYY-MM-DD HH:mm:ss');
  createAudit(db, user, {
    module: '短信',
    action: '停用短信模板',
    targetType: '模板',
    targetId: template.id,
    targetName: template.templateName,
    before: '启用',
    after: '停用',
    summary: `停用短信模板：${template.templateName}`
  });
  return { ok: true, template };
}

export function previewSmsTemplateWorkflow(db: ServerDB, user: User, templateId?: string, customerId?: string, context: TemplateContext = {}): SmsPreviewWorkflowResult {
  const { template, forbidden } = getTemplateForUser(db, user, templateId);
  if (!template) return { ok: false, httpStatus: 404, errorCode: 'NOT_FOUND', message: '短信模板不存在' };
  if (forbidden) return { ok: false, httpStatus: 403, errorCode: 'FORBIDDEN', message: '无权预览该短信模板' };
  if (customerId) {
    const customer = db.customers.find((item) => item.id === customerId);
    if (!customer) return { ok: false, httpStatus: 404, errorCode: 'NOT_FOUND', message: '客户不存在' };
    if (!canAccessCustomer(user, customer)) return { ok: false, httpStatus: 403, errorCode: 'FORBIDDEN', message: '无权使用该客户预览短信模板' };
  }
  const mergedContext = customerId ? buildTemplateContext(db, customerId, context) : context;
  return { ok: true, content: replaceTemplateVariables(template.content, mergedContext) };
}

export async function batchSendSmsTemplateWorkflow(db: ServerDB, user: User, payload: { customerIds?: string[]; templateId?: string; context?: TemplateContext }) {
  const { template, forbidden } = getTemplateForUser(db, user, payload.templateId);
  if (!template) return { ok: false as const, httpStatus: 404, errorCode: 'NOT_FOUND' as const, message: '短信模板不存在' };
  if (forbidden) return { ok: false as const, httpStatus: 403, errorCode: 'FORBIDDEN' as const, message: '无权使用该短信模板' };
  const customerIds = (payload.customerIds || []).slice(0, 20);
  if (!customerIds.length) return { ok: false as const, httpStatus: 422, errorCode: 'VALIDATION_ERROR' as const, message: '批量发送客户不能为空' };
  const messages = customerIds.map((customerId) => {
    const context = buildTemplateContext(db, customerId, payload.context || {});
    const content = replaceTemplateVariables(template.content, context);
    return {
      customerId,
      templateId: template.id,
      content,
      variables: Object.fromEntries(Object.entries(context).filter(([, value]) => value !== undefined && value !== null)) as Record<string, string | number | boolean | undefined>
    };
  });
  return { ok: true as const, records: await batchSendSmsMessagesWorkflow(db, user, messages) };
}

export function validateSmsSend(db: ServerDB, user: User, customerId: string, content: string): SmsValidationResult {
  const customer = db.customers.find((item) => item.id === customerId);
  const consent = db.smsConsents.find((item) => item.customerId === customerId);
  const todayRecords = db.smsSendRecords.filter((record) => record.customerId === customerId && dayjs(record.createdAt).isSame(dayjs(), 'day'));
  const salesRecords = db.smsSendRecords.filter((record) => record.senderId === user.id && dayjs(record.createdAt).isSame(dayjs(), 'day'));
  const storeRecords = db.smsSendRecords.filter((record) => record.storeId === customer?.storeId && dayjs(record.createdAt).isSame(dayjs(), 'day'));
  if (!customer) return { allowed: false, reason: '客户不存在' };
  if (!canSendSms(db, user)) return { allowed: false, reason: '当前角色无短信发送权限' };
  if (!canAccessCustomer(user, customer)) return { allowed: false, reason: '当前角色不可触达该客户' };
  if (consent?.blacklisted) return { allowed: false, reason: '该客户在短信黑名单中，不可继续发送短信' };
  if (consent?.unsubscribed || consent?.smsAllowed === false) return { allowed: false, reason: '该客户已退订短信，不可继续发送短信' };
  if (todayRecords.length >= db.smsConfig.singleCustomerDailyLimit) return { allowed: false, reason: '单客户每日短信次数已达上限' };
  if (salesRecords.length >= 80) return { allowed: false, reason: '销售今日短信次数已达上限' };
  if (storeRecords.length >= 300) return { allowed: false, reason: '门店今日短信次数已达上限' };
  if (dayjs().hour() >= 21 || dayjs().hour() < 8) return { allowed: false, reason: '夜间发送限制，8:00-21:00外不可发送' };
  if (smsSensitiveWords.some((word) => content.includes(word))) return { allowed: false, reason: '短信包含敏感词，需审核' };
  return { allowed: true, reason: todayRecords.length ? '今日已发送过短信，请确认不是重复内容' : '短信授权与频控通过' };
}

export async function sendSmsMessageWorkflow(db: ServerDB, user: User, payload: SendSmsMessagePayload): Promise<SmsSendWorkflowResult> {
  if (!payload.customerId || !payload.content) {
    return { ok: false, httpStatus: 422, errorCode: 'VALIDATION_ERROR', message: '客户和短信内容不能为空' };
  }
  const customer = db.customers.find((item) => item.id === payload.customerId);
  if (!customer) return { ok: false, httpStatus: 404, errorCode: 'NOT_FOUND', message: '客户不存在' };

  const validation = validateSmsSend(db, user, customer.id, payload.content);
  const now = dayjs().format('YYYY-MM-DD HH:mm:ss');
  const providerResult = validation.allowed ? await sendSmsProviderMessage(payload.content, {
    customerId: customer.id,
    phone: customer.phone,
    taskId: payload.taskId,
    templateId: payload.templateId,
    operation: '发送短信'
  }) : undefined;
  const status: SmsSendRecord['status'] = providerResult?.status || blockedStatus(validation.reason);
  const record: SmsSendRecord = {
    id: `sms-srv-${Date.now()}-${db.smsSendRecords.length + 1}`,
    customerId: customer.id,
    taskId: payload.taskId,
    templateId: payload.templateId,
    phoneMasked: maskPhone(customer.phone),
    content: payload.content,
    variables: payload.variables || {},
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
  if (providerResult) {
    recordProviderRequest(db, {
      provider: '短信',
      direction: 'outbound',
      operation: '发送短信',
      endpoint: db.smsConfig.provider || '短信provider',
      method: 'POST',
      status: status === 'sent' ? 'success' : 'failed',
      httpStatus: status === 'sent' ? 200 : providerResult.errorCode === 'NOT_CONFIGURED' ? 503 : 502,
      requestId: providerResult.providerMessageId || record.id,
      requestSummary: `向${customer.name}发送短信，手机号${record.phoneMasked}`,
      responseSummary: status === 'sent' ? '短信provider已受理' : record.failureReason,
      errorMessage: status === 'sent' ? undefined : record.failureReason
    });
  }

  if (status === 'sent') {
    db.interactions.unshift({
      id: `interaction-${record.id}`,
      customerId: customer.id,
      taskId: payload.taskId,
      salesId: user.id,
      channel: '短信',
      type: '短信记录',
      summary: '短信触达已发送',
      content: payload.content,
      result: '成功跟进',
      createdAt: now,
      relatedId: record.id
    });
  }

  createAudit(db, user, {
    module: '短信',
    action: status === 'sent' ? '发送短信' : '短信发送拦截',
    targetType: '短信',
    targetId: record.id,
    targetName: customer.name,
    after: status,
    summary: status === 'sent' ? `已向${customer.name}发送短信` : `${customer.name}短信未发送：${record.failureReason}`,
    result: status === 'sent' ? '成功' : (providerResult ? '失败' : '拦截'),
    storeId: customer.storeId
  });

  if (status !== 'sent') {
    return {
      ok: false,
      httpStatus: 409,
      errorCode: providerResult ? (providerResult.errorCode === 'NOT_CONFIGURED' ? 'NOT_CONFIGURED' : 'PROVIDER_ERROR') : 'VALIDATION_ERROR',
      message: record.failureReason || validation.reason,
      record,
      validation
    };
  }
  return { ok: true, record, validation };
}

export async function sendPaymentLinkBySmsWorkflow(db: ServerDB, user: User, orderId: string): Promise<PaymentSmsSendWorkflowResult> {
  const order = db.paymentOrders.find((item) => item.id === orderId);
  const customer = order ? db.customers.find((item) => item.id === order.customerId) : undefined;
  if (!order || !customer) return { ok: false, httpStatus: 404, errorCode: 'NOT_FOUND', message: '支付订单或客户不存在' };
  if (!order.paymentUrl) {
    return { ok: false, httpStatus: 409, errorCode: 'VALIDATION_ERROR', message: '该订单没有线上支付链接，请走线下收款确认', order };
  }
  const content = `【老友批萨】${customer.name}您好，您的${order.productName}续费链接：${order.paymentUrl}，有效至${dayjs(order.expiredAt).format('MM-DD HH:mm')}。`;
  const validation = validateSmsSend(db, user, customer.id, content);
  const now = dayjs().format('YYYY-MM-DD HH:mm:ss');
  const providerResult = validation.allowed ? await sendSmsProviderMessage(content, {
    customerId: customer.id,
    phone: customer.phone,
    orderId: order.id,
    templateId: 'sms-tpl-003',
    operation: '发送支付短信'
  }) : undefined;
  const status: SmsSendRecord['status'] = providerResult?.status || blockedStatus(validation.reason);
  const record: SmsSendRecord = {
    id: `sms-srv-pay-${Date.now()}`,
    customerId: customer.id,
    templateId: 'sms-tpl-003',
    phoneMasked: maskPhone(customer.phone),
    content,
    variables: { 客户名: customer.name, 支付链接: order.paymentUrl || '', 支付截止时间: order.expiredAt },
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
  if (providerResult) {
    recordProviderRequest(db, {
      provider: '短信',
      direction: 'outbound',
      operation: '发送支付短信',
      endpoint: db.smsConfig.provider || '短信provider',
      method: 'POST',
      status: status === 'sent' ? 'success' : 'failed',
      httpStatus: status === 'sent' ? 200 : providerResult.errorCode === 'NOT_CONFIGURED' ? 503 : 502,
      requestId: providerResult.providerMessageId || record.id,
      requestSummary: `向${customer.name}发送支付链接短信，订单${order.id}`,
      responseSummary: status === 'sent' ? '短信provider已受理' : record.failureReason,
      errorMessage: status === 'sent' ? undefined : record.failureReason
    });
  }
  if (status === 'sent') {
    db.interactions.unshift({
      id: `interaction-${record.id}`,
      customerId: customer.id,
      salesId: user.id,
      channel: '短信',
      type: '短信记录',
      summary: '短信发送支付链接',
      content,
      result: '等待客户回复',
      createdAt: now,
      relatedId: record.id
    });
  }
  createAudit(db, user, {
    module: '短信',
    action: status === 'sent' ? '发送短信支付链接' : '短信支付链接发送拦截',
    targetType: '短信',
    targetId: record.id,
    targetName: customer.name,
    after: status,
    summary: status === 'sent' ? `已向${customer.name}发送支付短信` : `${customer.name}支付短信未发送：${record.failureReason}`,
    result: status === 'sent' ? '成功' : (providerResult ? '失败' : '拦截'),
    storeId: customer.storeId
  });
  if (status !== 'sent') {
    return {
      ok: false,
      httpStatus: 409,
      errorCode: providerResult ? (providerResult.errorCode === 'NOT_CONFIGURED' ? 'NOT_CONFIGURED' : 'PROVIDER_ERROR') : 'VALIDATION_ERROR',
      message: record.failureReason || validation.reason,
      order,
      record,
      validation
    };
  }
  return { ok: true, order, record, validation };
}

export async function batchSendSmsMessagesWorkflow(db: ServerDB, user: User, items: BatchSmsMessageItem[]) {
  const records: Array<{ record?: SmsSendRecord; validation: SmsValidationResult }> = [];
  for (const item of items.slice(0, 20)) {
    const result = await sendSmsMessageWorkflow(db, user, item);
    records.push({
      record: result.record,
      validation: result.validation || { allowed: false, reason: result.ok ? '短信发送成功' : result.message }
    });
  }
  return records.filter((item): item is { record: SmsSendRecord; validation: SmsValidationResult } => Boolean(item.record));
}

export function addSmsBlacklistWorkflow(db: ServerDB, user: User, customerId?: string, reason = '手动加入黑名单'): SmsConsentWorkflowResult {
  if (!customerId) return { ok: false, httpStatus: 422, errorCode: 'VALIDATION_ERROR', message: '客户不能为空' };
  if (!canMaintainSmsConsent(db, user, customerId)) return { ok: false, httpStatus: 403, errorCode: 'FORBIDDEN', message: '无权维护该客户短信授权' };
  const customer = db.customers.find((item) => item.id === customerId);
  if (!customer) return { ok: false, httpStatus: 404, errorCode: 'NOT_FOUND', message: '客户不存在' };
  let consent = db.smsConsents.find((item) => item.customerId === customer.id);
  if (!consent) {
    consent = { customerId: customer.id, phone: customer.phone, smsAllowed: false, unsubscribed: false, blacklisted: true };
    db.smsConsents.push(consent);
  }
  Object.assign(consent, { smsAllowed: false, blacklisted: true, reason });
  createAudit(db, user, {
    module: '短信',
    action: '加入短信黑名单',
    targetType: '客户',
    targetId: customer.id,
    targetName: customer.name,
    after: '黑名单',
    summary: `${customer.name}已加入短信黑名单：${reason}`,
    storeId: customer.storeId
  });
  return { ok: true, consent };
}

export function removeSmsBlacklistWorkflow(db: ServerDB, user: User, customerId: string): SmsConsentWorkflowResult {
  if (!canMaintainSmsConsent(db, user, customerId)) return { ok: false, httpStatus: 403, errorCode: 'FORBIDDEN', message: '无权维护该客户短信授权' };
  const customer = db.customers.find((item) => item.id === customerId);
  if (!customer) return { ok: false, httpStatus: 404, errorCode: 'NOT_FOUND', message: '客户不存在' };
  const consent = db.smsConsents.find((item) => item.customerId === customerId);
  if (consent) {
    Object.assign(consent, { blacklisted: false, smsAllowed: !consent.unsubscribed, reason: undefined });
  }
  createAudit(db, user, {
    module: '短信',
    action: '移出短信黑名单',
    targetType: '客户',
    targetId: customer.id,
    targetName: customer.name,
    before: '黑名单',
    after: consent?.smsAllowed ? '允许发送' : '退订或未授权',
    summary: `${customer.name}已移出短信黑名单`,
    storeId: customer.storeId
  });
  return { ok: true, consent: consent || null };
}
