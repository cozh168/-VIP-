import dayjs from 'dayjs';
import { createHash, constants, createPublicKey, publicEncrypt } from 'node:crypto';
import { CrmMember, SyncLog } from '../../src/types';
import { ServerDB } from '../repository';
import type { ExternalProviderAdapter, ProviderConnectionResult, ProviderSyncResult } from './externalProviders';

interface WuuxiangCrmProviderConfig {
  baseUrl: string;
  productId: string;
  companyId: string;
  version: string;
  publicKey: string;
  timeoutMs: number;
  pageCount: number;
  maxPages: number;
  memberStatus: number;
  memberListPath: string;
  defaultStoreId?: string;
  shopIdStoreMap: Record<string, string>;
}

type WuuxiangCrmEnvelope = {
  status?: number | string;
  resultCode?: string;
  errCode?: string;
  errMessage?: string;
  msg?: string;
  rpData?: unknown;
  traceid?: string;
};

type WuuxiangCrmPage = {
  list?: unknown[];
  total?: number;
  pages?: number;
  pageNum?: number;
  hasNextPage?: boolean;
};

const DEFAULT_MEMBER_LIST_PATH = 'api/member/list.do';
const DEFAULT_TEST_BASE_URL = 'https://cscrm7.wuuxiang.com/crm7api/';

function env(name: string) {
  return process.env[name]?.trim();
}

function toPositiveInt(value: string | undefined, fallback: number, max?: number) {
  const parsed = Number(value);
  if (!Number.isFinite(parsed) || parsed <= 0) return fallback;
  const normalized = Math.floor(parsed);
  return max ? Math.min(normalized, max) : normalized;
}

function normalizeBaseUrl(value: string) {
  return value.trim().replace(/\/+$/, '') + '/';
}

function joinUrl(baseUrl: string, requestPath: string) {
  return normalizeBaseUrl(baseUrl) + requestPath.replace(/^\/+/, '');
}

function normalizePublicKey(value: string) {
  const trimmed = value.trim();
  if (trimmed.includes('BEGIN PUBLIC KEY')) return trimmed;
  const body = trimmed.replace(/\s+/g, '').match(/.{1,64}/g)?.join('\n') || trimmed;
  return `-----BEGIN PUBLIC KEY-----\n${body}\n-----END PUBLIC KEY-----`;
}

function toBusinessNumber(value: string) {
  return /^\d+$/.test(value) ? Number(value) : value;
}

function parseShopMap(value?: string) {
  if (!value) return {};
  try {
    const parsed = JSON.parse(value) as Record<string, unknown>;
    return Object.fromEntries(
      Object.entries(parsed)
        .filter((entry): entry is [string, string] => typeof entry[1] === 'string' && entry[1].trim().length > 0)
        .map(([key, mappedValue]) => [String(key), mappedValue.trim()])
    );
  } catch {
    return {};
  }
}

export function getWuuxiangCrmProviderConfigFromEnv(): WuuxiangCrmProviderConfig | undefined {
  const productId = env('WUXIANG_CRM_PRODUCT_ID') || env('CRM_PRODUCT_ID');
  const publicKey = env('WUXIANG_CRM_PUBLIC_KEY') || env('CRM_PUBLIC_KEY');
  if (!productId || !publicKey) return undefined;
  return {
    baseUrl: env('WUXIANG_CRM_BASE_URL') || env('CRM_BASE_URL') || DEFAULT_TEST_BASE_URL,
    productId,
    companyId: env('WUXIANG_CRM_COMPANY_ID') || env('CRM_COMPANY_ID') || productId,
    version: env('WUXIANG_CRM_VERSION') || '1.0.0',
    publicKey,
    timeoutMs: toPositiveInt(env('WUXIANG_CRM_TIMEOUT_MS'), 8000),
    pageCount: toPositiveInt(env('WUXIANG_CRM_SYNC_PAGE_COUNT'), 100, 1000),
    maxPages: toPositiveInt(env('WUXIANG_CRM_SYNC_MAX_PAGES'), 1, 100),
    memberStatus: Number(env('WUXIANG_CRM_MEMBER_STATUS') || 0),
    memberListPath: env('WUXIANG_CRM_MEMBER_LIST_PATH') || DEFAULT_MEMBER_LIST_PATH,
    defaultStoreId: env('WUXIANG_CRM_DEFAULT_STORE_ID'),
    shopIdStoreMap: parseShopMap(env('WUXIANG_CRM_SHOP_ID_STORE_MAP'))
  };
}

