import { createHash } from 'node:crypto';
import dayjs from 'dayjs';
import {
  ConversationAnalysisProviderInput,
  ConversationAnalysisProviderResult,
  PaymentChannel,
  PaymentOrder,
  PaymentStatus,
  ProviderCapability,
  ProviderContract,
  SmsStatus,
  SyncLog,
  SyncProvider
} from '../../src/types';
import { resolveAppMode } from '../db/databaseConfig';
import { ServerDB } from '../repository';
import { createWuuxiangCrmProviderAdapter, getWuuxiangCrmProviderConfigFromEnv } from './wuuxiangCrmProvider';
import { createWuuxiangPosProviderAdapter, getWuuxiangPosProviderConfigFromEnv } from './wuuxiangPosProvider';

export type ProviderErrorCode = 'NOT_CONFIGURED' | 'PROVIDER_ERROR' | 'PROVIDER_TIMEOUT' | 'SIGNATURE_INVALID' | 'IDEMPOTENCY_CONFLICT';

export interface ProviderReadiness {
  provider: SyncProvider;
  tier: 'core' | 'reserved';
  configured: boolean;
  enabled: boolean;
  mode: 'mock' | 'real';
  runtimeReady: boolean;
  status: 'mock_ready' | 'ready' | 'not_configured';
  message: string;
  envKey: string;
  runtimeSwitchEnabled: boolean;
  adapterRegistered: boolean;
  missingRequirements: string[];
  requiredCapabilities: ProviderCapability[];
  optionalCapabilities: ProviderCapability[];
  idempotencyKey: string;
  evidenceTables: string[];
}

export interface ProviderConnectionResult {
  provider: SyncProvider;
  ok: boolean;
  mode: 'mock' | 'real';
  message: string;
  errorCode?: ProviderErrorCode;
}

export interface ProviderSyncResult {
  log: SyncLog;
  mode: 'mock' | 'real';
}

export interface ProviderSyncOptions {
  successCount?: number;
  failedCount?: number;
  errorMessage?: string;
}

export interface SmsProviderSendResult {
  providerMessageId?: string;
  status: SmsStatus;
  deliveredAt?: string;
  errorCode?: ProviderErrorCode;
  failureReason?: string;
}

export interface WecomProviderSendResult {
  providerMessageId?: string;
  status: '已发送' | '失败';
  errorCode?: ProviderErrorCode;
  failureReason?: string;
}

export interface PaymentProviderOrderResult {
  paymentStatus: PaymentStatus;
  paymentUrl?: string;
  qrCodeUrl?: string;
  transactionNo?: string;
  errorCode?: ProviderErrorCode;
  failureReason?: string;
}

export interface ConversationProviderAnalyzeResult extends ConversationAnalysisProviderResult {
  errorCode?: ProviderErrorCode;
}

export interface ProviderOutboundMessageContext {
  customerId?: string;
  phone?: string;
  externalUserId?: string;
  taskId?: string;
  templateId?: string;
  orderId?: string;
  operation?: string;
}

type MaybePromise<T> = T | Promise<T>;

export interface ExternalProviderAdapter {
  testConnection(db: ServerDB, provider: SyncProvider): MaybePromise<ProviderConnectionResult>;
  sync?(db: ServerDB, provider: SyncProvider, options?: ProviderSyncOptions): MaybePromise<ProviderSyncResult>;
  sendWecomMessage?(content: string, context?: ProviderOutboundMessageContext): MaybePromise<WecomProviderSendResult>;
  sendSmsMessage?(content: string, context?: ProviderOutboundMessageContext): MaybePromise<SmsProviderSendResult>;
  createPaymentOrder?(orderId: string, channel: PaymentChannel): MaybePromise<PaymentProviderOrderResult>;
  queryPaymentStatus?(order: PaymentOrder): MaybePromise<PaymentStatus>;
  analyzeConversation?(input: ConversationAnalysisProviderInput): MaybePromise<ConversationProviderAnalyzeResult>;
}

const realProviderAdapters = new Map<SyncProvider, ExternalProviderAdapter>();
export const coreExternalProviders: SyncProvider[] = ['POS', 'CRM', '企业微信', 'TicNote', '短信', '支付'];
export const reservedExternalProviders: SyncProvider[] = ['评价'];
const allExternalProviders: SyncProvider[] = [...coreExternalProviders, ...reservedExternalProviders];

