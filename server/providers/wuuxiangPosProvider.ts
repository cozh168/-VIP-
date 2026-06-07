import dayjs from 'dayjs';
import { createHash } from 'node:crypto';
import { DishItem, PosOrder, SyncLog } from '../../src/types';
import { ServerDB } from '../repository';
import type { ExternalProviderAdapter, ProviderConnectionResult, ProviderSyncResult } from './externalProviders';

interface WuuxiangPosProviderConfig {
  baseUrl: string;
  appId: string;
  accessId: string;
  centerId: string;
  timeoutMs: number;
  pageSize: number;
  maxPages: number;
  syncDays: number;
  dateType: string;
  authPath: string;
  shopsPath: string;
  serialDataPath: string;
  defaultStoreId?: string;
  shopIds: string[];
  shopIdStoreMap: Record<string, string>;
}

type WuuxiangPosToken = {
  code?: string | number;
  msg?: string;
  access_token?: string;
  refresh_token?: string;
  expires_in?: number;
};

type WuuxiangPosResponse = {
  code?: string | number;
  msg?: string;
  data?: unknown;
};

type WuuxiangPosPage = {
  billList?: unknown[];
  list?: unknown[];
  pageNo?: number | string;
  pageSize?: number | string;
  pageTotal?: number | string;
};

const DEFAULT_BASE_URL = 'https://cysms.wuuxiang.com/api/';

function env(name: string) {
  return process.env[name]?.trim();
}

function normalizeBaseUrl(value: string) {
  return value.trim().replace(/\/+$/, '') + '/';
}

function joinUrl(baseUrl: string, requestPath: string) {
  return normalizeBaseUrl(baseUrl) + requestPath.replace(/^\/+/, '');
}

function toPositiveInt(value: string | undefined, fallback: number, max?: number) {
  const parsed = Number(value);
  if (!Number.isFinite(parsed) || parsed <= 0) return fallback;
  const normalized = Math.floor(parsed);
  return max ? Math.min(normalized, max) : normalized;
}

function parseStringList(value?: string) {
  if (!value) return [];
  return value.split(',').map((item) => item.trim()).filter(Boolean);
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

export function getWuuxiangPosProviderConfigFromEnv(): WuuxiangPosProviderConfig | undefined {
  const appId = env('WUXIANG_POS_APP_ID') || env('POS_APP_ID');
  const accessId = env('WUXIANG_POS_ACCESS_ID') || env('POS_ACCESS_ID');
  const centerId = env('WUXIANG_POS_CENTER_ID') || env('POS_CENTER_ID');
  if (!appId || !accessId || !centerId) return undefined;
  const shopIdStoreMap = parseShopMap(env('WUXIANG_POS_SHOP_ID_STORE_MAP'));
  return {
    baseUrl: env('WUXIANG_POS_BASE_URL') || env('POS_BASE_URL') || DEFAULT_BASE_URL,
    appId,
    accessId,
    centerId,
    timeoutMs: toPositiveInt(env('WUXIANG_POS_TIMEOUT_MS'), 8000),
    pageSize: toPositiveInt(env('WUXIANG_POS_SYNC_PAGE_SIZE'), 100, 500),
    maxPages: toPositiveInt(env('WUXIANG_POS_SYNC_MAX_PAGES'), 1),
    syncDays: toPositiveInt(env('WUXIANG_POS_SYNC_DAYS'), 1, 31),
    dateType: env('WUXIANG_POS_DATE_TYPE') || '2',
    authPath: env('WUXIANG_POS_AUTH_PATH') || 'auth/accesstoken',
    shopsPath: env('WUXIANG_POS_SHOPS_PATH') || 'datatransfer/getshops',
    serialDataPath: env('WUXIANG_POS_SERIAL_DATA_PATH') || 'datatransfer/getserialdata',
    defaultStoreId: env('WUXIANG_POS_DEFAULT_STORE_ID'),
    shopIds: parseStringList(env('WUXIANG_POS_SHOP_IDS')).length ? parseStringList(env('WUXIANG_POS_SHOP_IDS')) : Object.keys(shopIdStoreMap),
    shopIdStoreMap
  };
}

function parseJsonText(text: string) {
  if (!text) return {};
  try {
    return JSON.parse(text);
  } catch {
    throw new Error(`吴享POS返回非JSON内容：${text.slice(0, 120)}`);
  }
}

async function fetchWithTimeout(url: URL, init: RequestInit, timeoutMs: number) {
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), timeoutMs);
  try {
    return await fetch(url, { ...init, signal: controller.signal });
  } catch (error) {
    if ((error as { name?: string }).name === 'AbortError') throw new Error('吴享POS请求超时');
    throw error;
  } finally {
    clearTimeout(timeout);
  }
}