export function encryptWuuxiangCrmPayload(payload: Record<string, unknown>, publicKey: string) {
  const normalizedKey = normalizePublicKey(publicKey);
  const key = createPublicKey(normalizedKey);
  const modulusLength = key.asymmetricKeyDetails?.modulusLength ? key.asymmetricKeyDetails.modulusLength / 8 : 128;
  const chunkSize = Math.max(1, Math.floor(modulusLength - 11));
  const source = Buffer.from(JSON.stringify(payload), 'utf8');
  const chunks: Buffer[] = [];
  for (let offset = 0; offset < source.length; offset += chunkSize) {
    chunks.push(publicEncrypt({ key: normalizedKey, padding: constants.RSA_PKCS1_PADDING }, source.subarray(offset, offset + chunkSize)));
  }
  return Buffer.concat(chunks).toString('base64');
}

function parseJsonText(text: string) {
  if (!text) return {};
  try {
    return JSON.parse(text);
  } catch {
    throw new Error(`吴享CRM返回非JSON内容：${text.slice(0, 120)}`);
  }
}

function parseRpData(value: unknown): unknown {
  if (typeof value !== 'string') return value;
  try {
    return JSON.parse(value);
  } catch {
    return value;
  }
}

function assertWuuxiangSuccess(envelope: WuuxiangCrmEnvelope) {
  const status = String(envelope.status ?? '1');
  if (status === '1' || status.toLowerCase() === 'true') return;
  throw new Error(envelope.errMessage || envelope.msg || `吴享CRM接口返回失败：${envelope.errCode || envelope.resultCode || status}`);
}

async function requestWuuxiangCrm(
  config: WuuxiangCrmProviderConfig,
  requestPath: string,
  businessPayload: Record<string, unknown>,
  method: 'GET' | 'POST' = 'GET'
) {
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), config.timeoutMs);
  const sign = encryptWuuxiangCrmPayload(businessPayload, config.publicKey);
  const commonPayload: Record<string, unknown> = {
    sign,
    productId: toBusinessNumber(config.productId),
    version: config.version
  };
  const headers = {
    'content-type': 'application/json;charset=utf-8',
    'Tcsl-Shardingkey': String(config.companyId),
    'Tcsl-Shardingfield': 'company_id'
  };

  try {
    const url = new URL(joinUrl(config.baseUrl, requestPath));
    const response = await fetch(
      method === 'GET'
        ? (() => {
            Object.entries(commonPayload).forEach(([key, value]) => url.searchParams.set(key, String(value)));
            return url;
          })()
        : url,
      {
        method,
        signal: controller.signal,
        headers,
        body: method === 'POST' ? JSON.stringify(commonPayload) : undefined
      }
    );
    const text = await response.text();
    const envelope = parseJsonText(text) as WuuxiangCrmEnvelope;
    if (!response.ok) throw new Error(`吴享CRM HTTP ${response.status}：${envelope.errMessage || envelope.msg || text.slice(0, 120)}`);
    assertWuuxiangSuccess(envelope);
    return {
      data: parseRpData(envelope.rpData) as WuuxiangCrmPage,
      traceId: envelope.traceid,
      message: envelope.msg
    };
  } catch (error) {
    if ((error as { name?: string }).name === 'AbortError') throw new Error('吴享CRM请求超时');
    throw error;
  } finally {
    clearTimeout(timeout);
  }
}