const providerContracts: Record<SyncProvider, ProviderContract> = {
  POS: {
    provider: 'POS',
    tier: 'core',
    envKey: 'REAL_POS_PROVIDER_ENABLED',
    requiredCapabilities: ['testConnection', 'sync'],
    optionalCapabilities: [],
    configChecklist: ['接口地址', '门店映射', '字段映射版本', '同步频率', '后端密钥引用'],
    inboundObjects: ['消费订单', '菜品明细', '储值余额', '积分', '券包'],
    outboundOperations: ['连接测试', '手动同步'],
    idempotencyKey: 'provider + orderNo + storeId',
    evidenceTables: ['sync_logs', 'provider_request_logs', 'data_mapping_versions', 'pos_orders'],
    notConfiguredBehavior: '生产模式返回 NOT_CONFIGURED，不写入成功同步日志。'
  },
  CRM: {
    provider: 'CRM',
    tier: 'core',
    envKey: 'REAL_CRM_PROVIDER_ENABLED',
    requiredCapabilities: ['testConnection', 'sync'],
    optionalCapabilities: [],
    configChecklist: ['会员系统地址', '会员ID字段', '手机号字段', '客户合并规则', '后端密钥引用'],
    inboundObjects: ['CRM会员', '会员等级', '生日权益', '企业客户标记', '历史备注'],
    outboundOperations: ['连接测试', '手动同步'],
    idempotencyKey: 'provider + memberId，缺 memberId 时用手机号',
    evidenceTables: ['sync_logs', 'provider_request_logs', 'data_mapping_versions', 'crm_members', 'customers'],
    notConfiguredBehavior: '生产模式返回 NOT_CONFIGURED，客户合并和会员同步不假成功。'
  },
  企业微信: {
    provider: '企业微信',
    tier: 'core',
    envKey: 'REAL_WECOM_PROVIDER_ENABLED',
    requiredCapabilities: ['testConnection', 'sync', 'sendWecomMessage'],
    optionalCapabilities: [],
    configChecklist: ['CorpID', 'AgentID', 'Secret后端引用', '回调token', '回调aes key'],
    inboundObjects: ['客户好友', '聊天消息', '发送状态', '客户回复'],
    outboundOperations: ['连接测试', '手动同步', '发送企微消息', '发送企微支付链接'],
    idempotencyKey: 'provider + external_userid + msgId',
    evidenceTables: ['sync_logs', 'provider_request_logs', 'data_mapping_versions', 'wecom_messages', 'interactions'],
    notConfiguredBehavior: '生产模式返回 NOT_CONFIGURED，不把企微消息标记为已发送。'
  },
  TicNote: {
    provider: 'TicNote',
    tier: 'core',
    envKey: 'REAL_TICNOTE_PROVIDER_ENABLED',
    requiredCapabilities: ['testConnection', 'sync', 'analyzeConversation'],
    optionalCapabilities: [],
    configChecklist: ['项目ID', 'Provider Proxy地址', 'Provider Proxy Token后端引用', '同步频率', '对话分析回调Token'],
    inboundObjects: ['通话记录', '转写文本', 'AI摘要', '客户意向', '下次跟进时间', '对话分析结果'],
    outboundOperations: ['连接测试', '手动同步', '对话分析'],
    idempotencyKey: 'provider + recordId',
    evidenceTables: ['sync_logs', 'provider_request_logs', 'provider_callback_events', 'data_mapping_versions', 'ticnote_records', 'conversation_analysis_results', 'interactions'],
    notConfiguredBehavior: '生产模式返回 NOT_CONFIGURED，不生成听记跟进记录，也不伪造对话分析成功结果。'
  },
  短信: {
    provider: '短信',
    tier: 'core',
    envKey: 'REAL_SMS_PROVIDER_ENABLED',
    requiredCapabilities: ['testConnection', 'sendSmsMessage'],
    optionalCapabilities: [],
    configChecklist: ['短信服务商', '短信签名', '模板编码', 'AccessKey后端引用', '回调地址'],
    inboundObjects: ['短信状态回执', '退订事件', '失败原因'],
    outboundOperations: ['连接测试', '发送短信', '发送支付短信'],
    idempotencyKey: 'provider + providerMessageId，未返回前用 taskId + customerId + templateId + date',
    evidenceTables: ['provider_request_logs', 'provider_callback_events', 'sms_send_records', 'sms_consents'],
    notConfiguredBehavior: '生产模式返回 NOT_CONFIGURED，不把短信记录标记为 sent。'
  },
  支付: {
    provider: '支付',
    tier: 'core',
    envKey: 'REAL_PAYMENT_PROVIDER_ENABLED',
    requiredCapabilities: ['testConnection', 'createPaymentOrder'],
    optionalCapabilities: ['queryPaymentStatus'],
    configChecklist: ['微信/支付宝/企微支付链接provider', '商户号', '证书密钥引用', '回调token'],
    inboundObjects: ['支付状态回调', '退款状态', '交易流水号'],
    outboundOperations: ['连接测试', '创建支付订单', '查询支付状态'],
    idempotencyKey: 'provider + paymentOrderId，回调用 transactionNo 去重',
    evidenceTables: ['provider_request_logs', 'provider_callback_events', 'payment_orders', 'memberships', 'interactions'],
    notConfiguredBehavior: '生产模式返回 NOT_CONFIGURED，线上支付订单不创建成功链接。'
  },
  评价: {
    provider: '评价',
    tier: 'reserved',
    envKey: 'REAL_REVIEW_PROVIDER_ENABLED',
    requiredCapabilities: ['testConnection', 'sync'],
    optionalCapabilities: [],
    configChecklist: ['评价平台地址', '门店映射', '回调地址'],
    inboundObjects: ['差评预警', '满意度', '服务问题摘要'],
    outboundOperations: ['连接测试', '手动同步'],
    idempotencyKey: 'provider + reviewId',
    evidenceTables: ['sync_logs', 'provider_request_logs', 'data_mapping_versions'],
    notConfiguredBehavior: '预留接口未配置不影响 6 个核心接口交付。'
  }
};