function assertSuccess(response: WuuxiangPosResponse | WuuxiangPosToken) {
  const code = String(response.code ?? '0');
  if (code === '0') return;
  throw new Error(response.msg || `吴享POS接口返回失败：${code}`);
}

async function fetchToken(config: WuuxiangPosProviderConfig) {
  const url = new URL(joinUrl(config.baseUrl, config.authPath));
  url.searchParams.set('appid', config.appId);
  url.searchParams.set('accessid', config.accessId);
  url.searchParams.set('response_type', 'token');
  const response = await fetchWithTimeout(url, { method: 'GET' }, config.timeoutMs);
  const payload = parseJsonText(await response.text()) as WuuxiangPosToken;
  if (!response.ok) throw new Error(`吴享POS token HTTP ${response.status}：${payload.msg || ''}`);
  assertSuccess(payload);
  if (!payload.access_token) throw new Error('吴享POS token 响应缺少 access_token');
  return payload.access_token;
}

async function requestDataTransfer(
  config: WuuxiangPosProviderConfig,
  accessToken: string,
  requestPath: string,
  query: Record<string, string | number | undefined>
) {
  const url = new URL(joinUrl(config.baseUrl, requestPath));
  Object.entries(query).forEach(([key, value]) => {
    if (value !== undefined && value !== '') url.searchParams.set(key, String(value));
  });
  const response = await fetchWithTimeout(url, {
    method: 'GET',
    headers: {
      access_token: accessToken,
      accessid: config.accessId,
      granttype: 'client'
    }
  }, config.timeoutMs);
  const payload = parseJsonText(await response.text()) as WuuxiangPosResponse;
  if (!response.ok) throw new Error(`吴享POS HTTP ${response.status}：${payload.msg || ''}`);
  assertSuccess(payload);
  return payload.data;
}

function asRecord(value: unknown) {
  return value && typeof value === 'object' ? value as Record<string, unknown> : {};
}

function text(value: unknown) {
  return value === undefined || value === null ? '' : String(value).trim();
}

function numberValue(value: unknown) {
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : 0;
}

function normalizePhone(value: unknown) {
  const raw = text(value);
  return raw.replace(/[^\d+]/g, '') || raw;
}

function arrayFrom(value: unknown) {
  return Array.isArray(value) ? value.map(asRecord) : [];
}

function firstArray(record: Record<string, unknown>, names: string[]) {
  for (const name of names) {
    const value = record[name];
    if (Array.isArray(value)) return value.map(asRecord);
  }
  return [];
}

function hashId(prefix: string, value: string) {
  return `${prefix}-${createHash('sha1').update(value).digest('hex').slice(0, 32)}`;
}

function resolveStoreId(row: Record<string, unknown>, config: WuuxiangPosProviderConfig, db: ServerDB) {
  const externalShopId = text(row.shopId ?? row.shop_id ?? row.shop_code ?? row.shopCode);
  const mappedStoreId = externalShopId ? config.shopIdStoreMap[externalShopId] : undefined;
  if (mappedStoreId && db.stores.some((store) => store.id === mappedStoreId)) return mappedStoreId;
  if (externalShopId && db.stores.some((store) => store.id === externalShopId)) return externalShopId;
  if (config.defaultStoreId && db.stores.some((store) => store.id === config.defaultStoreId)) return config.defaultStoreId;
  return db.stores[0]?.id || 'store-001';
}