function asRecord(value: unknown) {
  return value && typeof value === 'object' ? value as Record<string, unknown> : {};
}

function text(value: unknown) {
  return value === undefined || value === null ? '' : String(value).trim();
}

function normalizePhone(value: unknown) {
  const raw = text(value);
  return raw.replace(/[^\d+]/g, '') || raw;
}

function statusFromRow(row: Record<string, unknown>): CrmMember['status'] {
  const status = text(row.memberStatus ?? row.status);
  if (status === '1' || status === '105' || /黑名单|冻结/i.test(status)) return '冻结';
  if (/注销|作废|退卡/i.test(status)) return '注销';
  return '正常';
}

function crmMemberId(row: Record<string, unknown>) {
  const externalId = text(row.id ?? row.memberId ?? row.memberNo ?? row.memberAccount ?? row.mobile ?? row.mobileStr);
  const hash = createHash('sha1').update(`wuuxiang:${externalId}`).digest('hex').slice(0, 32);
  return `crm-wx-${hash}`;
}

function resolveStoreId(row: Record<string, unknown>, config: WuuxiangCrmProviderConfig, db: ServerDB) {
  const externalShopId = text(row.shopId ?? row.openShopId ?? row.saledShopId);
  const mappedStoreId = externalShopId ? config.shopIdStoreMap[externalShopId] : undefined;
  if (mappedStoreId && db.stores.some((store) => store.id === mappedStoreId)) return mappedStoreId;
  if (externalShopId && db.stores.some((store) => store.id === externalShopId)) return externalShopId;
  if (config.defaultStoreId && db.stores.some((store) => store.id === config.defaultStoreId)) return config.defaultStoreId;
  return db.stores[0]?.id || 'store-001';
}

function findMatchedCustomerId(db: ServerDB, member: CrmMember, existing?: CrmMember) {
  if (existing?.customerId) return existing.customerId;
  const matched = db.customers.find((customer) => {
    if (member.memberNo && customer.memberId === member.memberNo) return true;
    return Boolean(member.phone && customer.phone === member.phone);
  });
  return matched?.id;
}

function normalizeMember(row: Record<string, unknown>, config: WuuxiangCrmProviderConfig, db: ServerDB): CrmMember {
  const memberNo = text(row.id ?? row.memberId ?? row.memberNo ?? row.memberAccount);
  const name = text(row.name ?? row.memberName) || `CRM会员${memberNo || text(row.mobile) || ''}`;
  const cardCount = Number(row.cardCount || 0);
  const accountTypeName = text(row.accountTypeName);
  const note = text(row.note);
  const workUnit = text(row.workUnit);
  const tags = [
    accountTypeName && `${accountTypeName}来源`,
    Number.isFinite(cardCount) && cardCount > 0 && `会员卡${cardCount}张`,
    text(row.isMobileValidated) === '1' && '手机号已验证'
  ].filter(Boolean) as string[];
  const benefits = Number.isFinite(cardCount) && cardCount > 0 ? ['会员卡权益'] : [];
  return {
    id: crmMemberId(row),
    name,
    phone: normalizePhone(row.mobileStr ?? row.mobile),
    memberNo: memberNo || text(row.mobileStr ?? row.mobile),
    memberLevel: text(row.memberLevel ?? row.levelName ?? row.cardTypeName) || 'CRM会员',
    registeredAt: text(row.createTime ?? row.registeredAt ?? row.updateTime) || dayjs().format('YYYY-MM-DD HH:mm:ss'),
    storeId: resolveStoreId(row, config, db),
    source: accountTypeName ? `吴享CRM-${accountTypeName}` : '吴享CRM',
    isEnterprise: Boolean(workUnit),
    companyName: workUnit || undefined,
    tags,
    birthday: text(row.birthday) || undefined,
    benefits,
    storedCardInfo: Number.isFinite(cardCount) ? `卡数量${cardCount}` : '',
    historyRemark: note || `吴享CRM同步会员，外部会员ID：${memberNo || text(row.mobile) || '未知'}`,
    status: statusFromRow(row)
  };
}