export function registerExternalProviderAdapter(provider: SyncProvider, adapter: ExternalProviderAdapter) {
  realProviderAdapters.set(provider, adapter);
  return () => {
    if (realProviderAdapters.get(provider) === adapter) realProviderAdapters.delete(provider);
  };
}

export function clearExternalProviderAdapters() {
  realProviderAdapters.clear();
}

const providerProxyEnvPrefix: Record<SyncProvider, string> = {
  POS: 'POS',
  CRM: 'CRM',
  企业微信: 'WECOM',
  TicNote: 'TICNOTE',
  短信: 'SMS',
  支付: 'PAYMENT',
  评价: 'REVIEW'
};

function trimBaseUrl(value?: string) {
  return value?.trim().replace(/\/$/, '');
}

function getProxyConfig(provider: SyncProvider) {
  const prefix = providerProxyEnvPrefix[provider];
  const baseUrl = trimBaseUrl(process.env[`${prefix}_PROVIDER_PROXY_URL`]);
  if (!baseUrl) return undefined;
  return {
    baseUrl,
    token: process.env[`${prefix}_PROVIDER_PROXY_TOKEN`],
    timeoutMs: Number(process.env[`${prefix}_PROVIDER_PROXY_TIMEOUT_MS`] || process.env.PROVIDER_PROXY_TIMEOUT_MS || 8000)
  };
}

async function requestProviderProxy<T>(
  provider: SyncProvider,
  path: string,
  options: { method?: 'GET' | 'POST'; body?: Record<string, unknown> } = {}
): Promise<T> {
  const config = getProxyConfig(provider);
  if (!config) throw new Error(`${provider} HTTP proxy 未配置`);
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), Number.isFinite(config.timeoutMs) ? config.timeoutMs : 8000);
  try {
    const response = await fetch(`${config.baseUrl}${path}`, {
      method: options.method || 'GET',
      signal: controller.signal,
      headers: {
        'content-type': 'application/json',
        ...(config.token ? { authorization: `Bearer ${config.token}` } : {})
      },
      body: options.body ? JSON.stringify(options.body) : undefined
    });
    const text = await response.text();
    const json = text ? JSON.parse(text) as { success?: boolean; data?: T; message?: string; errorCode?: string } : {};
    if (!response.ok || json.success === false) {
      throw new Error(json.message || `${provider} HTTP proxy 返回 ${response.status}`);
    }
    return (json.data ?? json) as T;
  } catch (error) {
    if ((error as { name?: string }).name === 'AbortError') throw new Error(`${provider} HTTP proxy 请求超时`);
    throw error;
  } finally {
    clearTimeout(timeout);
  }
}

function stableHash(value: string) {
  return createHash('sha256').update(value).digest('hex').slice(0, 16);
}

