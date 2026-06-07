import dayjs from 'dayjs';
import {
  DataMappingRule,
  DataMappingVersion,
  ProviderCallbackEvent,
  ProviderRequestLog,
  ProviderRequestStatus,
  SyncConfig,
  SyncLog,
  SyncProvider,
  User
} from '../../src/types';
import { createAudit } from '../audit';
import { requireRoles } from '../auth';
import { ServerDB } from '../repository';
import { getExternalProviderContracts, ProviderConnectionResult, syncExternalProvider, testExternalProviderConnection } from '../providers/externalProviders';

type IntegrationErrorCode = 'FORBIDDEN' | 'NOT_FOUND' | 'VALIDATION_ERROR' | 'NOT_CONFIGURED' | 'PROVIDER_ERROR';

export type IntegrationWorkflowResult<T> =
  | {
      ok: true;
      data: T;
    }
  | {
      ok: false;
      httpStatus: number;
      errorCode: IntegrationErrorCode;
      message: string;
    };

const allProviders: SyncProvider[] = ['POS', 'CRM', '企业微信', 'TicNote', '短信', '支付', '评价'];
const viewIntegrationRoles = ['boss', 'admin', 'store_manager', 'finance', 'system_admin'] as const;
const maintainIntegrationRoles = ['boss', 'admin', 'system_admin'] as const;
const syncIntegrationRoles = ['boss', 'admin', 'store_manager', 'finance', 'system_admin'] as const;

function nowText() {
  return dayjs().format('YYYY-MM-DD HH:mm:ss');
}

function nextMappingVersion(db: ServerDB, provider: SyncProvider) {
  return Math.max(0, ...(db.dataMappingVersions || []).filter((item) => item.provider === provider).map((item) => item.version)) + 1;
}

