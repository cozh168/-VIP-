import dayjs from 'dayjs';
import { ProviderCallbackEvent, SmsConfig, SmsConsent, SmsSendRecord, SmsTemplate, SyncLog, User } from '../types';
import { replaceTemplateVariables, TemplateContext } from '../utils/template';
import { canSendCustomerMessage } from '../utils/fieldAccess';
import { apiRequest, isBackendApiEnabled, unwrapApiResponse } from './apiClient';
import { buildDemoTemplateContext, getDemoCurrentUser, getDemoRuntime, scopeCustomersForUser } from './demoRuntime';
import { wait } from './timing';

type DemoDB = Awaited<ReturnType<typeof getDemoRuntime>>['mockDB'];

async function createSmsAudit(...args: Parameters<typeof import('./auditService')['createOperationAudit']>) {
  const { createOperationAudit } = await import('./auditService');
  createOperationAudit(...args);
}

export async function getSmsConfig() {
  if (isBackendApiEnabled()) {
    return unwrapApiResponse(apiRequest<SmsConfig>('/api/sms/config'));
  }
  const { mockDB } = await getDemoRuntime();
  return wait(mockDB.smsConfig);
}

export async function saveSmsConfig(payload: Partial<SmsConfig>) {
  if (isBackendApiEnabled()) {
    return unwrapApiResponse(apiRequest<SmsConfig>('/api/sms/config', { method: 'PUT', body: payload }));
  }
  const { mockDB } = await getDemoRuntime();
  Object.assign(mockDB.smsConfig, payload, { accessKeyMasked: payload.accessKeyMasked || mockDB.smsConfig.accessKeyMasked, status: '已配置' });
  await createSmsAudit({
    module: '短信',
    action: '保存短信配置',
    targetType: '接口',
    targetId: mockDB.smsConfig.id,
    targetName: mockDB.smsConfig.provider,
    after: mockDB.smsConfig.status,
    summary: '短信接口配置已更新'
  });
  return wait(mockDB.smsConfig);
}

export async function testSmsConnection() {
  if (isBackendApiEnabled()) {
    return unwrapApiResponse(apiRequest<{ ok: boolean; message: string }>('/api/sms/test', { method: 'POST' }));
  }
  const { mockDB } = await getDemoRuntime();
  mockDB.smsConfig.lastTestAt = dayjs().format('YYYY-MM-DD HH:mm:ss');
  return wait({ ok: mockDB.smsConfig.enabled, message: mockDB.smsConfig.enabled ? '短信接口连接校验通过' : '短信配置未启用' });
}

export async function getSmsTemplates() {
  if (isBackendApiEnabled()) {
    return unwrapApiResponse(apiRequest<SmsTemplate[]>('/api/sms/templates'));
  }
  const { mockDB } = await getDemoRuntime();
  return wait(mockDB.smsTemplates);
}

export async function createSmsTemplate(payload: Omit<SmsTemplate, 'id' | 'createdAt' | 'updatedAt'>) {
  if (isBackendApiEnabled()) {
    return unwrapApiResponse(apiRequest<SmsTemplate>('/api/sms/templates', { method: 'POST', body: payload }));
  }
  const { mockDB } = await getDemoRuntime();
  const now = dayjs().format('YYYY-MM-DD HH:mm:ss');
  const template: SmsTemplate = { id: `sms-tpl-${Date.now()}`, ...payload, createdAt: now, updatedAt: now };
  mockDB.smsTemplates.unshift(template);
  await createSmsAudit({
    module: '短信',
    action: '新增短信模板',
    targetType: '模板',
    targetId: template.id,
    targetName: template.templateName,
    after: template.auditStatus,
    summary: `新增短信模板：${template.templateName}`
  });
  return wait(template);
}

export async function updateSmsTemplate(id: string, patch: Partial<SmsTemplate>) {
  if (isBackendApiEnabled()) {
    return unwrapApiResponse(apiRequest<SmsTemplate | null>(`/api/sms/templates/${id}`, { method: 'PATCH', body: patch }));
  }
  const { mockDB } = await getDemoRuntime();
  const target = mockDB.smsTemplates.find((template) => template.id === id);
  if (target) {
    const before = target.auditStatus;
    Object.assign(target, patch, { updatedAt: dayjs().format('YYYY-MM-DD HH:mm:ss') });
    await createSmsAudit({
      module: '短信',
      action: '更新短信模板',
      targetType: '模板',
      targetId: target.id,
      targetName: target.templateName,
      before,
      after: target.auditStatus,
      summary: `更新短信模板：${target.templateName}`
    });
  }
  return wait(target || null);
}