function normalizeIdempotencyPart(value: unknown) {
  if (value === undefined || value === null || value === '') return undefined;
  return String(value).replace(/[^a-zA-Z0-9._-]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 64);
}

function runtimeIdempotencyKey(provider: SyncProvider, capability: ProviderCapability, parts: unknown[]) {
  const normalized = [provider, capability, ...parts]
    .map(normalizeIdempotencyPart)
    .filter(Boolean) as string[];
  if (normalized.length <= 2) normalized.push(String(Date.now()));
  return `runtime:${normalized.join(':')}`.slice(0, 180);
}

function runtimeContractFields(provider: SyncProvider, capability: ProviderCapability, parts: unknown[]) {
  return {
    provider,
    dryRun: false,
    contractCheck: false,
    idempotencyKey: runtimeIdempotencyKey(provider, capability, parts)
  };
}

function createHttpProxyAdapter(provider: SyncProvider): ExternalProviderAdapter {
  return {
    async testConnection() {
      const data = await requestProviderProxy<{ ok?: boolean; message?: string }>(provider, `/health?provider=${encodeURIComponent(provider)}`);
      return {
        provider,
        ok: data.ok !== false,
        mode: 'real',
        message: data.message || `${provider} HTTP proxy 连接正常`
      };
    },
    async sync(db, providerValue, options) {
      const now = dayjs().format('YYYY-MM-DD HH:mm:ss');
      const data = await requestProviderProxy<{ successCount?: number; failedCount?: number; errorMessage?: string }>(providerValue, '/sync', {
        method: 'POST',
        body: {
          ...runtimeContractFields(providerValue, 'sync', [dayjs().format('YYYYMMDDHHmmss')]),
          options
        }
      });
      const log: SyncLog = {
        id: `sync-http-${providerValue}-${Date.now()}`,
        provider: providerValue,
        startedAt: now,
        finishedAt: dayjs().format('YYYY-MM-DD HH:mm:ss'),
        status: Number(data.failedCount || 0) > 0 ? (Number(data.successCount || 0) > 0 ? '部分失败' : '失败') : '成功',
        successCount: Number(data.successCount || 0),
        failedCount: Number(data.failedCount || 0),
        errorMessage: data.errorMessage
      };
      db.syncLogs.unshift(log);
      return { log, mode: 'real' };
    },
    async sendWecomMessage(content, context) {
      const data = await requestProviderProxy<{ providerMessageId?: string; status?: '已发送' | '失败'; failureReason?: string }>('企业微信', '/wecom/send', {
        method: 'POST',
        body: {
          ...runtimeContractFields('企业微信', 'sendWecomMessage', [
            context?.externalUserId,
            context?.customerId,
            context?.taskId,
            context?.templateId,
            context?.orderId,
            stableHash(content)
          ]),
          externalUserId: context?.externalUserId,
          customerId: context?.customerId,
          taskId: context?.taskId,
          templateId: context?.templateId,
          orderId: context?.orderId,
          operation: context?.operation,
          content
        }
      });
      return {
        providerMessageId: data.providerMessageId,
        status: data.status || '已发送',
        failureReason: data.failureReason,
        errorCode: data.status === '失败' ? 'PROVIDER_ERROR' : undefined
      };
    },
    async sendSmsMessage(content, context) {
      const data = await requestProviderProxy<{ providerMessageId?: string; status?: SmsStatus; deliveredAt?: string; failureReason?: string }>('短信', '/sms/send', {
        method: 'POST',
        body: {
          ...runtimeContractFields('短信', 'sendSmsMessage', [
            context?.phone,
            context?.customerId,
            context?.taskId,
            context?.templateId,
            context?.orderId,
            stableHash(content)
          ]),
          phone: context?.phone,
          customerId: context?.customerId,
          taskId: context?.taskId,
          templateId: context?.templateId,
          orderId: context?.orderId,
          operation: context?.operation,
          content
        }
      });
      return {
        providerMessageId: data.providerMessageId,
        status: data.status || 'sent',
        deliveredAt: data.deliveredAt,
        failureReason: data.failureReason,
        errorCode: data.status && !['sent', 'delivered'].includes(data.status) ? 'PROVIDER_ERROR' : undefined
      };
    },
    async createPaymentOrder(orderId, channel) {
      const data = await requestProviderProxy<PaymentProviderOrderResult>('支付', '/payment/orders', {
        method: 'POST',
        body: {
          ...runtimeContractFields('支付', 'createPaymentOrder', [orderId]),
          orderId,
          channel
        }
      });
      return {
        paymentStatus: data.paymentStatus || 'pending',
        paymentUrl: data.paymentUrl,
        qrCodeUrl: data.qrCodeUrl,
        transactionNo: data.transactionNo,
        errorCode: data.errorCode,
        failureReason: data.failureReason
      };
    },
    async queryPaymentStatus(order) {
      const data = await requestProviderProxy<{ paymentStatus?: PaymentStatus }>('支付', '/payment/status', {
        method: 'POST',
        body: {
          ...runtimeContractFields('支付', 'queryPaymentStatus', [order.id, order.transactionNo]),
          orderId: order.id,
          transactionNo: order.transactionNo
        }
      });
      return data.paymentStatus || order.paymentStatus;
    },
    async analyzeConversation(input) {
      return requestProviderProxy<ConversationProviderAnalyzeResult>('TicNote', '/conversation/analyze', {
        method: 'POST',
        body: {
          ...runtimeContractFields('TicNote', 'analyzeConversation', [input.sourceType, input.sourceId]),
          ...input
        }
      });
    }
  };
}

