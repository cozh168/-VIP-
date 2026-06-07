import { mkdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { coreExternalProviders, getExternalProviderContracts } from '../server/providers/externalProviders';
import type { ProviderCapability, SyncProvider } from '../src/types';

type CheckStatus = 'pass' | 'warning' | 'fail' | 'skipped';

interface ProviderProxyConfig {
  provider: SyncProvider;
  baseUrl?: string;
  token?: string;
  timeoutMs: number;
}

interface ContractCheck {
  provider: SyncProvider;
  capability: ProviderCapability | 'proxyConfig';
  endpoint: string;
  status: CheckStatus;
  detail: string;
  durationMs?: number;
}

interface ApiEnvelope<T = unknown> {
  success?: boolean;
  data?: T;
  message?: string;
  errorCode?: string;
}

interface ProxyRequestSpec {
  capability: ProviderCapability;
  method: 'GET' | 'POST';
  path: string;
  body?: Record<string, unknown>;
  validate(data: unknown): string | undefined;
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

const strictMode =
  process.env.PROVIDER_CONTRACT_STRICT === 'true' ||
  process.env.APP_MODE === 'production' ||
  process.env.VITE_APP_MODE === 'production' ||
  process.env.NODE_ENV === 'production';
const allowMissing = !strictMode;
const includeOptional = process.env.PROVIDER_CONTRACT_INCLUDE_OPTIONAL !== 'false';
const reportFile = process.env.PROVIDER_CONTRACT_REPORT_FILE?.trim();
const defaultTimeoutMs = numberEnv('PROVIDER_PROXY_TIMEOUT_MS', 8000);

function numberEnv(name: string, fallback: number) {
  const value = Number(process.env[name]);
  return Number.isFinite(value) && value > 0 ? value : fallback;
}

function trimBaseUrl(value?: string) {
  return value?.trim().replace(/\/$/, '');
}

function proxyConfig(provider: SyncProvider): ProviderProxyConfig {
  const prefix = providerProxyEnvPrefix[provider];
  return {
    provider,
    baseUrl: trimBaseUrl(process.env[`${prefix}_PROVIDER_PROXY_URL`]),
    token: process.env[`${prefix}_PROVIDER_PROXY_TOKEN`],
    timeoutMs: numberEnv(`${prefix}_PROVIDER_PROXY_TIMEOUT_MS`, defaultTimeoutMs)
  };
}

function idempotencyKey(provider: SyncProvider, capability: ProviderCapability) {
  return `contract-check:${provider}:${capability}:${Date.now()}`;
}

function specsForProvider(provider: SyncProvider): ProxyRequestSpec[] {
  const commonSyncBody = {
    provider,
    dryRun: true,
    contractCheck: true,
    idempotencyKey: idempotencyKey(provider, 'sync')
  };
  return [
    {
      capability: 'testConnection',
      method: 'GET',
      path: `/health?provider=${encodeURIComponent(provider)}`,
      validate: (data) => {
        const record = asRecord(data);
        return record.ok === false ? 'health 返回 ok=false' : undefined;
      }
    },
    {
      capability: 'sync',
      method: 'POST',
      path: '/sync',
      body: commonSyncBody,
      validate: (data) => {
        const record = asRecord(data);
        const successCount = record.successCount;
        const failedCount = record.failedCount;
        if (successCount === undefined && failedCount === undefined && record.ok === undefined) {
          return 'sync dry-run 应返回 successCount/failedCount 或 ok';
        }
        return undefined;
      }
    },
    {
      capability: 'sendWecomMessage',
      method: 'POST',
      path: '/wecom/send',
      body: {
        provider,
        dryRun: true,
        contractCheck: true,
        idempotencyKey: idempotencyKey(provider, 'sendWecomMessage'),
        externalUserId: 'contract-check-external-user',
        content: 'CONTRACT_CHECK_DO_NOT_DELIVER'
      },
      validate: (data) => {
        const record = asRecord(data);
        if (!record.providerMessageId && !record.status) return 'wecom dry-run 应返回 providerMessageId 或 status';
        return undefined;
      }
    },
    {
      capability: 'sendSmsMessage',
      method: 'POST',
      path: '/sms/send',
      body: {
        provider,
        dryRun: true,
        contractCheck: true,
        idempotencyKey: idempotencyKey(provider, 'sendSmsMessage'),
        phone: '13800000000',
        content: 'CONTRACT_CHECK_DO_NOT_DELIVER'
      },
      validate: (data) => {
        const record = asRecord(data);
        if (!record.providerMessageId && !record.status) return 'sms dry-run 应返回 providerMessageId 或 status';
        return undefined;
      }
    },
    {
      capability: 'createPaymentOrder',
      method: 'POST',
      path: '/payment/orders',
      body: {
        provider,
        dryRun: true,
        contractCheck: true,
        idempotencyKey: idempotencyKey(provider, 'createPaymentOrder'),
        orderId: `contract-check-${Date.now()}`,
        channel: 'wechat_pay',
        amount: 1,
        productName: '老友批萨VIP系统接口契约检查'
      },
      validate: (data) => {
        const record = asRecord(data);
        if (!record.paymentStatus && !record.paymentUrl && !record.qrCodeUrl) {
          return 'payment order dry-run 应返回 paymentStatus、paymentUrl 或 qrCodeUrl';
        }
        return undefined;
      }
    },
    {
      capability: 'queryPaymentStatus',
      method: 'POST',
      path: '/payment/status',
      body: {
        provider,
        dryRun: true,
        contractCheck: true,
        idempotencyKey: idempotencyKey(provider, 'queryPaymentStatus'),
        orderId: 'contract-check-query',
        transactionNo: 'contract-check-transaction'
      },
      validate: (data) => {
        const record = asRecord(data);
        return record.paymentStatus ? undefined : 'payment status dry-run 应返回 paymentStatus';
      }
    },
    {
      capability: 'analyzeConversation',
      method: 'POST',
      path: '/conversation/analyze',
      body: {
        provider,
        dryRun: true,
        contractCheck: true,
        idempotencyKey: idempotencyKey(provider, 'analyzeConversation'),
        sourceType: 'TicNote',
        sourceId: 'contract-check-ticnote',
        customerId: 'contract-check-customer',
        salesId: 'contract-check-sales',
        transcript: '客户反馈服务可以，后续希望确认会员权益。',
        summary: '合同检查对话分析dry-run',
        callbackUrl: 'https://vip.example.invalid/api/conversation-analysis/callback'
      },
      validate: (data) => {
        const record = asRecord(data);
        if (!record.analysisStatus) return 'conversation analyze dry-run 应返回 analysisStatus';
        if (!['pending', 'success', 'failed', 'needs_review'].includes(String(record.analysisStatus))) return 'analysisStatus 不合法';
        return undefined;
      }
    }
  ];
}

function asRecord(value: unknown): Record<string, unknown> {
  return value && typeof value === 'object' ? value as Record<string, unknown> : {};
}

function shouldRunCapability(provider: SyncProvider, capability: ProviderCapability) {
  const contract = getExternalProviderContracts().find((item) => item.provider === provider);
  if (!contract) return false;
  if (contract.requiredCapabilities.includes(capability)) return true;
  return includeOptional && contract.optionalCapabilities.includes(capability);
}

async function requestProxy(config: ProviderProxyConfig, spec: ProxyRequestSpec): Promise<ContractCheck> {
  const startedAt = Date.now();
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), config.timeoutMs);
  try {
    const response = await fetch(`${config.baseUrl}${spec.path}`, {
      method: spec.method,
      signal: controller.signal,
      headers: {
        'content-type': 'application/json',
        ...(config.token ? { authorization: `Bearer ${config.token}` } : {})
      },
      body: spec.body ? JSON.stringify(spec.body) : undefined
    });
    const text = await response.text();
    let json: ApiEnvelope = {};
    if (text) {
      try {
        json = JSON.parse(text) as ApiEnvelope;
      } catch {
        return {
          provider: config.provider,
          capability: spec.capability,
          endpoint: `${spec.method} ${spec.path}`,
          status: 'fail',
          detail: `响应不是JSON：${text.slice(0, 120)}`,
          durationMs: Date.now() - startedAt
        };
      }
    }
    if (!response.ok || json.success === false) {
      return {
        provider: config.provider,
        capability: spec.capability,
        endpoint: `${spec.method} ${spec.path}`,
        status: 'fail',
        detail: json.message || json.errorCode || `HTTP ${response.status}`,
        durationMs: Date.now() - startedAt
      };
    }
    const data = json.data ?? json;
    const validationError = spec.validate(data);
    return {
      provider: config.provider,
      capability: spec.capability,
      endpoint: `${spec.method} ${spec.path}`,
      status: validationError ? 'fail' : 'pass',
      detail: validationError || '契约返回结构有效',
      durationMs: Date.now() - startedAt
    };
  } catch (error) {
    return {
      provider: config.provider,
      capability: spec.capability,
      endpoint: `${spec.method} ${spec.path}`,
      status: 'fail',
      detail: (error as { name?: string }).name === 'AbortError' ? `请求超时 ${config.timeoutMs}ms` : error instanceof Error ? error.message : String(error),
      durationMs: Date.now() - startedAt
    };
  } finally {
    clearTimeout(timeout);
  }
}