export async function disableSmsTemplate(id: string) {
  if (isBackendApiEnabled()) {
    return unwrapApiResponse(apiRequest<SmsTemplate | null>(`/api/sms/templates/${id}/disable`, { method: 'POST' }));
  }
  return updateSmsTemplate(id, { enabled: false });
}

export async function previewSmsTemplate(templateId: string, context: TemplateContext) {
  if (isBackendApiEnabled()) {
    return unwrapApiResponse(apiRequest<string>('/api/sms/preview', { method: 'POST', body: { templateId, context } }));
  }
  const { mockDB } = await getDemoRuntime();
  const template = mockDB.smsTemplates.find((item) => item.id === templateId);
  return wait(template ? replaceTemplateVariables(template.content, context) : '');
}

function maskPhone(phone: string) {
  return `${phone.slice(0, 3)}****${phone.slice(-4)}`;
}

function validateSms(db: DemoDB, user: User | null | undefined, customerId: string, content: string) {
  const customer = db.customers.find((item) => item.id === customerId);
  const consent = db.smsConsents.find((item) => item.customerId === customerId);
  const todayRecords = db.smsSendRecords.filter((record) => record.customerId === customerId && dayjs(record.createdAt).isSame(dayjs(), 'day'));
  const salesRecords = db.smsSendRecords.filter((record) => record.senderId === (user?.id || customer?.salesId) && dayjs(record.createdAt).isSame(dayjs(), 'day'));
  const storeRecords = db.smsSendRecords.filter((record) => record.storeId === customer?.storeId && dayjs(record.createdAt).isSame(dayjs(), 'day'));
  const sensitiveWords = ['返现', '稳赚', '最低价', '骚扰'];
  if (!customer) return { allowed: false, reason: '客户不存在' };
  if (!user || !canSendCustomerMessage(user)) return { allowed: false, reason: '当前角色无短信发送权限' };
  if (!scopeCustomersForUser(db.customers, user).some((item) => item.id === customerId)) return { allowed: false, reason: '当前角色不可触达该客户' };
  if (consent?.blacklisted) return { allowed: false, reason: '该客户在短信黑名单中，不可继续发送短信' };
  if (consent?.unsubscribed || consent?.smsAllowed === false) return { allowed: false, reason: '该客户已退订短信，不可继续发送短信' };
  if (todayRecords.length >= db.smsConfig.singleCustomerDailyLimit) return { allowed: false, reason: '单客户每日短信次数已达上限' };
  if (salesRecords.length >= 80) return { allowed: false, reason: '销售今日短信次数已达上限' };
  if (storeRecords.length >= 300) return { allowed: false, reason: '门店今日短信次数已达上限' };
  if (dayjs().hour() >= 21 || dayjs().hour() < 8) return { allowed: false, reason: '夜间发送限制，8:00-21:00外不可发送' };
  if (sensitiveWords.some((word) => content.includes(word))) return { allowed: false, reason: '短信包含敏感词，需审核' };
  return { allowed: true, reason: todayRecords.length ? '今日已发送过短信，请确认不是重复内容' : '短信授权与频控通过' };
}