export function registerHttpProviderAdaptersFromEnv() {
  const unregisterFns: Array<() => void> = [];
  allExternalProviders.forEach((provider) => {
    if (!getProxyConfig(provider)) return;
    unregisterFns.push(registerExternalProviderAdapter(provider, createHttpProxyAdapter(provider)));
  });
  return () => unregisterFns.forEach((unregister) => unregister());
}

export function registerWuuxiangCrmProviderFromEnv() {
  const config = getWuuxiangCrmProviderConfigFromEnv();
  if (!config) return () => {};
  return registerExternalProviderAdapter('CRM', createWuuxiangCrmProviderAdapter(config));
}

export function registerWuuxiangPosProviderFromEnv() {
  const config = getWuuxiangPosProviderConfigFromEnv();
  if (!config) return () => {};
  return registerExternalProviderAdapter('POS', createWuuxiangPosProviderAdapter(config));
}

export function externalProviderMode(): 'mock' | 'real' {
  if (process.env.EXTERNAL_PROVIDER_MODE === 'real') return 'real';
  if (process.env.EXTERNAL_PROVIDER_MODE === 'mock') return 'mock';
  return resolveAppMode() === 'production' ? 'real' : 'mock';
}

function countByProvider(db: ServerDB, provider: SyncProvider) {
  const map: Record<SyncProvider, number> = {
    POS: db.posOrders.length,
    CRM: db.crmMembers.length,
    企业微信: db.wecomMessages.length,
    TicNote: db.ticNoteRecords.length,
    短信: db.smsSendRecords.length,
    支付: db.paymentOrders.length,
    评价: db.syncLogs.filter((log) => log.provider === '评价').reduce((sum, item) => sum + item.successCount, 0)
  };
  return map[provider] || 0;
}

function configured(db: ServerDB, provider: SyncProvider) {
  if (provider === '短信') return db.smsConfig.enabled && db.smsConfig.status !== '异常';
  return Boolean(db.syncConfigs.find((item) => item.provider === provider)?.configured);
}

function enabled(db: ServerDB, provider: SyncProvider) {
  if (provider === '短信') return db.smsConfig.enabled;
  return Boolean(db.syncConfigs.find((item) => item.provider === provider)?.enabled);
}

function realProviderEnvKey(provider: SyncProvider) {
  return providerContracts[provider].envKey;
}

function missingRealProviderRequirements(provider: SyncProvider) {
  const missing: string[] = [];
  const envKey = realProviderEnvKey(provider);
  if (process.env[envKey] !== 'true') missing.push(envKey);
  const adapter = realProviderAdapters.get(provider);
  if (!adapter) {
    missing.push('adapter');
    return missing;
  }
  providerContracts[provider].requiredCapabilities.forEach((capability) => {
    if (typeof adapter[capability] !== 'function') missing.push(capability);
  });
  return missing;
}

function realProviderRuntimeReady(provider: SyncProvider) {
  return missingRealProviderRequirements(provider).length === 0;
}

function isProviderReadyForOutbound(provider: SyncProvider) {
  return externalProviderMode() === 'mock' || realProviderRuntimeReady(provider);
}