async function checkProvider(provider: SyncProvider): Promise<ContractCheck[]> {
  const config = proxyConfig(provider);
  const prefix = providerProxyEnvPrefix[provider];
  if (!config.baseUrl) {
    return [{
      provider,
      capability: 'proxyConfig',
      endpoint: `${prefix}_PROVIDER_PROXY_URL`,
      status: allowMissing ? 'warning' : 'fail',
      detail: allowMissing ? '未配置代理URL，本次按未接入跳过。' : '严格模式要求配置代理URL。'
    }];
  }

  const checks: ContractCheck[] = [{
    provider,
    capability: 'proxyConfig',
    endpoint: `${prefix}_PROVIDER_PROXY_URL`,
    status: 'pass',
    detail: `${config.baseUrl}，timeout=${config.timeoutMs}ms`
  }];

  for (const spec of specsForProvider(provider)) {
    if (!shouldRunCapability(provider, spec.capability)) {
      checks.push({
        provider,
        capability: spec.capability,
        endpoint: `${spec.method} ${spec.path}`,
        status: 'skipped',
        detail: '该provider契约不要求此能力。'
      });
      continue;
    }
    checks.push(await requestProxy(config, spec));
  }
  return checks;
}

function printReport(checks: ContractCheck[]) {
  console.log('\nProvider proxy contract check report');
  console.log(`mode=${strictMode ? 'strict' : 'non-strict'}, allowMissing=${allowMissing}, includeOptional=${includeOptional}`);
  for (const provider of coreExternalProviders) {
    console.log(`\n${provider}`);
    checks
      .filter((item) => item.provider === provider)
      .forEach((item) => {
        const prefix =
          item.status === 'pass' ? 'PASS' :
            item.status === 'warning' ? 'WARN' :
              item.status === 'skipped' ? 'SKIP' :
                'FAIL';
        const duration = typeof item.durationMs === 'number' ? ` (${item.durationMs}ms)` : '';
        console.log(`  [${prefix}] ${item.capability} ${item.endpoint}${duration}: ${item.detail}`);
      });
  }
}

function maybeWriteReport(checks: ContractCheck[]) {
  if (!reportFile) return;
  const outputPath = path.resolve(process.cwd(), reportFile);
  mkdirSync(path.dirname(outputPath), { recursive: true });
  writeFileSync(
    outputPath,
    JSON.stringify(
      {
        generatedAt: new Date().toISOString(),
        strictMode,
        allowMissing,
        includeOptional,
        checks
      },
      null,
      2
    )
  );
  console.log(`\nreportFile=${outputPath}`);
}

async function main() {
  const checks: ContractCheck[] = [];
  for (const provider of coreExternalProviders) {
    checks.push(...await checkProvider(provider));
  }
  printReport(checks);
  maybeWriteReport(checks);

  const failed = checks.filter((item) => item.status === 'fail');
  const warnings = checks.filter((item) => item.status === 'warning');
  if (failed.length > 0) {
    console.error(`\nProvider proxy contract check failed: ${failed.length} failed, ${warnings.length} warning.`);
    process.exit(1);
  }
  console.log(`\nProvider proxy contract check passed: ${checks.length} checks, ${warnings.length} warning.`);
}

main().catch((error) => {
  console.error(error instanceof Error ? error.message : String(error));
  process.exit(1);
});