function findCustomer(db: ServerDB, phone: string, memberId?: string) {
  return db.customers.find((customer) => {
    if (memberId && customer.memberId === memberId) return true;
    return Boolean(phone && customer.phone === phone);
  });
}

function normalizeDish(item: Record<string, unknown>, index: number, orderNo: string): DishItem {
  const name = text(item.item_name ?? item.itemName ?? item.name ?? item.item_code ?? item.itemCode) || `品项${index + 1}`;
  const quantity = numberValue(item.qty ?? item.quantity ?? item.orig_qty) || 1;
  const amount = numberValue(item.item_money ?? item.money ?? item.amount ?? item.item_orig_money);
  return {
    id: hashId('dish-wxpos', `${orderNo}:${text(item.item_code ?? item.itemCode ?? name)}:${index}`),
    name,
    category: text(item.small_class_name ?? item.big_class_name ?? item.small_class_code ?? item.big_class_code) || '未分类',
    quantity,
    unitPrice: quantity ? Math.round((amount / quantity) * 100) / 100 : amount,
    amount
  };
}

function extractPhone(row: Record<string, unknown>) {
  return normalizePhone(
    row.member_mobile ??
    row.memberMobile ??
    row.mobile ??
    row.phone ??
    row.member_phone ??
    row.memberPhone
  );
}

function extractMemberId(row: Record<string, unknown>) {
  return text(
    row.member_card_no ??
    row.memberCardNo ??
    row.member_no ??
    row.memberNo ??
    row.member_id ??
    row.memberId ??
    row.crm_ts_code
  );
}

function normalizeOrder(row: Record<string, unknown>, config: WuuxiangPosProviderConfig, db: ServerDB): PosOrder | null {
  const orderNo = text(row.bs_code ?? row.bsCode ?? row.ts_code ?? row.tsCode ?? row.order_code ?? row.orderCode);
  if (!orderNo) return null;
  const memberId = extractMemberId(row) || undefined;
  const phone = extractPhone(row);
  const customer = findCustomer(db, phone, memberId);
  if (!customer) return null;
  const dishes = firstArray(row, ['item', 'items', 'itemList', 'itemData']).map((item, index) => normalizeDish(item, index, orderNo));
  const paymentRows = firstArray(row, ['payway', 'payWay', 'paywayList', 'paywayData']);
  const paidAmount = numberValue(row.income_total ?? row.incomeTotal ?? row.pay_money ?? row.payMoney ?? row.paid_amount ?? row.paidAmount);
  const amount = numberValue(row.item_orig_money ?? row.orig_money ?? row.total_money ?? row.amount) || paidAmount || dishes.reduce((sum, dish) => sum + dish.amount, 0);
  const consumedAt = text(row.settle_time ?? row.settleTime ?? row.open_time ?? row.openTime ?? row.settleDate ?? row.business_date) || dayjs().format('YYYY-MM-DD HH:mm:ss');
  return {
    id: hashId('pos-wx', orderNo),
    orderNo,
    customerId: customer.id,
    memberId,
    phone: phone || customer.phone,
    storeId: resolveStoreId(row, config, db),
    consumedAt,
    amount,
    paidAmount: paidAmount || amount,
    dishes,
    guestUnitPrice: numberValue(row.per_capita ?? row.guest_unit_price ?? row.guestUnitPrice),
    paymentMethod: paymentRows.map((item) => text(item.payway_name ?? item.paywayName ?? item.payway_code)).filter(Boolean).join('/') || text(row.payway_name) || '未知',
    tableNo: text(row.point_code ?? row.table_no ?? row.tableNo) || '-',
    cashier: text(row.cashier ?? row.cashier_name ?? row.waiter_code ?? row.waiter_name) || '-'
  };
}