export function getExternalProviderReadiness(db: ServerDB): ProviderReadiness[] {
  const mode = externalProviderMode();
  return allExternalProviders.map((provider) => {
    const providerConfigured = configured(db, provider);
    const providerEnabled = enabled(db, provider);
    const envKey = realProviderEnvKey(provider);
    const missingRequirements = mode === 'mock' ? [] : missingRealProviderRequirements(provider);
    const runtimeReady = mode === 'mock' || realProviderRuntimeReady(provider);
    const ready = providerConfigured && providerEnabled && runtimeReady;
    return {
      provider,
      tier: coreExternalProviders.includes(provider) ? 'core' : 'reserved',
      configured: providerConfigured,
      enabled: providerEnabled,
      mode,
      runtimeReady,
      status: mode === 'mock' && providerConfigured && providerEnabled ? 'mock_ready' : ready ? 'ready' : 'not_configured',
      envKey,
      runtimeSwitchEnabled: mode === 'mock' || process.env[envKey] === 'true',
      adapterRegistered: mode === 'mock' || realProviderAdapters.has(provider),
      missingRequirements,
      requiredCapabilities: providerContracts[provider].requiredCapabilities,
      optionalCapabilities: providerContracts[provider].optionalCapabilities,
      idempotencyKey: providerContracts[provider].idempotencyKey,
      evidenceTables: providerContracts[provider].evidenceTables,
      message: ready
        ? `${provider}${mode === 'mock' ? ' mock provider' : '真实 provider'} 可用`
        : mode === 'real'
          ? `${provider}真实 provider 未就绪：${missingRequirements.join('、') || '接口配置未启用'}`
          : `${provider}尚未完成配置或未启用`
    };
  });
}

export function getExternalProviderContracts() {
  return allExternalProviders.map((provider) => ({ ...providerContracts[provider] }));
}

function mockConnectionResult(provider: SyncProvider): ProviderConnectionResult {
  return {
    provider,
    ok: true,
    mode: 'mock',
    message: `${provider} mock provider 连接校验通过`
  };
}

export async function testExternalProviderConnection(db: ServerDB, provider: SyncProvider): Promise<ProviderConnectionResult> {
  const mode = externalProviderMode();
  const readiness = getExternalProviderReadiness(db).find((item) => item.provider === provider);
  const ok = Boolean(readiness && readiness.status !== 'not_configured');
  if (ok && mode === 'mock') return mockConnectionResult(provider);
  if (ok && mode === 'real') {
    try {
      return await realProviderAdapters.get(provider)!.testConnection(db, provider);
    } catch (error) {
      return {
        provider,
        ok: false,
        mode,
        message: error instanceof Error ? error.message : `${provider}真实 provider 连接测试失败`,
        errorCode: 'PROVIDER_ERROR'
      };
    }
  }
  return {
    provider,
    ok,
    mode,
    message: ok ? `${provider}${mode === 'mock' ? ' mock provider' : ' provider'} 连接校验通过` : readiness?.message || `${provider}尚未完成配置`,
    errorCode: ok ? undefined : 'NOT_CONFIGURED'
  };
}

export async function syncExternalProvider(db: ServerDB, provider: SyncProvider, options: ProviderSyncOptions = {}): Promise<ProviderSyncResult> {
  const now = dayjs().format('YYYY-MM-DD HH:mm:ss');
  const readiness = getExternalProviderReadiness(db).find((item) => item.provider === provider);
  if (readiness?.status === 'not_configured') {
    const log: SyncLog = {
      id: `sync-provider-${provider}-${Date.now()}`,
      provider,
      startedAt: now,
      finishedAt: now,
      status: '失败',
      successCount: 0,
      failedCount: 1,
      errorMessage: readiness.message
    };
    db.syncLogs.unshift(log);
    return { log, mode: externalProviderMode() };
  }
  if (externalProviderMode() === 'real') {
    try {
      return await realProviderAdapters.get(provider)!.sync!(db, provider, options);
    } catch (error) {
      const log: SyncLog = {
        id: `sync-provider-${provider}-${Date.now()}`,
        provider,
        startedAt: now,
        finishedAt: now,
        status: '失败',
        successCount: 0,
        failedCount: 1,
        errorMessage: error instanceof Error ? error.message : `${provider}真实provider同步失败`
      };
      db.syncLogs.unshift(log);
      return { log, mode: externalProviderMode() };
    }
  }
  const successCount = options.successCount ?? countByProvider(db, provider);
  const failedCount = options.failedCount ?? 0;
  const log: SyncLog = {
    id: `sync-provider-${provider}-${Date.now()}`,
    provider,
    startedAt: now,
    finishedAt: now,
    status: failedCount > 0 ? (successCount > 0 ? '部分失败' : '失败') : '成功',
    successCount,
    failedCount,
    errorMessage: options.errorMessage
  };
  db.syncLogs.unshift(log);
  const config = db.syncConfigs.find((item) => item.provider === provider);
  if (config) config.lastSyncAt = now;
  if (provider === '短信') db.smsConfig.lastSyncAt = now;
  return { log, mode: externalProviderMode() };
}