export async function sendSmsMessage(payload: {
  customerId: string;
  templateId?: string;
  content: string;
  variables?: Record<string, string | number | boolean | undefined>;
  taskId?: string;
}) {
  if (isBackendApiEnabled()) {
    return unwrapApiResponse(apiRequest<{ record: SmsSendRecord; validation: { allowed: boolean; reason: string } } | null>('/api/sms/send', { method: 'POST', body: payload }));
  }
  const { mockDB } = await getDemoRuntime();
  const user = await getDemoCurrentUser();
  const customer = mockDB.customers.find((item) => item.id === payload.customerId);
  const validation = validateSms(mockDB, user, payload.customerId, payload.content);
  const now = dayjs().format('YYYY-MM-DD HH:mm:ss');
  if (!customer) return wait(null);
  const hardBlocked = ['黑名单', '退订', '无短信发送权限', '不可触达'].some((keyword) => validation.reason.includes(keyword));
  const status: SmsSendRecord['status'] = validation.allowed ? 'sent' : validation.reason.includes('黑名单') ? 'blocked' : validation.reason.includes('退订') ? 'unsubscribed' : 'rejected';
  const record: SmsSendRecord = {
    id: `sms-rec-${Date.now()}`,
    customerId: customer.id,
    taskId: payload.taskId,
    templateId: payload.templateId,
    phoneMasked: maskPhone(customer.phone),
    content: payload.content,
    variables: payload.variables || {},
    senderId: user?.id || customer.salesId || 'system',
    storeId: customer.storeId,
    status,
    providerMessageId: status === 'sent' ? `SMSMSG${Date.now()}` : undefined,
    failureReason: status === 'sent' ? undefined : validation.reason,
    sentAt: status === 'sent' ? now : undefined,
    createdAt: now
  };
  mockDB.smsSendRecords.unshift(record);
  if (status === 'sent' || (!hardBlocked && status === 'rejected')) {
    mockDB.interactions.unshift({
      id: `interaction-${record.id}`,
      customerId: customer.id,
      taskId: payload.taskId,
      salesId: record.senderId,
      channel: '短信',
      type: '短信记录',
      summary: `短信触达：${status}`,
      content: payload.content,
      result: status === 'sent' ? '成功跟进' : '需再跟进',
      createdAt: now,
      relatedId: record.id
    });
  }
  await createSmsAudit({
    module: '短信',
    action: status === 'sent' ? '发送短信' : '短信发送拦截',
    targetType: '短信',
    targetId: record.id,
    targetName: customer.name,
    after: status,
    summary: status === 'sent' ? `已向${customer.name}发送短信` : `${customer.name}短信未发送：${validation.reason}`,
    result: status === 'sent' ? '成功' : '拦截',
    storeId: customer.storeId
  });
  return wait({ record, validation });
}

export async function batchSendSms(customerIds: string[], templateId: string, context: TemplateContext = {}) {
  if (isBackendApiEnabled()) {
    return unwrapApiResponse(apiRequest<Array<{ record: SmsSendRecord; validation: { allowed: boolean; reason: string } }>>('/api/sms/batch-send', { method: 'POST', body: { customerIds, templateId, context } }));
  }
  const { mockDB } = await getDemoRuntime();
  const user = await getDemoCurrentUser();
  const template = mockDB.smsTemplates.find((item) => item.id === templateId);
  if (!template) return wait([]);
  const scopedIds = new Set(scopeCustomersForUser(mockDB.customers, user).map((customer) => customer.id));
  const targets = customerIds.filter((id) => scopedIds.has(id)).slice(0, 1);
  const result = await Promise.all(
    targets.map((customerId) => {
      return buildDemoTemplateContext(customerId).then((demoContext) => {
        const perCustomerContext = { ...context, ...demoContext };
        return sendSmsMessage({
          customerId,
          templateId,
          content: replaceTemplateVariables(template.content, perCustomerContext),
          variables: Object.fromEntries(Object.entries(perCustomerContext).filter(([, value]) => value !== null && value !== undefined)) as Record<string, string | number | boolean | undefined>
        });
      });
    })
  );
  return wait(result);
}

export async function getSmsSendRecords() {
  if (isBackendApiEnabled()) {
    return unwrapApiResponse(apiRequest<SmsSendRecord[]>('/api/sms/records'));
  }
  const { mockDB } = await getDemoRuntime();
  const user = await getDemoCurrentUser();
  const customerIds = new Set(scopeCustomersForUser(mockDB.customers, user).map((customer) => customer.id));
  return wait(mockDB.smsSendRecords.filter((record) => customerIds.has(record.customerId)));
}

export async function getSmsConsents() {
  if (isBackendApiEnabled()) {
    return unwrapApiResponse(apiRequest<SmsConsent[]>('/api/sms/consents'));
  }
  const { mockDB } = await getDemoRuntime();
  const user = await getDemoCurrentUser();
  const customerIds = new Set(scopeCustomersForUser(mockDB.customers, user).map((customer) => customer.id));
  return wait(mockDB.smsConsents.filter((consent) => customerIds.has(consent.customerId)));
}