function mergeMembers(db: ServerDB, incoming: CrmMember[]) {
  const existingById = new Map(db.crmMembers.map((member) => [member.id, member]));
  const nextById = new Map(db.crmMembers.map((member) => [member.id, member]));
  incoming.forEach((member) => {
    const existing = existingById.get(member.id);
    const customerId = findMatchedCustomerId(db, member, existing);
    nextById.set(member.id, { ...existing, ...member, customerId });
    if (customerId) {
      const customer = db.customers.find((item) => item.id === customerId);
      if (customer) customer.crmStatus = '已同步';
    }
  });
  db.crmMembers = Array.from(nextById.values());
}

async function fetchMemberPage(config: WuuxiangCrmProviderConfig, pageNo: number) {
  const payload = {
    companyId: toBusinessNumber(config.companyId),
    pageNo,
    pageCount: config.pageCount,
    memberStatus: config.memberStatus
  };
  return requestWuuxiangCrm(config, config.memberListPath, payload, 'GET');
}

export function createWuuxiangCrmProviderAdapter(config: WuuxiangCrmProviderConfig): ExternalProviderAdapter {
  return {
    async testConnection(): Promise<ProviderConnectionResult> {
      const page = await fetchMemberPage(config, 1);
      const total = Number(page.data.total ?? page.data.list?.length ?? 0);
      return {
        provider: 'CRM',
        ok: true,
        mode: 'real',
        message: `吴享CRM连接正常，会员列表可读取，total=${Number.isFinite(total) ? total : 0}`
      };
    },
    async sync(db): Promise<ProviderSyncResult> {
      const startedAt = dayjs().format('YYYY-MM-DD HH:mm:ss');
      const rows: Record<string, unknown>[] = [];
      let failedCount = 0;
      let lastTraceId: string | undefined;
      for (let pageNo = 1; pageNo <= config.maxPages; pageNo += 1) {
        const page = await fetchMemberPage(config, pageNo);
        lastTraceId = page.traceId || lastTraceId;
        const list = Array.isArray(page.data.list) ? page.data.list.map(asRecord) : [];
        rows.push(...list);
        const hasNextPage = Boolean(page.data.hasNextPage);
        const pages = Number(page.data.pages || 0);
        if (!hasNextPage && (!pages || pageNo >= pages)) break;
      }
      const incoming: CrmMember[] = [];
      rows.forEach((row) => {
        try {
          const member = normalizeMember(row, config, db);
          if (!member.memberNo && !member.phone) {
            failedCount += 1;
            return;
          }
          incoming.push(member);
        } catch {
          failedCount += 1;
        }
      });
      mergeMembers(db, incoming);
      const finishedAt = dayjs().format('YYYY-MM-DD HH:mm:ss');
      const log: SyncLog = {
        id: `sync-wuuxiang-crm-${Date.now()}`,
        provider: 'CRM',
        startedAt,
        finishedAt,
        status: failedCount > 0 ? (incoming.length > 0 ? '部分失败' : '失败') : '成功',
        successCount: incoming.length,
        failedCount,
        errorMessage: failedCount > 0 ? `部分吴享CRM会员行无法标准化；traceId=${lastTraceId || 'none'}` : undefined
      };
      db.syncLogs.unshift(log);
      const configRow = db.syncConfigs.find((item) => item.provider === 'CRM');
      if (configRow) {
        configRow.lastSyncAt = finishedAt;
        configRow.endpoint = normalizeBaseUrl(config.baseUrl);
        configRow.maskedCredential = `productId ${String(config.productId).slice(0, 4)}****`;
        configRow.configured = true;
        configRow.enabled = true;
      }
      return { log, mode: 'real' };
    }
  };
}