export async function sendWecomProviderMessage(content: string, context?: ProviderOutboundMessageContext): Promise<WecomProviderSendResult> {
  if (externalProviderMode() === 'real') {
    if (!isProviderReadyForOutbound('企业微信')) {
      return { status: '失败', errorCode: 'NOT_CONFIGURED', failureReason: '企业微信真实provider未配置' };
    }
    if (!context?.externalUserId) {
      return { status: '失败', errorCode: 'PROVIDER_ERROR', failureReason: '企业微信真实provider缺少externalUserId上下文' };
    }
    try {
      return await realProviderAdapters.get('企业微信')!.sendWecomMessage!(content, context);
    } catch (error) {
      return { status: '失败', errorCode: 'PROVIDER_ERROR', failureReason: error instanceof Error ? error.message : '企业微信真实provider发送失败' };
    }
  }
  if (!isProviderReadyForOutbound('企业微信')) {
    return { status: '失败', errorCode: 'NOT_CONFIGURED', failureReason: '企业微信真实provider未配置' };
  }
  const blocked = /失败模拟|provider_fail/i.test(content);
  return {
    providerMessageId: blocked ? undefined : `WECOMMSG${Date.now()}`,
    status: blocked ? '失败' : '已发送',
    errorCode: blocked ? 'PROVIDER_ERROR' : undefined,
    failureReason: blocked ? '企业微信provider发送失败' : undefined
  };
}

export async function sendSmsProviderMessage(content: string, context?: ProviderOutboundMessageContext): Promise<SmsProviderSendResult> {
  if (externalProviderMode() === 'real') {
    if (!isProviderReadyForOutbound('短信')) {
      return { status: 'failed', errorCode: 'NOT_CONFIGURED', failureReason: '短信真实provider未配置' };
    }
    if (!context?.phone) {
      return { status: 'failed', errorCode: 'PROVIDER_ERROR', failureReason: '短信真实provider缺少手机号上下文' };
    }
    try {
      return await realProviderAdapters.get('短信')!.sendSmsMessage!(content, context);
    } catch (error) {
      return { status: 'failed', errorCode: 'PROVIDER_ERROR', failureReason: error instanceof Error ? error.message : '短信真实provider发送失败' };
    }
  }
  if (!isProviderReadyForOutbound('短信')) {
    return { status: 'failed', errorCode: 'NOT_CONFIGURED', failureReason: '短信真实provider未配置' };
  }
  const rejected = /短信通道失败|provider_fail/i.test(content);
  const now = dayjs().format('YYYY-MM-DD HH:mm:ss');
  return {
    providerMessageId: rejected ? undefined : `SMSMSG${Date.now()}`,
    status: rejected ? 'failed' : 'sent',
    deliveredAt: rejected ? undefined : now,
    errorCode: rejected ? 'PROVIDER_ERROR' : undefined,
    failureReason: rejected ? '短信provider发送失败' : undefined
  };
}

export async function createPaymentProviderOrder(orderId: string, channel: PaymentChannel): Promise<PaymentProviderOrderResult> {
  const offline = channel === 'offline_transfer' || channel === 'store_cashier';
  if (!offline && externalProviderMode() === 'real') {
    if (!isProviderReadyForOutbound('支付')) {
      return {
        paymentStatus: 'failed',
        errorCode: 'NOT_CONFIGURED',
        failureReason: '支付真实provider未配置'
      };
    }
    try {
      return await realProviderAdapters.get('支付')!.createPaymentOrder!(orderId, channel);
    } catch (error) {
      return {
        paymentStatus: 'failed',
        errorCode: 'PROVIDER_ERROR',
        failureReason: error instanceof Error ? error.message : '支付真实provider创建订单失败'
      };
    }
  }
  if (!offline && !isProviderReadyForOutbound('支付')) {
    return {
      paymentStatus: 'failed',
      errorCode: 'NOT_CONFIGURED',
      failureReason: '支付真实provider未配置'
    };
  }
  return {
    paymentStatus: offline ? 'offline_pending_confirm' : 'pending',
    paymentUrl: offline ? undefined : `/pay/renewal/${orderId}`,
    qrCodeUrl: offline ? undefined : `/pay/renewal/qr/${orderId}`
  };
}