export async function getSmsStatus(recordId: string) {
  if (isBackendApiEnabled()) {
    return unwrapApiResponse(apiRequest<SmsSendRecord | null>(`/api/sms/status/${recordId}`));
  }
  const { mockDB } = await getDemoRuntime();
  return wait(mockDB.smsSendRecords.find((record) => record.id === recordId) || null);
}

export async function getSmsCallbackLogs() {
  if (isBackendApiEnabled()) {
    return unwrapApiResponse(apiRequest<{ syncLogs: SyncLog[]; callbackEvents: ProviderCallbackEvent[] }>('/api/sms/callback-logs'));
  }
  const { mockDB } = await getDemoRuntime();
  return wait({
    syncLogs: mockDB.syncLogs.filter((log) => log.provider === '短信'),
    callbackEvents: mockDB.providerCallbackEvents.filter((event) => event.provider === '短信')
  });
}

export async function addSmsBlacklist(customerId: string, reason = '手动加入黑名单') {
  if (isBackendApiEnabled()) {
    return unwrapApiResponse(apiRequest<SmsConsent | null>('/api/sms/blacklist', { method: 'POST', body: { customerId, reason } }));
  }
  const { mockDB } = await getDemoRuntime();
  const customer = mockDB.customers.find((item) => item.id === customerId);
  if (!customer) return wait(null);
  let consent = mockDB.smsConsents.find((item) => item.customerId === customerId);
  if (!consent) {
    consent = { customerId, phone: customer.phone, smsAllowed: false, unsubscribed: false, blacklisted: true, reason };
    mockDB.smsConsents.push(consent);
  }
  Object.assign(consent, { smsAllowed: false, blacklisted: true, reason });
  await createSmsAudit({
    module: '短信',
    action: '加入短信黑名单',
    targetType: '客户',
    targetId: customer.id,
    targetName: customer.name,
    after: '黑名单',
    summary: `${customer.name}已加入短信黑名单：${reason}`,
    storeId: customer.storeId
  });
  return wait(consent);
}

export async function removeSmsBlacklist(customerId: string) {
  if (isBackendApiEnabled()) {
    return unwrapApiResponse(apiRequest<SmsConsent | null>(`/api/sms/blacklist/${customerId}/remove`, { method: 'POST' }));
  }
  const { mockDB } = await getDemoRuntime();
  const consent = mockDB.smsConsents.find((item) => item.customerId === customerId);
  if (consent) {
    Object.assign(consent, { blacklisted: false, smsAllowed: !consent.unsubscribed, reason: undefined });
    const customer = mockDB.customers.find((item) => item.id === customerId);
    await createSmsAudit({
      module: '短信',
      action: '移出短信黑名单',
      targetType: '客户',
      targetId: customerId,
      targetName: customer?.name,
      before: '黑名单',
      after: consent.smsAllowed ? '允许发送' : '退订',
      summary: `${customer?.name || customerId}已移出短信黑名单`,
      storeId: customer?.storeId
    });
  }
  return wait(consent || null);
}

export async function getSmsBlacklist() {
  if (isBackendApiEnabled()) {
    return unwrapApiResponse(apiRequest<SmsConsent[]>('/api/sms/blacklist'));
  }
  const { mockDB } = await getDemoRuntime();
  const user = await getDemoCurrentUser();
  const customerIds = new Set(scopeCustomersForUser(mockDB.customers, user).map((customer) => customer.id));
  return wait(mockDB.smsConsents.filter((item) => item.blacklisted && customerIds.has(item.customerId)));
}

export const smsService = {
  getSmsConfig,
  saveSmsConfig,
  testSmsConnection,
  getSmsTemplates,
  createSmsTemplate,
  updateSmsTemplate,
  disableSmsTemplate,
  previewSmsTemplate,
  sendSmsMessage,
  batchSendSms,
  getSmsSendRecords,
  getSmsConsents,
  getSmsStatus,
  getSmsCallbackLogs,
  addSmsBlacklist,
  removeSmsBlacklist,
  getSmsBlacklist
};