function mergeOrders(db: ServerDB, incoming: PosOrder[]) {
  const nextById = new Map(db.posOrders.map((order) => [order.id, order]));
  incoming.forEach((order) => nextById.set(order.id, { ...nextById.get(order.id), ...order }));
  db.posOrders = Array.from(nextById.values());
}

function resolveDataPage(data: unknown): WuuxiangPosPage {
  const page = asRecord(data) as WuuxiangPosPage;
  return page;
}

async function fetchSerialPage(config: WuuxiangPosProviderConfig, accessToken: string, shopId: string, settleDate: string, pageNo: number) {
  const data = await requestDataTransfer(config, accessToken, config.serialDataPath, {
    centerId: config.centerId,
    shopId,
    settleDate,
    pageNo,
    pageSize: config.pageSize,
    dateType: config.dateType,
    isNeedMember: 1,
    isNeedThirdSerial: 1,
    isDataFiltering: 1
  });
  return resolveDataPage(data);
}

export function createWuuxiangPosProviderAdapter(config: WuuxiangPosProviderConfig): ExternalProviderAdapter {
  return {
    async testConnection(): Promise<ProviderConnectionResult> {
      const accessToken = await fetchToken(config);
      const data = await requestDataTransfer(config, accessToken, config.shopsPath, {
        centerId: config.centerId,
        pageNo: 1,
        pageSize: 1
      });
      const page = resolveDataPage(data);
      return {
        provider: 'POS',
        ok: true,
        mode: 'real',
        message: `吴享POS连接正常，门店档案可读取，pageTotal=${page.pageTotal ?? 0}`
      };
    },
    async sync(db): Promise<ProviderSyncResult> {
      const startedAt = dayjs().format('YYYY-MM-DD HH:mm:ss');
      const accessToken = await fetchToken(config);
      const shopIds = config.shopIds.length ? config.shopIds : Object.keys(config.shopIdStoreMap);
      if (!shopIds.length) throw new Error('吴享POS同步缺少 WUXIANG_POS_SHOP_IDS 或 WUXIANG_POS_SHOP_ID_STORE_MAP');
      const incoming: PosOrder[] = [];
      let failedCount = 0;
      for (let dayOffset = 0; dayOffset < config.syncDays; dayOffset += 1) {
        const settleDate = dayjs().subtract(dayOffset, 'day').format('YYYY-MM-DD');
        for (const shopId of shopIds) {
          for (let pageNo = 1; pageNo <= config.maxPages; pageNo += 1) {
            const page = await fetchSerialPage(config, accessToken, shopId, settleDate, pageNo);
            const rows = arrayFrom(page.billList ?? page.list);
            rows.forEach((row) => {
              const order = normalizeOrder(row, config, db);
              if (order) incoming.push(order);
              else failedCount += 1;
            });
            const pageTotal = Number(page.pageTotal || 0);
            if (!pageTotal || pageNo >= pageTotal) break;
          }
        }
      }
      mergeOrders(db, incoming);
      const finishedAt = dayjs().format('YYYY-MM-DD HH:mm:ss');
      const log: SyncLog = {
        id: `sync-wuuxiang-pos-${Date.now()}`,
        provider: 'POS',
        startedAt,
        finishedAt,
        status: failedCount > 0 ? (incoming.length > 0 ? '部分失败' : '失败') : '成功',
        successCount: incoming.length,
        failedCount,
        errorMessage: failedCount > 0 ? '部分吴享POS账单无法匹配本系统客户或缺少订单号' : undefined
      };
      db.syncLogs.unshift(log);
      const configRow = db.syncConfigs.find((item) => item.provider === 'POS');
      if (configRow) {
        configRow.lastSyncAt = finishedAt;
        configRow.endpoint = normalizeBaseUrl(config.baseUrl);
        configRow.maskedCredential = `appid ${String(config.appId).slice(0, 4)}****`;
        configRow.configured = true;
        configRow.enabled = true;
      }
      return { log, mode: 'real' };
    }
  };
}