function trimJsonPayload(payload: unknown) {
  const raw = typeof payload === 'string' ? payload : JSON.stringify(payload ?? {});
  return raw
    .replace(/(token|secret|key|sign|signature|password)"?\s*:\s*"[^"]+"/gi, '$1":"****"')
    .replace(/1[3-9]\d{9}/g, (phone) => `${phone.slice(0, 3)}****${phone.slice(-4)}`)
    .slice(0, 1200);
}

export function recordProviderRequest(
  db: ServerDB,
  payload: Omit<ProviderRequestLog, 'id' | 'createdAt' | 'durationMs'> & { durationMs?: number }
) {
  const createdAt = nowText();
  const log: ProviderRequestLog = {
    id: `provider-req-${Date.now()}-${(db.providerRequestLogs || []).length + 1}`,
    createdAt,
    durationMs: payload.durationMs ?? 0,
    ...payload
  };
  db.providerRequestLogs = db.providerRequestLogs || [];
  db.providerRequestLogs.unshift(log);
  return log;
}

export function recordProviderCallbackEvent(
  db: ServerDB,
  payload: Omit<ProviderCallbackEvent, 'id' | 'processedAt' | 'rawPayloadMasked'> & { rawPayload: unknown; rawPayloadMasked?: string }
) {
  const event: ProviderCallbackEvent = {
    id: `provider-callback-${Date.now()}-${(db.providerCallbackEvents || []).length + 1}`,
    processedAt: nowText(),
    rawPayloadMasked: payload.rawPayloadMasked || trimJsonPayload(payload.rawPayload),
    ...payload
  };
  delete (event as Partial<typeof event> & { rawPayload?: unknown }).rawPayload;
  db.providerCallbackEvents = db.providerCallbackEvents || [];
  db.providerCallbackEvents.unshift(event);
  return event;
}

function recordDataMappingVersion(db: ServerDB, user: User, provider: SyncProvider, mappingRules: DataMappingRule[], changeSummary: string) {
  const versionNumber = nextMappingVersion(db, provider);
  const version: DataMappingVersion = {
    id: `mapping-version-${provider}-${Date.now()}`,
    provider,
    version: versionNumber,
    mappingRules,
    changeSummary,
    createdBy: user.id,
    createdAt: nowText(),
    active: true
  };
  db.dataMappingVersions = (db.dataMappingVersions || []).map((item) => item.provider === provider ? { ...item, active: false } : item);
  db.dataMappingVersions.unshift(version);
  return version;
}

function parseProvider(value?: string): SyncProvider | undefined {
  const decoded = value ? decodeURIComponent(value) : '';
  return allProviders.includes(decoded as SyncProvider) ? (decoded as SyncProvider) : undefined;
}

function canViewIntegrations(user: User | null) {
  return requireRoles(user, [...viewIntegrationRoles]);
}

function canMaintainIntegrations(user: User | null) {
  return requireRoles(user, [...maintainIntegrationRoles]);
}

function canSyncIntegrations(user: User | null) {
  return requireRoles(user, [...syncIntegrationRoles]);
}

function getProviderCount(db: ServerDB, provider: SyncProvider) {
  const countMap: Record<SyncProvider, number> = {
    POS: db.posOrders.length,
    CRM: db.crmMembers.length,
    企业微信: db.wecomMessages.length,
    TicNote: db.ticNoteRecords.length,
    短信: db.smsSendRecords.length,
    支付: db.paymentOrders.length,
    评价: db.syncLogs.filter((log) => log.provider === '评价').reduce((sum, item) => sum + item.successCount, 0)
  };
  return countMap[provider] || 0;
}

function sanitizeMappings(value: unknown): DataMappingRule[] | undefined {
  if (!Array.isArray(value)) return undefined;
  return value
    .map((item, index) => {
      const record = item as Partial<DataMappingRule>;
      const sourceField = typeof record.sourceField === 'string' ? record.sourceField.trim() : '';
      const targetField = typeof record.targetField === 'string' ? record.targetField.trim() : '';
      if (!sourceField || !targetField) return null;
      return {
        id: typeof record.id === 'string' && record.id.trim() ? record.id.trim() : `map-${index + 1}`,
        sourceField: sourceField.slice(0, 50),
        targetField: targetField.slice(0, 50),
        required: Boolean(record.required),
        example: typeof record.example === 'string' ? record.example.slice(0, 80) : undefined
      };
    })
    .filter(Boolean) as DataMappingRule[];
}

function maskToken(value?: string, prefix = 'key') {
  if (!value) return `${prefix}_****`;
  const trimmed = value.trim();
  if (!trimmed) return `${prefix}_****`;
  return `${trimmed.slice(0, Math.min(4, trimmed.length))}****${trimmed.length > 8 ? trimmed.slice(-2) : ''}`;
}

function sanitizeCommonConfigPatch(provider: SyncProvider, payload: Partial<SyncConfig> | Record<string, unknown>) {
  const record = payload as Record<string, unknown>;
  const patch: Partial<SyncConfig> = {};
  if (typeof record.endpoint === 'string' && record.endpoint.trim()) patch.endpoint = record.endpoint.trim().slice(0, 120);
  if (typeof record.syncFrequency === 'string' && record.syncFrequency.trim()) patch.syncFrequency = record.syncFrequency.trim().slice(0, 40);
  if (typeof record.enabled === 'boolean') patch.enabled = record.enabled;
  const mappings = sanitizeMappings(record.fieldMappings);
  if (mappings) patch.fieldMappings = mappings;
  if (typeof record.maskedCredential === 'string' && record.maskedCredential.includes('****')) {
    patch.maskedCredential = record.maskedCredential.trim().slice(0, 120);
  }

  if (provider === 'POS') {
    const appKey = typeof record.appKey === 'string' ? record.appKey : undefined;
    const endpoint = typeof record.endpoint === 'string' ? record.endpoint.trim() : undefined;
    if (appKey) patch.maskedCredential = `POS ${maskToken(appKey, 'app')}`;
    if (endpoint) patch.endpoint = endpoint.slice(0, 120);
  }
  if (provider === 'CRM') {
    const token = typeof record.token === 'string' ? record.token : undefined;
    const endpoint = typeof record.endpoint === 'string' ? record.endpoint.trim() : undefined;
    if (token) patch.maskedCredential = `CRM ${maskToken(token, 'token')}`;
    if (endpoint) patch.endpoint = endpoint.slice(0, 120);
  }
  if (provider === '企业微信') {
    const corpId = typeof record.corpId === 'string' ? record.corpId.trim() : '';
    const agentId = typeof record.agentId === 'string' ? record.agentId.trim() : '';
    if (corpId || agentId) patch.maskedCredential = `CorpID ${maskToken(corpId || 'ww', 'ww')} / AgentID ${agentId ? maskToken(agentId, 'agent') : 'agent_****'}`;
    patch.endpoint = '企业微信客户与消息同步';
  }
  if (provider === 'TicNote') {
    const projectId = typeof record.projectId === 'string' ? record.projectId.trim() : '';
    if (projectId || typeof record.apiKey === 'string') patch.maskedCredential = `project ${projectId || 'default'} / apiKey ****`;
    patch.endpoint = 'TicNote听记记录同步';
  }

  return patch;
}

function saveConfigAudit(db: ServerDB, user: User, config: SyncConfig, before: string) {
  createAudit(db, user, {
    module: '数据集成',
    action: '保存接口配置',
    targetType: '接口',
    targetId: config.provider,
    targetName: config.provider,
    before,
    after: `${config.configured ? '已配置' : '未配置'} / ${config.enabled ? '启用' : '停用'} / ${config.maskedCredential || '无凭证'}`,
    summary: `${config.provider}接口配置已更新`
  });
}

export function getIntegrationConfigsWorkflow(db: ServerDB, user: User): IntegrationWorkflowResult<SyncConfig[]> {
  if (!canViewIntegrations(user)) return { ok: false, httpStatus: 403, errorCode: 'FORBIDDEN', message: '当前角色不能查看接口配置' };
  return { ok: true, data: db.syncConfigs };
}

export function getProviderContractsWorkflow(_db: ServerDB, user: User) {
  if (!canViewIntegrations(user)) return { ok: false as const, httpStatus: 403, errorCode: 'FORBIDDEN' as const, message: '当前角色不能查看接口契约' };
  return { ok: true as const, data: getExternalProviderContracts() };
}

export function getIntegrationConfigWorkflow(db: ServerDB, user: User, providerValue: string): IntegrationWorkflowResult<SyncConfig | null> {
  if (!canViewIntegrations(user)) return { ok: false, httpStatus: 403, errorCode: 'FORBIDDEN', message: '当前角色不能查看接口配置' };
  const provider = parseProvider(providerValue);
  if (!provider) return { ok: false, httpStatus: 400, errorCode: 'VALIDATION_ERROR', message: '接口类型不合法' };
  return { ok: true, data: db.syncConfigs.find((item) => item.provider === provider) || null };
}

export function saveIntegrationConfigWorkflow(
  db: ServerDB,
  user: User,
  providerValue: string,
  payload: Partial<SyncConfig> | Record<string, unknown>
): IntegrationWorkflowResult<SyncConfig> {
  if (!canMaintainIntegrations(user)) return { ok: false, httpStatus: 403, errorCode: 'FORBIDDEN', message: '当前角色不能修改接口配置' };
  const provider = parseProvider(providerValue);
  if (!provider) return { ok: false, httpStatus: 400, errorCode: 'VALIDATION_ERROR', message: '接口类型不合法' };
  const config = db.syncConfigs.find((item) => item.provider === provider);
  if (!config) return { ok: false, httpStatus: 404, errorCode: 'NOT_FOUND', message: '接口配置不存在' };
  const patch = sanitizeCommonConfigPatch(provider, payload);
  if (Object.keys(patch).length === 0) return { ok: false, httpStatus: 422, errorCode: 'VALIDATION_ERROR', message: '没有可更新的接口配置字段' };
  const before = `${config.configured ? '已配置' : '未配置'} / ${config.enabled ? '启用' : '停用'} / ${config.maskedCredential || '无凭证'}`;
  Object.assign(config, patch, { configured: true, enabled: patch.enabled ?? true });
  if (patch.fieldMappings) {
    recordDataMappingVersion(db, user, provider, patch.fieldMappings, `${provider}字段映射已由${user.name}更新`);
  }
  saveConfigAudit(db, user, config, before);
  return { ok: true, data: config };
}

export async function testIntegrationConnectionWorkflow(db: ServerDB, user: User, providerValue: string): Promise<IntegrationWorkflowResult<ProviderConnectionResult>> {
  if (!canViewIntegrations(user)) return { ok: false, httpStatus: 403, errorCode: 'FORBIDDEN', message: '当前角色不能测试接口连接' };
  const provider = parseProvider(providerValue);
  if (!provider) return { ok: false, httpStatus: 400, errorCode: 'VALIDATION_ERROR', message: '接口类型不合法' };
  const config = db.syncConfigs.find((item) => item.provider === provider);
  if (!config && provider !== '短信') return { ok: false, httpStatus: 404, errorCode: 'NOT_FOUND', message: '接口配置不存在' };
  const startedAt = Date.now();
  const data = await testExternalProviderConnection(db, provider);
  recordProviderRequest(db, {
    provider,
    direction: 'outbound',
    operation: '连接测试',
    endpoint: config?.endpoint || provider,
    method: 'GET',
    status: data.ok ? 'success' : 'failed',
    httpStatus: data.ok ? 200 : 503,
    requestId: `test-${provider}-${Date.now()}`,
    durationMs: Date.now() - startedAt,
    requestSummary: `${provider}接口连接测试`,
    responseSummary: data.message,
    errorMessage: data.ok ? undefined : data.message
  });
  return { ok: true, data };
}

export function getIntegrationLogsWorkflow(db: ServerDB, user: User, providerValue?: string): IntegrationWorkflowResult<SyncLog[]> {
  if (!canViewIntegrations(user)) return { ok: false, httpStatus: 403, errorCode: 'FORBIDDEN', message: '当前角色不能查看同步日志' };
  const provider = providerValue ? parseProvider(providerValue) : undefined;
  if (providerValue && !provider) return { ok: false, httpStatus: 400, errorCode: 'VALIDATION_ERROR', message: '接口类型不合法' };
  return { ok: true, data: provider ? db.syncLogs.filter((item) => item.provider === provider) : db.syncLogs };
}

export function getProviderRequestLogsWorkflow(db: ServerDB, user: User, providerValue?: string): IntegrationWorkflowResult<ProviderRequestLog[]> {
  if (!canViewIntegrations(user)) return { ok: false, httpStatus: 403, errorCode: 'FORBIDDEN', message: '当前角色不能查看接口请求日志' };
  const provider = providerValue ? parseProvider(providerValue) : undefined;
  if (providerValue && !provider) return { ok: false, httpStatus: 400, errorCode: 'VALIDATION_ERROR', message: '接口类型不合法' };
  const rows = db.providerRequestLogs || [];
  return { ok: true, data: provider ? rows.filter((item) => item.provider === provider) : rows };
}

export function getProviderCallbackEventsWorkflow(db: ServerDB, user: User, providerValue?: string): IntegrationWorkflowResult<ProviderCallbackEvent[]> {
  if (!canViewIntegrations(user)) return { ok: false, httpStatus: 403, errorCode: 'FORBIDDEN', message: '当前角色不能查看接口回调事件' };
  const provider = providerValue ? parseProvider(providerValue) : undefined;
  if (providerValue && !provider) return { ok: false, httpStatus: 400, errorCode: 'VALIDATION_ERROR', message: '接口类型不合法' };
  const rows = db.providerCallbackEvents || [];
  return { ok: true, data: provider ? rows.filter((item) => item.provider === provider) : rows };
}

export function getDataMappingVersionsWorkflow(db: ServerDB, user: User, providerValue?: string): IntegrationWorkflowResult<DataMappingVersion[]> {
  if (!canViewIntegrations(user)) return { ok: false, httpStatus: 403, errorCode: 'FORBIDDEN', message: '当前角色不能查看字段映射版本' };
  const provider = providerValue ? parseProvider(providerValue) : undefined;
  if (providerValue && !provider) return { ok: false, httpStatus: 400, errorCode: 'VALIDATION_ERROR', message: '接口类型不合法' };
  const rows = db.dataMappingVersions || [];
  return { ok: true, data: provider ? rows.filter((item) => item.provider === provider) : rows };
}

export async function runIntegrationSyncWorkflow(db: ServerDB, user: User, providerValue: string, successCount?: number): Promise<IntegrationWorkflowResult<SyncLog>> {
  if (!canSyncIntegrations(user)) return { ok: false, httpStatus: 403, errorCode: 'FORBIDDEN', message: '当前角色不能执行接口同步' };
  const provider = parseProvider(providerValue);
  if (!provider) return { ok: false, httpStatus: 400, errorCode: 'VALIDATION_ERROR', message: '接口类型不合法' };
  const config = db.syncConfigs.find((item) => item.provider === provider);
  if (!config && provider !== '短信') return { ok: false, httpStatus: 404, errorCode: 'NOT_FOUND', message: '接口配置不存在' };
  if (config && (!config.configured || !config.enabled)) {
    createAudit(db, user, {
      module: '数据集成',
      action: '手动同步拦截',
      targetType: '接口',
      targetId: provider,
      targetName: provider,
      summary: `${provider}接口未启用或未配置，不能同步`,
      result: '拦截'
    });
    return { ok: false, httpStatus: 409, errorCode: 'PROVIDER_ERROR', message: '接口未启用或未配置，不能同步' };
  }
  const syncResult = await syncExternalProvider(db, provider, {
    successCount: successCount ?? getProviderCount(db, provider),
    failedCount: db.syncLogs.find((item) => item.provider === provider && item.failedCount > 0)?.failedCount || 0
  });
  const log = syncResult.log;
  const providerNotConfigured = syncResult.mode === 'real' && log.successCount === 0 && log.failedCount > 0 && Boolean(log.errorMessage);
  recordProviderRequest(db, {
    provider,
    direction: 'outbound',
    operation: '手动同步',
    endpoint: config?.endpoint || provider,
    method: 'POST',
    status: providerNotConfigured ? 'blocked' : log.failedCount > 0 ? 'failed' : 'success',
    httpStatus: providerNotConfigured ? 503 : log.failedCount > 0 ? 207 : 200,
    requestId: log.id,
    durationMs: Math.max(1, dayjs(log.finishedAt).diff(dayjs(log.startedAt), 'millisecond')),
    requestSummary: `${provider}手动同步，字段映射${config?.fieldMappings.length || 0}项`,
    responseSummary: `成功${log.successCount} / 失败${log.failedCount}`,
    errorMessage: log.errorMessage
  });
  createAudit(db, user, {
    module: '数据集成',
    action: '手动同步',
    targetType: '接口',
    targetId: provider,
    targetName: provider,
    after: `成功${log.successCount} / 失败${log.failedCount}`,
    summary: `${provider}已完成${syncResult.mode === 'mock' ? '模拟' : '正式'}同步`,
    result: log.failedCount > 0 ? '失败' : '成功'
  });
  if (providerNotConfigured && log.errorMessage) {
    return { ok: false, httpStatus: 409, errorCode: 'NOT_CONFIGURED', message: log.errorMessage };
  }
  return { ok: true, data: log };
}

export function saveProviderConfigWorkflow(
  db: ServerDB,
  user: User,
  provider: SyncProvider,
  payload: Partial<SyncConfig> | Record<string, unknown>
): IntegrationWorkflowResult<SyncConfig> {
  return saveIntegrationConfigWorkflow(db, user, provider, payload);
}

export async function syncProviderWorkflow(db: ServerDB, user: User, provider: SyncProvider, successCount?: number): Promise<IntegrationWorkflowResult<SyncLog>> {
  return runIntegrationSyncWorkflow(db, user, provider, successCount);
}