export async function analyzeConversationExternalProvider(input: ConversationAnalysisProviderInput): Promise<ConversationProviderAnalyzeResult> {
  if (externalProviderMode() === 'real') {
    if (!isProviderReadyForOutbound('TicNote')) {
      return {
        analysisStatus: 'failed',
        provider: '对话分析',
        errorCode: 'NOT_CONFIGURED',
        failureReason: 'TicNote/通义听悟真实provider未配置'
      };
    }
    try {
      return await realProviderAdapters.get('TicNote')!.analyzeConversation!(input);
    } catch (error) {
      return {
        analysisStatus: 'failed',
        provider: input.audioUrl ? '通义听悟' : '对话分析',
        errorCode: 'PROVIDER_ERROR',
        failureReason: error instanceof Error ? error.message : '对话分析provider调用失败'
      };
    }
  }
  if (!isProviderReadyForOutbound('TicNote')) {
    return {
      analysisStatus: 'failed',
      provider: '规则兜底',
      errorCode: 'NOT_CONFIGURED',
      failureReason: 'TicNote mock provider未配置'
    };
  }
  const text = [input.summary, input.transcript].filter(Boolean).join('；');
  const negative = /投诉|不满意|太慢|失败|退订|生气|退款|差评/.test(text);
  const paymentIntent = /续费|权益|支付|券包|会员/.test(text);
  const preferences = Array.from(new Set((text.match(/披萨|座位|家庭|儿童|包间|低糖|忌口/g) || []).slice(0, 4)));
  return {
    analysisStatus: 'success',
    provider: '规则兜底',
    customerIntent: negative ? '服务风险，需要店长复盘' : paymentIntent ? '会员权益或支付推进' : preferences.length ? '偏好沉淀，可更新客户标签' : '常规服务跟进',
    emotion: negative ? '消极' : /满意|认可|可以|谢谢/.test(text) ? '积极' : '中性',
    riskSignals: negative ? ['服务投诉或负面情绪'] : [],
    objections: negative ? ['客户对服务体验不满'] : [],
    preferences,
    nextActions: [negative ? '店长当天介入回访' : paymentIntent ? '确认权益和支付状态' : '补充客户画像并安排下次跟进'],
    qualityScore: negative ? 62 : 78,
    qualityDimensions: [
      { key: 'intent', label: '客户意图识别', score: negative ? 68 : 82, comment: '由本地规则兜底识别，仅用于mock模式' },
      { key: 'risk', label: '风险识别', score: negative ? 70 : 76, comment: negative ? '命中投诉或负面情绪词' : '未命中明显风险词' },
      { key: 'close', label: '下一步闭环', score: paymentIntent ? 80 : 72, comment: '根据摘要和转写文本生成下一步建议' }
    ],
    suggestedTags: preferences,
    suggestedTask: {
      title: negative ? '店长介入服务风险回访' : paymentIntent ? '跟进会员权益或支付推进' : '补充客户沟通偏好',
      priority: negative ? '高' : '中',
      nodeId: negative ? 'node-bad-review' : 'node-ticnote-next'
    },
    suggestedKnowledge: negative
      ? {
          title: '服务风险对话处理样本',
          category: '异议处理知识库',
          content: text.slice(0, 800),
          tags: ['对话分析', '服务风险']
        }
      : undefined,
    confidence: 61,
    modelVersion: 'rule-conversation-analysis-v1.0',
    rawResultMasked: JSON.stringify({ mode: 'mock_rule', sourceId: input.sourceId })
  };
}

export async function queryPaymentProviderStatus(order: PaymentOrder): Promise<PaymentStatus> {
  if (externalProviderMode() === 'real' && isProviderReadyForOutbound('支付')) {
    return await realProviderAdapters.get('支付')?.queryPaymentStatus?.(order) || order.paymentStatus;
  }
  return order.paymentStatus;
}

registerHttpProviderAdaptersFromEnv();
registerWuuxiangPosProviderFromEnv();
registerWuuxiangCrmProviderFromEnv();
