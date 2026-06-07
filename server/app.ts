import { IncomingMessage, ServerResponse } from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { createHash } from 'node:crypto';
import dayjs from 'dayjs';
import {
  Channel,
  AssignmentQueueType,
  ConversationAnalysisStatus,
  ConversationSourceType,
  Customer,
  CustomerTag,
  CustomerAssignmentCandidate,
  CustomerAssignmentDecision,
  CustomizedTrainingTask,
  CrmMember,
  DataMappingRule,
  DrilldownQuery,
  FollowResult,
  FollowTask,
  FollowTaskStatus,
  GovernedDataExportResult,
  InteractionRecord,
  KnowledgeItem,
  Membership,
  MembershipStatus,
  OperationAudit,
  PaymentChannel,
  PaymentOrder,
  PaymentStatus,
  PageResult,
  PosOrder,
  ReportDrilldownResult,
  ReportResponsibilityChain,
  Role,
  SalesActionReview,
  SalesCapabilityProfile,
  SalesKpiMetricSnapshot,
  SalesKpiSnapshot,
  SensitiveCopyResult,
  SmsSendRecord,
  SmsStatus,
  SyncLog,
  SyncProvider,
  TicNoteRecord,
  TrainingScenario,
  User,
  VipLevel,
  WecomMessage
} from '../src/types';
import { replaceTemplateVariables, TemplateContext } from '../src/utils/template';
import { mapCrmFields as mapCrmFieldsUtil, mapPosFields as mapPosFieldsUtil } from '../src/utils/dataMapping';
import { calculateSpendingVipLevel, calculateVipLevel } from '../src/utils/vip';
import { buildCustomerTemplateContext } from '../src/utils/templateContext';
import { calculateRiskLevel } from '../src/utils/risk';
import {
  createSessionToken,
  canAccessCustomer,
  canViewAll,
  getUserFromRequest,
  getUserPasswordHash,
  isUserLoginLocked,
  isManagerRole,
  isProductionServerMode,
  recordFailedLogin,
  recordSuccessfulLogin,
  requireRoles,
  sanitizeUser,
  setUserPassword,
  validatePasswordPolicy,
  verifyPassword
} from './auth';
import { createAudit, withAuditRequestContext } from './audit';
import { beginRepositoryTransaction, createRepository, createRepositoryAsync, persistRepository, persistRepositoryAsync, ServerDB } from './repository';
import { failure, sendJson, success } from './lib/apiResponse';
import { processDueTaskGenerationRetryJobs, runLockedTaskGenerationSchedulerAsync } from './scheduler';
import {
  loadBusinessCoreOperationsReadModelAsync,
  loadBusinessOperationalEvidenceReadModelAsync,
  loadBusinessCoreOperationsReadModel,
  loadBusinessOperationalEvidenceReadModel,
  type CoreOperationsReadModel
} from './db/businessReadRepository';
import {
  appendOperationAuditRecordAsync,
  appendOperationAuditRecord,
  persistBusinessWriteBatch,
  persistBusinessWriteBatchAsync,
  persistFollowNodeRecord,
  persistFollowNodeRecordAsync,
  persistKnowledgeItemRecord,
  persistKnowledgeItemRecordAsync,
  persistScriptTemplateRecord,
  persistScriptTemplateRecordAsync
} from './db/businessWriteRepository';
import { runWithPostgresWriteContext } from './db/postgres/postgresWriteContext';
import {
  queryPaymentProviderStatus
} from './providers/externalProviders';
import {
  completeFollowTask,
  createFollowTaskWorkflow,
  createManualRetryTaskWorkflow,
  delayFollowTaskWorkflow,
  handleManagerTaskActionWorkflow,
  updateFollowTaskWorkflow
} from './domain/followTaskDomain';
import {
  cancelPaymentOrderWorkflow,
  confirmOfflinePaymentWorkflow,
  type CreatePaymentOrderPayload,
  createPaymentOrderWorkflow,
  applyPaymentProviderCallbackWorkflow,
  refundPaymentOrderWorkflow
} from './domain/paymentDomain';
import { assignCustomerToSales } from './domain/assignmentDomain';
import {
  createFollowRecordFromTicNoteRecord,
  depositTicNoteRecordToKnowledgeBase,
  linkTicNoteRecordToCustomer
} from './domain/ticNoteDomain';
import {
  analyzeTicNoteRecordWorkflow,
  applyConversationAnalysisResultWorkflow,
  batchAnalyzeConversationWorkflow,
  handleConversationAnalysisCallbackWorkflow,
  getConversationAnalysisResultsWorkflow,
  type ConversationAnalysisApplyAction
} from './domain/conversationAnalysisDomain';
import {
  addSmsBlacklistWorkflow,
  batchSendSmsTemplateWorkflow,
  createSmsTemplateWorkflow,
  disableSmsTemplateWorkflow,
  getSmsConfigWorkflow,
  getSmsTemplatesWorkflow,
  removeSmsBlacklistWorkflow,
  saveSmsConfigWorkflow,
  sendSmsMessageWorkflow,
  sendPaymentLinkBySmsWorkflow,
  testSmsConnectionWorkflow,
  updateSmsTemplateWorkflow,
  previewSmsTemplateWorkflow
} from './domain/smsDomain';
import { sendPaymentLinkByWecomWorkflow, sendWecomMessageWorkflow } from './domain/wecomDomain';
import {
  generateMembershipExpiryTasksWorkflow,
  generateServiceFollowTasksWorkflow,
  getTaskGenerationRunsWorkflow,
} from './domain/taskGenerationDomain';
import { createMembershipWorkflow, manualRenewMembershipWorkflow, updateMembershipWorkflow } from './domain/membershipDomain';
import {
  getBossReportWorkflow,
  getReportDrilldownWorkflow,
  getRiskCustomersWorkflow,
  getSalesRankingWorkflow,
  getSalesReportWorkflow,
  getStoreReportWorkflow
} from './domain/reportDomain';
import { askAiAssistantWorkflowAsync, getAiAssistantOverviewWorkflow, getAiSuggestionWorkflowAsync } from './domain/aiDomain';
import {
  appealSalesActionReviewWorkflow,
  generateSalesActionReviewWorkflow,
  getCustomerTagsWorkflow,
  getNodeMetricsWorkflow,
  getSalesActionReviewWorkflow,
  getSalesActionReviewsWorkflow,
  resolveSalesActionReviewAppealWorkflow,
  reviewSalesActionReviewWorkflow,
  updateCustomerTagWorkflow
} from './domain/aiCoachDomain';
import {
  createManualInteractionWorkflow,
  createCustomerWorkflow,
  depositFollowMaterialWorkflow,
  getCustomerDetailWorkflow,
  getCustomerTimelineWorkflow,
  getCustomersWorkflow,
  getFollowUpContextWorkflow,
  mergeCustomerWorkflow,
  updateCustomerWorkflow
} from './domain/customerDomain';
import {
  getFieldPermissionsWorkflow,
  getPermissionPoliciesWorkflow,
  getSystemStatusWorkflow,
  updateFieldPermissionWorkflow,
  updatePermissionPolicyWorkflow
} from './domain/systemConfigDomain';
import { getStoresWorkflow, getUsersWorkflow, resetUserPasswordWorkflow, updateStoreWorkflow, updateUserWorkflow } from './domain/storeUserDomain';
import { createFollowNodeWorkflow, getFollowNodesWorkflow, updateFollowNodeWorkflow } from './domain/followNodeDomain';
import {
  createKnowledgeItemWorkflow,
  createScriptTemplateWorkflow,
  disableKnowledgeItemWorkflow,
  disableScriptTemplateWorkflow,
  getKnowledgeItemsWorkflow,
  getScriptTemplatesWorkflow,
  previewScriptTemplateWorkflow,
  recordKnowledgeReferenceWorkflow,
  retrieveKnowledgeWorkflow,
  reviewKnowledgeItemWorkflow,
  updateKnowledgeItemWorkflow,
  updateScriptTemplateWorkflow
} from './domain/operationAssetDomain';
import {
  getIntegrationConfigWorkflow,
  getIntegrationConfigsWorkflow,
  getIntegrationLogsWorkflow,
  getProviderContractsWorkflow,
  getProviderCallbackEventsWorkflow,
  getProviderRequestLogsWorkflow,
  getDataMappingVersionsWorkflow,
  recordProviderCallbackEvent,
  runIntegrationSyncWorkflow,
  saveProviderConfigWorkflow,
  saveIntegrationConfigWorkflow,
  syncProviderWorkflow,
  testIntegrationConnectionWorkflow
} from './domain/integrationDomain';
import { batchAssignVipWorkflow, calculateCustomerVipLevelWorkflow, getVipCustomersWorkflow, manualMarkVipWorkflow } from './domain/vipDomain';
import { mergeCrmMemberToCustomerWorkflow } from './domain/crmDomain';
import { notifyCustomerArrivalWorkflow } from './domain/receptionDomain';

type RouteParams = Record<string, string>;
type Handler = (ctx: RequestContext) => Promise<void> | void;

interface Route {
  method: string;
  pattern: RegExp;
  keys: string[];
  auth: boolean;
  handler: Handler;
}

interface RequestContext {
  req: IncomingMessage;
  res: ServerResponse;
  db: ServerDB;
  user: User | null;
  params: RouteParams;
  query: URLSearchParams;
  body: unknown;
}

interface CreateAppOptions {
  db?: ServerDB;
  staticRoot?: string;
  serveStaticFrontend?: boolean;
}

function compilePath(path: string) {
  const keys: string[] = [];
  const pattern = path
    .replace(/\/:([^/]+)/g, (_, key: string) => {
      keys.push(key);
      return '/([^/]+)';
    })
    .replace(/\//g, '\\/');
  return { pattern: new RegExp(`^${pattern}$`), keys };
}

async function readBody(req: IncomingMessage) {
  const chunks: Buffer[] = [];
  for await (const chunk of req) chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
  const raw = Buffer.concat(chunks).toString('utf8');
  if (!raw) return undefined;
  try {
    return JSON.parse(raw);
  } catch {
    return raw;
  }
}

function isWriteMethod(method: string) {
  return !['GET', 'HEAD', 'OPTIONS'].includes(method);
}

function bufferWriteChunk(chunks: Buffer[], chunk: unknown, encoding?: BufferEncoding) {
  if (chunk === undefined || chunk === null) return;
  if (Buffer.isBuffer(chunk)) chunks.push(chunk);
  else chunks.push(Buffer.from(String(chunk), encoding));
}

function deferResponse(res: ServerResponse) {
  const originalWrite = res.write.bind(res);
  const originalEnd = res.end.bind(res);
  const chunks: Buffer[] = [];
  let restored = false;

  const restore = () => {
    if (restored) return;
    restored = true;
    res.write = originalWrite;
    res.end = originalEnd;
  };

  res.write = ((chunk: unknown, encoding?: BufferEncoding | ((error?: Error | null) => void), callback?: (error?: Error | null) => void) => {
    bufferWriteChunk(chunks, chunk, typeof encoding === 'string' ? encoding : undefined);
    if (typeof encoding === 'function') encoding();
    if (typeof callback === 'function') callback();
    return true;
  }) as typeof res.write;

  res.end = ((chunk?: unknown, encoding?: BufferEncoding | (() => void), callback?: () => void) => {
    bufferWriteChunk(chunks, chunk, typeof encoding === 'string' ? encoding : undefined);
    if (typeof encoding === 'function') encoding();
    if (typeof callback === 'function') callback();
    return res;
  }) as typeof res.end;

  return {
    discard() {
      chunks.length = 0;
      restore();
    },
    flush() {
      const payload = chunks.length ? Buffer.concat(chunks) : undefined;
      restore();
      originalEnd(payload);
    }
  };
}

function normalizeString(value: unknown) {
  return typeof value === 'string' ? value.trim() : '';
}

function manualImportId(prefix: string, parts: Array<string | number | undefined>) {
  return `${prefix}-${createHash('sha1').update(parts.map((item) => String(item || '')).join('|')).digest('hex').slice(0, 24)}`;
}

const maxCsvImportRows = Number(process.env.CSV_IMPORT_MAX_ROWS || 5000);

function csvText(row: Record<string, unknown>, keys: string[]) {
  for (const key of keys) {
    const value = row[key];
    if (value !== undefined && value !== null && String(value).trim() !== '') return String(value).trim();
  }
  return '';
}

function csvNumber(row: Record<string, unknown>, keys: string[]) {
  const raw = csvText(row, keys).replace(/,/g, '');
  const parsed = Number(raw);
  return Number.isFinite(parsed) ? parsed : 0;
}

function csvBool(row: Record<string, unknown>, keys: string[]) {
  const raw = csvText(row, keys).toLowerCase();
  return ['true', '1', 'yes', 'y', '是', '企业', '企业客户'].includes(raw);
}

function csvTags(value: string) {
  return value
    .split(/[;,，、/|]/)
    .map((item) => item.trim())
    .filter(Boolean);
}

function csvDate(value: string, fallback = dayjs().format('YYYY-MM-DD HH:mm:ss')) {
  if (!value) return fallback;
  const parsed = dayjs(value);
  return parsed.isValid() ? parsed.format('YYYY-MM-DD HH:mm:ss') : '';
}

function normalizeImportPhone(value: string) {
  return value.replace(/[^\d+]/g, '') || value;
}

function resolveImportStoreId(db: ServerDB, row: Record<string, unknown>) {
  const rawStoreId = csvText(row, ['storeId', '门店ID', '门店id', '门店编号', 'shopId', 'shopCode', '门店编码']);
  if (rawStoreId && db.stores.some((store) => store.id === rawStoreId)) return rawStoreId;
  const storeName = csvText(row, ['storeName', '门店名称', '门店', '所属门店']);
  if (storeName) {
    const matched = db.stores.find((store) => store.name === storeName);
    if (matched) return matched.id;
  }
  return '';
}

function crmImportStatus(value: string): CrmMember['status'] {
  if (/冻结|黑名单|停用|异常/i.test(value)) return '冻结';
  if (/注销|作废|退卡|删除/i.test(value)) return '注销';
  return '正常';
}

function mergeUnique(values: string[]) {
  return Array.from(new Set(values.map((item) => item.trim()).filter(Boolean)));
}

function findImportCustomer(db: ServerDB, phone: string, memberNo?: string) {
  if (memberNo) {
    const byMember = db.customers.find((customer) => customer.memberId === memberNo);
    if (byMember) return byMember;
  }
  return phone ? db.customers.find((customer) => normalizeImportPhone(customer.phone) === phone) : undefined;
}

function validCsvRows(rows: Record<string, unknown>[]) {
  return rows.length > 0 && rows.length <= maxCsvImportRows;
}

function refreshCustomerConsumptionDerived(db: ServerDB, customer: Customer) {
  customer.totalSpend = Math.max(0, Math.round(customer.totalSpend * 100) / 100);
  customer.consumeCount = Math.max(0, customer.consumeCount);
  customer.avgOrderAmount = customer.consumeCount ? Math.round(customer.totalSpend / customer.consumeCount) : 0;
  const latestOrder = db.posOrders
    .filter((order) => order.customerId === customer.id)
    .sort((a, b) => dayjs(b.consumedAt).valueOf() - dayjs(a.consumedAt).valueOf())[0];
  customer.recentConsumeAt = latestOrder?.consumedAt;
  customer.vipLevel = calculateSpendingVipLevel(customer);
  customer.riskLevel = calculateRiskLevel(customer, db.interactions, db.posOrders);
}

function adjustCustomerConsumption(db: ServerDB, customer: Customer, spendDelta: number, countDelta: number) {
  customer.totalSpend += spendDelta;
  customer.consumeCount += countDelta;
  if (!customer.tags.includes('POS CSV导入')) customer.tags.push('POS CSV导入');
  refreshCustomerConsumptionDerived(db, customer);
}

function defaultImportedCustomerProfile(member: CrmMember): Customer['profile'] {
  return {
    birthday: member.birthday,
    familyBirthdays: [],
    companyName: member.companyName,
    attachmentUrls: [],
    importantRemark: [member.historyRemark, member.storedCardInfo].filter(Boolean).join(' / ') || undefined
  };
}

function defaultImportedCustomerPreference(): Customer['preference'] {
  return {
    taste: [],
    allergies: [],
    avoidFood: [],
    favoriteDishes: [],
    companions: [],
    serviceRequests: []
  };
}

function buildCrmImportedCustomer(db: ServerDB, member: CrmMember, row: Record<string, unknown>, now: string): Customer {
  const tags = mergeUnique([...member.tags, 'CRM已合并']);
  const customer: Customer = {
    id: manualImportId('customer-crm-manual', [member.storeId, member.memberNo || member.phone]),
    name: member.name,
    phone: member.phone,
    memberId: member.memberNo,
    storeId: member.storeId,
    source: 'CRM CSV导入',
    tags,
    vipLevel: '非VIP',
    isEnterprise: member.isEnterprise,
    companyName: member.companyName,
    totalSpend: 0,
    consumeCount: 0,
    avgOrderAmount: 0,
    storedValueBalance: csvNumber(row, ['storedValueBalance', '储值余额', '储值金额', '余额']),
    points: csvNumber(row, ['points', '积分', '会员积分']),
    couponCount: csvNumber(row, ['couponCount', '券包数量', '优惠券数量', '卡券数量']),
    createdAt: member.registeredAt || now,
    crmStatus: '已同步',
    wecomStatus: '未添加',
    riskLevel: '低风险',
    profile: defaultImportedCustomerProfile(member),
    preference: defaultImportedCustomerPreference()
  };
  customer.vipLevel = calculateVipLevel(customer);
  customer.riskLevel = calculateRiskLevel(customer, db.interactions, db.posOrders);
  return customer;
}

function importCrmRows(db: ServerDB, user: User, fileName: string, rows: Record<string, unknown>[], options: { createMissingCustomers?: boolean } = {}) {
  const now = dayjs().format('YYYY-MM-DD HH:mm:ss');
  const errorRows: Array<{ row: number; reason: string }> = [];
  const importedMembers: CrmMember[] = [];
  const affectedCustomers = new Map<string, Customer>();
  const createdCustomers: Customer[] = [];

  rows.forEach((row, index) => {
    const line = index + 2;
    const name = csvText(row, ['name', '姓名', '客户姓名', '会员姓名']);
    const phone = normalizeImportPhone(csvText(row, ['phone', '手机号', '手机', '会员手机号']));
    const memberNo = csvText(row, ['memberNo', 'memberId', '会员编号', '会员ID', '会员号']);
    const storeId = resolveImportStoreId(db, row);
    if (!name) return errorRows.push({ row: line, reason: '缺少会员姓名' });
    if (!memberNo && !phone) return errorRows.push({ row: line, reason: '会员编号与手机号至少填一项' });
    if (!storeId) return errorRows.push({ row: line, reason: '门店无法匹配' });
    if (user.role === 'store_manager' && storeId !== user.storeId) return errorRows.push({ row: line, reason: '店长只能导入本店CRM会员' });

    let customer = findImportCustomer(db, phone, memberNo);
    if (customer && !canAccessCustomer(user, customer)) return errorRows.push({ row: line, reason: '无权关联该客户' });
    const tags = mergeUnique([
      ...csvTags(csvText(row, ['tags', '标签', '客户标签'])),
      'CRM CSV导入'
    ]);
    const benefits = csvTags(csvText(row, ['benefits', '权益', '会员权益']));
    const registeredAtRaw = csvText(row, ['registeredAt', '注册时间', '入会时间']);
    const registeredAt = csvDate(registeredAtRaw, now);
    if (!registeredAt) return errorRows.push({ row: line, reason: '注册时间格式无效' });
    const member: CrmMember = {
      id: manualImportId('crm-manual', [storeId, memberNo || phone]),
      customerId: customer?.id,
      name,
      phone,
      memberNo: memberNo || phone,
      memberLevel: csvText(row, ['memberLevel', '会员等级', '等级']) || 'CRM会员',
      registeredAt,
      storeId,
      source: 'CRM CSV导入',
      isEnterprise: csvBool(row, ['isEnterprise', '企业客户', '是否企业客户']),
      companyName: csvText(row, ['companyName', '公司名称', '企业名称']) || undefined,
      tags,
      birthday: csvText(row, ['birthday', '生日']) || undefined,
      benefits,
      storedCardInfo: csvText(row, ['storedCardInfo', '储值信息', '会员卡信息']) || '',
      historyRemark: csvText(row, ['historyRemark', '历史备注', '备注']) || `来自 ${fileName} 的CRM会员导入`,
      status: crmImportStatus(csvText(row, ['status', '状态', '会员状态']))
    };

    if (!customer && options.createMissingCustomers && phone) {
      const candidate = buildCrmImportedCustomer(db, member, row, now);
      const existingImported = db.customers.find((item) => item.id === candidate.id);
      if (existingImported) {
        customer = existingImported;
        customer.crmStatus = '已同步';
        customer.memberId = customer.memberId || member.memberNo;
        customer.tags = mergeUnique([...customer.tags, ...member.tags, 'CRM已合并']);
      } else {
        db.customers.unshift(candidate);
        customer = candidate;
        createdCustomers.push(candidate);
      }
      member.customerId = customer.id;
      affectedCustomers.set(customer.id, customer);
    }

    const existing = db.crmMembers.find((item) => item.id === member.id);
    if (existing) Object.assign(existing, { ...existing, ...member, customerId: member.customerId || existing.customerId });
    else db.crmMembers.unshift(member);
    importedMembers.push(existing || member);

    if (customer) {
      customer.crmStatus = '已同步';
      customer.memberId = customer.memberId || member.memberNo;
      customer.isEnterprise = customer.isEnterprise || member.isEnterprise;
      customer.companyName = customer.companyName || member.companyName;
      customer.profile = {
        ...customer.profile,
        birthday: customer.profile.birthday || member.birthday,
        companyName: customer.profile.companyName || member.companyName
      };
      customer.tags = mergeUnique([...customer.tags, ...member.tags, 'CRM已合并']);
      affectedCustomers.set(customer.id, customer);
    }
  });

  const log: SyncLog = {
    id: `crm-csv-log-${Date.now()}`,
    provider: 'CRM',
    startedAt: now,
    finishedAt: dayjs().format('YYYY-MM-DD HH:mm:ss'),
    status: errorRows.length && importedMembers.length ? '部分失败' : errorRows.length ? '失败' : '成功',
    successCount: importedMembers.length,
    failedCount: errorRows.length,
    errorMessage: errorRows.length ? `CRM CSV导入存在${errorRows.length}行失败` : `CRM CSV导入成功：${fileName}`
  };
  db.syncLogs.unshift(log);

  createAudit(db, user, {
    module: '数据集成',
    action: 'CRM会员CSV导入',
    targetType: '接口',
    targetId: fileName,
    after: `成功${importedMembers.length}行 / 失败${errorRows.length}行`,
    summary: `已导入CRM会员CSV：${fileName}`,
    result: errorRows.length ? '失败' : '成功'
  });

  return { errorRows, importedMembers, affectedCustomers: Array.from(affectedCustomers.values()), createdCustomers, log };
}

function parseManualDishes(raw: string, orderNo: string, amount: number): PosOrder['dishes'] {
  const chunks = csvTags(raw);
  const dishes = chunks.map((chunk, index) => {
    const [namePart, qtyPart, amountPart] = chunk.split('*').map((item) => item.trim());
    const quantity = Math.max(1, Number(qtyPart) || 1);
    const dishAmount = Number(amountPart) || 0;
    return {
      id: manualImportId('dish-manual', [orderNo, index, namePart || '消费合计']),
      name: namePart || '消费合计',
      category: 'CSV导入',
      quantity,
      unitPrice: dishAmount ? Math.round((dishAmount / quantity) * 100) / 100 : 0,
      amount: dishAmount
    };
  });
  if (dishes.length) return dishes;
  return [{
    id: manualImportId('dish-manual', [orderNo, 'summary']),
    name: '消费合计',
    category: 'CSV导入',
    quantity: 1,
    unitPrice: amount,
    amount
  }];
}

function importPosRows(db: ServerDB, user: User, fileName: string, rows: Record<string, unknown>[]) {
  const now = dayjs().format('YYYY-MM-DD HH:mm:ss');
  const errorRows: Array<{ row: number; reason: string }> = [];
  const importedOrders: PosOrder[] = [];
  const affectedCustomers = new Map<string, Customer>();

  rows.forEach((row, index) => {
    const line = index + 2;
    const orderNo = csvText(row, ['orderNo', '订单号', '流水号', '账单号']);
    const phone = normalizeImportPhone(csvText(row, ['phone', '手机号', '手机', '会员手机号']));
    const memberId = csvText(row, ['memberId', 'memberNo', '会员编号', '会员ID', '会员号']);
    const storeId = resolveImportStoreId(db, row);
    const amount = csvNumber(row, ['amount', '消费金额', '订单金额', '应收金额']);
    const paidAmount = csvNumber(row, ['paidAmount', '实付金额', '支付金额', '收款金额']) || amount;
    if (!orderNo) return errorRows.push({ row: line, reason: '缺少订单号' });
    if (!phone && !memberId) return errorRows.push({ row: line, reason: '手机号与会员编号至少填一项' });
    if (!storeId) return errorRows.push({ row: line, reason: '门店无法匹配' });
    if (user.role === 'store_manager' && storeId !== user.storeId) return errorRows.push({ row: line, reason: '店长只能导入本店POS消费' });
    if (!Number.isFinite(paidAmount) || paidAmount <= 0) return errorRows.push({ row: line, reason: '消费金额无效' });

    const matchedCustomer = findImportCustomer(db, phone, memberId);
    if (!matchedCustomer) return errorRows.push({ row: line, reason: '客户无法匹配，请先创建客户或导入CRM会员' });
    if (!canAccessCustomer(user, matchedCustomer)) return errorRows.push({ row: line, reason: '无权导入该客户POS消费' });

    const id = manualImportId('pos-manual', [storeId, orderNo]);
    const consumedAt = csvDate(csvText(row, ['consumedAt', '消费时间', '结账时间', '营业时间']), now);
    if (!consumedAt) return errorRows.push({ row: line, reason: '消费时间格式无效' });
    const order: PosOrder = {
      id,
      orderNo,
      customerId: matchedCustomer.id,
      memberId: memberId || matchedCustomer.memberId,
      phone: phone || matchedCustomer.phone,
      storeId,
      consumedAt,
      amount: amount || paidAmount,
      paidAmount,
      dishes: parseManualDishes(csvText(row, ['dishes', '菜品明细', '菜品', '明细']), orderNo, paidAmount),
      guestUnitPrice: csvNumber(row, ['guestUnitPrice', '客单价']) || paidAmount,
      paymentMethod: csvText(row, ['paymentMethod', '支付方式']) || '未知',
      tableNo: csvText(row, ['tableNo', '桌台', '桌号']) || '-',
      cashier: csvText(row, ['cashier', '收银员']) || '-'
    };

    const existing = db.posOrders.find((item) => item.id === id || (item.storeId === storeId && item.orderNo === orderNo));
    if (existing) {
      const previousCustomer = db.customers.find((item) => item.id === existing.customerId);
      const previousPaidAmount = existing.paidAmount || 0;
      Object.assign(existing, { ...existing, ...order, id: existing.id });
      importedOrders.push(existing);
      if (previousCustomer && previousCustomer.id !== matchedCustomer.id) {
        adjustCustomerConsumption(db, previousCustomer, -previousPaidAmount, -1);
        affectedCustomers.set(previousCustomer.id, previousCustomer);
        adjustCustomerConsumption(db, matchedCustomer, paidAmount, 1);
      } else {
        adjustCustomerConsumption(db, matchedCustomer, paidAmount - previousPaidAmount, 0);
      }
      affectedCustomers.set(matchedCustomer.id, matchedCustomer);
      return;
    }

    db.posOrders.unshift(order);
    importedOrders.push(order);
    adjustCustomerConsumption(db, matchedCustomer, paidAmount, 1);
    affectedCustomers.set(matchedCustomer.id, matchedCustomer);
  });

  const log: SyncLog = {
    id: `pos-csv-log-${Date.now()}`,
    provider: 'POS',
    startedAt: now,
    finishedAt: dayjs().format('YYYY-MM-DD HH:mm:ss'),
    status: errorRows.length && importedOrders.length ? '部分失败' : errorRows.length ? '失败' : '成功',
    successCount: importedOrders.length,
    failedCount: errorRows.length,
    errorMessage: errorRows.length ? `POS CSV导入存在${errorRows.length}行失败` : `POS CSV导入成功：${fileName}`
  };
  db.syncLogs.unshift(log);

  createAudit(db, user, {
    module: '数据集成',
    action: 'POS消费CSV导入',
    targetType: '接口',
    targetId: fileName,
    after: `成功${importedOrders.length}行 / 失败${errorRows.length}行`,
    summary: `已导入POS消费CSV：${fileName}`,
    result: errorRows.length ? '失败' : '成功'
  });

  return { errorRows, importedOrders, affectedCustomers: Array.from(affectedCustomers.values()), log };
}

function parseCsvJsonRecord(row: Record<string, unknown>, keys: string[]) {
  const raw = csvText(row, keys);
  if (!raw) return {};
  try {
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed as Record<string, string | number | boolean | undefined> : {};
  } catch {
    return {};
  }
}

function parseTicNoteSentiment(value: string): TicNoteRecord['sentiment'] {
  if (value === '积极' || /positive|满意|认可|高兴/i.test(value)) return '积极';
  if (value === '消极' || /negative|不满|投诉|拒绝|风险/i.test(value)) return '消极';
  return '中性';
}

function parseTicNoteSyncStatus(value: string): TicNoteRecord['syncStatus'] {
  if (value === '待关联' || /pending|待/i.test(value)) return '待关联';
  if (value === '失败' || /fail|失败|错误/i.test(value)) return '失败';
  return '已同步';
}

function parseWecomStatus(value: string): WecomMessage['status'] {
  if (value === '已读' || /read|已读/i.test(value)) return '已读';
  if (value === '已回复' || /reply|回复/i.test(value)) return '已回复';
  if (value === '失败' || /fail|失败|异常/i.test(value)) return '失败';
  return '已发送';
}

function parsePaymentChannel(value: string): PaymentChannel {
  if (/wechat|微信/i.test(value)) return 'wechat_pay';
  if (/alipay|支付宝/i.test(value)) return 'alipay';
  if (/wecom|企微/i.test(value)) return 'wecom_payment_link';
  if (/offline|转账|线下/i.test(value)) return 'offline_transfer';
  if (/cashier|收银|门店/i.test(value)) return 'store_cashier';
  return 'other';
}

function parsePaymentOrderType(value: string): PaymentOrder['orderType'] {
  if (value === '权益包续费') return '权益包续费';
  if (value === '储值权益') return '储值权益';
  if (value === '线下补录') return '线下补录';
  if (value === '退款') return '退款';
  return '会员续费';
}

function parseRefundStatus(value: string): PaymentOrder['refundStatus'] {
  if (value === '退款中') return '退款中';
  if (value === '已退款') return '已退款';
  if (value === '部分退款') return '部分退款';
  return '无退款';
}

function hasImportStoreValue(row: Record<string, unknown>) {
  return Boolean(csvText(row, ['storeId', '门店ID', '门店id', '门店编号', 'shopId', 'shopCode', '门店编码', 'storeName', '门店名称', '门店', '所属门店']));
}

function findImportCustomerFromRow(db: ServerDB, user: User, row: Record<string, unknown>) {
  const customerId = csvText(row, ['customerId', '客户ID', '客户id']);
  const phone = normalizeImportPhone(csvText(row, ['phone', '手机号', '手机', '会员手机号', '客户手机号']));
  const memberNo = csvText(row, ['memberNo', 'memberId', '会员编号', '会员ID', '会员号']);
  const customer = customerId ? db.customers.find((item) => item.id === customerId) : findImportCustomer(db, phone, memberNo);
  if (!customer) return { reason: '客户无法匹配，请先导入CRM会员或填写customerId' };
  if (!canAccessCustomer(user, customer)) return { reason: '无权导入该客户证据' };
  if (hasImportStoreValue(row)) {
    const rowStoreId = resolveImportStoreId(db, row);
    if (!rowStoreId) return { reason: '门店无法匹配' };
    if (rowStoreId !== customer.storeId) return { reason: '导入门店与客户所属门店不一致' };
  }
  return { customer, phone, memberNo };
}

function defaultImportSalesId(db: ServerDB, customer: Customer, user: User, row: Record<string, unknown>) {
  const raw = csvText(row, ['salesId', '销售ID', '销售id', '跟进人ID', '发送人ID']);
  if (raw && db.users.some((item) => item.id === raw)) return raw;
  if (customer.salesId && db.users.some((item) => item.id === customer.salesId)) return customer.salesId;
  const storeSales = db.users.find((item) => item.role === 'sales' && item.storeId === customer.storeId);
  return storeSales?.id || user.id;
}

function upsertImportRecord<T extends { id: string }>(rows: T[], record: T) {
  const existing = rows.find((item) => item.id === record.id);
  if (existing) {
    Object.assign(existing, record);
    return existing;
  }
  rows.unshift(record);
  return record;
}

function interactionResultFromWecom(message: WecomMessage): FollowResult {
  if (message.status === '已回复') return '成功跟进';
  if (message.status === '失败') return '无回应';
  if (message.status === '已读') return '等待客户回复';
  return '等待客户回复';
}

function interactionResultFromSms(record: SmsSendRecord): FollowResult {
  if (record.status === 'delivered' || record.status === 'sent') return '等待客户回复';
  if (['failed', 'rejected', 'blocked', 'expired', 'unsubscribed'].includes(record.status)) return '无回应';
  return '等待客户回复';
}

function upsertImportedInteraction(db: ServerDB, interaction: InteractionRecord) {
  return upsertImportRecord(db.interactions, interaction);
}

function createImportSyncLog(db: ServerDB, provider: SyncProvider, fileName: string, successCount: number, failedCount: number) {
  const now = dayjs().format('YYYY-MM-DD HH:mm:ss');
  const log: SyncLog = {
    id: `${provider}-csv-log-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
    provider,
    startedAt: now,
    finishedAt: now,
    status: failedCount && successCount ? '部分失败' : failedCount ? '失败' : '成功',
    successCount,
    failedCount,
    errorMessage: failedCount ? `${provider} CSV导入存在${failedCount}行失败` : `${provider} CSV导入成功：${fileName}`
  };
  db.syncLogs.unshift(log);
  return log;
}

function auditSampleImport(db: ServerDB, user: User, provider: SyncProvider, fileName: string, successCount: number, failedCount: number) {
  createAudit(db, user, {
    module: provider === '支付' ? '支付' : provider === '短信' ? '短信' : provider === '企业微信' ? '企业微信' : provider === 'TicNote' ? 'TicNote' : '数据集成',
    action: `${provider}样本CSV导入`,
    targetType: '接口',
    targetId: fileName,
    after: `成功${successCount}行 / 失败${failedCount}行`,
    summary: `已导入${provider}样本CSV：${fileName}`,
    result: failedCount ? '失败' : '成功',
    storeId: user.storeId
  });
}

function importTicNoteRows(db: ServerDB, user: User, fileName: string, rows: Record<string, unknown>[]) {
  const now = dayjs().format('YYYY-MM-DD HH:mm:ss');
  const errorRows: Array<{ row: number; reason: string }> = [];
  const importedRecords: TicNoteRecord[] = [];

  rows.forEach((row, index) => {
    const line = index + 2;
    const customerResult = findImportCustomerFromRow(db, user, row);
    if (!customerResult.customer) return errorRows.push({ row: line, reason: customerResult.reason || '客户无法匹配' });
    const customer = customerResult.customer;
    const recordId = csvText(row, ['recordId', '听记ID', '听记编号', '通话ID', 'callId']);
    if (!recordId) return errorRows.push({ row: line, reason: '缺少听记ID' });
    const callTime = csvDate(csvText(row, ['callTime', '通话时间', '拨打时间', '记录时间']), now);
    if (!callTime) return errorRows.push({ row: line, reason: '通话时间格式无效' });
    const transcript = csvText(row, ['transcript', '逐字稿', '转写文本', '通话文本']);
    const summary = csvText(row, ['summary', '摘要', '总结']);
    if (!transcript && !summary) return errorRows.push({ row: line, reason: '逐字稿和摘要至少填一项' });
    const duration = Math.max(0, csvNumber(row, ['duration', '通话时长', '时长秒']));
    const salesId = defaultImportSalesId(db, customer, user, row);
    const sales = db.users.find((item) => item.id === salesId);
    const record: TicNoteRecord = {
      id: csvText(row, ['id', '系统ID']) || manualImportId('ticnote-manual', [recordId]),
      recordId,
      customerId: customer.id,
      callTime,
      caller: csvText(row, ['caller', '主叫', '销售', '跟进人']) || sales?.name || user.name,
      callee: csvText(row, ['callee', '被叫', '客户', '客户姓名']) || customer.name,
      duration,
      transcript: transcript || summary,
      summary: summary || transcript.slice(0, 120),
      sentiment: parseTicNoteSentiment(csvText(row, ['sentiment', '情绪', '情感'])),
      keywords: csvTags(csvText(row, ['keywords', '关键词', '标签'])),
      nextAction: csvText(row, ['nextAction', '下一步动作', '建议动作']) || '根据听记内容继续跟进',
      followUpTime: csvDate(csvText(row, ['followUpTime', '下次跟进时间']), '') || undefined,
      relatedTaskId: csvText(row, ['relatedTaskId', 'taskId', '任务ID']) || undefined,
      audioUrl: csvText(row, ['audioUrl', '录音URL', '音频地址']) || undefined,
      syncStatus: parseTicNoteSyncStatus(csvText(row, ['syncStatus', '同步状态']))
    };
    importedRecords.push(upsertImportRecord(db.ticNoteRecords, record));
  });

  const log = createImportSyncLog(db, 'TicNote', fileName, importedRecords.length, errorRows.length);
  auditSampleImport(db, user, 'TicNote', fileName, importedRecords.length, errorRows.length);
  return { errorRows, importedRecords, log };
}

function importWecomRows(db: ServerDB, user: User, fileName: string, rows: Record<string, unknown>[]) {
  const now = dayjs().format('YYYY-MM-DD HH:mm:ss');
  const errorRows: Array<{ row: number; reason: string }> = [];
  const importedMessages: WecomMessage[] = [];
  const importedInteractions: InteractionRecord[] = [];

  rows.forEach((row, index) => {
    const line = index + 2;
    const customerResult = findImportCustomerFromRow(db, user, row);
    if (!customerResult.customer) return errorRows.push({ row: line, reason: customerResult.reason || '客户无法匹配' });
    const customer = customerResult.customer;
    const content = csvText(row, ['content', '内容', '消息内容', '发送内容']);
    if (!content) return errorRows.push({ row: line, reason: '缺少企微消息内容' });
    const sentAt = csvDate(csvText(row, ['sentAt', '发送时间', '消息时间']), now);
    if (!sentAt) return errorRows.push({ row: line, reason: '发送时间格式无效' });
    const messageKey = csvText(row, ['messageId', '消息ID', '企微消息ID']) || [customer.id, sentAt, content].join('|');
    const message: WecomMessage = {
      id: csvText(row, ['id', '系统ID']) || manualImportId('wecom-manual', [messageKey]),
      customerId: customer.id,
      salesId: defaultImportSalesId(db, customer, user, row),
      content,
      templateId: csvText(row, ['templateId', '模板ID']) || undefined,
      status: parseWecomStatus(csvText(row, ['status', '状态', '消息状态'])),
      replyContent: csvText(row, ['replyContent', '客户回复', '回复内容']) || undefined,
      failedReason: csvText(row, ['failedReason', '失败原因']) || undefined,
      sentAt,
      readAt: csvDate(csvText(row, ['readAt', '已读时间']), '') || undefined,
      repliedAt: csvDate(csvText(row, ['repliedAt', '回复时间']), '') || undefined
    };
    const saved = upsertImportRecord(db.wecomMessages, message);
    importedMessages.push(saved);
    const interaction = upsertImportedInteraction(db, {
      id: manualImportId('interaction-wecom-import', [saved.id]),
      customerId: saved.customerId,
      salesId: saved.salesId,
      channel: '企业微信',
      type: '企微消息',
      summary: saved.replyContent ? `企微触达并收到回复：${saved.replyContent}` : `企微触达：${saved.content.slice(0, 60)}`,
      content: saved.replyContent ? `${saved.content}\n客户回复：${saved.replyContent}` : saved.content,
      result: interactionResultFromWecom(saved),
      createdAt: saved.repliedAt || saved.readAt || saved.sentAt,
      relatedId: saved.id
    });
    importedInteractions.push(interaction);
  });

  const log = createImportSyncLog(db, '企业微信', fileName, importedMessages.length, errorRows.length);
  auditSampleImport(db, user, '企业微信', fileName, importedMessages.length, errorRows.length);
  return { errorRows, importedMessages, importedInteractions, log };
}

function importSmsRows(db: ServerDB, user: User, fileName: string, rows: Record<string, unknown>[]) {
  const now = dayjs().format('YYYY-MM-DD HH:mm:ss');
  const errorRows: Array<{ row: number; reason: string }> = [];
  const importedRecords: SmsSendRecord[] = [];
  const importedInteractions: InteractionRecord[] = [];

  rows.forEach((row, index) => {
    const line = index + 2;
    const customerResult = findImportCustomerFromRow(db, user, row);
    if (!customerResult.customer) return errorRows.push({ row: line, reason: customerResult.reason || '客户无法匹配' });
    const customer = customerResult.customer;
    const content = csvText(row, ['content', '内容', '短信内容', '发送内容']);
    if (!content) return errorRows.push({ row: line, reason: '缺少短信内容' });
    const status = parseSmsStatus(csvText(row, ['status', '状态', '短信状态'])) || 'sent';
    const createdAt = csvDate(csvText(row, ['createdAt', '创建时间', '发送时间']), now);
    if (!createdAt) return errorRows.push({ row: line, reason: '创建时间格式无效' });
    const sentAt = csvDate(csvText(row, ['sentAt', '发送时间']), '') || (['sent', 'delivered'].includes(status) ? createdAt : undefined);
    const deliveredAt = csvDate(csvText(row, ['deliveredAt', '送达时间']), '') || (status === 'delivered' ? sentAt : undefined);
    const recordKey = csvText(row, ['recordId', '短信ID', 'providerMessageId', '服务商消息ID']) || [customer.id, createdAt, content].join('|');
    const record: SmsSendRecord = {
      id: csvText(row, ['id', '系统ID']) || manualImportId('sms-manual', [recordKey]),
      customerId: customer.id,
      taskId: csvText(row, ['taskId', '任务ID']) || undefined,
      templateId: csvText(row, ['templateId', '模板ID']) || undefined,
      phoneMasked: csvText(row, ['phoneMasked', '脱敏手机号']) || maskPhone(customer.phone),
      content,
      variables: parseCsvJsonRecord(row, ['variables', '变量JSON', '变量']),
      senderId: defaultImportSalesId(db, customer, user, row),
      storeId: customer.storeId,
      status,
      providerMessageId: csvText(row, ['providerMessageId', '服务商消息ID']) || undefined,
      failureReason: csvText(row, ['failureReason', '失败原因']) || undefined,
      sentAt,
      deliveredAt,
      createdAt
    };
    const saved = upsertImportRecord(db.smsSendRecords, record);
    importedRecords.push(saved);
    const interaction = upsertImportedInteraction(db, {
      id: manualImportId('interaction-sms-import', [saved.id]),
      customerId: saved.customerId,
      taskId: saved.taskId,
      salesId: saved.senderId,
      channel: '短信',
      type: '短信记录',
      summary: `短信触达：${saved.content.slice(0, 60)}`,
      content: saved.content,
      result: interactionResultFromSms(saved),
      createdAt: saved.deliveredAt || saved.sentAt || saved.createdAt,
      relatedId: saved.id
    });
    importedInteractions.push(interaction);
  });

  const log = createImportSyncLog(db, '短信', fileName, importedRecords.length, errorRows.length);
  auditSampleImport(db, user, '短信', fileName, importedRecords.length, errorRows.length);
  return { errorRows, importedRecords, importedInteractions, log };
}

function importPaymentRows(db: ServerDB, user: User, fileName: string, rows: Record<string, unknown>[]) {
  const now = dayjs().format('YYYY-MM-DD HH:mm:ss');
  const errorRows: Array<{ row: number; reason: string }> = [];
  const importedOrders: PaymentOrder[] = [];
  const importedInteractions: InteractionRecord[] = [];

  rows.forEach((row, index) => {
    const line = index + 2;
    const customerResult = findImportCustomerFromRow(db, user, row);
    if (!customerResult.customer) return errorRows.push({ row: line, reason: customerResult.reason || '客户无法匹配' });
    const customer = customerResult.customer;
    const productName = csvText(row, ['productName', '商品名称', '权益名称', '订单名称']);
    if (!productName) return errorRows.push({ row: line, reason: '缺少支付商品名称' });
    const amount = csvNumber(row, ['amount', '订单金额', '原价金额', '金额']);
    const discountAmount = csvNumber(row, ['discountAmount', '优惠金额', '折扣金额']);
    const actualAmount = csvNumber(row, ['actualAmount', '实付金额', '支付金额']) || Math.max(0, amount - discountAmount);
    if (!Number.isFinite(actualAmount) || actualAmount <= 0) return errorRows.push({ row: line, reason: '支付金额无效' });
    const createdAt = csvDate(csvText(row, ['createdAt', '创建时间', '下单时间']), now);
    if (!createdAt) return errorRows.push({ row: line, reason: '创建时间格式无效' });
    const status = parsePaymentStatus(csvText(row, ['paymentStatus', '支付状态', '状态'])) || 'success';
    const orderKey = csvText(row, ['orderId', '支付订单ID', '订单ID', 'transactionNo', '交易号']) || [customer.id, createdAt, productName, actualAmount].join('|');
    const order: PaymentOrder = {
      id: csvText(row, ['id', '系统ID']) || manualImportId('payment-manual', [orderKey]),
      customerId: customer.id,
      membershipId: csvText(row, ['membershipId', '权益ID', '会员权益ID']) || undefined,
      orderType: parsePaymentOrderType(csvText(row, ['orderType', '订单类型'])),
      productName,
      amount: amount || actualAmount,
      discountAmount,
      actualAmount,
      paymentChannel: parsePaymentChannel(csvText(row, ['paymentChannel', '支付渠道', '渠道'])),
      paymentStatus: status,
      paymentUrl: csvText(row, ['paymentUrl', '支付链接']) || undefined,
      qrCodeUrl: csvText(row, ['qrCodeUrl', '二维码链接']) || undefined,
      transactionNo: csvText(row, ['transactionNo', '交易号', '流水号']) || undefined,
      createdAt,
      paidAt: csvDate(csvText(row, ['paidAt', '支付时间']), '') || (status === 'success' ? createdAt : undefined),
      expiredAt: csvDate(csvText(row, ['expiredAt', '过期时间']), '') || dayjs(createdAt).add(48, 'hour').format('YYYY-MM-DD HH:mm:ss'),
      refundStatus: parseRefundStatus(csvText(row, ['refundStatus', '退款状态'])),
      operatorId: defaultImportSalesId(db, customer, user, row),
      storeId: customer.storeId,
      remark: csvText(row, ['remark', '备注']) || undefined
    };
    const saved = upsertImportRecord(db.paymentOrders, order);
    importedOrders.push(saved);
    const interaction = upsertImportedInteraction(db, {
      id: manualImportId('interaction-payment-import', [saved.id]),
      customerId: saved.customerId,
      salesId: saved.operatorId,
      channel: saved.paymentChannel === 'wecom_payment_link' ? '企业微信' : '手动记录',
      type: '支付记录',
      summary: `支付订单${saved.paymentStatus}：${saved.productName}`,
      content: `${saved.productName}，金额${saved.actualAmount}元，状态${saved.paymentStatus}${saved.remark ? `，${saved.remark}` : ''}`,
      result: saved.paymentStatus === 'success' ? '成功跟进' : saved.paymentStatus === 'failed' ? '需再跟进' : '等待客户回复',
      createdAt: saved.paidAt || saved.createdAt,
      relatedId: saved.id
    });
    importedInteractions.push(interaction);
  });

  const log = createImportSyncLog(db, '支付', fileName, importedOrders.length, errorRows.length);
  auditSampleImport(db, user, '支付', fileName, importedOrders.length, errorRows.length);
  return { errorRows, importedOrders, importedInteractions, log };
}

function interactionsByRelatedIds(db: ServerDB, ids: Array<string | undefined>) {
  const idSet = new Set(ids.filter(Boolean) as string[]);
  return db.interactions.filter((interaction) => interaction.relatedId && idSet.has(interaction.relatedId));
}

function scopedCustomers(db: ServerDB, user: User) {
  return db.customers.filter((customer) => canAccessCustomer(user, customer));
}

function scopedCustomersFrom(customers: Customer[], user: User) {
  return customers.filter((customer) => canAccessCustomer(user, customer));
}

function scopedTasks(db: ServerDB, user: User) {
  if (canViewAll(user)) return db.followTasks;
  if (user.role === 'store_manager') return db.followTasks.filter((task) => task.storeId === user.storeId);
  if (user.role === 'sales') return db.followTasks.filter((task) => task.assignedSalesId === user.id);
  return [];
}

function scopedTasksFrom(tasks: FollowTask[], user: User) {
  if (canViewAll(user)) return tasks;
  if (user.role === 'store_manager') return tasks.filter((task) => task.storeId === user.storeId);
  if (user.role === 'sales') return tasks.filter((task) => task.assignedSalesId === user.id);
  return [];
}

function parseRole(value: string): Role | undefined {
  const roles: Role[] = ['boss', 'admin', 'store_manager', 'sales', 'finance', 'frontdesk', 'system_admin'];
  return roles.includes(value as Role) ? (value as Role) : undefined;
}

function parseVipLevel(value: string): VipLevel | undefined {
  const levels: VipLevel[] = ['VIP-2W', 'VIP-3W', 'VIP-5W', 'VIP-10W', '企业VIP', '老板重点客户', '待确认VIP', '非VIP'];
  return levels.includes(value as VipLevel) ? (value as VipLevel) : undefined;
}

function parseTaskStatus(value: string): FollowTaskStatus | undefined {
  const statuses: FollowTaskStatus[] = ['待跟进', '已完成', '已逾期', '需再跟进', '无回应', '客户拒绝', '已取消', '等待客户回复', '等待店长处理'];
  return statuses.includes(value as FollowTaskStatus) ? (value as FollowTaskStatus) : undefined;
}

function parseMembershipStatus(value: string): MembershipStatus | undefined {
  const statuses: MembershipStatus[] = ['active', 'expiring', 'expired', 'pending_renewal', 'renewed', 'cancelled', 'frozen'];
  return statuses.includes(value as MembershipStatus) ? (value as MembershipStatus) : undefined;
}

function parsePaymentStatus(value: string): PaymentStatus | undefined {
  const statuses: PaymentStatus[] = ['pending', 'processing', 'success', 'failed', 'cancelled', 'closed', 'refunded', 'partial_refunded', 'offline_pending_confirm'];
  return statuses.includes(value as PaymentStatus) ? (value as PaymentStatus) : undefined;
}

function parseSmsStatus(value: string): SmsStatus | undefined {
  const statuses: SmsStatus[] = ['draft', 'pending', 'queued', 'sent', 'delivered', 'failed', 'rejected', 'unsubscribed', 'blocked', 'expired'];
  return statuses.includes(value as SmsStatus) ? (value as SmsStatus) : undefined;
}

function filterAudits(db: ServerDB, user: User, query: URLSearchParams) {
  return filterAuditRows(db.operationAudits, user, query);
}

function filterAuditRows(rows: OperationAudit[], user: User, query: URLSearchParams) {
  let list = rows;
  if (!canViewAll(user) && user.role === 'store_manager') list = list.filter((audit) => audit.storeId === user.storeId);
  if (!canViewAll(user) && user.role === 'sales') list = list.filter((audit) => audit.operatorId === user.id);
  const module = query.get('module');
  const result = query.get('result');
  const targetType = normalizeString(query.get('targetType'));
  const targetId = normalizeString(query.get('targetId'));
  const operatorId = normalizeString(query.get('operatorId'));
  const storeId = normalizeString(query.get('storeId'));
  const keyword = normalizeString(query.get('keyword'));
  const from = normalizeString(query.get('from'));
  const to = normalizeString(query.get('to'));
  if (module) list = list.filter((audit) => audit.module === module);
  if (result) list = list.filter((audit) => audit.result === result);
  if (targetType) list = list.filter((audit) => audit.targetType === targetType);
  if (targetId) list = list.filter((audit) => audit.targetId === targetId);
  if (operatorId) list = list.filter((audit) => audit.operatorId === operatorId);
  if (storeId) list = list.filter((audit) => audit.storeId === storeId);
  if (from) list = list.filter((audit) => dayjs(audit.createdAt).isAfter(dayjs(from).subtract(1, 'second')));
  if (to) list = list.filter((audit) => dayjs(audit.createdAt).isBefore(dayjs(to).add(1, 'second')));
  if (keyword) {
    list = list.filter((audit) =>
      [audit.action, audit.operatorName, audit.targetName, audit.targetId, audit.summary, audit.ip].some((value) => String(value || '').includes(keyword))
    );
  }
  return list.sort((a, b) => dayjs(b.createdAt).valueOf() - dayjs(a.createdAt).valueOf());
}

function loadOperationalEvidenceReadModel() {
  try {
    return loadBusinessOperationalEvidenceReadModel();
  } catch {
    return undefined;
  }
}

function loadCoreOperationsReadModel() {
  try {
    return loadBusinessCoreOperationsReadModel();
  } catch {
    return undefined;
  }
}

async function loadOperationalEvidenceReadModelAsync() {
  try {
    return await loadBusinessOperationalEvidenceReadModelAsync();
  } catch {
    return undefined;
  }
}

async function loadCoreOperationsReadModelAsync() {
  try {
    return await loadBusinessCoreOperationsReadModelAsync();
  } catch {
    return undefined;
  }
}

function providerQueryValue(query: URLSearchParams) {
  return normalizeString(query.get('provider'));
}

function canAccessCustomerById(db: ServerDB, user: User, customerId: string) {
  const customer = db.customers.find((item) => item.id === customerId);
  return Boolean(customer && canAccessCustomer(user, customer));
}

function canAccessCustomerByIdFrom(customers: Customer[], user: User, customerId: string) {
  const customer = customers.find((item) => item.id === customerId);
  return Boolean(customer && canAccessCustomer(user, customer));
}

function scopedMemberships(db: ServerDB, user: User) {
  return db.memberships.filter((membership) => canAccessCustomerById(db, user, membership.customerId));
}

function scopedMembershipsFrom(memberships: Membership[], customers: Customer[], user: User) {
  return memberships.filter((membership) => canAccessCustomerByIdFrom(customers, user, membership.customerId));
}

function scopedPayments(db: ServerDB, user: User) {
  return db.paymentOrders.filter((order) => {
    if (user.role === 'finance') return true;
    return canAccessCustomerById(db, user, order.customerId);
  });
}

function scopedPaymentsFrom(paymentOrders: PaymentOrder[], customers: Customer[], user: User) {
  return paymentOrders.filter((order) => {
    if (user.role === 'finance') return true;
    return canAccessCustomerByIdFrom(customers, user, order.customerId);
  });
}

function scopedSmsRecords(db: ServerDB, user: User) {
  if (!canViewCommunicationEvidence(user, db)) return [];
  return db.smsSendRecords.filter((record) => canAccessCustomerById(db, user, record.customerId));
}

function scopedSmsRecordsFrom(records: SmsSendRecord[], customers: Customer[], user: User, db: ServerDB) {
  if (!canViewCommunicationEvidence(user, db)) return [];
  return records.filter((record) => canAccessCustomerByIdFrom(customers, user, record.customerId));
}

function maskPhone(phone?: string) {
  if (!phone) return '-';
  if (phone.length < 7) return phone;
  return `${phone.slice(0, 3)}****${phone.slice(-4)}`;
}

function sanitizeUserForApi(user: User): User {
  return sanitizeUser(user);
}

function sanitizeUserListForApi(users: User[]): User[] {
  return users.map((user) => sanitizeUserForApi(user));
}

function canBootstrapPassword(user: User, password?: string) {
  const bootstrapPassword = process.env.BOOTSTRAP_ADMIN_PASSWORD;
  return Boolean(
    bootstrapPassword &&
      password &&
      password === bootstrapPassword &&
      ['boss', 'admin', 'system_admin'].includes(user.role)
  );
}

function getFieldPolicy(db: ServerDB | undefined, user: User) {
  return db?.fieldPermissions.find((item) => item.role === user.role);
}

function customerPhoneAccessLevel(user: User, db?: ServerDB) {
  return getFieldPolicy(db, user)?.customerPhone || (['boss', 'admin', 'store_manager', 'sales', 'system_admin'].includes(user.role) ? '完整' : '脱敏');
}

function canViewFullCustomerContact(user: User, db?: ServerDB) {
  return customerPhoneAccessLevel(user, db) === '完整';
}

function formatPhoneForRole(user: User, phone?: string, db?: ServerDB) {
  const access = customerPhoneAccessLevel(user, db);
  if (access === '完整') return phone || '-';
  if (access === '不可见') return '按权限隐藏';
  return maskPhone(phone);
}

function canViewCustomerFinancials(user: User, db?: ServerDB) {
  const policy = getFieldPolicy(db, user);
  if (policy) return policy.consumptionAmount === '完整';
  return user.role !== 'frontdesk';
}

function canViewCustomerStoredValue(user: User, db?: ServerDB) {
  const policy = getFieldPolicy(db, user);
  if (policy) return policy.storedValueAndPoints === '完整';
  return user.role !== 'frontdesk';
}

function canViewPaymentUrl(user: User, db?: ServerDB) {
  const policy = getFieldPolicy(db, user);
  if (policy) return policy.paymentLink === '可查看复制';
  return user.role === 'sales';
}

function exportDataAccessLevel(user: User, db?: ServerDB) {
  const policy = getFieldPolicy(db, user);
  if (policy) return policy.exportData;
  if (['boss', 'admin', 'finance', 'system_admin'].includes(user.role)) return '可导出';
  if (user.role === 'store_manager') return '仅本店导出';
  return '不可导出';
}

function canViewCommunicationEvidence(user: User, db?: ServerDB) {
  const policy = getFieldPolicy(db, user);
  if (policy && policy.messageAction === '不可触达' && ['finance', 'frontdesk'].includes(user.role)) return false;
  return ['boss', 'admin', 'store_manager', 'sales', 'system_admin'].includes(user.role);
}

function canUseOperationAssets(user: User | null) {
  return requireRoles(user, ['boss', 'admin', 'store_manager', 'sales', 'system_admin']);
}

function canMaintainOperationAssets(user: User | null) {
  return requireRoles(user, ['boss', 'admin', 'store_manager', 'system_admin']);
}

function visibleScriptTemplatesFromCore(core: CoreOperationsReadModel, user: User) {
  return canMaintainOperationAssets(user) ? core.scriptTemplates : core.scriptTemplates.filter((item) => item.enabled);
}

function visibleSmsTemplatesFromCore(core: CoreOperationsReadModel, user: User) {
  return user.role === 'sales'
    ? core.smsTemplates.filter((item) => item.enabled && item.auditStatus === '审核通过')
    : core.smsTemplates;
}

function visibleKnowledgeItemsFromCore(core: CoreOperationsReadModel, user: User, query?: { category?: string; status?: string; keyword?: string }) {
  let list = core.knowledgeItems;
  if (query?.category) list = list.filter((item) => item.category === query.category);
  if (query?.status) list = list.filter((item) => item.status === query.status);
  if (query?.keyword) {
    const keyword = query.keyword.trim();
    list = list.filter((item) => item.title.includes(keyword) || item.content.includes(keyword) || item.tags.some((tag) => tag.includes(keyword)));
  }
  if (!canMaintainOperationAssets(user)) list = list.filter((item) => item.status === '已启用');
  return list;
}

function uniqueFields(fields: Array<string | undefined | false>) {
  return Array.from(new Set(fields.filter((field): field is string => Boolean(field))));
}

function visibleCustomerSensitiveFields(user: User, db: ServerDB) {
  return uniqueFields([
    canViewFullCustomerContact(user, db) && '手机号',
    canViewCustomerFinancials(user, db) && '消费金额',
    canViewCustomerStoredValue(user, db) && '储值/积分/券包',
    !['finance', 'frontdesk'].includes(user.role) && '生日/车牌/纪念日/家庭成员'
  ]);
}

function visiblePaymentSensitiveFields(user: User, db: ServerDB, orders: PaymentOrder[]) {
  return uniqueFields([
    canViewPaymentUrl(user, db) && orders.some((order) => order.paymentUrl || order.qrCodeUrl) && '支付链接/二维码',
    canViewCustomerFinancials(user, db) && orders.length > 0 && '支付金额'
  ]);
}

function visibleCommunicationSensitiveFields(user: User, db: ServerDB, options: { ticNote?: boolean; sms?: boolean; wecom?: boolean; timeline?: boolean }) {
  if (!canViewCommunicationEvidence(user, db)) return [];
  return uniqueFields([
    options.ticNote && 'TicNote转写/摘要/音频',
    options.sms && '短信内容/发送变量',
    options.wecom && '企微沟通内容',
    options.timeline && '客户互动时间线'
  ]);
}

function createGovernanceWatermark(user: User, action: string) {
  return `老友批萨VIP系统 / ${action} / ${user.name} / ${user.roleName} / ${dayjs().format('YYYY-MM-DD HH:mm:ss')}`;
}

function csvEscape(value: unknown) {
  return `"${String(value ?? '').replace(/"/g, '""')}"`;
}

function canExportRows(user: User, db: ServerDB, rows: Array<{ storeId: string }>) {
  const access = exportDataAccessLevel(user, db);
  if (access === '不可导出') return false;
  if (access === '可导出') return true;
  return Boolean(user.storeId) && rows.every((row) => row.storeId === user.storeId);
}

function formatMoneyForGovernedExport(user: User, db: ServerDB, value?: number) {
  return canViewCustomerFinancials(user, db) ? Number(value || 0).toLocaleString() : '按权限隐藏';
}

function buildVipCustomerExportCsv(db: ServerDB, user: User, rows: Customer[], watermark: string) {
  const header = ['客户', '手机号', 'VIP等级', '门店', '专属销售', '累计消费', '消费次数', '风险等级'];
  const body = rows.map((customer) => [
    customer.name,
    formatPhoneForRole(user, customer.phone, db),
    customer.vipLevel,
    db.stores.find((store) => store.id === customer.storeId)?.name || '',
    db.users.find((sales) => sales.id === customer.salesId)?.name || '待分配销售',
    formatMoneyForGovernedExport(user, db, customer.totalSpend),
    canViewCustomerFinancials(user, db) ? customer.consumeCount : '按权限隐藏',
    customer.riskLevel
  ]);
  return [`# ${watermark}`, header.map(csvEscape).join(','), ...body.map((row) => row.map(csvEscape).join(','))].join('\n');
}

function buildAuditExportCsv(rows: OperationAudit[], watermark: string) {
  const header = ['时间', '模块', '动作', '操作人', '角色', '对象类型', '对象ID', '对象名称', '结果', '请求IP', '说明'];
  const body = rows.map((audit) => [
    audit.createdAt,
    audit.module,
    audit.action,
    audit.operatorName,
    audit.operatorRoleName,
    audit.targetType,
    audit.targetId || '',
    audit.targetName || '',
    audit.result,
    audit.ip || '',
    audit.summary
  ]);
  return [`# ${watermark}`, header.map(csvEscape).join(','), ...body.map((row) => row.map(csvEscape).join(','))].join('\n');
}

function buildIntegrationLogExportCsv(rows: SyncLog[], watermark: string) {
  const header = ['接口', '开始时间', '结束时间', '状态', '成功数量', '失败数量', '错误日志'];
  const body = rows.map((log) => [
    log.provider,
    log.startedAt,
    log.finishedAt,
    log.status,
    log.successCount,
    log.failedCount,
    log.errorMessage || ''
  ]);
  return [`# ${watermark}`, header.map(csvEscape).join(','), ...body.map((row) => row.map(csvEscape).join(','))].join('\n');
}

function buildReportDrilldownExportCsv(drilldown: ReportDrilldownResult, watermark: string) {
  const chains = (drilldown.chains || []) as ReportResponsibilityChain[];
  const header = ['指标', '范围', '门店', '销售', '客户', '任务状态', '支付状态', '优先级', '问题', '下一步', '证据数量', '生成时间'];
  const body = chains.map((chain) => [
    drilldown.metricKey,
    drilldown.scope,
    chain.storeName || '',
    chain.salesName || '',
    chain.customerName || '',
    chain.taskStatus || '',
    chain.paymentStatus || '',
    chain.priority,
    chain.issue,
    chain.nextAction,
    chain.evidence.length + chain.audits.length,
    drilldown.generatedAt
  ]);
  return [`# ${watermark}`, header.map(csvEscape).join(','), ...body.map((row) => row.map(csvEscape).join(','))].join('\n');
}

function searchParamsFromRecord(record: Record<string, unknown>) {
  const params = new URLSearchParams();
  Object.entries(record).forEach(([key, value]) => {
    if (value !== undefined && value !== null && value !== '') params.set(key, String(value));
  });
  return params;
}

function createGovernedDataExportResult(options: {
  scope: GovernedDataExportResult['scope'];
  status: GovernedDataExportResult['status'];
  reason: string;
  watermark: string;
  rowCount: number;
  fields: string[];
  content?: string;
  fileName?: string;
}): GovernedDataExportResult {
  return {
    id: `export-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
    scope: options.scope,
    status: options.status,
    reason: options.reason,
    watermark: options.watermark,
    fileName: options.fileName,
    mimeType: options.content ? 'text/csv;charset=utf-8' : undefined,
    content: options.content,
    rowCount: options.rowCount,
    fields: options.fields,
    createdAt: dayjs().format('YYYY-MM-DD HH:mm:ss')
  };
}

function auditGovernedExport(db: ServerDB, user: User, result: GovernedDataExportResult) {
  const moduleByScope: Record<GovernedDataExportResult['scope'], OperationAudit['module']> = {
    vip_customers: '客户主档案',
    customers: '客户主档案',
    payments: '支付',
    audits: '系统配置',
    integration_logs: '数据集成',
    report_drilldown: '客户运营'
  };
  const targetNameByScope: Record<GovernedDataExportResult['scope'], string> = {
    vip_customers: 'VIP客户导出',
    customers: '客户导出',
    payments: '支付记录导出',
    audits: '审计记录导出',
    integration_logs: '接口同步日志导出',
    report_drilldown: '报表责任链导出'
  };
  createAudit(db, user, {
    module: moduleByScope[result.scope],
    action: result.status === 'approved' ? '导出敏感数据' : '导出敏感数据拦截',
    targetType: '系统',
    targetId: result.scope,
    targetName: targetNameByScope[result.scope],
    after: `${result.rowCount}条；字段：${result.fields.join('、')}`,
    summary: `${result.reason}；水印：${result.watermark}`,
    result: result.status === 'approved' ? '成功' : '拦截',
    storeId: user.storeId
  });
}

function createSensitiveCopyResult(options: {
  scope: SensitiveCopyResult['scope'];
  status: SensitiveCopyResult['status'];
  reason: string;
  watermark: string;
  value?: string;
  targetId?: string;
}): SensitiveCopyResult {
  return {
    id: `copy-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
    scope: options.scope,
    status: options.status,
    reason: options.reason,
    value: options.value,
    watermark: options.watermark,
    targetId: options.targetId,
    createdAt: dayjs().format('YYYY-MM-DD HH:mm:ss')
  };
}

function auditSensitiveCopy(db: ServerDB, user: User, result: SensitiveCopyResult, target: { type: OperationAudit['targetType']; id?: string; name?: string; storeId?: string }) {
  createAudit(db, user, {
    module: result.scope === 'payment_link' ? '支付' : '客户主档案',
    action: result.status === 'approved' ? '复制敏感字段' : '复制敏感字段拦截',
    targetType: target.type,
    targetId: target.id,
    targetName: target.name,
    after: result.scope === 'payment_link' ? '支付链接' : '客户手机号',
    summary: `${result.reason}；水印：${result.watermark}`,
    result: result.status === 'approved' ? '成功' : '拦截',
    storeId: target.storeId || user.storeId
  });
}

async function persistCoreBusinessBatch(batch: Parameters<typeof persistBusinessWriteBatch>[0]) {
  if (persistBusinessWriteBatch(batch)) return true;
  return persistBusinessWriteBatchAsync(batch);
}

async function persistIntegrationSyncSideEffects(db: ServerDB, providerValue: string) {
  const provider = decodeURIComponent(providerValue || '') as SyncProvider;
  if (provider === 'CRM') {
    return persistCoreBusinessBatch({ crmMembers: db.crmMembers, customers: db.customers });
  }
  if (provider === 'POS') {
    return persistCoreBusinessBatch({ posOrders: db.posOrders, customers: db.customers });
  }
  if (provider === '企业微信') {
    return persistCoreBusinessBatch({ wecomMessages: db.wecomMessages, interactions: db.interactions });
  }
  if (provider === 'TicNote') {
    return persistCoreBusinessBatch({ ticNoteRecords: db.ticNoteRecords });
  }
  if (provider === '短信') {
    return persistCoreBusinessBatch({ smsSendRecords: db.smsSendRecords, smsConsents: db.smsConsents });
  }
  if (provider === '支付') {
    return persistCoreBusinessBatch({
      paymentOrders: db.paymentOrders,
      memberships: db.memberships,
      interactions: db.interactions
    });
  }
  return true;
}

async function persistFollowNodeBusinessRecord(node: Parameters<typeof persistFollowNodeRecord>[0]) {
  if (persistFollowNodeRecord(node)) return true;
  return persistFollowNodeRecordAsync(node);
}

async function persistScriptTemplateBusinessRecord(template: Parameters<typeof persistScriptTemplateRecord>[0]) {
  if (persistScriptTemplateRecord(template)) return true;
  return persistScriptTemplateRecordAsync(template);
}

async function persistKnowledgeItemBusinessRecord(item: Parameters<typeof persistKnowledgeItemRecord>[0]) {
  if (persistKnowledgeItemRecord(item)) return true;
  return persistKnowledgeItemRecordAsync(item);
}

function auditSensitiveFieldAccess(
  db: ServerDB,
  user: User,
  options: {
    module: Parameters<typeof createAudit>[2]['module'];
    targetType: Parameters<typeof createAudit>[2]['targetType'];
    targetId?: string;
    targetName?: string;
    storeId?: string;
    fields: string[];
    recordCount?: number;
  }
) {
  if (!options.fields.length) return;
  const audit = createAudit(db, user, {
    module: options.module,
    action: '查看敏感字段',
    targetType: options.targetType,
    targetId: options.targetId,
    targetName: options.targetName,
    after: options.fields.join('、'),
    summary: `${options.targetName || options.targetId || options.targetType}返回敏感字段：${options.fields.join('、')}${options.recordCount === undefined ? '' : `；记录数${options.recordCount}`}`,
    storeId: options.storeId
  });
  try {
    if (appendOperationAuditRecord(audit)) return;
  } catch {
    // Fall back to the active repository persistence when SQLite append is unavailable.
  }
  void appendOperationAuditRecordAsync(audit)
    .then((handled) => {
      if (handled) return;
      return persistRepositoryAsync(db);
    })
    .catch(() => {
      persistRepository(db);
    });
}

function resolveRequestIp(req: IncomingMessage) {
  const forwardedFor = Array.isArray(req.headers['x-forwarded-for']) ? req.headers['x-forwarded-for'][0] : req.headers['x-forwarded-for'];
  const firstForwardedIp = forwardedFor?.split(',')[0]?.trim();
  return firstForwardedIp || req.socket.remoteAddress || undefined;
}

function resolveUserAgent(req: IncomingMessage) {
  const userAgent = req.headers['user-agent'];
  return Array.isArray(userAgent) ? userAgent[0] : userAgent;
}

const staticMimeTypes: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.ico': 'image/x-icon',
  '.woff': 'font/woff',
  '.woff2': 'font/woff2'
};

function sendFile(res: ServerResponse, filePath: string) {
  const extension = path.extname(filePath).toLowerCase();
  res.statusCode = 200;
  res.setHeader('content-type', staticMimeTypes[extension] || 'application/octet-stream');
  if (extension !== '.html') res.setHeader('cache-control', 'public, max-age=31536000, immutable');
  else res.setHeader('cache-control', 'no-store');
  return res.end(fs.readFileSync(filePath));
}

function resolveStaticFile(staticRoot: string, pathname: string) {
  const root = path.resolve(staticRoot);
  const decoded = decodeURIComponent(pathname.split('?')[0] || '/');
  const normalizedPath = decoded === '/' ? '/index.html' : decoded;
  const candidate = path.resolve(root, `.${normalizedPath}`);
  if (!candidate.startsWith(`${root}${path.sep}`) && candidate !== root) return undefined;
  if (fs.existsSync(candidate) && fs.statSync(candidate).isFile()) return candidate;
  const hasExtension = Boolean(path.extname(normalizedPath));
  const indexFile = path.join(root, 'index.html');
  if (!hasExtension && fs.existsSync(indexFile)) return indexFile;
  return undefined;
}

function tryServeStaticFrontend(req: IncomingMessage, res: ServerResponse, staticRoot: string) {
  const method = req.method || 'GET';
  if (!['GET', 'HEAD'].includes(method)) return false;
  const url = new URL(req.url || '/', 'http://localhost');
  if (url.pathname.startsWith('/api/')) return false;
  const filePath = resolveStaticFile(staticRoot, url.pathname);
  if (!filePath) return false;
  if (method === 'HEAD') {
    const extension = path.extname(filePath).toLowerCase();
    res.statusCode = 200;
    res.setHeader('content-type', staticMimeTypes[extension] || 'application/octet-stream');
    return res.end();
  }
  sendFile(res, filePath);
  return true;
}

function sanitizeCustomerForRole(user: User, customer: Customer, db?: ServerDB): Customer {
  const sanitized: Customer = {
    ...customer,
    phone: formatPhoneForRole(user, customer.phone, db),
    tags: [...customer.tags],
    preference: {
      ...customer.preference,
      taste: [...customer.preference.taste],
      allergies: [...customer.preference.allergies],
      avoidFood: [...customer.preference.avoidFood],
      favoriteDishes: [...customer.preference.favoriteDishes],
      companions: [...customer.preference.companions],
      serviceRequests: [...customer.preference.serviceRequests]
    },
    profile: {
      ...customer.profile,
      familyBirthdays: [...customer.profile.familyBirthdays],
      attachmentUrls: [...customer.profile.attachmentUrls]
    }
  };

  if (!canViewCustomerFinancials(user, db)) {
    sanitized.totalSpend = 0;
    sanitized.consumeCount = 0;
    sanitized.avgOrderAmount = 0;
  }

  if (!canViewCustomerStoredValue(user, db)) {
    sanitized.storedValueBalance = 0;
    sanitized.points = 0;
    sanitized.couponCount = 0;
  }

  if (['finance', 'frontdesk'].includes(user.role)) {
    sanitized.profile = {
      ...sanitized.profile,
      birthday: undefined,
      age: undefined,
      vehiclePlate: undefined,
      workUnit: undefined,
      spouseBirthday: undefined,
      familyBirthdays: [],
      weddingAnniversary: undefined,
      companyAnniversary: undefined,
      companyName: undefined,
      photoUrl: undefined,
      attachmentUrls: [],
      importantRemark: undefined
    };
  }

  return sanitized;
}

function sanitizeCrmMemberForRole(user: User, member: CrmMember, db?: ServerDB): CrmMember {
  return {
    ...member,
    phone: formatPhoneForRole(user, member.phone, db),
    birthday: ['finance', 'frontdesk'].includes(user.role) ? undefined : member.birthday,
    storedCardInfo: user.role === 'frontdesk' ? '按权限隐藏' : member.storedCardInfo,
    historyRemark: ['finance', 'frontdesk'].includes(user.role) ? '按权限隐藏' : member.historyRemark,
    tags: [...member.tags],
    benefits: [...member.benefits]
  };
}

function sanitizePosOrderForRole(user: User, order: PosOrder, db?: ServerDB): PosOrder {
  const canViewMoney = canViewCustomerFinancials(user, db);
  return {
    ...order,
    phone: formatPhoneForRole(user, order.phone, db),
    amount: canViewMoney ? order.amount : 0,
    paidAmount: canViewMoney ? order.paidAmount : 0,
    guestUnitPrice: canViewMoney ? order.guestUnitPrice : 0,
    paymentMethod: canViewMoney ? order.paymentMethod : '按权限隐藏',
    cashier: canViewMoney ? order.cashier : '按权限隐藏',
    dishes: order.dishes.map((dish) => ({
      ...dish,
      unitPrice: canViewMoney ? dish.unitPrice : 0,
      amount: canViewMoney ? dish.amount : 0
    }))
  };
}

function sanitizePaymentOrderForRole(user: User, order: PaymentOrder, db?: ServerDB): PaymentOrder {
  return {
    ...order,
    paymentUrl: canViewPaymentUrl(user, db) ? order.paymentUrl : undefined,
    qrCodeUrl: canViewPaymentUrl(user, db) ? order.qrCodeUrl : undefined
  };
}

function sanitizeTicNoteForRole(user: User, record: TicNoteRecord, db?: ServerDB): TicNoteRecord {
  if (canViewCommunicationEvidence(user, db)) return { ...record, keywords: [...record.keywords] };
  return {
    ...record,
    caller: '按权限隐藏',
    callee: '按权限隐藏',
    transcript: '按权限隐藏',
    summary: '按权限隐藏',
    keywords: [],
    nextAction: '按权限隐藏',
    audioUrl: undefined
  };
}

function sanitizeSmsRecordForRole(user: User, record: SmsSendRecord, db?: ServerDB): SmsSendRecord {
  if (canViewCommunicationEvidence(user, db)) return { ...record, variables: { ...record.variables } };
  return {
    ...record,
    content: '按权限隐藏',
    variables: {}
  };
}

function parsePageNumber(value: string | null, fallback: number) {
  const parsed = Number(value);
  return Number.isFinite(parsed) && parsed > 0 ? Math.floor(parsed) : fallback;
}

function shouldReturnPage(query: URLSearchParams) {
  return query.has('page') || query.has('pageSize');
}

function paginateList<T>(list: T[], query: URLSearchParams): PageResult<T> {
  const page = parsePageNumber(query.get('page'), 1);
  const pageSize = Math.min(parsePageNumber(query.get('pageSize'), 20), 200);
  const start = (page - 1) * pageSize;
  return {
    list: list.slice(start, start + pageSize),
    page,
    pageSize,
    total: list.length
  };
}

function listResponse<T>(list: T[], query: URLSearchParams) {
  return shouldReturnPage(query) ? paginateList(list, query) : list;
}

const closedTaskStatuses = ['已完成', '已取消'];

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

function buildTemplateContext(db: ServerDB, customerId: string, extra: TemplateContext = {}) {
  return buildCustomerTemplateContext(db, customerId, extra);
}

function buildTemplateContextFromCore(core: CoreOperationsReadModel, customerId: string, extra: TemplateContext = {}) {
  return buildCustomerTemplateContext(core, customerId, extra);
}

function getSalesWorkload(db: ServerDB, salesId: string) {
  const activeStatuses = ['待跟进', '已逾期', '需再跟进', '无回应', '等待客户回复', '等待店长处理'];
  const activeTasks = db.followTasks.filter((task) => task.assignedSalesId === salesId && activeStatuses.includes(task.status));
  const overdueTasks = activeTasks.filter((task) => task.status === '已逾期' || dayjs(task.dueAt).isBefore(dayjs()));
  const customerCount = db.customers.filter((customer) => customer.salesId === salesId).length;
  return {
    customerCount,
    activeTaskCount: activeTasks.length,
    overdueTaskCount: overdueTasks.length,
    workload: Math.round(customerCount + activeTasks.length * 0.6 + overdueTasks.length * 2)
  };
}

function isSalesAcceptanceTask(task: FollowTask, customer: Customer, salesId?: string) {
  return (
    task.customerId === customer.id &&
    task.source === '老板或店长指派' &&
    task.lastInteractionSummary?.includes('销售承接') &&
    (!salesId || task.assignedSalesId === salesId)
  );
}

function hasActiveSalesAcceptanceTask(db: ServerDB, customer: Customer, salesId?: string) {
  return db.followTasks.some((task) => isSalesAcceptanceTask(task, customer, salesId) && !['已完成', '已取消'].includes(task.status));
}

function hasCompletedSalesAcceptanceAfter(db: ServerDB, customer: Customer, since?: string, salesId?: string) {
  if (!since || !dayjs(since).isValid()) return false;
  return db.followTasks.some(
    (task) =>
      isSalesAcceptanceTask(task, customer, salesId) &&
      task.status === '已完成' &&
      Boolean(task.completedAt) &&
      dayjs(task.completedAt).isAfter(dayjs(since).subtract(1, 'minute'))
  );
}

function scopedSales(db: ServerDB, user: User) {
  return db.users
    .filter((item) => item.role === 'sales' && item.status === '在职')
    .filter((item) => user.role !== 'store_manager' || item.storeId === user.storeId);
}

function detectAssignmentQueue(db: ServerDB, customer: Customer): AssignmentQueueType | undefined {
  if (customer.vipLevel === '非VIP') return undefined;
  const currentSales = customer.salesId ? db.users.find((user) => user.id === customer.salesId) : undefined;
  const membership = db.memberships
    .filter((item) => item.customerId === customer.id)
    .sort((a, b) => dayjs(a.expireAt).valueOf() - dayjs(b.expireAt).valueOf())[0];
  const membershipDaysLeft = membership ? dayjs(membership.expireAt).diff(dayjs(), 'day') : undefined;
  const recentTransferRecord = db.customerTransfers
    .filter((item) => item.customerId === customer.id && dayjs(item.transferredAt).isAfter(dayjs().subtract(7, 'day')))
    .sort((a, b) => dayjs(b.transferredAt).valueOf() - dayjs(a.transferredAt).valueOf())[0];
  const currentProfile = currentSales ? db.salesCapabilityProfiles.find((item) => item.salesId === currentSales.id) : undefined;
  const workload = currentSales ? getSalesWorkload(db, currentSales.id) : undefined;
  const currentSalesNeedsSupport = Boolean(
    !currentProfile ||
      (currentProfile.totalScore || 0) < 74 ||
      (workload?.overdueTaskCount || 0) >= 5 ||
      (workload?.workload || 0) >= 28 ||
      currentProfile.weaknesses.some((item) => item.includes('续费') || item.includes('闭环') || item.includes('异议'))
  );

  if (!customer.salesId) return '待分配VIP';
  if (currentSales?.status === '停用') return '销售转交承接';
  if (hasActiveSalesAcceptanceTask(db, customer, customer.salesId)) return undefined;
  if (recentTransferRecord) {
    return hasCompletedSalesAcceptanceAfter(db, customer, recentTransferRecord.transferredAt, customer.salesId) ? undefined : '销售转交承接';
  }
  if (dayjs(customer.createdAt).isAfter(dayjs().subtract(7, 'day'))) {
    return hasCompletedSalesAcceptanceAfter(db, customer, customer.createdAt, customer.salesId) ? undefined : '新增VIP待承接';
  }
  if (customer.riskLevel === '高风险' && currentSalesNeedsSupport) return '高风险重新分配建议';
  if (membershipDaysLeft !== undefined && membershipDaysLeft <= 30 && currentSalesNeedsSupport) return '续费重新分配建议';
  return undefined;
}

function assignmentReason(db: ServerDB, customer: Customer, queueType: AssignmentQueueType) {
  const membership = db.memberships
    .filter((item) => item.customerId === customer.id)
    .sort((a, b) => dayjs(a.expireAt).valueOf() - dayjs(b.expireAt).valueOf())[0];
  const membershipDaysLeft = membership ? dayjs(membership.expireAt).diff(dayjs(), 'day') : undefined;
  const map: Record<AssignmentQueueType, string> = {
    待分配VIP: '客户已进入VIP运营池，但还没有专属销售。必须先分配销售，再进入后续服务节点。',
    新增VIP待承接: '客户近期进入VIP运营范围，需要销售在24小时内完成首次画像查看和服务承接。',
    高风险重新分配建议: '客户已有销售，但当前风险较高且原销售存在负荷或能力短板，建议店长评估是否换人接管。',
    续费重新分配建议:
      membershipDaysLeft !== undefined && membershipDaysLeft < 0
        ? `${membership?.membershipName || '会员权益'}已到期${Math.abs(membershipDaysLeft)}天，建议评估是否换人挽回。`
        : `${membership?.membershipName || '会员权益'}将在${membershipDaysLeft ?? '-'}天后到期，建议评估是否换人推进续费。`,
    销售转交承接: '客户发生销售变更或原销售状态异常，需要确认新销售承接并保留历史服务记录。'
  };
  return map[queueType];
}

function assignmentRiskFlags(db: ServerDB, customer: Customer) {
  const flags = new Set<string>();
  const membership = db.memberships
    .filter((item) => item.customerId === customer.id)
    .sort((a, b) => dayjs(a.expireAt).valueOf() - dayjs(b.expireAt).valueOf())[0];
  const payment = db.paymentOrders
    .filter((item) => item.customerId === customer.id)
    .sort((a, b) => dayjs(b.createdAt).valueOf() - dayjs(a.createdAt).valueOf())[0];
  const lastInteraction = db.interactions
    .filter((item) => item.customerId === customer.id)
    .sort((a, b) => dayjs(b.createdAt).valueOf() - dayjs(a.createdAt).valueOf())[0];
  const membershipDaysLeft = membership ? dayjs(membership.expireAt).diff(dayjs(), 'day') : undefined;
  const daysNoFollow = lastInteraction ? dayjs().diff(dayjs(lastInteraction.createdAt), 'day') : undefined;
  if (customer.riskLevel === '高风险') flags.add('高风险客户');
  if (customer.totalSpend >= 50000) flags.add('高价值客户');
  if (customer.isEnterprise) flags.add('企业客户');
  if (daysNoFollow === undefined || daysNoFollow > 30) flags.add('长期未跟进');
  if (membershipDaysLeft !== undefined && membershipDaysLeft <= 30) flags.add(membershipDaysLeft < 0 ? '会员已到期' : '会员即将到期');
  if (payment?.paymentStatus === 'failed') flags.add('支付失败待处理');
  if (payment?.paymentStatus === 'offline_pending_confirm') flags.add('线下支付待确认');
  return Array.from(flags).slice(0, 5);
}

function recommendSales(db: ServerDB, customer: Customer, salesList: User[]) {
  return salesList
    .map((sales) => {
      const profile = db.salesCapabilityProfiles.find((item) => item.salesId === sales.id);
      const workload = getSalesWorkload(db, sales.id);
      const sameStore = sales.storeId === customer.storeId;
      const capabilityScore = profile ? Math.round((profile.totalScore - 60) * 0.55) : 4;
      const workloadBonus = workload.workload <= 10 ? 12 : workload.workload <= 18 ? 5 : workload.workload <= 28 ? -4 : -12;
      const rawScore = 48 + (sameStore ? 24 : -8) + capabilityScore + workloadBonus - Math.min(18, workload.overdueTaskCount * 3);
      const matchScore = Math.max(35, Math.min(98, rawScore));
      return {
        salesId: sales.id,
        salesName: sales.name,
        storeId: sales.storeId,
        matchScore,
        workload: workload.workload,
        activeTaskCount: workload.activeTaskCount,
        overdueTaskCount: workload.overdueTaskCount,
        customerCount: workload.customerCount,
        strengths: profile?.strengths || ['客户沟通基础稳定'],
        weaknesses: profile?.weaknesses || ['暂无足够质检样本'],
        reasons: [
          sameStore ? '同门店销售，便于到店服务和店长监督' : '跨门店销售，需要店长确认是否适合承接',
          `当前维护${workload.customerCount}个客户，待处理${workload.activeTaskCount}个任务`,
          profile ? `AI质检均分${profile.totalScore}分` : '暂无完整质检画像，按基础负荷推荐'
        ],
        warnings: [
          ...(!sameStore ? ['非同门店销售，可能影响现场承接效率'] : []),
          ...(workload.overdueTaskCount >= 5 ? ['该销售逾期任务偏多，不建议继续加压'] : []),
          ...(workload.customerCount >= 12 ? ['该销售客户池较满，承接后需店长关注'] : [])
        ]
      };
    })
    .sort((a, b) => b.matchScore - a.matchScore)
    .slice(0, 3);
}

function buildAssignmentCandidate(db: ServerDB, customer: Customer, queueType: AssignmentQueueType, salesList: User[]): CustomerAssignmentCandidate {
  const currentSales = customer.salesId ? db.users.find((user) => user.id === customer.salesId) : undefined;
  const recommendations = recommendSales(db, customer, salesList);
  const best = recommendations[0];
  return {
    id: `candidate-${customer.id}`,
    customerId: customer.id,
    queueType,
    customerName: customer.name,
    storeId: customer.storeId,
    vipLevel: customer.vipLevel,
    riskLevel: customer.riskLevel,
    currentSalesId: currentSales?.id,
    currentSalesName: currentSales?.name,
    currentSalesStatus: currentSales?.status,
    customerValue: customer.totalSpend,
    assignmentReason: assignmentReason(db, customer, queueType),
    riskFlags: assignmentRiskFlags(db, customer),
    recommendedSalesId: best?.salesId,
    recommendations,
    aiSummary: best
      ? `建议分配/确认承接给${best.salesName}：匹配度${best.matchScore}分，${best.reasons.slice(0, 2).join('；')}。确认后系统会自动生成24小时承接任务。`
      : '当前没有可用销售，请先检查门店人员状态。'
  };
}

const kpiConfig: Record<SalesKpiMetricSnapshot['key'], { label: string; target: number; unit: SalesKpiMetricSnapshot['unit']; direction: SalesKpiMetricSnapshot['direction']; weight: number }> = {
  vipFollowCompletionRate: { label: 'VIP跟进完成率', target: 90, unit: '%', direction: 'higher_better', weight: 12 },
  overdueRate: { label: '逾期任务率', target: 8, unit: '%', direction: 'lower_better', weight: 10 },
  anniversaryCompletionRate: { label: '生日/纪念日完成率', target: 95, unit: '%', direction: 'higher_better', weight: 8 },
  renewAmount: { label: '会员续费金额', target: 30000, unit: '元', direction: 'higher_better', weight: 12 },
  renewConversionRate: { label: '续费转化率', target: 42, unit: '%', direction: 'higher_better', weight: 10 },
  paymentSuccessRate: { label: '支付成功率', target: 82, unit: '%', direction: 'higher_better', weight: 8 },
  wecomReplyRate: { label: '企微回复率', target: 55, unit: '%', direction: 'higher_better', weight: 8 },
  phoneFollowCount: { label: '电话跟进数', target: 16, unit: '次', direction: 'higher_better', weight: 6 },
  ticNoteValidCount: { label: 'TicNote有效记录', target: 10, unit: '次', direction: 'higher_better', weight: 6 },
  profileCompletenessRate: { label: '客户画像完善率', target: 85, unit: '%', direction: 'higher_better', weight: 6 },
  riskRecoveryRate: { label: '高风险客户挽回率', target: 60, unit: '%', direction: 'higher_better', weight: 6 },
  aiReviewAvgScore: { label: 'AI质检平均分', target: 82, unit: '分', direction: 'higher_better', weight: 8 },
  aiTrainingCompleted: { label: 'AI训练完成数', target: 4, unit: '次', direction: 'higher_better', weight: 6 }
};

function ratio(done: number, total: number, emptyValue = 0) {
  return total ? Math.round((done / total) * 100) : emptyValue;
}

function profileCompleteness(customer: Customer) {
  const checks = [
    customer.profile.gender,
    customer.profile.birthday,
    customer.profile.vehiclePlate,
    customer.profile.workUnit || customer.companyName,
    customer.profile.familyBirthdays.length > 0,
    customer.profile.weddingAnniversary || customer.profile.companyAnniversary,
    customer.profile.appearanceNote,
    customer.preference.taste.length > 0,
    customer.preference.favoriteDishes.length > 0,
    customer.preference.avoidFood.length > 0 || customer.preference.allergies.length > 0,
    customer.preference.seatPreference,
    customer.preference.parkingNeed
  ];
  return Math.round((checks.filter(Boolean).length / checks.length) * 100);
}

function kpiMetric(key: SalesKpiMetricSnapshot['key'], current: number): SalesKpiMetricSnapshot {
  const config = kpiConfig[key];
  const rawCompletion =
    config.direction === 'higher_better'
      ? config.target ? (current / config.target) * 100 : 100
      : current <= config.target
        ? 100
        : (config.target / Math.max(current, 1)) * 100;
  const completionRate = Math.max(0, Math.min(120, Math.round(rawCompletion)));
  const gap = config.direction === 'higher_better' ? Math.max(0, config.target - current) : Math.max(0, current - config.target);
  const status = completionRate >= 95 ? '达标' : completionRate >= 75 ? '预警' : '未达标';
  const aiDiagnosis =
    key === 'wecomReplyRate'
      ? '客户回复不足，建议训练低压开场和短信补充联系节奏。'
      : key === 'renewAmount' || key === 'renewConversionRate'
        ? '续费推进不足，建议训练权益价值表达和支付协助。'
        : key === 'aiReviewAvgScore'
          ? 'AI质检分偏低，建议复盘客户画像引用、异议处理和下一步闭环。'
          : '该指标未达目标，建议结合客户任务做定制训练。';
  return { key, ...config, current, gap, completionRate, status, aiDiagnosis };
}

function salesInScope(db: ServerDB, user: User) {
  const sales = db.users.filter((item) => item.role === 'sales');
  if (['boss', 'admin', 'system_admin'].includes(user.role)) return sales;
  if (user.role === 'store_manager' && user.storeId) return sales.filter((item) => item.storeId === user.storeId);
  if (user.role === 'sales') return sales.filter((item) => item.id === user.id);
  return [];
}

function buildSalesKpiSnapshot(db: ServerDB, sales: User): SalesKpiSnapshot {
  const month = dayjs().format('YYYY-MM');
  const store = db.stores.find((item) => item.id === sales.storeId);
  const customers = db.customers.filter((customer) => customer.salesId === sales.id);
  const customerIds = new Set(customers.map((customer) => customer.id));
  const vipCustomerIds = new Set(customers.filter((customer) => customer.vipLevel !== '非VIP').map((customer) => customer.id));
  const tasks = db.followTasks.filter((task) => task.assignedSalesId === sales.id && customerIds.has(task.customerId));
  const dueTasks = tasks.filter((task) => task.status !== '已取消' && dayjs(task.dueAt).format('YYYY-MM') === month);
  const vipTasks = dueTasks.filter((task) => vipCustomerIds.has(task.customerId));
  const anniversaryTasks = dueTasks.filter((task) => ['node-birthday', 'node-family-birthday', 'node-wedding', 'node-company'].includes(task.nodeId));
  const payments = db.paymentOrders.filter((order) => customerIds.has(order.customerId));
  const monthPayments = payments.filter((order) => dayjs(order.createdAt).format('YYYY-MM') === month || dayjs(order.paidAt || '').format('YYYY-MM') === month);
  const monthSuccessPayments = payments.filter((order) => order.paymentStatus === 'success' && dayjs(order.paidAt || order.createdAt).format('YYYY-MM') === month);
  const wecomMessages = db.wecomMessages.filter((message) => message.salesId === sales.id && customerIds.has(message.customerId) && dayjs(message.sentAt).format('YYYY-MM') === month);
  const phoneInteractions = db.interactions.filter((item) => item.salesId === sales.id && item.channel === '电话' && dayjs(item.createdAt).format('YYYY-MM') === month);
  const ticNotes = db.ticNoteRecords.filter((item) => item.customerId && customerIds.has(item.customerId) && item.syncStatus === '已同步' && dayjs(item.callTime).format('YYYY-MM') === month);
  const highRiskCustomers = customers.filter((customer) => customer.riskLevel === '高风险');
  const recoveredHighRisk = highRiskCustomers.filter((customer) => db.interactions.some((item) => item.customerId === customer.id && item.result === '成功跟进' && dayjs(item.createdAt).isAfter(dayjs().subtract(30, 'day'))));
  const reviews = db.salesActionReviews.filter((review) => review.salesId === sales.id && dayjs(review.createdAt).format('YYYY-MM') === month);
  const reviewAvg = reviews.length ? Math.round(reviews.reduce((sum, review) => sum + review.score, 0) / reviews.length) : 0;
  const profileAvg = customers.length ? Math.round(customers.reduce((sum, customer) => sum + profileCompleteness(customer), 0) / customers.length) : 100;
  const metrics = [
    kpiMetric('vipFollowCompletionRate', ratio(vipTasks.filter((task) => task.status === '已完成').length, vipTasks.length, 100)),
    kpiMetric('overdueRate', ratio(dueTasks.filter((task) => task.status === '已逾期').length, dueTasks.length, 0)),
    kpiMetric('anniversaryCompletionRate', ratio(anniversaryTasks.filter((task) => task.status === '已完成').length, anniversaryTasks.length, 100)),
    kpiMetric('renewAmount', monthSuccessPayments.reduce((sum, order) => sum + order.actualAmount, 0)),
    kpiMetric('renewConversionRate', ratio(monthPayments.filter((order) => order.paymentStatus === 'success').length, monthPayments.length)),
    kpiMetric('paymentSuccessRate', ratio(monthPayments.filter((order) => order.paymentStatus === 'success').length, monthPayments.length)),
    kpiMetric('wecomReplyRate', ratio(wecomMessages.filter((message) => message.status === '已回复').length, wecomMessages.length)),
    kpiMetric('phoneFollowCount', phoneInteractions.length),
    kpiMetric('ticNoteValidCount', ticNotes.length),
    kpiMetric('profileCompletenessRate', profileAvg),
    kpiMetric('riskRecoveryRate', ratio(recoveredHighRisk.length, highRiskCustomers.length, 100)),
    kpiMetric('aiReviewAvgScore', reviewAvg),
    kpiMetric('aiTrainingCompleted', Math.max(0, Math.min(6, reviews.filter((review) => review.score >= 80).length % 7)))
  ];
  const totalWeight = metrics.reduce((sum, metric) => sum + metric.weight, 0);
  const totalScore = Math.round(metrics.reduce((sum, metric) => sum + Math.min(metric.completionRate, 100) * metric.weight, 0) / totalWeight);
  const topGaps = metrics.filter((metric) => metric.status !== '达标').sort((a, b) => b.gap * b.weight - a.gap * a.weight).slice(0, 4);
  const riskLevel = totalScore >= 90 ? '达标' : totalScore >= 75 ? '预警' : '危险';
  const focusCustomerIds = [...customers]
    .sort((a, b) => {
      const risk = (b.riskLevel === '高风险' ? 2 : b.riskLevel === '中风险' ? 1 : 0) - (a.riskLevel === '高风险' ? 2 : a.riskLevel === '中风险' ? 1 : 0);
      return risk || b.totalSpend - a.totalSpend;
    })
    .slice(0, 5)
    .map((customer) => customer.id);
  const suggestedTrainingScenarioIds = [...new Set(topGaps.map((gap) => {
    if (['renewAmount', 'renewConversionRate', 'paymentSuccessRate'].includes(gap.key)) return 'train-renewal-7';
    if (gap.key === 'wecomReplyRate') return 'train-wecom-no-reply';
    if (gap.key === 'anniversaryCompletionRate') return 'train-birthday';
    if (gap.key === 'riskRecoveryRate' || gap.key === 'aiReviewAvgScore') return 'train-complaint';
    return 'train-balance-wakeup';
  }))].slice(0, 3);
  return {
    salesId: sales.id,
    salesName: sales.name,
    storeId: sales.storeId,
    storeName: store?.name,
    period: month,
    totalScore,
    riskLevel,
    projectedCompletionRate: Math.min(100, Math.max(0, totalScore + (dueTasks.filter((task) => task.status === '已完成').length > dueTasks.filter((task) => task.status === '已逾期').length ? 4 : -6))),
    metrics,
    topGaps,
    aiDiagnosis: topGaps.length ? `主要短板：${topGaps.map((item) => item.label).join('、')}。${topGaps[0].aiDiagnosis}` : '本月执行稳定，建议沉淀高回复话术并复制到团队。',
    managerAction: riskLevel === '危险' ? '店长今天需要介入排程，并安排一次定制训练。' : riskLevel === '预警' ? '店长本周跟进一次短板指标和重点客户。' : '保持当前节奏，挑选优秀跟进记录沉淀话术。',
    suggestedTrainingScenarioIds,
    focusCustomerIds
  };
}

function buildTrainingTasks(db: ServerDB, snapshots: SalesKpiSnapshot[]): CustomizedTrainingTask[] {
  return snapshots.flatMap((snapshot) => {
    const scenario = db.trainingScenarios.find((item) => item.id === (snapshot.suggestedTrainingScenarioIds[0] || 'train-renewal-7')) || db.trainingScenarios[0];
    return snapshot.focusCustomerIds.slice(0, 2).map((customerId, index) => {
      const customer = db.customers.find((item) => item.id === customerId);
      const task = db.followTasks.find((item) => item.customerId === customerId && item.assignedSalesId === snapshot.salesId && !['已完成', '已取消'].includes(item.status));
      const favorite = customer?.preference.favoriteDishes.slice(0, 2).join('、') || '常点菜品';
      return {
        id: `custom-train-srv-${snapshot.salesId}-${customerId}-${index}`,
        salesId: snapshot.salesId,
        salesName: snapshot.salesName,
        customerId,
        customerName: customer?.name || customerId,
        taskId: task?.id,
        nodeName: scenario?.name || 'AI定制训练',
        scenarioId: scenario?.id || 'train-renewal-7',
        title: `${snapshot.salesName} × ${customer?.name || customerId} · ${snapshot.topGaps[0]?.label || '服务闭环训练'}`,
        customerContext: `${customer?.vipLevel || '-'}，累计消费${customer?.totalSpend.toLocaleString() || '-'}元，常点${favorite}，风险：${customer?.riskLevel || '-'}`,
        salesWeakness: snapshot.topGaps[0] ? `${snapshot.topGaps[0].label}距离目标还差${snapshot.topGaps[0].gap}${snapshot.topGaps[0].unit}` : '需要保持稳定执行并复制优秀话术',
        trainingGoal: scenario?.target || '提升销售服务闭环',
        recommendedOpening: `${customer?.name || '客户'}您好，我是专属销售。想先确认一下您最近一次在老友批萨的用餐体验。`,
        recommendedScript: scenario?.recommendedScript || `${customer?.name || '客户'}您好，我想根据您的会员权益和用餐偏好，帮您安排下一次服务。`,
        scoreDimensions: scenario?.scoreDimensions || ['画像引用', '节点动作', '下一步闭环'],
        priority: snapshot.riskLevel === '危险' || customer?.riskLevel === '高风险' ? '高' : snapshot.riskLevel === '预警' ? '中' : '低',
        createdAt: dayjs().format('YYYY-MM-DD HH:mm:ss')
      };
    });
  });
}

export function createServerApp(options: CreateAppOptions = {}) {
  const db = options.db || createRepository();
  const routes: Route[] = [];
  const staticRoot = options.staticRoot || process.env.STATIC_FRONTEND_DIR || path.resolve(process.cwd(), 'dist');
  const serveStaticFrontend = options.serveStaticFrontend ?? process.env.SERVE_STATIC_FRONTEND !== 'false';

  const addRoute = (method: string, path: string, handler: Handler, auth = true) => {
    const compiled = compilePath(path);
    routes.push({ method, auth, handler, ...compiled });
  };

  addRoute('GET', '/api/health', (ctx) => {
    sendJson(ctx.res, 200, success({ status: 'ok', service: 'laoyou-vip-api' }));
  }, false);

  addRoute('POST', '/api/auth/login', (ctx) => {
    const body = (ctx.body || {}) as { role?: Role; userId?: string; password?: string };
    const role = body.role ? parseRole(body.role) : undefined;
    const productionLogin = isProductionServerMode();
    if (productionLogin && (!body.userId || !body.password)) {
      return sendJson(ctx.res, 422, failure('VALIDATION_ERROR', '生产模式必须使用员工账号和密码登录', null));
    }
    const user =
      (body.userId ? db.users.find((item) => item.id === body.userId && item.status === '在职') : undefined) ||
      (!productionLogin && role ? db.users.find((item) => item.role === role && item.status === '在职') : undefined);
    if (!user) return sendJson(ctx.res, 404, failure('NOT_FOUND', '用户不存在或已停用', null));
    if (productionLogin) {
      if (isUserLoginLocked(user)) {
        createAudit(db, user, {
          module: '系统配置',
          action: '登录被锁定拦截',
          targetType: '系统',
          targetId: user.id,
          targetName: user.name,
          after: user.lockedUntil,
          summary: `${user.name}账号已锁定至${user.lockedUntil}`,
          result: '拦截',
          storeId: user.storeId
        });
        return sendJson(ctx.res, 423, failure('ACCOUNT_LOCKED', `账号已锁定至${user.lockedUntil}，请联系系统管理员或稍后再试`, null));
      }
      const currentHash = getUserPasswordHash(user);
      if (!currentHash) {
        if (!canBootstrapPassword(user, body.password)) {
          const failed = recordFailedLogin(user);
          createAudit(db, user, {
            module: '系统配置',
            action: failed.locked ? '登录失败并锁定账号' : '登录失败',
            targetType: '系统',
            targetId: user.id,
            targetName: user.name,
            after: `失败次数${failed.failedLoginCount}${failed.lockedUntil ? ` / 锁定至${failed.lockedUntil}` : ''}`,
            summary: '账号未初始化密码，且未通过首次初始化密码校验',
            result: '失败',
            storeId: user.storeId
          });
          return sendJson(ctx.res, 409, failure('VALIDATION_ERROR', '当前账号未初始化密码，请由系统管理员初始化后再登录', null));
        }
        setUserPassword(user, body.password!, { mustChangePassword: false });
      } else if (!verifyPassword(body.password || '', currentHash)) {
        const failed = recordFailedLogin(user);
        createAudit(db, user, {
          module: '系统配置',
          action: failed.locked ? '登录失败并锁定账号' : '登录失败',
          targetType: '系统',
          targetId: user.id,
          targetName: user.name,
          after: `失败次数${failed.failedLoginCount}${failed.lockedUntil ? ` / 锁定至${failed.lockedUntil}` : ''}`,
          summary: `${user.name}生产登录密码校验失败`,
          result: '失败',
          storeId: user.storeId
        });
        return sendJson(ctx.res, 401, failure('UNAUTHORIZED', '账号或密码错误', null));
      }
    }
    if (productionLogin) recordSuccessfulLogin(user);
    createAudit(db, user, {
      module: '系统配置',
      action: '用户登录',
      targetType: '系统',
      targetId: user.id,
      targetName: user.name,
      summary: `${user.name}登录系统`,
      result: '成功',
      storeId: user.storeId
    });
    return sendJson(ctx.res, 200, success({ token: createSessionToken(user), user: sanitizeUserForApi(user) }));
  }, false);

  addRoute('POST', '/api/auth/change-password', (ctx) => {
    if (!ctx.user) return sendJson(ctx.res, 401, failure('UNAUTHORIZED', '未登录', null));
    const body = (ctx.body || {}) as { currentPassword?: string; newPassword?: string };
    const policy = validatePasswordPolicy(body.newPassword || '');
    if (!policy.ok) return sendJson(ctx.res, 422, failure('VALIDATION_ERROR', policy.reason, null));
    const currentHash = getUserPasswordHash(ctx.user);
    if (isProductionServerMode() && currentHash && !verifyPassword(body.currentPassword || '', currentHash)) {
      recordFailedLogin(ctx.user);
      createAudit(db, ctx.user, {
        module: '系统配置',
        action: '修改密码失败',
        targetType: '系统',
        targetId: ctx.user.id,
        targetName: ctx.user.name,
        summary: '当前密码校验失败',
        result: '失败',
        storeId: ctx.user.storeId
      });
      return sendJson(ctx.res, 401, failure('UNAUTHORIZED', '当前密码不正确', null));
    }
    setUserPassword(ctx.user, body.newPassword!, { mustChangePassword: false });
    createAudit(db, ctx.user, {
      module: '系统配置',
      action: '修改本人密码',
      targetType: '系统',
      targetId: ctx.user.id,
      targetName: ctx.user.name,
      summary: `${ctx.user.name}已修改本人登录密码`,
      storeId: ctx.user.storeId
    });
    return sendJson(ctx.res, 200, success(sanitizeUserForApi(ctx.user)));
  });

  addRoute('GET', '/api/auth/login-options', (ctx) => {
    const role = parseRole(normalizeString(ctx.query.get('role')));
    let list = db.users.filter((user) => user.status === '在职');
    if (role) list = list.filter((user) => user.role === role);
    return sendJson(ctx.res, 200, success(list.map((user) => ({ ...sanitizeUserForApi(user), phone: maskPhone(user.phone) }))));
  }, false);

  addRoute('GET', '/api/auth/me', (ctx) => {
    if (!ctx.user) return sendJson(ctx.res, 401, failure('UNAUTHORIZED', '未登录', null));
    return sendJson(ctx.res, 200, success(sanitizeUserForApi(ctx.user)));
  });

  addRoute('GET', '/api/system/status', (ctx) => {
    if (!ctx.user) return sendJson(ctx.res, 401, failure('UNAUTHORIZED', '未登录', null));
    const result = getSystemStatusWorkflow(db, ctx.user);
    if (!result.ok) return sendJson(ctx.res, result.httpStatus, failure(result.errorCode, result.message, null));
    return sendJson(ctx.res, 200, success(result.data));
  });

  addRoute('GET', '/api/system/field-permissions', (ctx) => {
    if (!ctx.user) return sendJson(ctx.res, 401, failure('UNAUTHORIZED', '未登录', []));
    const result = getFieldPermissionsWorkflow(db, ctx.user);
    if (!result.ok) return sendJson(ctx.res, result.httpStatus, failure(result.errorCode, result.message, []));
    return sendJson(ctx.res, 200, success(result.data));
  });

  addRoute('PATCH', '/api/system/field-permissions/:role', (ctx) => {
    if (!ctx.user) return sendJson(ctx.res, 401, failure('UNAUTHORIZED', '未登录', null));
    const result = updateFieldPermissionWorkflow(db, ctx.user, ctx.params.role, (ctx.body || {}) as Record<string, unknown>);
    if (!result.ok) return sendJson(ctx.res, result.httpStatus, failure(result.errorCode, result.message, null));
    return sendJson(ctx.res, 200, success(result.data));
  });

  addRoute('GET', '/api/system/permission-policies', (ctx) => {
    if (!ctx.user) return sendJson(ctx.res, 401, failure('UNAUTHORIZED', '未登录', []));
    const result = getPermissionPoliciesWorkflow(db, ctx.user);
    if (!result.ok) return sendJson(ctx.res, result.httpStatus, failure(result.errorCode, result.message, []));
    return sendJson(ctx.res, 200, success(result.data));
  });

  addRoute('PATCH', '/api/system/permission-policies/:role', (ctx) => {
    if (!ctx.user) return sendJson(ctx.res, 401, failure('UNAUTHORIZED', '未登录', null));
    const result = updatePermissionPolicyWorkflow(db, ctx.user, ctx.params.role, (ctx.body || {}) as Record<string, unknown>);
    if (!result.ok) return sendJson(ctx.res, result.httpStatus, failure(result.errorCode, result.message, null));
    return sendJson(ctx.res, 200, success(result.data));
  });

  addRoute('GET', '/api/stores', (ctx) => {
    if (!ctx.user) return sendJson(ctx.res, 401, failure('UNAUTHORIZED', '未登录', []));
    const result = getStoresWorkflow(db, ctx.user);
    if (!result.ok) return sendJson(ctx.res, result.httpStatus, failure(result.errorCode, result.message, []));
    return sendJson(ctx.res, 200, success(listResponse(result.data, ctx.query)));
  });

  addRoute('PATCH', '/api/stores/:id', (ctx) => {
    if (!ctx.user) return sendJson(ctx.res, 401, failure('UNAUTHORIZED', '未登录', null));
    const result = updateStoreWorkflow(db, ctx.user, ctx.params.id, (ctx.body || {}) as Record<string, unknown>);
    if (!result.ok) return sendJson(ctx.res, result.httpStatus, failure(result.errorCode, result.message, null));
    return sendJson(ctx.res, 200, success(result.data));
  });

  addRoute('GET', '/api/users', (ctx) => {
    if (!ctx.user) return sendJson(ctx.res, 401, failure('UNAUTHORIZED', '未登录', []));
    const result = getUsersWorkflow(db, ctx.user, ctx.query);
    if (!result.ok) return sendJson(ctx.res, result.httpStatus, failure(result.errorCode, result.message, []));
    return sendJson(ctx.res, 200, success(listResponse(sanitizeUserListForApi(result.data), ctx.query)));
  });

  addRoute('PATCH', '/api/users/:id', (ctx) => {
    if (!ctx.user) return sendJson(ctx.res, 401, failure('UNAUTHORIZED', '未登录', null));
    const result = updateUserWorkflow(db, ctx.user, ctx.params.id, (ctx.body || {}) as Record<string, unknown>);
    if (!result.ok) return sendJson(ctx.res, result.httpStatus, failure(result.errorCode, result.message, null));
    return sendJson(ctx.res, 200, success(sanitizeUserForApi(result.data)));
  });

  addRoute('POST', '/api/users/:id/reset-password', (ctx) => {
    if (!ctx.user) return sendJson(ctx.res, 401, failure('UNAUTHORIZED', '未登录', null));
    const result = resetUserPasswordWorkflow(db, ctx.user, ctx.params.id, (ctx.body || {}) as Record<string, unknown>);
    if (!result.ok) return sendJson(ctx.res, result.httpStatus, failure(result.errorCode, result.message, null));
    return sendJson(ctx.res, 200, success(sanitizeUserForApi(result.data)));
  });

  addRoute('GET', '/api/customers', async (ctx) => {
    if (!ctx.user) return sendJson(ctx.res, 401, failure('UNAUTHORIZED', '未登录', []));
    const coreModel = await loadCoreOperationsReadModelAsync();
    const useCoreModel = Boolean(coreModel?.customers.length);
    let rows: Customer[];
    if (useCoreModel) {
      rows = scopedCustomersFrom(coreModel!.customers, ctx.user);
      const keyword = normalizeString(ctx.query.get('keyword'));
      const storeId = normalizeString(ctx.query.get('storeId'));
      const salesId = normalizeString(ctx.query.get('salesId'));
      const vipLevel = normalizeString(ctx.query.get('vipLevel'));
      const riskLevel = normalizeString(ctx.query.get('riskLevel'));
      if (keyword) rows = rows.filter((item) => item.name.includes(keyword) || item.phone.includes(keyword) || item.memberId?.includes(keyword) || item.companyName?.includes(keyword));
      if (storeId) rows = rows.filter((item) => item.storeId === storeId);
      if (salesId) rows = rows.filter((item) => item.salesId === salesId);
      if (vipLevel) rows = rows.filter((item) => item.vipLevel === vipLevel);
      if (riskLevel) rows = rows.filter((item) => item.riskLevel === riskLevel);
    } else {
      const result = getCustomersWorkflow(db, ctx.user, ctx.query);
      if (!result.ok) return sendJson(ctx.res, result.httpStatus, failure(result.errorCode, result.message, []));
      rows = result.data;
    }
    auditSensitiveFieldAccess(db, ctx.user, {
      module: '客户主档案',
      targetType: '系统',
      targetId: 'GET /api/customers',
      targetName: '客户列表',
      fields: rows.length ? visibleCustomerSensitiveFields(ctx.user, db) : [],
      recordCount: rows.length
    });
	    rows = [...rows].sort((a, b) => b.totalSpend - a.totalSpend || dayjs(b.recentConsumeAt || b.createdAt).valueOf() - dayjs(a.recentConsumeAt || a.createdAt).valueOf());
	    return sendJson(ctx.res, 200, success(listResponse(rows.map((customer) => sanitizeCustomerForRole(ctx.user!, customer, db)), ctx.query)));
  });

  addRoute('POST', '/api/exports/vip-customers', (ctx) => {
    if (!ctx.user) return sendJson(ctx.res, 401, failure('UNAUTHORIZED', '未登录', null));
    const result = getVipCustomersWorkflow(db, ctx.user);
    if (!result.ok) return sendJson(ctx.res, result.httpStatus, failure(result.errorCode, result.message, null));
    const body = (ctx.body || {}) as {
      keyword?: string;
      storeId?: string;
      salesId?: string;
      vipLevel?: VipLevel;
      riskLevel?: string;
    };
    const keyword = normalizeString(body.keyword);
    const storeId = normalizeString(body.storeId);
    const salesId = normalizeString(body.salesId);
    const vipLevel = parseVipLevel(normalizeString(body.vipLevel || ''));
    const riskLevel = normalizeString(body.riskLevel);
    let rows = result.data;
    if (keyword) {
      rows = rows.filter((customer) =>
        [customer.name, customer.phone, customer.memberId, customer.companyName].some((value) => String(value || '').includes(keyword))
      );
    }
    if (storeId) rows = rows.filter((customer) => customer.storeId === storeId);
    if (salesId) rows = rows.filter((customer) => customer.salesId === salesId);
    if (vipLevel) rows = rows.filter((customer) => customer.vipLevel === vipLevel);
    if (riskLevel) rows = rows.filter((customer) => customer.riskLevel === riskLevel);
    rows = rows.sort((a, b) => b.totalSpend - a.totalSpend);

    const fields = ['客户', '手机号', 'VIP等级', '门店', '专属销售', '累计消费', '消费次数', '风险等级'];
    const watermark = createGovernanceWatermark(ctx.user, 'VIP客户导出');
    if (!canExportRows(ctx.user, db, rows)) {
      const denied = createGovernedDataExportResult({
        scope: 'vip_customers',
        status: 'rejected',
        reason: `${ctx.user.roleName}无权按当前范围导出VIP客户`,
        watermark,
        rowCount: 0,
        fields
      });
      auditGovernedExport(db, ctx.user, denied);
      return sendJson(ctx.res, 403, failure('FORBIDDEN', '当前角色无权导出VIP客户', denied));
    }

    const approved = createGovernedDataExportResult({
      scope: 'vip_customers',
      status: 'approved',
      reason: 'VIP客户导出已通过字段权限和数据范围校验',
      watermark,
      rowCount: rows.length,
      fields,
      fileName: `vip-customers-${dayjs().format('YYYYMMDD-HHmmss')}.csv`,
      content: buildVipCustomerExportCsv(db, ctx.user, rows, watermark)
    });
    auditGovernedExport(db, ctx.user, approved);
    return sendJson(ctx.res, 200, success(approved));
  });

  addRoute('POST', '/api/exports/audits', (ctx) => {
    if (!ctx.user) return sendJson(ctx.res, 401, failure('UNAUTHORIZED', '未登录', null));
    const body = (ctx.body || {}) as Record<string, unknown>;
    const params = searchParamsFromRecord(body);
    const rows = filterAudits(db, ctx.user, params);
    const fields = ['时间', '模块', '动作', '操作人', '角色', '对象', '结果', '请求IP', '说明'];
    const watermark = createGovernanceWatermark(ctx.user, '审计记录导出');
    const canExport = exportDataAccessLevel(ctx.user, db) !== '不可导出' && requireRoles(ctx.user, ['boss', 'admin', 'store_manager', 'system_admin']);
    if (!canExport) {
      const denied = createGovernedDataExportResult({
        scope: 'audits',
        status: 'rejected',
        reason: `${ctx.user.roleName}无权导出审计记录`,
        watermark,
        rowCount: 0,
        fields
      });
      auditGovernedExport(db, ctx.user, denied);
      return sendJson(ctx.res, 403, failure('FORBIDDEN', '当前角色无权导出审计记录', denied));
    }
    const approved = createGovernedDataExportResult({
      scope: 'audits',
      status: 'approved',
      reason: '审计记录导出已通过角色权限和数据范围校验',
      watermark,
      rowCount: rows.length,
      fields,
      fileName: `audit-records-${dayjs().format('YYYYMMDD-HHmmss')}.csv`,
      content: buildAuditExportCsv(rows, watermark)
    });
    auditGovernedExport(db, ctx.user, approved);
    return sendJson(ctx.res, 200, success(approved));
  });

  addRoute('POST', '/api/exports/integration-logs', (ctx) => {
    if (!ctx.user) return sendJson(ctx.res, 401, failure('UNAUTHORIZED', '未登录', null));
    const body = (ctx.body || {}) as { provider?: string };
    const result = getIntegrationLogsWorkflow(db, ctx.user, normalizeString(body.provider));
    const fields = ['接口', '开始时间', '结束时间', '状态', '成功数量', '失败数量', '错误日志'];
    const watermark = createGovernanceWatermark(ctx.user, '接口同步日志导出');
    const canExport = exportDataAccessLevel(ctx.user, db) !== '不可导出' && requireRoles(ctx.user, ['boss', 'admin', 'finance', 'system_admin']);
    if (!result.ok || !canExport) {
      const denied = createGovernedDataExportResult({
        scope: 'integration_logs',
        status: 'rejected',
        reason: result.ok ? `${ctx.user.roleName}无权导出接口同步日志` : result.message,
        watermark,
        rowCount: 0,
        fields
      });
      auditGovernedExport(db, ctx.user, denied);
      return sendJson(ctx.res, result.ok ? 403 : result.httpStatus, failure(result.ok ? 'FORBIDDEN' : result.errorCode, denied.reason, denied));
    }
    const rows = result.data.sort((a, b) => dayjs(b.startedAt).valueOf() - dayjs(a.startedAt).valueOf());
    const approved = createGovernedDataExportResult({
      scope: 'integration_logs',
      status: 'approved',
      reason: '接口同步日志导出已通过角色权限校验',
      watermark,
      rowCount: rows.length,
      fields,
      fileName: `integration-logs-${dayjs().format('YYYYMMDD-HHmmss')}.csv`,
      content: buildIntegrationLogExportCsv(rows, watermark)
    });
    auditGovernedExport(db, ctx.user, approved);
    return sendJson(ctx.res, 200, success(approved));
  });

  addRoute('POST', '/api/exports/report-drilldown', (ctx) => {
    if (!ctx.user) return sendJson(ctx.res, 401, failure('UNAUTHORIZED', '未登录', null));
    const body = (ctx.body || {}) as Partial<DrilldownQuery>;
    const query: DrilldownQuery = {
      metricKey: normalizeString(body.metricKey),
      scope: normalizeString(body.scope) as DrilldownQuery['scope'],
      storeId: normalizeString(body.storeId) || undefined,
      salesId: normalizeString(body.salesId) || undefined,
      customerId: normalizeString(body.customerId) || undefined,
      from: normalizeString(body.from) || undefined,
      to: normalizeString(body.to) || undefined
    };
    const result = getReportDrilldownWorkflow(db, ctx.user, query);
    const fields = ['指标', '范围', '门店', '销售', '客户', '任务状态', '支付状态', '优先级', '问题', '下一步', '证据数量', '生成时间'];
    const watermark = createGovernanceWatermark(ctx.user, '报表责任链导出');
    const chains = result.ok ? result.data.chains || [] : [];
    const access = exportDataAccessLevel(ctx.user, db);
    const canExport =
      result.ok &&
      access !== '不可导出' &&
      (access === '可导出' || (ctx.user.storeId ? chains.every((chain) => !chain.storeId || chain.storeId === ctx.user?.storeId) : false));
    if (!result.ok || !canExport) {
      const denied = createGovernedDataExportResult({
        scope: 'report_drilldown',
        status: 'rejected',
        reason: result.ok ? `${ctx.user.roleName}无权按当前范围导出报表责任链` : result.message,
        watermark,
        rowCount: 0,
        fields
      });
      auditGovernedExport(db, ctx.user, denied);
      return sendJson(ctx.res, result.ok ? 403 : result.httpStatus, failure(result.ok ? 'FORBIDDEN' : result.errorCode, denied.reason, denied));
    }
    const approved = createGovernedDataExportResult({
      scope: 'report_drilldown',
      status: 'approved',
      reason: '报表责任链导出已通过报表权限和数据范围校验',
      watermark,
      rowCount: chains.length,
      fields,
      fileName: `report-drilldown-${dayjs().format('YYYYMMDD-HHmmss')}.csv`,
      content: buildReportDrilldownExportCsv(result.data, watermark)
    });
    auditGovernedExport(db, ctx.user, approved);
    return sendJson(ctx.res, 200, success(approved));
  });

  addRoute('POST', '/api/customers', async (ctx) => {
    if (!ctx.user) return sendJson(ctx.res, 401, failure('UNAUTHORIZED', '未登录', null));
    const result = createCustomerWorkflow(db, ctx.user, (ctx.body || {}) as Partial<Customer>);
    if (!result.ok) return sendJson(ctx.res, result.httpStatus, failure(result.errorCode, result.message, null));
    await persistCoreBusinessBatch({ customers: [result.data] });
    return sendJson(ctx.res, 200, success(sanitizeCustomerForRole(ctx.user, result.data, db)));
  });

  addRoute('POST', '/api/customers/merge', async (ctx) => {
    if (!ctx.user) return sendJson(ctx.res, 401, failure('UNAUTHORIZED', '未登录', null));
    const body = (ctx.body || {}) as { sourceCustomerId?: string; targetCustomerId?: string; reason?: string };
    const result = mergeCustomerWorkflow(db, ctx.user, body);
    if (!result.ok) return sendJson(ctx.res, result.httpStatus, failure(result.errorCode, result.message, null));
    await persistCoreBusinessBatch({
      customers: [result.data],
      deletedCustomerIds: body.sourceCustomerId ? [body.sourceCustomerId] : [],
      crmMembers: db.crmMembers.filter((item) => item.customerId === result.data.id),
      posOrders: db.posOrders.filter((item) => item.customerId === result.data.id),
      interactions: db.interactions.filter((item) => item.customerId === result.data.id),
      memberships: db.memberships.filter((item) => item.customerId === result.data.id),
      paymentOrders: db.paymentOrders.filter((item) => item.customerId === result.data.id),
      smsSendRecords: db.smsSendRecords.filter((item) => item.customerId === result.data.id),
      smsConsents: db.smsConsents.filter((item) => item.customerId === result.data.id),
      wecomMessages: db.wecomMessages.filter((item) => item.customerId === result.data.id)
    });
    return sendJson(ctx.res, 200, success(sanitizeCustomerForRole(ctx.user, result.data, db)));
  });

  addRoute('GET', '/api/customers/:id', (ctx) => {
    if (!ctx.user) return sendJson(ctx.res, 401, failure('UNAUTHORIZED', '未登录', null));
    const coreModel = loadCoreOperationsReadModel();
    const useCoreModel = Boolean(coreModel?.customers.length);
    let data;
    if (useCoreModel) {
      if (['finance', 'frontdesk'].includes(ctx.user.role)) return sendJson(ctx.res, 403, failure('FORBIDDEN', '当前角色不能查看完整客户作战页', null));
      const customer = coreModel!.customers.find((item) => item.id === ctx.params.id);
      if (!customer) return sendJson(ctx.res, 404, failure('NOT_FOUND', '客户不存在', null));
      if (!canAccessCustomer(ctx.user, customer)) return sendJson(ctx.res, 403, failure('FORBIDDEN', '无权查看该客户', null));
      data = {
        customer,
        store: coreModel!.stores.find((item) => item.id === customer.storeId),
        sales: coreModel!.users.find((item) => item.id === customer.salesId),
        crmMember: coreModel!.crmMembers.find((item) => item.customerId === customer.id),
        orders: coreModel!.posOrders.filter((item) => item.customerId === customer.id).sort((a, b) => dayjs(b.consumedAt).valueOf() - dayjs(a.consumedAt).valueOf()),
	        tasks: sortFollowTasksForDetail(coreModel!.followTasks.filter((task) => task.customerId === customer.id)),
        interactions: coreModel!.interactions.filter((item) => item.customerId === customer.id).sort((a, b) => dayjs(b.createdAt).valueOf() - dayjs(a.createdAt).valueOf()),
        ticNotes: coreModel!.ticNoteRecords.filter((item) => item.customerId === customer.id).sort((a, b) => dayjs(b.callTime).valueOf() - dayjs(a.callTime).valueOf()),
        transfers: coreModel!.customerTransfers.filter((item) => item.customerId === customer.id).sort((a, b) => dayjs(b.transferredAt).valueOf() - dayjs(a.transferredAt).valueOf()),
        wecomMessages: coreModel!.wecomMessages.filter((item) => item.customerId === customer.id).sort((a, b) => dayjs(b.sentAt).valueOf() - dayjs(a.sentAt).valueOf()),
	        memberships: sortMembershipsForDetail(coreModel!.memberships.filter((item) => item.customerId === customer.id)),
	        paymentOrders: coreModel!.paymentOrders.filter((item) => item.customerId === customer.id).sort((a, b) => dayjs(b.createdAt).valueOf() - dayjs(a.createdAt).valueOf()),
	        smsRecords: coreModel!.smsSendRecords.filter((item) => item.customerId === customer.id).sort((a, b) => dayjs(b.createdAt).valueOf() - dayjs(a.createdAt).valueOf()),
        smsConsent: coreModel!.smsConsents.find((item) => item.customerId === customer.id)
      };
    } else {
      const result = getCustomerDetailWorkflow(db, ctx.user, ctx.params.id);
      if (!result.ok) return sendJson(ctx.res, result.httpStatus, failure(result.errorCode, result.message, null));
      data = result.data;
    }
    auditSensitiveFieldAccess(db, ctx.user, {
      module: '客户主档案',
      targetType: '客户',
      targetId: data.customer.id,
      targetName: data.customer.name,
      storeId: data.customer.storeId,
      fields: uniqueFields([
        ...visibleCustomerSensitiveFields(ctx.user, db),
        ...visiblePaymentSensitiveFields(ctx.user, db, data.paymentOrders),
        ...visibleCommunicationSensitiveFields(ctx.user, db, {
          ticNote: data.ticNotes.length > 0,
          sms: data.smsRecords.length > 0,
          wecom: data.wecomMessages.length > 0,
          timeline: data.interactions.length > 0
        })
      ])
    });
    return sendJson(ctx.res, 200, success({
      customer: sanitizeCustomerForRole(ctx.user, data.customer, db),
      store: data.store,
      sales: data.sales ? sanitizeUserForApi(data.sales) : undefined,
      crmMember: data.crmMember ? sanitizeCrmMemberForRole(ctx.user, data.crmMember, db) : undefined,
      orders: data.orders.map((order) => sanitizePosOrderForRole(ctx.user!, order, db)),
      tasks: data.tasks,
      interactions: data.interactions,
      ticNotes: data.ticNotes.map((record) => sanitizeTicNoteForRole(ctx.user!, record, db)),
      transfers: data.transfers,
      wecomMessages: data.wecomMessages,
      memberships: data.memberships,
      paymentOrders: data.paymentOrders.map((order) => sanitizePaymentOrderForRole(ctx.user!, order, db)),
      smsRecords: data.smsRecords.map((record) => sanitizeSmsRecordForRole(ctx.user!, record, db)),
      smsConsent: data.smsConsent
    }));
  });

  addRoute('PATCH', '/api/customers/:id', async (ctx) => {
    if (!ctx.user) return sendJson(ctx.res, 401, failure('UNAUTHORIZED', '未登录', null));
    const result = updateCustomerWorkflow(db, ctx.user, ctx.params.id, (ctx.body || {}) as Partial<Customer>);
    if (!result.ok) return sendJson(ctx.res, result.httpStatus, failure(result.errorCode, result.message, null));
    await persistCoreBusinessBatch({ customers: [result.data] });
    return sendJson(ctx.res, 200, success(sanitizeCustomerForRole(ctx.user, result.data, db)));
  });

  addRoute('POST', '/api/customers/:id/interactions', async (ctx) => {
    if (!ctx.user) return sendJson(ctx.res, 401, failure('UNAUTHORIZED', '未登录', null));
    const result = createManualInteractionWorkflow(db, ctx.user, ctx.params.id, (ctx.body || {}) as {
      channel?: Channel;
      content?: string;
      summary?: string;
      result?: FollowResult;
      occurredAt?: string;
    });
    if (!result.ok) return sendJson(ctx.res, result.httpStatus, failure(result.errorCode, result.message, null));
    await persistCoreBusinessBatch({
      customers: [result.data.customer],
      interactions: [result.data.interaction]
    });
    return sendJson(ctx.res, 200, success(result.data.interaction));
  });

  addRoute('GET', '/api/customers/:id/timeline', (ctx) => {
    if (!ctx.user) return sendJson(ctx.res, 401, failure('UNAUTHORIZED', '未登录', []));
    const coreModel = loadCoreOperationsReadModel();
    const useCoreModel = Boolean(coreModel?.customers.length);
    let timeline;
    const customer = useCoreModel ? coreModel!.customers.find((item) => item.id === ctx.params.id) : db.customers.find((item) => item.id === ctx.params.id);
    if (useCoreModel) {
      if (!requireRoles(ctx.user, ['boss', 'admin', 'store_manager', 'sales', 'system_admin'])) return sendJson(ctx.res, 403, failure('FORBIDDEN', '当前角色不能查看客户沟通时间线', []));
      if (!customer) return sendJson(ctx.res, 404, failure('NOT_FOUND', '客户不存在', []));
      if (!canAccessCustomer(ctx.user, customer)) return sendJson(ctx.res, 403, failure('FORBIDDEN', '无权查看该客户时间线', []));
      timeline = coreModel!.interactions.filter((item) => item.customerId === customer.id).sort((a, b) => dayjs(b.createdAt).valueOf() - dayjs(a.createdAt).valueOf());
    } else {
      const result = getCustomerTimelineWorkflow(db, ctx.user, ctx.params.id);
      if (!result.ok) return sendJson(ctx.res, result.httpStatus, failure(result.errorCode, result.message, []));
      timeline = result.data;
    }
    auditSensitiveFieldAccess(db, ctx.user, {
      module: '客户主档案',
      targetType: '客户',
      targetId: customer?.id || ctx.params.id,
      targetName: customer?.name,
      storeId: customer?.storeId,
      fields: timeline.length ? visibleCommunicationSensitiveFields(ctx.user, db, { timeline: true }) : [],
      recordCount: timeline.length
    });
    return sendJson(ctx.res, 200, success(timeline));
  });

  addRoute('GET', '/api/customers/:id/financial-ledger', (ctx) => {
    if (!ctx.user) return sendJson(ctx.res, 401, failure('UNAUTHORIZED', '未登录', null));
    if (ctx.user.role === 'frontdesk') return sendJson(ctx.res, 403, failure('FORBIDDEN', '前台不能查看客户财务权益流水', null));
    const coreModel = loadCoreOperationsReadModel();
    const useCoreModel = Boolean(coreModel?.customers.length);
    const customers = useCoreModel ? coreModel!.customers : db.customers;
    const customer = customers.find((item) => item.id === ctx.params.id);
    if (!(useCoreModel ? canAccessCustomerByIdFrom(customers, ctx.user, ctx.params.id) : canAccessCustomerById(db, ctx.user, ctx.params.id))) {
      return sendJson(ctx.res, 403, failure('FORBIDDEN', '无权查看该客户财务权益流水', null));
    }
    const ledger = {
      customerId: ctx.params.id,
      coupons: (useCoreModel ? coreModel!.coupons : db.coupons || [])
        .filter((item) => item.customerId === ctx.params.id)
        .sort((a, b) => dayjs(a.expireAt).valueOf() - dayjs(b.expireAt).valueOf()),
      pointRecords: (useCoreModel ? coreModel!.pointRecords : db.pointRecords || [])
        .filter((item) => item.customerId === ctx.params.id)
        .sort((a, b) => dayjs(b.createdAt).valueOf() - dayjs(a.createdAt).valueOf()),
      storedValueRecords: (useCoreModel ? coreModel!.storedValueRecords : db.storedValueRecords || [])
        .filter((item) => item.customerId === ctx.params.id)
        .sort((a, b) => dayjs(b.createdAt).valueOf() - dayjs(a.createdAt).valueOf())
    };
    auditSensitiveFieldAccess(db, ctx.user, {
      module: '客户主档案',
      targetType: '客户',
      targetId: customer?.id || ctx.params.id,
      targetName: customer?.name,
      storeId: customer?.storeId,
      fields: canViewCustomerStoredValue(ctx.user, db) ? ['券包/积分/储值流水'] : [],
      recordCount: ledger.coupons.length + ledger.pointRecords.length + ledger.storedValueRecords.length
    });
    return sendJson(ctx.res, 200, success(ledger));
  });

  addRoute('GET', '/api/customers/:id/follow-up-context', (ctx) => {
    if (!ctx.user) return sendJson(ctx.res, 401, failure('UNAUTHORIZED', '未登录', null));
    const coreModel = loadCoreOperationsReadModel();
    const useCoreModel = Boolean(coreModel?.customers.length);
    let data;
    if (useCoreModel) {
      if (!requireRoles(ctx.user, ['boss', 'admin', 'store_manager', 'sales', 'system_admin'])) return sendJson(ctx.res, 403, failure('FORBIDDEN', '当前角色不能查看客户跟进上下文', null));
      const customer = coreModel!.customers.find((item) => item.id === ctx.params.id);
      if (!customer) return sendJson(ctx.res, 404, failure('NOT_FOUND', '客户不存在', null));
      if (!canAccessCustomer(ctx.user, customer)) return sendJson(ctx.res, 403, failure('FORBIDDEN', '无权查看该客户跟进上下文', null));
      const canViewUnlinkedTicNote = requireRoles(ctx.user, ['boss', 'admin', 'system_admin']);
      data = {
        customer,
        orders: coreModel!.posOrders.filter((item) => item.customerId === customer.id).sort((a, b) => dayjs(b.consumedAt).valueOf() - dayjs(a.consumedAt).valueOf()),
        ticNotes: coreModel!.ticNoteRecords.filter((item) => item.customerId === customer.id || (!item.customerId && canViewUnlinkedTicNote)).sort((a, b) => dayjs(b.callTime).valueOf() - dayjs(a.callTime).valueOf()),
        wecomMessages: coreModel!.wecomMessages.filter((item) => item.customerId === customer.id).sort((a, b) => dayjs(b.sentAt).valueOf() - dayjs(a.sentAt).valueOf()),
        memberships: coreModel!.memberships.filter((item) => item.customerId === customer.id).sort((a, b) => dayjs(a.expireAt).valueOf() - dayjs(b.expireAt).valueOf()),
        paymentOrders: coreModel!.paymentOrders.filter((item) => item.customerId === customer.id).sort((a, b) => dayjs(b.createdAt).valueOf() - dayjs(a.createdAt).valueOf()),
        smsRecords: coreModel!.smsSendRecords.filter((item) => item.customerId === customer.id).sort((a, b) => dayjs(b.createdAt).valueOf() - dayjs(a.createdAt).valueOf()),
        smsConsent: coreModel!.smsConsents.find((item) => item.customerId === customer.id)
      };
    } else {
      const result = getFollowUpContextWorkflow(db, ctx.user, ctx.params.id);
      if (!result.ok) return sendJson(ctx.res, result.httpStatus, failure(result.errorCode, result.message, null));
      data = result.data;
    }
    auditSensitiveFieldAccess(db, ctx.user, {
      module: '跟进任务',
      targetType: '客户',
      targetId: data.customer.id,
      targetName: data.customer.name,
      storeId: data.customer.storeId,
      fields: uniqueFields([
        ...visibleCustomerSensitiveFields(ctx.user, db),
        ...visiblePaymentSensitiveFields(ctx.user, db, data.paymentOrders),
        ...visibleCommunicationSensitiveFields(ctx.user, db, {
          ticNote: data.ticNotes.length > 0,
          sms: data.smsRecords.length > 0,
          wecom: data.wecomMessages.length > 0
        })
      ])
    });
    return sendJson(ctx.res, 200, success({
      customer: sanitizeCustomerForRole(ctx.user, data.customer, db),
      orders: data.orders.map((order) => sanitizePosOrderForRole(ctx.user!, order, db)),
      ticNotes: data.ticNotes.map((record) => sanitizeTicNoteForRole(ctx.user!, record, db)),
      wecomMessages: data.wecomMessages,
      memberships: data.memberships,
      paymentOrders: data.paymentOrders.map((order) => sanitizePaymentOrderForRole(ctx.user!, order, db)),
      smsRecords: data.smsRecords.map((record) => sanitizeSmsRecordForRole(ctx.user!, record, db)),
      smsConsent: data.smsConsent,
      templateContext: useCoreModel ? buildTemplateContextFromCore(coreModel!, data.customer.id) : buildTemplateContext(db, data.customer.id)
    }));
  });

  addRoute('POST', '/api/customers/:id/follow-materials/deposit', (ctx) => {
    if (!ctx.user) return sendJson(ctx.res, 401, failure('UNAUTHORIZED', '未登录', null));
    const result = depositFollowMaterialWorkflow(db, ctx.user, ctx.params.id, (ctx.body || {}) as { materialId?: string; source?: '企微' | 'TicNote' | '短信' | '手动'; communication?: string; preference?: string; nextAction?: string });
    if (!result.ok) return sendJson(ctx.res, result.httpStatus, failure(result.errorCode, result.message, null));
    return sendJson(ctx.res, 200, success(result.data));
  });

  addRoute('POST', '/api/customers/:id/assign', async (ctx) => {
    if (!ctx.user) return sendJson(ctx.res, 401, failure('UNAUTHORIZED', '未登录', null));
    if (!isManagerRole(ctx.user)) return sendJson(ctx.res, 403, failure('FORBIDDEN', '当前角色没有客户分配权限', null));
    const body = (ctx.body || {}) as { salesId?: string; reason?: string };
    const result = assignCustomerToSales(db, ctx.user, { customerId: ctx.params.id, salesId: body.salesId, reason: body.reason, source: '店长手动' });
    if (!result.ok) return sendJson(ctx.res, result.httpStatus, failure(result.errorCode, result.message, null));
    await persistCoreBusinessBatch({
      customers: [result.customer],
      followTasks: result.task ? [result.task] : [],
      customerTransfers: result.transfer ? [result.transfer] : [],
      interactions: [result.interaction]
    });
    return sendJson(ctx.res, 200, success({ customer: result.customer, sales: sanitizeUserForApi(result.sales), transfer: result.transfer, task: result.task }));
  });

  addRoute('GET', '/api/assignments/candidates', (ctx) => {
    if (!ctx.user) return sendJson(ctx.res, 401, failure('UNAUTHORIZED', '未登录', []));
    if (!isManagerRole(ctx.user)) return sendJson(ctx.res, 403, failure('FORBIDDEN', '当前角色没有客户分配权限', []));
    const salesList = scopedSales(db, ctx.user);
    const candidates = scopedCustomers(db, ctx.user)
      .filter((customer) => customer.vipLevel !== '非VIP')
      .map((customer) => {
        const queueType = detectAssignmentQueue(db, customer);
        if (!queueType) return undefined;
        const candidate = buildAssignmentCandidate(db, customer, queueType, salesList);
        if ((queueType === '高风险重新分配建议' || queueType === '续费重新分配建议') && candidate.recommendedSalesId === candidate.currentSalesId) return undefined;
        return candidate;
      })
      .filter(Boolean) as CustomerAssignmentCandidate[];
    const queueRank: Record<AssignmentQueueType, number> = {
      待分配VIP: 5,
      新增VIP待承接: 4,
      销售转交承接: 3,
      高风险重新分配建议: 2,
      续费重新分配建议: 1
    };
    return sendJson(ctx.res, 200, success(candidates.sort((a, b) => queueRank[b.queueType] - queueRank[a.queueType] || b.customerValue - a.customerValue)));
  });

  addRoute('POST', '/api/assignments/confirm', async (ctx) => {
    if (!ctx.user) return sendJson(ctx.res, 401, failure('UNAUTHORIZED', '未登录', null));
    if (!isManagerRole(ctx.user)) return sendJson(ctx.res, 403, failure('FORBIDDEN', '当前角色没有客户分配权限', null));
    const decision = (ctx.body || {}) as CustomerAssignmentDecision;
    const result = assignCustomerToSales(db, ctx.user, decision);
    if (!result.ok) return sendJson(ctx.res, result.httpStatus, failure(result.errorCode, result.message, null));
    await persistCoreBusinessBatch({
      customers: [result.customer],
      followTasks: result.task ? [result.task] : [],
      customerTransfers: result.transfer ? [result.transfer] : [],
      interactions: [result.interaction]
    });
    return sendJson(ctx.res, 200, success({ customer: result.customer, sales: sanitizeUserForApi(result.sales), transfer: result.transfer, task: result.task }));
  });

  addRoute('GET', '/api/integrations', (ctx) => {
    if (!ctx.user) return sendJson(ctx.res, 401, failure('UNAUTHORIZED', '未登录', []));
    const result = getIntegrationConfigsWorkflow(db, ctx.user);
    if (!result.ok) return sendJson(ctx.res, result.httpStatus, failure(result.errorCode, result.message, []));
    return sendJson(ctx.res, 200, success(result.data));
  });

  addRoute('GET', '/api/integrations/provider-contracts', (ctx) => {
    if (!ctx.user) return sendJson(ctx.res, 401, failure('UNAUTHORIZED', '未登录', []));
    const result = getProviderContractsWorkflow(db, ctx.user);
    if (!result.ok) return sendJson(ctx.res, result.httpStatus, failure(result.errorCode, result.message, []));
    return sendJson(ctx.res, 200, success(result.data));
  });

  addRoute('POST', '/api/integrations/:provider/test', async (ctx) => {
    if (!ctx.user) return sendJson(ctx.res, 401, failure('UNAUTHORIZED', '未登录', null));
    const result = await testIntegrationConnectionWorkflow(db, ctx.user, ctx.params.provider);
    if (!result.ok) return sendJson(ctx.res, result.httpStatus, failure(result.errorCode, result.message, null));
    return sendJson(ctx.res, 200, success(result.data));
  });

  addRoute('PATCH', '/api/integrations/:provider', (ctx) => {
    if (!ctx.user) return sendJson(ctx.res, 401, failure('UNAUTHORIZED', '未登录', null));
    const result = saveIntegrationConfigWorkflow(db, ctx.user, ctx.params.provider, (ctx.body || {}) as Record<string, unknown>);
    if (!result.ok) return sendJson(ctx.res, result.httpStatus, failure(result.errorCode, result.message, null));
    return sendJson(ctx.res, 200, success(result.data));
  });

  addRoute('GET', '/api/integrations/logs', (ctx) => {
    if (!ctx.user) return sendJson(ctx.res, 401, failure('UNAUTHORIZED', '未登录', []));
    const result = getIntegrationLogsWorkflow(db, ctx.user, normalizeString(ctx.query.get('provider')));
    if (!result.ok) return sendJson(ctx.res, result.httpStatus, failure(result.errorCode, result.message, []));
    return sendJson(ctx.res, 200, success(result.data));
  });

  addRoute('GET', '/api/integrations/provider-requests', async (ctx) => {
    if (!ctx.user) return sendJson(ctx.res, 401, failure('UNAUTHORIZED', '未登录', []));
    const provider = providerQueryValue(ctx.query);
    const result = getProviderRequestLogsWorkflow(db, ctx.user, provider);
    if (!result.ok) return sendJson(ctx.res, result.httpStatus, failure(result.errorCode, result.message, []));
    const tableRows = (await loadOperationalEvidenceReadModelAsync())?.providerRequestLogs;
    const rows = tableRows ? (provider ? tableRows.filter((item) => item.provider === provider) : tableRows) : result.data;
    return sendJson(ctx.res, 200, success(rows));
  });

  addRoute('GET', '/api/integrations/callback-events', async (ctx) => {
    if (!ctx.user) return sendJson(ctx.res, 401, failure('UNAUTHORIZED', '未登录', []));
    const provider = providerQueryValue(ctx.query);
    const result = getProviderCallbackEventsWorkflow(db, ctx.user, provider);
    if (!result.ok) return sendJson(ctx.res, result.httpStatus, failure(result.errorCode, result.message, []));
    const tableRows = (await loadOperationalEvidenceReadModelAsync())?.providerCallbackEvents;
    const rows = tableRows ? (provider ? tableRows.filter((item) => item.provider === provider) : tableRows) : result.data;
    return sendJson(ctx.res, 200, success(rows));
  });

  addRoute('GET', '/api/integrations/mapping-versions', async (ctx) => {
    if (!ctx.user) return sendJson(ctx.res, 401, failure('UNAUTHORIZED', '未登录', []));
    const provider = providerQueryValue(ctx.query);
    const result = getDataMappingVersionsWorkflow(db, ctx.user, provider);
    if (!result.ok) return sendJson(ctx.res, result.httpStatus, failure(result.errorCode, result.message, []));
    const tableRows = (await loadOperationalEvidenceReadModelAsync())?.dataMappingVersions;
    const rows = tableRows ? (provider ? tableRows.filter((item) => item.provider === provider) : tableRows) : result.data;
    return sendJson(ctx.res, 200, success(rows));
  });

  addRoute('POST', '/api/integrations/:provider/sync', async (ctx) => {
    if (!ctx.user) return sendJson(ctx.res, 401, failure('UNAUTHORIZED', '未登录', null));
    const result = await runIntegrationSyncWorkflow(db, ctx.user, ctx.params.provider);
    if (!result.ok) return sendJson(ctx.res, result.httpStatus, failure(result.errorCode, result.message, null));
    await persistIntegrationSyncSideEffects(db, ctx.params.provider);
    return sendJson(ctx.res, 200, success(result.data));
  });

  addRoute('GET', '/api/pos/config', (ctx) => {
    if (!ctx.user) return sendJson(ctx.res, 401, failure('UNAUTHORIZED', '未登录', null));
    const result = getIntegrationConfigWorkflow(db, ctx.user, 'POS');
    if (!result.ok) return sendJson(ctx.res, result.httpStatus, failure(result.errorCode, result.message, null));
    return sendJson(ctx.res, 200, success(result.data));
  });

  addRoute('PUT', '/api/pos/config', (ctx) => {
    if (!ctx.user) return sendJson(ctx.res, 401, failure('UNAUTHORIZED', '未登录', null));
    const result = saveProviderConfigWorkflow(db, ctx.user, 'POS', (ctx.body || {}) as Record<string, unknown>);
    if (!result.ok) return sendJson(ctx.res, result.httpStatus, failure(result.errorCode, result.message, null));
    return sendJson(ctx.res, 200, success(result.data));
  });

  addRoute('POST', '/api/pos/upload', async (ctx) => {
    if (!ctx.user) return sendJson(ctx.res, 401, failure('UNAUTHORIZED', '未登录', null));
    if (!requireRoles(ctx.user, ['boss', 'admin', 'finance', 'system_admin'])) return sendJson(ctx.res, 403, failure('FORBIDDEN', '当前角色不能导入POS消费数据', null));
    const body = (ctx.body || {}) as { fileName?: string; rows?: Record<string, unknown>[] };
    const rawRows = Array.isArray(body.rows) ? body.rows : [];
    if (!validCsvRows(rawRows)) {
      return sendJson(ctx.res, 422, failure('VALIDATION_ERROR', `POS消费CSV行数必须在1-${maxCsvImportRows}行之间`, null));
    }
    const imported = importPosRows(db, ctx.user, body.fileName || 'pos-import.csv', rawRows);
    await persistCoreBusinessBatch({
      customers: imported.affectedCustomers,
      posOrders: imported.importedOrders
    });
    return sendJson(ctx.res, 200, success({
      fileName: body.fileName || 'pos-import.csv',
      rows: rawRows.length,
      successCount: imported.importedOrders.length,
      failedCount: imported.errorRows.length,
      errorRows: imported.errorRows,
      log: imported.log,
      preview: imported.importedOrders.slice(0, 10).map((order) => sanitizePosOrderForRole(ctx.user!, order, db))
    }));
  });

  addRoute('POST', '/api/pos/map-fields', (ctx) => {
    const body = (ctx.body || {}) as { importData?: Record<string, unknown>[]; mappingRules?: DataMappingRule[] };
    return sendJson(ctx.res, 200, success(mapPosFieldsUtil(body.importData || [], body.mappingRules || [])));
  });

  addRoute('POST', '/api/pos/sync', async (ctx) => {
    if (!ctx.user) return sendJson(ctx.res, 401, failure('UNAUTHORIZED', '未登录', null));
    if (process.env.DATA_INGEST_MODE === 'manual') {
      return sendJson(ctx.res, 409, failure('CONFLICT', '当前为手工/CSV数据模式，POS真实接口同步已预留但暂不执行', null));
    }
    const result = await syncProviderWorkflow(db, ctx.user, 'POS');
    if (!result.ok) return sendJson(ctx.res, result.httpStatus, failure(result.errorCode, result.message, null));
    await persistIntegrationSyncSideEffects(db, 'POS');
    return sendJson(ctx.res, 200, success(result.data));
  });

  addRoute('GET', '/api/pos/orders', (ctx) => {
    if (!ctx.user) return sendJson(ctx.res, 401, failure('UNAUTHORIZED', '未登录', []));
    if (ctx.user.role === 'frontdesk') return sendJson(ctx.res, 403, failure('FORBIDDEN', '前台不能查看POS订单明细', []));
    const coreModel = loadCoreOperationsReadModel();
    const useCoreModel = Boolean(coreModel?.customers.length);
    const customers = useCoreModel ? coreModel!.customers : db.customers;
    const customerId = normalizeString(ctx.query.get('customerId'));
    let orders: PosOrder[] = customerId ? (useCoreModel ? coreModel!.posOrders : db.posOrders).filter((item) => item.customerId === customerId) : (useCoreModel ? coreModel!.posOrders : db.posOrders);
    if (!canViewAll(ctx.user)) {
      const customerIds = new Set((useCoreModel ? scopedCustomersFrom(customers, ctx.user) : scopedCustomers(db, ctx.user)).map((item) => item.id));
      orders = orders.filter((item) => customerIds.has(item.customerId));
    }
    const targetCustomer = customerId ? customers.find((item) => item.id === customerId) : undefined;
    auditSensitiveFieldAccess(db, ctx.user, {
      module: '数据集成',
      targetType: customerId ? '客户' : '系统',
      targetId: customerId || 'GET /api/pos/orders',
      targetName: customerId ? targetCustomer?.name : 'POS订单明细',
      storeId: customerId ? targetCustomer?.storeId : ctx.user.storeId,
      fields: orders.length ? uniqueFields([canViewFullCustomerContact(ctx.user, db) && '手机号', canViewCustomerFinancials(ctx.user, db) && 'POS消费金额/菜品金额']) : [],
      recordCount: orders.length
    });
    return sendJson(ctx.res, 200, success(listResponse(orders.map((order) => sanitizePosOrderForRole(ctx.user!, order, db)), ctx.query)));
  });

  addRoute('GET', '/api/pos/logs', (ctx) => {
    if (!ctx.user) return sendJson(ctx.res, 401, failure('UNAUTHORIZED', '未登录', []));
    const result = getIntegrationLogsWorkflow(db, ctx.user, 'POS');
    if (!result.ok) return sendJson(ctx.res, result.httpStatus, failure(result.errorCode, result.message, []));
    return sendJson(ctx.res, 200, success(result.data));
  });

  addRoute('GET', '/api/crm/config', (ctx) => {
    if (!ctx.user) return sendJson(ctx.res, 401, failure('UNAUTHORIZED', '未登录', null));
    const result = getIntegrationConfigWorkflow(db, ctx.user, 'CRM');
    if (!result.ok) return sendJson(ctx.res, result.httpStatus, failure(result.errorCode, result.message, null));
    return sendJson(ctx.res, 200, success(result.data));
  });

  addRoute('PUT', '/api/crm/config', (ctx) => {
    if (!ctx.user) return sendJson(ctx.res, 401, failure('UNAUTHORIZED', '未登录', null));
    const result = saveProviderConfigWorkflow(db, ctx.user, 'CRM', (ctx.body || {}) as Record<string, unknown>);
    if (!result.ok) return sendJson(ctx.res, result.httpStatus, failure(result.errorCode, result.message, null));
    return sendJson(ctx.res, 200, success(result.data));
  });

  addRoute('POST', '/api/crm/sync', async (ctx) => {
    if (!ctx.user) return sendJson(ctx.res, 401, failure('UNAUTHORIZED', '未登录', null));
    if (process.env.DATA_INGEST_MODE === 'manual') {
      return sendJson(ctx.res, 409, failure('CONFLICT', '当前为手工/CSV数据模式，CRM真实接口同步已预留但暂不执行', null));
    }
    const result = await syncProviderWorkflow(db, ctx.user, 'CRM');
    if (!result.ok) return sendJson(ctx.res, result.httpStatus, failure(result.errorCode, result.message, null));
    await persistIntegrationSyncSideEffects(db, 'CRM');
    return sendJson(ctx.res, 200, success(result.data));
  });

  addRoute('GET', '/api/crm/members', (ctx) => {
    if (!ctx.user) return sendJson(ctx.res, 401, failure('UNAUTHORIZED', '未登录', []));
    if (ctx.user.role === 'frontdesk') return sendJson(ctx.res, 403, failure('FORBIDDEN', '前台不能查看CRM会员同步明细', []));
    const coreModel = loadCoreOperationsReadModel();
    const useCoreModel = Boolean(coreModel?.customers.length);
    let members: CrmMember[] = useCoreModel ? coreModel!.crmMembers : db.crmMembers;
    if (!canViewAll(ctx.user) && ctx.user.storeId) members = members.filter((item) => item.storeId === ctx.user?.storeId);
    auditSensitiveFieldAccess(db, ctx.user, {
      module: '数据集成',
      targetType: '系统',
      targetId: 'GET /api/crm/members',
      targetName: 'CRM会员同步明细',
      storeId: ctx.user.storeId,
      fields: members.length ? uniqueFields([canViewFullCustomerContact(ctx.user, db) && '手机号', !['finance', 'frontdesk'].includes(ctx.user.role) && '生日/历史备注/会员权益']) : [],
      recordCount: members.length
    });
    return sendJson(ctx.res, 200, success(listResponse(members.map((member) => sanitizeCrmMemberForRole(ctx.user!, member, db)), ctx.query)));
  });

  addRoute('POST', '/api/crm/upload', async (ctx) => {
    if (!ctx.user) return sendJson(ctx.res, 401, failure('UNAUTHORIZED', '未登录', null));
    if (!requireRoles(ctx.user, ['boss', 'admin', 'system_admin'])) return sendJson(ctx.res, 403, failure('FORBIDDEN', '当前角色不能导入CRM会员数据', null));
    const body = (ctx.body || {}) as { fileName?: string; rows?: Record<string, unknown>[]; createMissingCustomers?: boolean };
    const rawRows = Array.isArray(body.rows) ? body.rows : [];
    if (!validCsvRows(rawRows)) {
      return sendJson(ctx.res, 422, failure('VALIDATION_ERROR', `CRM会员CSV行数必须在1-${maxCsvImportRows}行之间`, null));
    }
    const imported = importCrmRows(db, ctx.user, body.fileName || 'crm-import.csv', rawRows, { createMissingCustomers: body.createMissingCustomers === true });
    await persistCoreBusinessBatch({
      customers: imported.affectedCustomers,
      crmMembers: imported.importedMembers
    });
    const matchedCustomerCount = imported.importedMembers.filter((member) => Boolean(member.customerId)).length;
    return sendJson(ctx.res, 200, success({
      fileName: body.fileName || 'crm-import.csv',
      rows: rawRows.length,
      successCount: imported.importedMembers.length,
      failedCount: imported.errorRows.length,
      createdCustomerCount: imported.createdCustomers.length,
      matchedCustomerCount,
      pendingCustomerCount: imported.importedMembers.length - matchedCustomerCount,
      errorRows: imported.errorRows,
      log: imported.log,
      preview: imported.importedMembers.slice(0, 10).map((member) => sanitizeCrmMemberForRole(ctx.user!, member, db))
    }));
  });

  addRoute('POST', '/api/crm/map-fields', (ctx) => {
    const body = (ctx.body || {}) as { importData?: Record<string, unknown>[]; mappingRules?: DataMappingRule[] };
    return sendJson(ctx.res, 200, success(mapCrmFieldsUtil(body.importData || [], body.mappingRules || [])));
  });

  addRoute('POST', '/api/crm/members/:id/merge', async (ctx) => {
    if (!ctx.user) return sendJson(ctx.res, 401, failure('UNAUTHORIZED', '未登录', null));
    const body = (ctx.body || {}) as { customerId?: string };
    const result = mergeCrmMemberToCustomerWorkflow(db, ctx.user, ctx.params.id, body.customerId);
    if (!result.ok) return sendJson(ctx.res, result.httpStatus, failure(result.errorCode, result.message, null));
    const customer = result.data.customerId ? db.customers.find((item) => item.id === result.data.customerId) : undefined;
    await persistCoreBusinessBatch({
      crmMembers: [result.data],
      customers: customer ? [customer] : [],
      interactions: db.interactions.filter((interaction) => interaction.relatedId === result.data.id)
    });
    return sendJson(ctx.res, 200, success(sanitizeCrmMemberForRole(ctx.user, result.data, db)));
  });

  addRoute('GET', '/api/crm/logs', (ctx) => {
    if (!ctx.user) return sendJson(ctx.res, 401, failure('UNAUTHORIZED', '未登录', []));
    const result = getIntegrationLogsWorkflow(db, ctx.user, 'CRM');
    if (!result.ok) return sendJson(ctx.res, result.httpStatus, failure(result.errorCode, result.message, []));
    return sendJson(ctx.res, 200, success(result.data));
  });

  addRoute('GET', '/api/wecom/config', (ctx) => {
    if (!ctx.user) return sendJson(ctx.res, 401, failure('UNAUTHORIZED', '未登录', null));
    const result = getIntegrationConfigWorkflow(db, ctx.user, '企业微信');
    if (!result.ok) return sendJson(ctx.res, result.httpStatus, failure(result.errorCode, result.message, null));
    return sendJson(ctx.res, 200, success(result.data));
  });

  addRoute('PUT', '/api/wecom/config', (ctx) => {
    if (!ctx.user) return sendJson(ctx.res, 401, failure('UNAUTHORIZED', '未登录', null));
    const result = saveProviderConfigWorkflow(db, ctx.user, '企业微信', (ctx.body || {}) as Record<string, unknown>);
    if (!result.ok) return sendJson(ctx.res, result.httpStatus, failure(result.errorCode, result.message, null));
    return sendJson(ctx.res, 200, success(result.data));
  });

  addRoute('POST', '/api/wecom/contacts/sync', async (ctx) => {
    if (!ctx.user) return sendJson(ctx.res, 401, failure('UNAUTHORIZED', '未登录', null));
    const result = await syncProviderWorkflow(db, ctx.user, '企业微信', db.wecomContacts.length);
    if (!result.ok) return sendJson(ctx.res, result.httpStatus, failure(result.errorCode, result.message, null));
    await persistIntegrationSyncSideEffects(db, '企业微信');
    return sendJson(ctx.res, 200, success(result.data));
  });

  addRoute('POST', '/api/wecom/messages/sync', async (ctx) => {
    if (!ctx.user) return sendJson(ctx.res, 401, failure('UNAUTHORIZED', '未登录', null));
    const result = await syncProviderWorkflow(db, ctx.user, '企业微信', db.wecomMessages.length);
    if (!result.ok) return sendJson(ctx.res, result.httpStatus, failure(result.errorCode, result.message, null));
    await persistIntegrationSyncSideEffects(db, '企业微信');
    return sendJson(ctx.res, 200, success(result.data));
  });

  addRoute('GET', '/api/wecom/messages', (ctx) => {
    if (!ctx.user) return sendJson(ctx.res, 401, failure('UNAUTHORIZED', '未登录', []));
    if (!canViewCommunicationEvidence(ctx.user, db)) return sendJson(ctx.res, 403, failure('FORBIDDEN', '当前角色不能查看企微沟通记录', []));
    const coreModel = loadCoreOperationsReadModel();
    const useCoreModel = Boolean(coreModel?.customers.length);
    const customerIds = new Set((useCoreModel ? scopedCustomersFrom(coreModel!.customers, ctx.user) : scopedCustomers(db, ctx.user)).map((customer) => customer.id));
    const messages = (useCoreModel ? coreModel!.wecomMessages : db.wecomMessages).filter((item) => customerIds.has(item.customerId)).sort((a, b) => dayjs(b.sentAt).valueOf() - dayjs(a.sentAt).valueOf());
    auditSensitiveFieldAccess(db, ctx.user, {
      module: '企业微信',
      targetType: '系统',
      targetId: 'GET /api/wecom/messages',
      targetName: '企微沟通记录',
      storeId: ctx.user.storeId,
      fields: messages.length ? visibleCommunicationSensitiveFields(ctx.user, db, { wecom: true }) : [],
      recordCount: messages.length
    });
    return sendJson(ctx.res, 200, success(listResponse(messages, ctx.query)));
  });

  addRoute('POST', '/api/wecom/messages', async (ctx) => {
    if (!ctx.user) return sendJson(ctx.res, 401, failure('UNAUTHORIZED', '未登录', null));
    const body = (ctx.body || {}) as { customerId?: string; content?: string; templateId?: string };
    const result = await sendWecomMessageWorkflow(db, ctx.user, body);
    if (!result.ok) return sendJson(ctx.res, result.httpStatus, failure(result.errorCode, result.messageText, result.message || null));
    await persistCoreBusinessBatch({
      wecomMessages: [result.message],
      interactions: interactionsByRelatedIds(db, [result.message.id])
    });
    return sendJson(ctx.res, 200, success(result.message));
  });

  addRoute('POST', '/api/wecom/upload', async (ctx) => {
    if (!ctx.user) return sendJson(ctx.res, 401, failure('UNAUTHORIZED', '未登录', null));
    if (!requireRoles(ctx.user, ['boss', 'admin', 'system_admin'])) return sendJson(ctx.res, 403, failure('FORBIDDEN', '当前角色不能导入企微沟通样本', null));
    const body = (ctx.body || {}) as { fileName?: string; rows?: Record<string, unknown>[] };
    const rawRows = Array.isArray(body.rows) ? body.rows : [];
    if (!validCsvRows(rawRows)) {
      return sendJson(ctx.res, 422, failure('VALIDATION_ERROR', `企微沟通CSV行数必须在1-${maxCsvImportRows}行之间`, null));
    }
    const imported = importWecomRows(db, ctx.user, body.fileName || 'wecom-import.csv', rawRows);
    await persistCoreBusinessBatch({
      wecomMessages: imported.importedMessages,
      interactions: imported.importedInteractions
    });
    return sendJson(ctx.res, 200, success({
      fileName: body.fileName || 'wecom-import.csv',
      rows: rawRows.length,
      successCount: imported.importedMessages.length,
      failedCount: imported.errorRows.length,
      errorRows: imported.errorRows,
      log: imported.log,
      preview: imported.importedMessages.slice(0, 10)
    }));
  });

  addRoute('GET', '/api/wecom/timeline/:customerId', (ctx) => {
    if (!ctx.user) return sendJson(ctx.res, 401, failure('UNAUTHORIZED', '未登录', []));
    if (!canViewCommunicationEvidence(ctx.user, db)) return sendJson(ctx.res, 403, failure('FORBIDDEN', '当前角色不能查看企微时间线', []));
    const coreModel = loadCoreOperationsReadModel();
    const useCoreModel = Boolean(coreModel?.customers.length);
    const customers = useCoreModel ? coreModel!.customers : db.customers;
    if (!(useCoreModel ? canAccessCustomerByIdFrom(customers, ctx.user, ctx.params.customerId) : canAccessCustomerById(db, ctx.user, ctx.params.customerId))) return sendJson(ctx.res, 403, failure('FORBIDDEN', '无权查看该客户企微时间线', []));
    const customer = customers.find((item) => item.id === ctx.params.customerId);
    const messages = (useCoreModel ? coreModel!.wecomMessages : db.wecomMessages).filter((item) => item.customerId === ctx.params.customerId);
    auditSensitiveFieldAccess(db, ctx.user, {
      module: '企业微信',
      targetType: '客户',
      targetId: customer?.id || ctx.params.customerId,
      targetName: customer?.name,
      storeId: customer?.storeId,
      fields: messages.length ? visibleCommunicationSensitiveFields(ctx.user, db, { wecom: true }) : [],
      recordCount: messages.length
    });
    return sendJson(ctx.res, 200, success(messages));
  });

  addRoute('GET', '/api/wecom/logs', (ctx) => {
    if (!ctx.user) return sendJson(ctx.res, 401, failure('UNAUTHORIZED', '未登录', []));
    const result = getIntegrationLogsWorkflow(db, ctx.user, '企业微信');
    if (!result.ok) return sendJson(ctx.res, result.httpStatus, failure(result.errorCode, result.message, []));
    return sendJson(ctx.res, 200, success(result.data));
  });

  addRoute('GET', '/api/wecom/messages/:id/status', (ctx) => {
    if (!ctx.user) return sendJson(ctx.res, 401, failure('UNAUTHORIZED', '未登录', null));
    if (!canViewCommunicationEvidence(ctx.user, db)) return sendJson(ctx.res, 403, failure('FORBIDDEN', '当前角色不能查看企微消息状态', null));
    const coreModel = loadCoreOperationsReadModel();
    const messages = coreModel?.customers.length ? coreModel.wecomMessages : db.wecomMessages;
    return sendJson(ctx.res, 200, success(messages.find((item) => item.id === ctx.params.id)?.status || '失败'));
  });

  addRoute('GET', '/api/ticnote/config', (ctx) => {
    if (!ctx.user) return sendJson(ctx.res, 401, failure('UNAUTHORIZED', '未登录', null));
    const result = getIntegrationConfigWorkflow(db, ctx.user, 'TicNote');
    if (!result.ok) return sendJson(ctx.res, result.httpStatus, failure(result.errorCode, result.message, null));
    return sendJson(ctx.res, 200, success(result.data));
  });

  addRoute('PUT', '/api/ticnote/config', (ctx) => {
    if (!ctx.user) return sendJson(ctx.res, 401, failure('UNAUTHORIZED', '未登录', null));
    const result = saveProviderConfigWorkflow(db, ctx.user, 'TicNote', (ctx.body || {}) as Record<string, unknown>);
    if (!result.ok) return sendJson(ctx.res, result.httpStatus, failure(result.errorCode, result.message, null));
    return sendJson(ctx.res, 200, success(result.data));
  });

  addRoute('POST', '/api/ticnote/sync', async (ctx) => {
    if (!ctx.user) return sendJson(ctx.res, 401, failure('UNAUTHORIZED', '未登录', null));
    const result = await syncProviderWorkflow(db, ctx.user, 'TicNote');
    if (!result.ok) return sendJson(ctx.res, result.httpStatus, failure(result.errorCode, result.message, null));
    await persistIntegrationSyncSideEffects(db, 'TicNote');
    return sendJson(ctx.res, 200, success(result.data));
  });

  addRoute('POST', '/api/ticnote/upload', async (ctx) => {
    if (!ctx.user) return sendJson(ctx.res, 401, failure('UNAUTHORIZED', '未登录', null));
    if (!requireRoles(ctx.user, ['boss', 'admin', 'system_admin'])) return sendJson(ctx.res, 403, failure('FORBIDDEN', '当前角色不能导入TicNote听记样本', null));
    const body = (ctx.body || {}) as { fileName?: string; rows?: Record<string, unknown>[] };
    const rawRows = Array.isArray(body.rows) ? body.rows : [];
    if (!validCsvRows(rawRows)) {
      return sendJson(ctx.res, 422, failure('VALIDATION_ERROR', `TicNote听记CSV行数必须在1-${maxCsvImportRows}行之间`, null));
    }
    const imported = importTicNoteRows(db, ctx.user, body.fileName || 'ticnote-import.csv', rawRows);
    await persistCoreBusinessBatch({ ticNoteRecords: imported.importedRecords });
    return sendJson(ctx.res, 200, success({
      fileName: body.fileName || 'ticnote-import.csv',
      rows: rawRows.length,
      successCount: imported.importedRecords.length,
      failedCount: imported.errorRows.length,
      errorRows: imported.errorRows,
      log: imported.log,
      preview: imported.importedRecords.slice(0, 10).map((record) => sanitizeTicNoteForRole(ctx.user!, record, db))
    }));
  });

  addRoute('GET', '/api/ticnote/records', (ctx) => {
    if (!ctx.user) return sendJson(ctx.res, 401, failure('UNAUTHORIZED', '未登录', []));
    if (!canViewCommunicationEvidence(ctx.user, db)) return sendJson(ctx.res, 403, failure('FORBIDDEN', '当前角色不能查看TicNote听记记录', []));
    const coreModel = loadCoreOperationsReadModel();
    const useCoreModel = Boolean(coreModel?.customers.length);
    const customerIds = new Set((useCoreModel ? scopedCustomersFrom(coreModel!.customers, ctx.user) : scopedCustomers(db, ctx.user)).map((customer) => customer.id));
    const canViewUnlinked = ['boss', 'admin', 'system_admin'].includes(ctx.user.role);
    const records = (useCoreModel ? coreModel!.ticNoteRecords : db.ticNoteRecords).filter((record) => (record.customerId ? customerIds.has(record.customerId) : canViewUnlinked));
    auditSensitiveFieldAccess(db, ctx.user, {
      module: 'TicNote',
      targetType: '系统',
      targetId: 'GET /api/ticnote/records',
      targetName: 'TicNote听记记录',
      storeId: ctx.user.storeId,
      fields: records.length ? visibleCommunicationSensitiveFields(ctx.user, db, { ticNote: true }) : [],
      recordCount: records.length
    });
    return sendJson(ctx.res, 200, success(listResponse(records.map((record) => sanitizeTicNoteForRole(ctx.user!, record, db)), ctx.query)));
  });

  addRoute('GET', '/api/ticnote/records/:id', (ctx) => {
    if (!ctx.user) return sendJson(ctx.res, 401, failure('UNAUTHORIZED', '未登录', null));
    if (!canViewCommunicationEvidence(ctx.user, db)) return sendJson(ctx.res, 403, failure('FORBIDDEN', '当前角色不能查看TicNote听记详情', null));
    const coreModel = loadCoreOperationsReadModel();
    const useCoreModel = Boolean(coreModel?.customers.length);
    const customers = useCoreModel ? coreModel!.customers : db.customers;
    const records = useCoreModel ? coreModel!.ticNoteRecords : db.ticNoteRecords;
    const record = records.find((item) => item.id === ctx.params.id);
    if (!record) return sendJson(ctx.res, 404, failure('NOT_FOUND', 'TicNote记录不存在', null));
    if (record.customerId && !(useCoreModel ? canAccessCustomerByIdFrom(customers, ctx.user, record.customerId) : canAccessCustomerById(db, ctx.user, record.customerId))) return sendJson(ctx.res, 403, failure('FORBIDDEN', '无权查看该TicNote记录', null));
    const customer = record.customerId ? customers.find((item) => item.id === record.customerId) : undefined;
    auditSensitiveFieldAccess(db, ctx.user, {
      module: 'TicNote',
      targetType: customer ? '客户' : '系统',
      targetId: customer?.id || record.id,
      targetName: customer?.name || record.recordId,
      storeId: customer?.storeId,
      fields: visibleCommunicationSensitiveFields(ctx.user, db, { ticNote: true }),
      recordCount: 1
    });
    return sendJson(ctx.res, 200, success(sanitizeTicNoteForRole(ctx.user, record, db)));
  });

  addRoute('POST', '/api/ticnote/records/:id/link', async (ctx) => {
    if (!ctx.user) return sendJson(ctx.res, 401, failure('UNAUTHORIZED', '未登录', null));
    const body = (ctx.body || {}) as { customerId?: string };
    const result = linkTicNoteRecordToCustomer(db, ctx.user, ctx.params.id, body.customerId);
    if (!result.ok) return sendJson(ctx.res, result.httpStatus, failure(result.errorCode, result.message, null));
    await persistCoreBusinessBatch({ ticNoteRecords: [result.data] });
    return sendJson(ctx.res, 200, success(sanitizeTicNoteForRole(ctx.user, result.data, db)));
  });

  addRoute('POST', '/api/ticnote/records/:id/follow-record', async (ctx) => {
    if (!ctx.user) return sendJson(ctx.res, 401, failure('UNAUTHORIZED', '未登录', null));
    const result = createFollowRecordFromTicNoteRecord(db, ctx.user, ctx.params.id);
    if (!result.ok) return sendJson(ctx.res, result.httpStatus, failure(result.errorCode, result.message, null));
    await persistCoreBusinessBatch({ interactions: [result.data] });
    return sendJson(ctx.res, 200, success(result.data));
  });

  addRoute('POST', '/api/ticnote/records/:id/knowledge', async (ctx) => {
    if (!ctx.user) return sendJson(ctx.res, 401, failure('UNAUTHORIZED', '未登录', null));
    const result = depositTicNoteRecordToKnowledgeBase(db, ctx.user, ctx.params.id);
    if (!result.ok) return sendJson(ctx.res, result.httpStatus, failure(result.errorCode, result.message, null));
    await persistKnowledgeItemBusinessRecord(result.data);
    return sendJson(ctx.res, 200, success(result.data));
  });

  addRoute('POST', '/api/ticnote/records/:id/analyze', async (ctx) => {
    if (!ctx.user) return sendJson(ctx.res, 401, failure('UNAUTHORIZED', '未登录', null));
    const result = await analyzeTicNoteRecordWorkflow(db, ctx.user, ctx.params.id);
    if (!result.ok) return sendJson(ctx.res, result.httpStatus, failure(result.errorCode, result.message, null));
    await persistCoreBusinessBatch({ conversationAnalysisResults: [result.data] });
    return sendJson(ctx.res, 200, success(result.data));
  });

  addRoute('POST', '/api/conversation-analysis/batch-analyze', async (ctx) => {
    if (!ctx.user) return sendJson(ctx.res, 401, failure('UNAUTHORIZED', '未登录', []));
    const body = (ctx.body || {}) as { limit?: number };
    const result = await batchAnalyzeConversationWorkflow(db, ctx.user, body.limit);
    if (!result.ok) return sendJson(ctx.res, result.httpStatus, failure(result.errorCode, result.message, []));
    await persistCoreBusinessBatch({ conversationAnalysisResults: result.data });
    return sendJson(ctx.res, 200, success(result.data));
  });

  addRoute('GET', '/api/conversation-analysis/results', (ctx) => {
    if (!ctx.user) return sendJson(ctx.res, 401, failure('UNAUTHORIZED', '未登录', []));
    const result = getConversationAnalysisResultsWorkflow(db, ctx.user, {
      sourceType: normalizeString(ctx.query.get('sourceType')) as ConversationSourceType,
      customerId: normalizeString(ctx.query.get('customerId')),
      status: normalizeString(ctx.query.get('status')) as ConversationAnalysisStatus
    });
    if (!result.ok) return sendJson(ctx.res, result.httpStatus, failure(result.errorCode, result.message, []));
    return sendJson(ctx.res, 200, success(listResponse(result.data, ctx.query)));
  });

  addRoute('POST', '/api/conversation-analysis/results/:id/apply', async (ctx) => {
    if (!ctx.user) return sendJson(ctx.res, 401, failure('UNAUTHORIZED', '未登录', null));
    const body = (ctx.body || {}) as { action?: ConversationAnalysisApplyAction };
    const action = body.action;
    if (!action || !['task', 'tag', 'knowledge', 'review'].includes(action)) return sendJson(ctx.res, 422, failure('VALIDATION_ERROR', '应用动作不合法', null));
    const result = applyConversationAnalysisResultWorkflow(db, ctx.user, ctx.params.id, action);
    if (!result.ok) return sendJson(ctx.res, result.httpStatus, failure(result.errorCode, result.message, null));
    const analysisResult = (db.conversationAnalysisResults || []).find((item) => item.id === ctx.params.id);
    const createdTask = analysisResult?.appliedTaskId ? db.followTasks.find((task) => task.id === analysisResult.appliedTaskId) : undefined;
    const createdKnowledge = action === 'knowledge' ? result.data as KnowledgeItem : undefined;
    const createdTags = action === 'tag' && Array.isArray(result.data) ? result.data as CustomerTag[] : [];
    const createdReview = action === 'review' ? result.data as SalesActionReview : undefined;
    if (createdKnowledge) await persistKnowledgeItemBusinessRecord(createdKnowledge);
    await persistCoreBusinessBatch({
      conversationAnalysisResults: analysisResult ? [analysisResult] : [],
      followTasks: createdTask ? [createdTask] : [],
      customerTags: createdTags,
      salesActionReviews: createdReview ? [createdReview] : []
    });
    return sendJson(ctx.res, 200, success(result.data));
  });

  addRoute('POST', '/api/conversation-analysis/callback', async (ctx) => {
    const body = (ctx.body || {}) as Record<string, unknown>;
    const configuredToken = process.env.TICNOTE_ANALYSIS_CALLBACK_TOKEN;
    const providedToken = normalizeString(ctx.req.headers['x-conversation-analysis-callback-token']) || normalizeString(body.callbackToken);
    const sourceId = normalizeString(body.sourceId) || normalizeString(body.taskId);
    if (db.systemSettings.mode === 'production' && (!configuredToken || providedToken !== configuredToken)) {
      const event = recordProviderCallbackEvent(db, {
        provider: 'TicNote',
        eventType: 'conversation_analysis',
        eventId: sourceId || undefined,
        relatedId: normalizeString(body.sourceId) || undefined,
        status: 'blocked',
        signatureStatus: 'invalid',
        rawPayload: body,
        errorMessage: '对话分析回调令牌无效'
      });
      await persistCoreBusinessBatch({ providerCallbackEvents: [event] });
      return sendJson(ctx.res, 403, failure('FORBIDDEN', '对话分析回调令牌无效', null));
    }
    const result = handleConversationAnalysisCallbackWorkflow(db, body as never);
    const event = recordProviderCallbackEvent(db, {
      provider: 'TicNote',
      eventType: 'conversation_analysis',
      eventId: sourceId || undefined,
      relatedId: result.ok ? result.data.id : normalizeString(body.sourceId) || undefined,
      status: result.ok ? 'success' : 'failed',
      signatureStatus: db.systemSettings.mode === 'production' ? 'valid' : 'not_required',
      rawPayload: body,
      errorMessage: result.ok ? undefined : result.message
    });
    await persistCoreBusinessBatch({
      conversationAnalysisResults: result.ok ? [result.data] : [],
      providerCallbackEvents: [event]
    });
    if (!result.ok) return sendJson(ctx.res, result.httpStatus, failure(result.errorCode, result.message, null));
    return sendJson(ctx.res, 200, success(result.data));
  }, false);

  addRoute('GET', '/api/follow-tasks', async (ctx) => {
    if (!ctx.user) return sendJson(ctx.res, 401, failure('UNAUTHORIZED', '未登录', []));
    const coreModel = await loadCoreOperationsReadModelAsync();
    const useCoreModel = Boolean(coreModel?.customers.length);
    const customers = useCoreModel ? coreModel!.customers : db.customers;
    let list = useCoreModel ? scopedTasksFrom(coreModel!.followTasks, ctx.user) : scopedTasks(db, ctx.user);
    const status = parseTaskStatus(normalizeString(ctx.query.get('status')));
    const storeId = normalizeString(ctx.query.get('storeId'));
    const salesId = normalizeString(ctx.query.get('salesId'));
    const nodeId = normalizeString(ctx.query.get('nodeId'));
    const keyword = normalizeString(ctx.query.get('keyword'));
    if (status) list = list.filter((task) => task.status === status);
    if (storeId) list = list.filter((task) => task.storeId === storeId);
    if (salesId) list = list.filter((task) => task.assignedSalesId === salesId);
    if (nodeId) list = list.filter((task) => task.nodeId === nodeId);
    if (keyword) {
      list = list.filter((task) => {
        const customer = customers.find((item) => item.id === task.customerId);
        return customer?.name.includes(keyword) || customer?.phone.includes(keyword) || task.source.includes(keyword);
      });
    }
    return sendJson(ctx.res, 200, success(listResponse(list.sort((a, b) => dayjs(a.dueAt).valueOf() - dayjs(b.dueAt).valueOf()), ctx.query)));
  });

  addRoute('GET', '/api/follow-task-context', (ctx) => {
    if (!ctx.user) return sendJson(ctx.res, 401, failure('UNAUTHORIZED', '未登录', null));
    const customers = scopedCustomers(db, ctx.user);
    const customerIds = new Set(customers.map((item) => item.id));
    const storeIds = new Set(customers.map((item) => item.storeId));
    const userIds = new Set(scopedTasks(db, ctx.user).map((task) => task.assignedSalesId));
    if (ctx.user.storeId) storeIds.add(ctx.user.storeId);
    userIds.add(ctx.user.id);
    const users =
      canViewAll(ctx.user)
        ? db.users
        : ctx.user.role === 'store_manager' || ctx.user.role === 'frontdesk'
          ? db.users.filter((user) => user.storeId === ctx.user?.storeId || user.id === ctx.user?.id)
          : db.users.filter((user) => userIds.has(user.id));
    const stores = canViewAll(ctx.user) ? db.stores : db.stores.filter((store) => storeIds.has(store.id));
    return sendJson(ctx.res, 200, success({
      nodes: db.followNodes,
      memberships: db.memberships.filter((item) => customerIds.has(item.customerId)),
      payments: db.paymentOrders.filter((item) => customerIds.has(item.customerId)).map((order) => sanitizePaymentOrderForRole(ctx.user!, order, db)),
      stores,
      users: sanitizeUserListForApi(users)
    }));
  });

  addRoute('GET', '/api/workbench/context', (ctx) => {
    if (!ctx.user) return sendJson(ctx.res, 401, failure('UNAUTHORIZED', '未登录', null));
    const customers = scopedCustomers(db, ctx.user);
    const customerIds = new Set(customers.map((customer) => customer.id));
    const storeIds = new Set(customers.map((customer) => customer.storeId));
    if (ctx.user.storeId) storeIds.add(ctx.user.storeId);
    const canViewAllData = canViewAll(ctx.user);
    const canViewIntegrationLogs = requireRoles(ctx.user, ['boss', 'admin', 'store_manager', 'finance', 'system_admin']);
    const users =
      canViewAllData || ctx.user.role === 'finance'
        ? db.users
        : ctx.user.role === 'store_manager' || ctx.user.role === 'frontdesk'
          ? db.users.filter((user) => user.storeId === ctx.user?.storeId || user.id === ctx.user?.id)
          : db.users.filter((user) => user.id === ctx.user?.id || Boolean(user.storeId && storeIds.has(user.storeId)));
    const orders = db.posOrders.filter((order) => customerIds.has(order.customerId));
    const interactions = canViewCommunicationEvidence(ctx.user, db) ? db.interactions.filter((interaction) => customerIds.has(interaction.customerId)) : [];
    const smsRecords = canViewCommunicationEvidence(ctx.user, db) ? db.smsSendRecords.filter((record) => customerIds.has(record.customerId)) : [];
    const crmMembers = db.crmMembers.filter((member) => canViewAllData || customerIds.has(member.customerId || '') || storeIds.has(member.storeId));
    auditSensitiveFieldAccess(db, ctx.user, {
      module: '客户运营',
      targetType: '系统',
      targetId: 'GET /api/workbench/context',
      targetName: '工作台上下文',
      storeId: ctx.user.storeId,
      fields: uniqueFields([
        orders.length > 0 && canViewFullCustomerContact(ctx.user, db) && '手机号',
        orders.length > 0 && canViewCustomerFinancials(ctx.user, db) && 'POS消费金额/菜品金额',
        crmMembers.length > 0 && !['finance', 'frontdesk'].includes(ctx.user.role) && 'CRM生日/历史备注',
        ...visibleCommunicationSensitiveFields(ctx.user, db, { sms: smsRecords.length > 0, timeline: interactions.length > 0 })
      ]),
      recordCount: orders.length + interactions.length + smsRecords.length + crmMembers.length
    });
    return sendJson(ctx.res, 200, success({
      orders: orders.map((order) => sanitizePosOrderForRole(ctx.user!, order, db)),
      interactions,
      smsRecords: smsRecords.map((record) => sanitizeSmsRecordForRole(ctx.user!, record, db)),
      syncLogs: canViewIntegrationLogs ? db.syncLogs : [],
      crmMembers: crmMembers.map((member) => sanitizeCrmMemberForRole(ctx.user!, member, db)),
      transfers: db.customerTransfers.filter((record) => customerIds.has(record.customerId)),
      stores: canViewAllData || ctx.user.role === 'finance' ? db.stores : db.stores.filter((store) => storeIds.has(store.id)),
      users: sanitizeUserListForApi(users)
    }));
  });

  addRoute('GET', '/api/communications/context', (ctx) => {
    if (!ctx.user) return sendJson(ctx.res, 401, failure('UNAUTHORIZED', '未登录', null));
    if (!canViewCommunicationEvidence(ctx.user, db)) return sendJson(ctx.res, 403, failure('FORBIDDEN', '当前角色不能查看客户沟通证据中心', null));
    const customers = scopedCustomers(db, ctx.user);
    const customerIds = new Set(customers.map((customer) => customer.id));
    const storeIds = new Set(customers.map((customer) => customer.storeId));
    if (ctx.user.storeId) storeIds.add(ctx.user.storeId);
    const canViewAllData = canViewAll(ctx.user);
    const canViewUnmatched = requireRoles(ctx.user, ['boss', 'admin', 'system_admin']);
    const smsTemplateResult = getSmsTemplatesWorkflow(db, ctx.user);
    const wecomMessages = db.wecomMessages.filter((item) => customerIds.has(item.customerId));
    const ticNoteRecords = db.ticNoteRecords.filter((item) => (item.customerId ? customerIds.has(item.customerId) : canViewUnmatched));
    const smsSendRecords = db.smsSendRecords.filter((item) => customerIds.has(item.customerId));
    const interactions = db.interactions.filter((item) => customerIds.has(item.customerId));
    const posOrders = db.posOrders.filter((item) => customerIds.has(item.customerId));
    const paymentOrders = db.paymentOrders.filter((item) => customerIds.has(item.customerId));
    const conversationAnalysisResults = (db.conversationAnalysisResults || []).filter((item) => (item.customerId ? customerIds.has(item.customerId) : canViewUnmatched));
    auditSensitiveFieldAccess(db, ctx.user, {
      module: '客户运营',
      targetType: '系统',
      targetId: 'GET /api/communications/context',
      targetName: '沟通证据中心',
      storeId: ctx.user.storeId,
      fields: uniqueFields([
        ...visibleCustomerSensitiveFields(ctx.user, db),
        posOrders.length > 0 && canViewCustomerFinancials(ctx.user, db) && 'POS消费金额/菜品金额',
        ...visiblePaymentSensitiveFields(ctx.user, db, paymentOrders),
        ...visibleCommunicationSensitiveFields(ctx.user, db, {
          wecom: wecomMessages.length > 0,
          ticNote: ticNoteRecords.length > 0,
          sms: smsSendRecords.length > 0,
          timeline: interactions.length > 0
        })
      ]),
      recordCount: customers.length + wecomMessages.length + ticNoteRecords.length + smsSendRecords.length + interactions.length
    });
    return sendJson(ctx.res, 200, success({
      customers: customers.map((customer) => sanitizeCustomerForRole(ctx.user!, customer, db)),
      users: sanitizeUserListForApi(canViewAllData ? db.users : db.users.filter((user) => user.id === ctx.user?.id || Boolean(user.storeId && storeIds.has(user.storeId)))),
      stores: canViewAllData ? db.stores : db.stores.filter((store) => storeIds.has(store.id)),
      wecomMessages,
      ticNoteRecords: ticNoteRecords.map((record) => sanitizeTicNoteForRole(ctx.user!, record, db)),
      conversationAnalysisResults,
      smsSendRecords: smsSendRecords.map((record) => sanitizeSmsRecordForRole(ctx.user!, record, db)),
      smsTemplates: smsTemplateResult.ok ? smsTemplateResult.templates : [],
      interactions,
      posOrders: posOrders.map((order) => sanitizePosOrderForRole(ctx.user!, order, db)),
      knowledgeItems: db.knowledgeItems,
      memberships: db.memberships.filter((item) => customerIds.has(item.customerId)),
      paymentOrders: paymentOrders.map((order) => sanitizePaymentOrderForRole(ctx.user!, order, db)),
      smsConsents: db.smsConsents.filter((item) => customerIds.has(item.customerId)),
      followNodes: db.followNodes,
      syncLogs: db.syncLogs.filter((log) => ['企业微信', '短信', 'TicNote'].includes(log.provider))
    }));
  });

  addRoute('POST', '/api/follow-tasks', async (ctx) => {
    if (!ctx.user) return sendJson(ctx.res, 401, failure('UNAUTHORIZED', '未登录', null));
    const result = createFollowTaskWorkflow(db, ctx.user, (ctx.body || {}) as Partial<FollowTask>);
    if (!result.ok) return sendJson(ctx.res, result.httpStatus, failure(result.errorCode, result.message, null));
    await persistCoreBusinessBatch({ followTasks: [result.task] });
    return sendJson(ctx.res, 200, success(result.task));
  });

  addRoute('PATCH', '/api/follow-tasks/:id', async (ctx) => {
    if (!ctx.user) return sendJson(ctx.res, 401, failure('UNAUTHORIZED', '未登录', null));
    const result = updateFollowTaskWorkflow(db, ctx.user, ctx.params.id, (ctx.body || {}) as Partial<FollowTask>);
    if (!result.ok) return sendJson(ctx.res, result.httpStatus, failure(result.errorCode, result.message, null));
    await persistCoreBusinessBatch({ followTasks: [result.task] });
    return sendJson(ctx.res, 200, success(result.task));
  });

  addRoute('POST', '/api/follow-tasks/generate', async (ctx) => {
    if (!ctx.user) return sendJson(ctx.res, 401, failure('UNAUTHORIZED', '未登录', []));
    const result = generateServiceFollowTasksWorkflow(db, ctx.user);
    if (!result.ok) return sendJson(ctx.res, result.httpStatus, failure(result.errorCode, result.message, []));
    await persistCoreBusinessBatch({ followTasks: result.tasks });
    return sendJson(ctx.res, 200, success(result.tasks));
  });

  addRoute('GET', '/api/follow-tasks/generation-runs', (ctx) => {
    if (!ctx.user) return sendJson(ctx.res, 401, failure('UNAUTHORIZED', '未登录', []));
    const result = getTaskGenerationRunsWorkflow(db, ctx.user);
    if (!result.ok) return sendJson(ctx.res, result.httpStatus, failure(result.errorCode, result.message, []));
    return sendJson(ctx.res, 200, success(result.runs));
  });

  addRoute('POST', '/api/system/scheduler/task-generation/run', async (ctx) => {
    if (!ctx.user) return sendJson(ctx.res, 401, failure('UNAUTHORIZED', '未登录', null));
    if (!requireRoles(ctx.user, ['boss', 'admin', 'system_admin'])) {
      return sendJson(ctx.res, 403, failure('FORBIDDEN', '当前角色不能触发后端任务调度', null));
    }
    const result = await runLockedTaskGenerationSchedulerAsync(db, { requestedBy: ctx.user, ownerType: 'manual' });
    if (!result.ok) return sendJson(ctx.res, result.httpStatus, failure(result.errorCode, result.message, null));
    return sendJson(ctx.res, 200, success({
      totalGenerated: result.totalGenerated,
      serviceRun: result.service.run,
      membershipRun: result.membership.run,
      serviceTasks: result.service.tasks,
      membershipTasks: result.membership.tasks
    }));
  });

  addRoute('GET', '/api/system/scheduler/task-generation/retries', (ctx) => {
    if (!ctx.user) return sendJson(ctx.res, 401, failure('UNAUTHORIZED', '未登录', []));
    if (!requireRoles(ctx.user, ['boss', 'admin', 'system_admin'])) {
      return sendJson(ctx.res, 403, failure('FORBIDDEN', '当前角色不能查看任务生成重试队列', []));
    }
    return sendJson(ctx.res, 200, success(db.taskGenerationRetryJobs || []));
  });

  addRoute('POST', '/api/system/scheduler/task-generation/retries/run', (ctx) => {
    if (!ctx.user) return sendJson(ctx.res, 401, failure('UNAUTHORIZED', '未登录', null));
    if (!requireRoles(ctx.user, ['boss', 'admin', 'system_admin'])) {
      return sendJson(ctx.res, 403, failure('FORBIDDEN', '当前角色不能处理任务生成重试队列', null));
    }
    const limit = Number((ctx.body as { limit?: number } | undefined)?.limit || 3);
    const result = processDueTaskGenerationRetryJobs(db, Number.isFinite(limit) ? limit : 3);
    return sendJson(ctx.res, 200, success(result));
  });

  addRoute('POST', '/api/follow-tasks/:id/delay', async (ctx) => {
    if (!ctx.user) return sendJson(ctx.res, 401, failure('UNAUTHORIZED', '未登录', null));
    const nextTime = normalizeString((ctx.body as { nextTime?: string } | undefined)?.nextTime);
    const result = delayFollowTaskWorkflow(db, ctx.user, ctx.params.id, nextTime);
    if (!result.ok) return sendJson(ctx.res, result.httpStatus, failure(result.errorCode, result.message, null));
    await persistCoreBusinessBatch({ followTasks: [result.task] });
    return sendJson(ctx.res, 200, success(result.task));
  });

  addRoute('POST', '/api/follow-tasks/:id/manager-action', async (ctx) => {
    if (!ctx.user) return sendJson(ctx.res, 401, failure('UNAUTHORIZED', '未登录', null));
    const result = handleManagerTaskActionWorkflow(db, ctx.user, ctx.params.id, (ctx.body || {}) as { action: '督办销售' | '退回销售处理' | '店长已处理' | '取消任务'; reason: string; nextDueAt?: string });
    if (!result.ok) return sendJson(ctx.res, result.httpStatus, failure(result.errorCode, result.message, null));
    await persistCoreBusinessBatch({
      customers: db.customers.filter((customer) => customer.id === result.task.customerId),
      followTasks: [result.task],
      interactions: [result.interaction]
    });
    return sendJson(ctx.res, 200, success({ task: result.task, interaction: result.interaction }));
  });

  addRoute('POST', '/api/follow-tasks/retry', async (ctx) => {
    if (!ctx.user) return sendJson(ctx.res, 401, failure('UNAUTHORIZED', '未登录', null));
    const result = createManualRetryTaskWorkflow(db, ctx.user, (ctx.body || {}) as { customerId?: string; dueAt?: string });
    if (!result.ok) return sendJson(ctx.res, result.httpStatus, failure(result.errorCode, result.message, null));
    await persistCoreBusinessBatch({ followTasks: [result.task] });
    return sendJson(ctx.res, 200, success(result.task));
  });

  addRoute('GET', '/api/follow-nodes', (ctx) => {
    if (!ctx.user) return sendJson(ctx.res, 401, failure('UNAUTHORIZED', '未登录', []));
    const result = getFollowNodesWorkflow(db, ctx.user);
    if (!result.ok) return sendJson(ctx.res, result.httpStatus, failure(result.errorCode, result.message, []));
    const coreModel = loadCoreOperationsReadModel();
    const useCoreModel = Boolean(coreModel?.customers.length);
    return sendJson(ctx.res, 200, success(useCoreModel ? coreModel!.followNodes : result.data));
  });

  addRoute('POST', '/api/follow-nodes', async (ctx) => {
    if (!ctx.user) return sendJson(ctx.res, 401, failure('UNAUTHORIZED', '未登录', null));
    const result = createFollowNodeWorkflow(db, ctx.user, (ctx.body || {}) as Record<string, unknown>);
    if (!result.ok) return sendJson(ctx.res, result.httpStatus, failure(result.errorCode, result.message, null));
    await persistFollowNodeBusinessRecord(result.data);
    return sendJson(ctx.res, 200, success(result.data));
  });

  addRoute('PATCH', '/api/follow-nodes/:id', async (ctx) => {
    if (!ctx.user) return sendJson(ctx.res, 401, failure('UNAUTHORIZED', '未登录', null));
    const result = updateFollowNodeWorkflow(db, ctx.user, ctx.params.id, (ctx.body || {}) as Record<string, unknown>);
    if (!result.ok) return sendJson(ctx.res, result.httpStatus, failure(result.errorCode, result.message, null));
    await persistFollowNodeBusinessRecord(result.data);
    return sendJson(ctx.res, 200, success(result.data));
  });

  addRoute('POST', '/api/follow-tasks/:id/complete', async (ctx) => {
    if (!ctx.user) return sendJson(ctx.res, 401, failure('UNAUTHORIZED', '未登录', null));
    const body = (ctx.body || {}) as {
      result?: FollowResult;
      channel?: Channel;
      content?: string;
      nextFollowTime?: string;
      ticNoteId?: string;
	      smsTemplateId?: string;
	      smsSendRecordId?: string;
	      skipSmsSend?: boolean;
	      sendChannelMessage?: boolean;
	    };
    const result = await completeFollowTask(db, ctx.user, ctx.params.id, body);
    if (!result.ok) return sendJson(ctx.res, result.httpStatus, failure(result.errorCode, result.message, null));
    await persistCoreBusinessBatch({
      customers: db.customers.filter((customer) => customer.id === result.task.customerId),
      followTasks: [result.task, result.retryTask].filter(Boolean) as FollowTask[],
      interactions: [result.interaction],
      smsSendRecords: result.smsRecord ? [result.smsRecord] : [],
      wecomMessages: result.wecomMessage ? [result.wecomMessage] : []
    });
    return sendJson(ctx.res, 200, success({
      task: result.task,
      interaction: result.interaction,
      retryTask: result.retryTask,
      smsRecord: result.smsRecord,
      wecomMessage: result.wecomMessage
    }));
  });

  addRoute('GET', '/api/memberships', async (ctx) => {
    if (!ctx.user) return sendJson(ctx.res, 401, failure('UNAUTHORIZED', '未登录', []));
    if (ctx.user.role === 'frontdesk') return sendJson(ctx.res, 403, failure('FORBIDDEN', '前台不能进入会员续费管理', []));
    const coreModel = await loadCoreOperationsReadModelAsync();
    const useCoreModel = Boolean(coreModel?.customers.length);
    const customers = useCoreModel ? coreModel!.customers : db.customers;
    let list = useCoreModel ? scopedMembershipsFrom(coreModel!.memberships, customers, ctx.user) : scopedMemberships(db, ctx.user);
    const customerId = normalizeString(ctx.query.get('customerId'));
    const status = parseMembershipStatus(normalizeString(ctx.query.get('status')));
    const storeId = normalizeString(ctx.query.get('storeId'));
    const salesId = normalizeString(ctx.query.get('salesId'));
    const keyword = normalizeString(ctx.query.get('keyword'));
    if (customerId) list = list.filter((item) => item.customerId === customerId);
    if (status) list = list.filter((item) => item.status === status);
    if (storeId) list = list.filter((item) => item.storeId === storeId);
    if (salesId) list = list.filter((item) => item.assignedSalesId === salesId);
    if (keyword) {
      list = list.filter((membership) => {
        const customer = customers.find((item) => item.id === membership.customerId);
        return membership.membershipName.includes(keyword) || Boolean(customer?.name.includes(keyword) || customer?.phone.includes(keyword));
      });
    }
    return sendJson(ctx.res, 200, success(listResponse(list.sort((a, b) => dayjs(a.expireAt).valueOf() - dayjs(b.expireAt).valueOf()), ctx.query)));
  });

  addRoute('GET', '/api/customers/:id/membership', (ctx) => {
    if (!ctx.user) return sendJson(ctx.res, 401, failure('UNAUTHORIZED', '未登录', null));
    const coreModel = loadCoreOperationsReadModel();
    const useCoreModel = Boolean(coreModel?.customers.length);
    const customers = useCoreModel ? coreModel!.customers : db.customers;
    const memberships = useCoreModel ? coreModel!.memberships : db.memberships;
    if (!(useCoreModel ? canAccessCustomerByIdFrom(customers, ctx.user, ctx.params.id) : canAccessCustomerById(db, ctx.user, ctx.params.id))) {
      return sendJson(ctx.res, 403, failure('FORBIDDEN', '无权查看客户会员权益', null));
    }
    const membership = memberships
      .filter((item) => item.customerId === ctx.params.id)
      .sort((a, b) => {
        const activeWeight = (item: Membership) => (['active', 'expiring', 'renewed', 'pending_renewal'].includes(item.status) ? 0 : 1);
        const futureWeight = (item: Membership) => (dayjs(item.expireAt).isAfter(dayjs()) ? 0 : 1);
        return activeWeight(a) - activeWeight(b) || futureWeight(a) - futureWeight(b) || dayjs(a.expireAt).valueOf() - dayjs(b.expireAt).valueOf();
      })[0] || null;
    return sendJson(ctx.res, 200, success(membership));
  });

  addRoute('POST', '/api/memberships', async (ctx) => {
    if (!ctx.user) return sendJson(ctx.res, 401, failure('UNAUTHORIZED', '未登录', null));
    const result = createMembershipWorkflow(db, ctx.user, (ctx.body || {}) as Partial<Membership>);
    if (!result.ok) return sendJson(ctx.res, result.httpStatus, failure(result.errorCode, result.message, null));
    await persistCoreBusinessBatch({ memberships: [result.membership] });
    return sendJson(ctx.res, 200, success(result.membership));
  });

  addRoute('PATCH', '/api/memberships/:id', async (ctx) => {
    if (!ctx.user) return sendJson(ctx.res, 401, failure('UNAUTHORIZED', '未登录', null));
    const result = updateMembershipWorkflow(db, ctx.user, ctx.params.id, (ctx.body || {}) as Partial<Membership>);
    if (!result.ok) return sendJson(ctx.res, result.httpStatus, failure(result.errorCode, result.message, null));
    await persistCoreBusinessBatch({ memberships: [result.membership] });
    return sendJson(ctx.res, 200, success(result.membership));
  });

  addRoute('POST', '/api/memberships/:id/renew', async (ctx) => {
    if (!ctx.user) return sendJson(ctx.res, 401, failure('UNAUTHORIZED', '未登录', null));
    const body = (ctx.body || {}) as { months?: number };
    const result = manualRenewMembershipWorkflow(db, ctx.user, ctx.params.id, body.months || 12);
    if (!result.ok) return sendJson(ctx.res, result.httpStatus, failure(result.errorCode, result.message, null));
    await persistCoreBusinessBatch({ memberships: [result.membership] });
    return sendJson(ctx.res, 200, success(result.membership));
  });

  addRoute('POST', '/api/memberships/expiry-tasks/generate', async (ctx) => {
    if (!ctx.user) return sendJson(ctx.res, 401, failure('UNAUTHORIZED', '未登录', []));
    const result = generateMembershipExpiryTasksWorkflow(db, ctx.user);
    if (!result.ok) return sendJson(ctx.res, result.httpStatus, failure(result.errorCode, result.message, []));
    await persistCoreBusinessBatch({ followTasks: result.tasks });
    return sendJson(ctx.res, 200, success(result.tasks));
  });

  addRoute('GET', '/api/payments', async (ctx) => {
    if (!ctx.user) return sendJson(ctx.res, 401, failure('UNAUTHORIZED', '未登录', []));
    if (ctx.user.role === 'frontdesk') return sendJson(ctx.res, 403, failure('FORBIDDEN', '前台不能查看支付记录', []));
    const coreModel = await loadCoreOperationsReadModelAsync();
    const useCoreModel = Boolean(coreModel?.customers.length);
    const customers = useCoreModel ? coreModel!.customers : db.customers;
    let list = useCoreModel ? scopedPaymentsFrom(coreModel!.paymentOrders, customers, ctx.user) : scopedPayments(db, ctx.user);
    const customerId = normalizeString(ctx.query.get('customerId'));
    const status = parsePaymentStatus(normalizeString(ctx.query.get('status')));
    const storeId = normalizeString(ctx.query.get('storeId'));
    const salesId = normalizeString(ctx.query.get('salesId'));
    if (customerId) list = list.filter((item) => item.customerId === customerId);
    if (status) list = list.filter((item) => item.paymentStatus === status);
    if (storeId) list = list.filter((item) => item.storeId === storeId);
    if (salesId) list = list.filter((item) => item.operatorId === salesId || customers.find((customer) => customer.id === item.customerId)?.salesId === salesId);
    const sorted = list.sort((a, b) => dayjs(b.createdAt).valueOf() - dayjs(a.createdAt).valueOf());
    const targetCustomer = customerId ? customers.find((item) => item.id === customerId) : undefined;
    auditSensitiveFieldAccess(db, ctx.user, {
      module: '支付',
      targetType: customerId ? '客户' : '系统',
      targetId: customerId || 'GET /api/payments',
      targetName: customerId ? targetCustomer?.name : '支付订单列表',
      storeId: customerId ? targetCustomer?.storeId : ctx.user.storeId,
      fields: visiblePaymentSensitiveFields(ctx.user, db, sorted),
      recordCount: sorted.length
    });
    return sendJson(ctx.res, 200, success(listResponse(sorted.map((order) => sanitizePaymentOrderForRole(ctx.user!, order, db)), ctx.query)));
  });

  addRoute('POST', '/api/payments', async (ctx) => {
    if (!ctx.user) return sendJson(ctx.res, 401, failure('UNAUTHORIZED', '未登录', null));
    const result = await createPaymentOrderWorkflow(db, ctx.user, (ctx.body || {}) as CreatePaymentOrderPayload);
    if (!result.ok) return sendJson(ctx.res, result.httpStatus, failure(result.errorCode, result.message, null));
    await persistCoreBusinessBatch({
      paymentOrders: [result.order],
      interactions: interactionsByRelatedIds(db, [result.order.id])
    });
    return sendJson(ctx.res, 200, success(sanitizePaymentOrderForRole(ctx.user, result.order, db)));
  });

  addRoute('POST', '/api/payments/upload', async (ctx) => {
    if (!ctx.user) return sendJson(ctx.res, 401, failure('UNAUTHORIZED', '未登录', null));
    if (!requireRoles(ctx.user, ['boss', 'admin', 'finance', 'system_admin'])) return sendJson(ctx.res, 403, failure('FORBIDDEN', '当前角色不能导入支付订单样本', null));
    const body = (ctx.body || {}) as { fileName?: string; rows?: Record<string, unknown>[] };
    const rawRows = Array.isArray(body.rows) ? body.rows : [];
    if (!validCsvRows(rawRows)) {
      return sendJson(ctx.res, 422, failure('VALIDATION_ERROR', `支付订单CSV行数必须在1-${maxCsvImportRows}行之间`, null));
    }
    const imported = importPaymentRows(db, ctx.user, body.fileName || 'payment-import.csv', rawRows);
    await persistCoreBusinessBatch({
      paymentOrders: imported.importedOrders,
      interactions: imported.importedInteractions
    });
    return sendJson(ctx.res, 200, success({
      fileName: body.fileName || 'payment-import.csv',
      rows: rawRows.length,
      successCount: imported.importedOrders.length,
      failedCount: imported.errorRows.length,
      errorRows: imported.errorRows,
      log: imported.log,
      preview: imported.importedOrders.slice(0, 10).map((order) => sanitizePaymentOrderForRole(ctx.user!, order, db))
    }));
  });

  addRoute('GET', '/api/payments/:id', async (ctx) => {
    if (!ctx.user) return sendJson(ctx.res, 401, failure('UNAUTHORIZED', '未登录', null));
    const coreModel = await loadCoreOperationsReadModelAsync();
    const useCoreModel = Boolean(coreModel?.customers.length);
    const customers = useCoreModel ? coreModel!.customers : db.customers;
    const paymentOrders = useCoreModel ? coreModel!.paymentOrders : db.paymentOrders;
    const order = paymentOrders.find((item) => item.id === ctx.params.id);
    if (!order) return sendJson(ctx.res, 404, failure('NOT_FOUND', '支付订单不存在', null));
    if (ctx.user.role !== 'finance' && !(useCoreModel ? canAccessCustomerByIdFrom(customers, ctx.user, order.customerId) : canAccessCustomerById(db, ctx.user, order.customerId))) {
      return sendJson(ctx.res, 403, failure('FORBIDDEN', '无权查看该支付订单', null));
    }
    const customer = customers.find((item) => item.id === order.customerId);
    auditSensitiveFieldAccess(db, ctx.user, {
      module: '支付',
      targetType: '支付订单',
      targetId: order.id,
      targetName: order.productName,
      storeId: order.storeId || customer?.storeId,
      fields: visiblePaymentSensitiveFields(ctx.user, db, [order]),
      recordCount: 1
    });
    return sendJson(ctx.res, 200, success(sanitizePaymentOrderForRole(ctx.user, order, db)));
  });

  addRoute('POST', '/api/payments/:id/copy-link', (ctx) => {
    if (!ctx.user) return sendJson(ctx.res, 401, failure('UNAUTHORIZED', '未登录', null));
    const order = db.paymentOrders.find((item) => item.id === ctx.params.id);
    if (!order) return sendJson(ctx.res, 404, failure('NOT_FOUND', '支付订单不存在', null));
    const customer = db.customers.find((item) => item.id === order.customerId);
    if (ctx.user.role !== 'finance' && !canAccessCustomerById(db, ctx.user, order.customerId)) {
      const blocked = createSensitiveCopyResult({
        scope: 'payment_link',
        status: 'rejected',
        reason: `${ctx.user.roleName}无权访问该客户的支付链接`,
        watermark: createGovernanceWatermark(ctx.user, '复制支付链接'),
        targetId: order.id
      });
      auditSensitiveCopy(db, ctx.user, blocked, { type: '支付订单', id: order.id, name: order.productName, storeId: order.storeId || customer?.storeId });
      return sendJson(ctx.res, 403, failure('FORBIDDEN', '无权复制该支付链接', blocked));
    }
    const watermark = createGovernanceWatermark(ctx.user, '复制支付链接');
    if (!canViewPaymentUrl(ctx.user, db)) {
      const denied = createSensitiveCopyResult({
        scope: 'payment_link',
        status: 'rejected',
        reason: `${ctx.user.roleName}无权查看或复制支付链接`,
        watermark,
        targetId: order.id
      });
      auditSensitiveCopy(db, ctx.user, denied, { type: '支付订单', id: order.id, name: order.productName, storeId: order.storeId || customer?.storeId });
      return sendJson(ctx.res, 403, failure('FORBIDDEN', '当前角色无权复制支付链接', denied));
    }
    if (!order.paymentUrl) {
      const missing = createSensitiveCopyResult({
        scope: 'payment_link',
        status: 'rejected',
        reason: '该支付订单没有可复制的线上支付链接',
        watermark,
        targetId: order.id
      });
      auditSensitiveCopy(db, ctx.user, missing, { type: '支付订单', id: order.id, name: order.productName, storeId: order.storeId || customer?.storeId });
      return sendJson(ctx.res, 409, failure('CONFLICT', '该支付订单没有可复制的线上支付链接', missing));
    }
    const approved = createSensitiveCopyResult({
      scope: 'payment_link',
      status: 'approved',
      reason: '支付链接复制已通过字段权限和客户范围校验',
      watermark,
      value: order.paymentUrl,
      targetId: order.id
    });
    auditSensitiveCopy(db, ctx.user, approved, { type: '支付订单', id: order.id, name: order.productName, storeId: order.storeId || customer?.storeId });
    return sendJson(ctx.res, 200, success(approved));
  });

  addRoute('GET', '/api/payments/:id/status', async (ctx) => {
    if (!ctx.user) return sendJson(ctx.res, 401, failure('UNAUTHORIZED', '未登录', null));
    const order = db.paymentOrders.find((item) => item.id === ctx.params.id);
    if (!order) return sendJson(ctx.res, 404, failure('NOT_FOUND', '支付订单不存在', null));
    if (ctx.user.role !== 'finance' && !canAccessCustomerById(db, ctx.user, order.customerId)) return sendJson(ctx.res, 403, failure('FORBIDDEN', '无权查看该支付订单', null));
    return sendJson(ctx.res, 200, success(await queryPaymentProviderStatus(order)));
  });

  addRoute('POST', '/api/payments/:id/cancel', async (ctx) => {
    if (!ctx.user) return sendJson(ctx.res, 401, failure('UNAUTHORIZED', '未登录', null));
    const result = cancelPaymentOrderWorkflow(db, ctx.user, ctx.params.id);
    if (!result.ok) return sendJson(ctx.res, result.httpStatus, failure(result.errorCode, result.message, null));
    await persistCoreBusinessBatch({
      paymentOrders: [result.order],
      interactions: interactionsByRelatedIds(db, [result.order.id])
    });
    return sendJson(ctx.res, 200, success(sanitizePaymentOrderForRole(ctx.user, result.order, db)));
  });

  addRoute('POST', '/api/payments/:id/refund', async (ctx) => {
    if (!ctx.user) return sendJson(ctx.res, 401, failure('UNAUTHORIZED', '未登录', null));
    const body = (ctx.body || {}) as { amount?: number };
    const result = refundPaymentOrderWorkflow(db, ctx.user, ctx.params.id, body.amount);
    if (!result.ok) return sendJson(ctx.res, result.httpStatus, failure(result.errorCode, result.message, null));
    await persistCoreBusinessBatch({
      paymentOrders: [result.order],
      interactions: interactionsByRelatedIds(db, [result.order.id])
    });
    return sendJson(ctx.res, 200, success(sanitizePaymentOrderForRole(ctx.user, result.order, db)));
  });

  addRoute('POST', '/api/payments/:id/send-wecom', async (ctx) => {
    if (!ctx.user) return sendJson(ctx.res, 401, failure('UNAUTHORIZED', '未登录', null));
    const result = await sendPaymentLinkByWecomWorkflow(db, ctx.user, ctx.params.id);
    if (!result.ok) return sendJson(ctx.res, result.httpStatus, failure(result.errorCode, result.messageText, result.order ? sanitizePaymentOrderForRole(ctx.user, result.order, db) : null));
    await persistCoreBusinessBatch({
      wecomMessages: [result.message],
      interactions: interactionsByRelatedIds(db, [result.order.id, result.message.id])
    });
    return sendJson(ctx.res, 200, success(sanitizePaymentOrderForRole(ctx.user, result.order, db)));
  });

  addRoute('POST', '/api/payments/:id/send-sms', async (ctx) => {
    if (!ctx.user) return sendJson(ctx.res, 401, failure('UNAUTHORIZED', '未登录', null));
    const result = await sendPaymentLinkBySmsWorkflow(db, ctx.user, ctx.params.id);
    if (!result.ok) {
      await persistCoreBusinessBatch({
        smsSendRecords: result.record ? [result.record] : []
      });
      return sendJson(
        ctx.res,
        result.httpStatus,
        failure(result.errorCode, result.message, { record: result.record, validation: result.validation })
      );
    }
    await persistCoreBusinessBatch({
      smsSendRecords: [result.record],
      interactions: interactionsByRelatedIds(db, [result.record.id])
    });
    return sendJson(ctx.res, 200, success({ record: result.record, validation: result.validation }));
  });

  addRoute('POST', '/api/payments/:id/confirm-offline', async (ctx) => {
    if (!ctx.user) return sendJson(ctx.res, 401, failure('UNAUTHORIZED', '未登录', null));
    const result = confirmOfflinePaymentWorkflow(db, ctx.user, ctx.params.id);
    if (!result.ok) return sendJson(ctx.res, result.httpStatus, failure(result.errorCode, result.message, null));
    await persistCoreBusinessBatch({
      paymentOrders: [result.order],
      memberships: result.order.membershipId ? db.memberships.filter((membership) => membership.id === result.order.membershipId) : [],
      interactions: interactionsByRelatedIds(db, [result.order.id, result.order.membershipId])
    });
    return sendJson(ctx.res, 200, success(sanitizePaymentOrderForRole(ctx.user, result.order, db)));
  });

  addRoute('POST', '/api/payment-provider/callback', async (ctx) => {
    const body = (ctx.body || {}) as { orderId?: string; status?: PaymentStatus; remark?: string; transactionNo?: string; callbackToken?: string };
    const configuredToken = process.env.PAYMENT_CALLBACK_TOKEN;
    const providedToken = normalizeString(ctx.req.headers['x-payment-callback-token']) || normalizeString(body.callbackToken);
    if (db.systemSettings.mode === 'production' && (!configuredToken || providedToken !== configuredToken)) {
      recordProviderCallbackEvent(db, {
        provider: '支付',
        eventType: 'payment_status',
        eventId: normalizeString(body.transactionNo) || undefined,
        relatedId: normalizeString(body.orderId) || undefined,
        status: 'blocked',
        signatureStatus: 'invalid',
        rawPayload: body,
        errorMessage: '支付回调令牌无效'
      });
      return sendJson(ctx.res, 403, failure('FORBIDDEN', '支付回调令牌无效', null));
    }
    const orderId = normalizeString(body.orderId);
    if (!orderId) {
      recordProviderCallbackEvent(db, {
        provider: '支付',
        eventType: 'payment_status',
        eventId: normalizeString(body.transactionNo) || undefined,
        status: 'failed',
        signatureStatus: db.systemSettings.mode === 'production' ? 'valid' : 'not_required',
        rawPayload: body,
        errorMessage: '支付订单不能为空'
      });
      return sendJson(ctx.res, 422, failure('VALIDATION_ERROR', '支付订单不能为空', null));
    }
    const status = parsePaymentStatus(body.status || '') || 'success';
    const result = applyPaymentProviderCallbackWorkflow(db, orderId, status, body.remark, normalizeString(body.transactionNo) || undefined);
    const event = recordProviderCallbackEvent(db, {
      provider: '支付',
      eventType: 'payment_status',
      eventId: normalizeString(body.transactionNo) || undefined,
      relatedId: orderId,
      status: result.ok ? 'success' : 'failed',
      signatureStatus: db.systemSettings.mode === 'production' ? 'valid' : 'not_required',
      rawPayload: body,
      errorMessage: result.ok ? undefined : result.message
    });
    if (!result.ok) {
      await persistCoreBusinessBatch({ providerCallbackEvents: [event] });
      return sendJson(ctx.res, result.httpStatus, failure(result.errorCode, result.message, null));
    }
    await persistCoreBusinessBatch({
      paymentOrders: [result.order],
      memberships: result.order.membershipId ? db.memberships.filter((membership) => membership.id === result.order.membershipId) : [],
      interactions: interactionsByRelatedIds(db, [result.order.id, result.order.membershipId]),
      providerCallbackEvents: [event]
    });
    return sendJson(ctx.res, 200, success(result.order));
  }, false);

  addRoute('GET', '/api/sms/config', (ctx) => {
    if (!ctx.user) return sendJson(ctx.res, 401, failure('UNAUTHORIZED', '未登录', null));
    const result = getSmsConfigWorkflow(db, ctx.user);
    if (!result.ok) return sendJson(ctx.res, result.httpStatus, failure(result.errorCode, result.message, null));
    return sendJson(ctx.res, 200, success(result.config));
  });

  addRoute('PUT', '/api/sms/config', (ctx) => {
    if (!ctx.user) return sendJson(ctx.res, 401, failure('UNAUTHORIZED', '未登录', null));
    const result = saveSmsConfigWorkflow(db, ctx.user, (ctx.body || {}) as never);
    if (!result.ok) return sendJson(ctx.res, result.httpStatus, failure(result.errorCode, result.message, null));
    return sendJson(ctx.res, 200, success(result.config));
  });

  addRoute('POST', '/api/sms/test', async (ctx) => {
    if (!ctx.user) return sendJson(ctx.res, 401, failure('UNAUTHORIZED', '未登录', null));
    const result = await testSmsConnectionWorkflow(db, ctx.user);
    if (!result.ok) return sendJson(ctx.res, result.httpStatus, failure(result.errorCode, result.message, null));
    return sendJson(ctx.res, 200, success(result.result));
  });

  addRoute('GET', '/api/sms/templates', (ctx) => {
    if (!ctx.user) return sendJson(ctx.res, 401, failure('UNAUTHORIZED', '未登录', []));
    const result = getSmsTemplatesWorkflow(db, ctx.user);
    if (!result.ok) return sendJson(ctx.res, result.httpStatus, failure(result.errorCode, result.message, []));
    const coreModel = loadCoreOperationsReadModel();
    const useCoreModel = Boolean(coreModel?.customers.length);
    return sendJson(ctx.res, 200, success(useCoreModel ? visibleSmsTemplatesFromCore(coreModel!, ctx.user) : result.templates));
  });

  addRoute('POST', '/api/sms/templates', (ctx) => {
    if (!ctx.user) return sendJson(ctx.res, 401, failure('UNAUTHORIZED', '未登录', null));
    const result = createSmsTemplateWorkflow(db, ctx.user, (ctx.body || {}) as never);
    if (!result.ok) return sendJson(ctx.res, result.httpStatus, failure(result.errorCode, result.message, null));
    return sendJson(ctx.res, 200, success(result.template));
  });

  addRoute('PATCH', '/api/sms/templates/:id', (ctx) => {
    if (!ctx.user) return sendJson(ctx.res, 401, failure('UNAUTHORIZED', '未登录', null));
    const result = updateSmsTemplateWorkflow(db, ctx.user, ctx.params.id, (ctx.body || {}) as never);
    if (!result.ok) return sendJson(ctx.res, result.httpStatus, failure(result.errorCode, result.message, null));
    return sendJson(ctx.res, 200, success(result.template));
  });

  addRoute('POST', '/api/sms/templates/:id/disable', (ctx) => {
    if (!ctx.user) return sendJson(ctx.res, 401, failure('UNAUTHORIZED', '未登录', null));
    const result = disableSmsTemplateWorkflow(db, ctx.user, ctx.params.id);
    if (!result.ok) return sendJson(ctx.res, result.httpStatus, failure(result.errorCode, result.message, null));
    return sendJson(ctx.res, 200, success(result.template));
  });

  addRoute('POST', '/api/sms/preview', (ctx) => {
    if (!ctx.user) return sendJson(ctx.res, 401, failure('UNAUTHORIZED', '未登录', ''));
    const body = (ctx.body || {}) as { templateId?: string; customerId?: string; context?: TemplateContext };
    const result = previewSmsTemplateWorkflow(db, ctx.user, body.templateId, body.customerId, body.context || {});
    if (!result.ok) return sendJson(ctx.res, result.httpStatus, failure(result.errorCode, result.message, ''));
    return sendJson(ctx.res, 200, success(result.content));
  });

  addRoute('POST', '/api/sms/send', async (ctx) => {
    if (!ctx.user) return sendJson(ctx.res, 401, failure('UNAUTHORIZED', '未登录', null));
    const body = (ctx.body || {}) as { customerId?: string; templateId?: string; content?: string; variables?: Record<string, string | number | boolean | undefined>; taskId?: string };
    const result = await sendSmsMessageWorkflow(db, ctx.user, body);
    if (!result.ok) {
      await persistCoreBusinessBatch({ smsSendRecords: result.record ? [result.record] : [] });
      return sendJson(ctx.res, result.httpStatus, failure(result.errorCode, result.message, { record: result.record, validation: result.validation }));
    }
    await persistCoreBusinessBatch({
      smsSendRecords: [result.record],
      interactions: interactionsByRelatedIds(db, [result.record.id])
    });
    return sendJson(ctx.res, 200, success({ record: result.record, validation: result.validation }));
  });

  addRoute('POST', '/api/sms/batch-send', async (ctx) => {
    if (!ctx.user) return sendJson(ctx.res, 401, failure('UNAUTHORIZED', '未登录', []));
    const body = (ctx.body || {}) as { customerIds?: string[]; templateId?: string; context?: TemplateContext };
    const result = await batchSendSmsTemplateWorkflow(db, ctx.user, body);
    if (!result.ok) return sendJson(ctx.res, result.httpStatus, failure(result.errorCode, result.message, []));
    await persistCoreBusinessBatch({
      smsSendRecords: result.records.map((item) => item.record),
      interactions: interactionsByRelatedIds(db, result.records.map((item) => item.record.id))
    });
    return sendJson(ctx.res, 200, success(result.records));
  });

  addRoute('POST', '/api/sms/upload', async (ctx) => {
    if (!ctx.user) return sendJson(ctx.res, 401, failure('UNAUTHORIZED', '未登录', null));
    if (!requireRoles(ctx.user, ['boss', 'admin', 'system_admin'])) return sendJson(ctx.res, 403, failure('FORBIDDEN', '当前角色不能导入短信触达样本', null));
    const body = (ctx.body || {}) as { fileName?: string; rows?: Record<string, unknown>[] };
    const rawRows = Array.isArray(body.rows) ? body.rows : [];
    if (!validCsvRows(rawRows)) {
      return sendJson(ctx.res, 422, failure('VALIDATION_ERROR', `短信触达CSV行数必须在1-${maxCsvImportRows}行之间`, null));
    }
    const imported = importSmsRows(db, ctx.user, body.fileName || 'sms-import.csv', rawRows);
    await persistCoreBusinessBatch({
      smsSendRecords: imported.importedRecords,
      interactions: imported.importedInteractions
    });
    return sendJson(ctx.res, 200, success({
      fileName: body.fileName || 'sms-import.csv',
      rows: rawRows.length,
      successCount: imported.importedRecords.length,
      failedCount: imported.errorRows.length,
      errorRows: imported.errorRows,
      log: imported.log,
      preview: imported.importedRecords.slice(0, 10).map((record) => sanitizeSmsRecordForRole(ctx.user!, record, db))
    }));
  });

  addRoute('GET', '/api/sms/records', async (ctx) => {
    if (!ctx.user) return sendJson(ctx.res, 401, failure('UNAUTHORIZED', '未登录', []));
    if (!canViewCommunicationEvidence(ctx.user, db)) return sendJson(ctx.res, 403, failure('FORBIDDEN', '当前角色不能查看短信触达记录', []));
    const coreModel = await loadCoreOperationsReadModelAsync();
    const useCoreModel = Boolean(coreModel?.customers.length);
    const customers = useCoreModel ? coreModel!.customers : db.customers;
    let list = useCoreModel ? scopedSmsRecordsFrom(coreModel!.smsSendRecords, customers, ctx.user, db) : scopedSmsRecords(db, ctx.user);
    const customerId = normalizeString(ctx.query.get('customerId'));
    const status = normalizeString(ctx.query.get('status'));
    if (customerId) list = list.filter((item) => item.customerId === customerId);
    if (status) list = list.filter((item) => item.status === status);
    const sorted = list.sort((a, b) => dayjs(b.createdAt).valueOf() - dayjs(a.createdAt).valueOf());
    const customer = customerId ? customers.find((item) => item.id === customerId) : undefined;
    auditSensitiveFieldAccess(db, ctx.user, {
      module: '短信',
      targetType: customer ? '客户' : '系统',
      targetId: customer?.id || 'GET /api/sms/records',
      targetName: customer?.name || '短信发送记录',
      storeId: customer?.storeId || ctx.user.storeId,
      fields: sorted.length ? visibleCommunicationSensitiveFields(ctx.user, db, { sms: true }) : [],
      recordCount: sorted.length
    });
    return sendJson(ctx.res, 200, success(listResponse(sorted.map((record) => sanitizeSmsRecordForRole(ctx.user!, record, db)), ctx.query)));
  });

  addRoute('GET', '/api/sms/consents', (ctx) => {
    if (!ctx.user) return sendJson(ctx.res, 401, failure('UNAUTHORIZED', '未登录', []));
    if (!canViewCommunicationEvidence(ctx.user, db)) return sendJson(ctx.res, 403, failure('FORBIDDEN', '当前角色不能查看短信授权', []));
    const customerIds = new Set(scopedCustomers(db, ctx.user).map((customer) => customer.id));
    const consents = db.smsConsents.filter((consent) => customerIds.has(consent.customerId));
    auditSensitiveFieldAccess(db, ctx.user, {
      module: '短信',
      targetType: '系统',
      targetId: 'GET /api/sms/consents',
      targetName: '短信授权记录',
      storeId: ctx.user.storeId,
      fields: consents.length && canViewFullCustomerContact(ctx.user, db) ? ['手机号'] : [],
      recordCount: consents.length
    });
    return sendJson(ctx.res, 200, success(consents.map((consent) => ({
      ...consent,
      phone: formatPhoneForRole(ctx.user!, consent.phone, db)
    }))));
  });

  addRoute('GET', '/api/sms/status/:id', async (ctx) => {
    if (!ctx.user) return sendJson(ctx.res, 401, failure('UNAUTHORIZED', '未登录', null));
    if (!canViewCommunicationEvidence(ctx.user, db)) return sendJson(ctx.res, 403, failure('FORBIDDEN', '当前角色不能查看短信状态', null));
    const coreModel = await loadCoreOperationsReadModelAsync();
    const useCoreModel = Boolean(coreModel?.customers.length);
    const customers = useCoreModel ? coreModel!.customers : db.customers;
    const records = useCoreModel ? coreModel!.smsSendRecords : db.smsSendRecords;
    const record = records.find((item) => item.id === ctx.params.id);
    if (!record) return sendJson(ctx.res, 404, failure('NOT_FOUND', '短信记录不存在', null));
    if (!(useCoreModel ? canAccessCustomerByIdFrom(customers, ctx.user, record.customerId) : canAccessCustomerById(db, ctx.user, record.customerId))) {
      return sendJson(ctx.res, 403, failure('FORBIDDEN', '无权查看短信记录', null));
    }
    const customer = customers.find((item) => item.id === record.customerId);
    auditSensitiveFieldAccess(db, ctx.user, {
      module: '短信',
      targetType: customer ? '客户' : '短信',
      targetId: customer?.id || record.id,
      targetName: customer?.name || record.id,
      storeId: customer?.storeId || record.storeId,
      fields: visibleCommunicationSensitiveFields(ctx.user, db, { sms: true }),
      recordCount: 1
    });
    return sendJson(ctx.res, 200, success(sanitizeSmsRecordForRole(ctx.user, record, db)));
  });

  addRoute('GET', '/api/sms/callback-logs', async (ctx) => {
    if (!ctx.user) return sendJson(ctx.res, 401, failure('UNAUTHORIZED', '未登录', []));
    if (!canViewCommunicationEvidence(ctx.user, db)) return sendJson(ctx.res, 403, failure('FORBIDDEN', '当前角色不能查看短信回调日志', []));
    const sqliteEvents = (await loadOperationalEvidenceReadModelAsync())?.providerCallbackEvents;
    return sendJson(ctx.res, 200, success({
      syncLogs: db.syncLogs.filter((log) => log.provider === '短信'),
      callbackEvents: (sqliteEvents || db.providerCallbackEvents || []).filter((event) => event.provider === '短信')
    }));
  });

  addRoute('POST', '/api/sms/provider-callback', async (ctx) => {
    const body = (ctx.body || {}) as {
      recordId?: string;
      providerMessageId?: string;
      status?: SmsStatus;
      failureReason?: string;
      callbackToken?: string;
    };
    const configuredToken = process.env.SMS_CALLBACK_TOKEN;
    const providedToken = normalizeString(ctx.req.headers['x-sms-callback-token']) || normalizeString(body.callbackToken);
    if (db.systemSettings.mode === 'production' && (!configuredToken || providedToken !== configuredToken)) {
      recordProviderCallbackEvent(db, {
        provider: '短信',
        eventType: 'sms_status',
        eventId: normalizeString(body.providerMessageId) || normalizeString(body.recordId) || undefined,
        relatedId: normalizeString(body.recordId) || undefined,
        status: 'blocked',
        signatureStatus: 'invalid',
        rawPayload: body,
        errorMessage: '短信回调令牌无效'
      });
      return sendJson(ctx.res, 403, failure('FORBIDDEN', '短信回调令牌无效', null));
    }
    const status = parseSmsStatus(body.status || '');
    if (!status) {
      recordProviderCallbackEvent(db, {
        provider: '短信',
        eventType: 'sms_status',
        eventId: normalizeString(body.providerMessageId) || normalizeString(body.recordId) || undefined,
        relatedId: normalizeString(body.recordId) || undefined,
        status: 'failed',
        signatureStatus: db.systemSettings.mode === 'production' ? 'valid' : 'not_required',
        rawPayload: body,
        errorMessage: '短信状态不合法'
      });
      return sendJson(ctx.res, 422, failure('VALIDATION_ERROR', '短信状态不合法', null));
    }
    const record = db.smsSendRecords.find((item) => item.id === body.recordId || item.providerMessageId === body.providerMessageId);
    if (record) {
      record.status = status;
      record.failureReason = body.failureReason || record.failureReason;
      if (status === 'delivered') record.deliveredAt = dayjs().format('YYYY-MM-DD HH:mm:ss');
      if (['sent', 'delivered'].includes(status) && !record.sentAt) record.sentAt = dayjs().format('YYYY-MM-DD HH:mm:ss');
    }
    const event = recordProviderCallbackEvent(db, {
      provider: '短信',
      eventType: 'sms_status',
      eventId: normalizeString(body.providerMessageId) || normalizeString(body.recordId) || undefined,
      relatedId: record?.id || normalizeString(body.recordId) || undefined,
      status: record ? 'success' : 'failed',
      signatureStatus: db.systemSettings.mode === 'production' ? 'valid' : 'not_required',
      rawPayload: body,
      errorMessage: record ? undefined : '短信记录不存在'
    });
    await persistCoreBusinessBatch({
      smsSendRecords: record ? [record] : [],
      providerCallbackEvents: [event]
    });
    if (!record) return sendJson(ctx.res, 404, failure('NOT_FOUND', '短信记录不存在', null));
    return sendJson(ctx.res, 200, success(record));
  }, false);

  addRoute('GET', '/api/sms/blacklist', (ctx) => {
    if (!ctx.user) return sendJson(ctx.res, 401, failure('UNAUTHORIZED', '未登录', []));
    if (!canViewCommunicationEvidence(ctx.user, db)) return sendJson(ctx.res, 403, failure('FORBIDDEN', '当前角色不能查看短信黑名单', []));
    const list = db.smsConsents.filter((item) => item.blacklisted && canAccessCustomerById(db, ctx.user!, item.customerId));
    auditSensitiveFieldAccess(db, ctx.user, {
      module: '短信',
      targetType: '系统',
      targetId: 'GET /api/sms/blacklist',
      targetName: '短信黑名单',
      storeId: ctx.user.storeId,
      fields: list.length && canViewFullCustomerContact(ctx.user, db) ? ['手机号'] : [],
      recordCount: list.length
    });
    return sendJson(ctx.res, 200, success(listResponse(list.map((consent) => ({
      ...consent,
      phone: formatPhoneForRole(ctx.user!, consent.phone, db)
    })), ctx.query)));
  });

  addRoute('POST', '/api/sms/blacklist', async (ctx) => {
    if (!ctx.user) return sendJson(ctx.res, 401, failure('UNAUTHORIZED', '未登录', null));
    const body = (ctx.body || {}) as { customerId?: string; reason?: string };
    const result = addSmsBlacklistWorkflow(db, ctx.user, body.customerId, body.reason || '手动加入黑名单');
    if (!result.ok) return sendJson(ctx.res, result.httpStatus, failure(result.errorCode, result.message, null));
    await persistCoreBusinessBatch({ smsConsents: result.consent ? [result.consent] : [] });
    return sendJson(ctx.res, 200, success(result.consent));
  });

  addRoute('POST', '/api/sms/blacklist/:customerId/remove', async (ctx) => {
    if (!ctx.user) return sendJson(ctx.res, 401, failure('UNAUTHORIZED', '未登录', null));
    const result = removeSmsBlacklistWorkflow(db, ctx.user, ctx.params.customerId);
    if (!result.ok) return sendJson(ctx.res, result.httpStatus, failure(result.errorCode, result.message, null));
    await persistCoreBusinessBatch({ smsConsents: result.consent ? [result.consent] : [] });
    return sendJson(ctx.res, 200, success(result.consent));
  });

  addRoute('GET', '/api/ai/suggestions', async (ctx) => {
    if (!ctx.user) return sendJson(ctx.res, 401, failure('UNAUTHORIZED', '未登录', null));
    const customerId = normalizeString(ctx.query.get('customerId'));
    const taskId = normalizeString(ctx.query.get('taskId'));
    const result = await getAiSuggestionWorkflowAsync(db, ctx.user, customerId, taskId || undefined);
    if (!result.ok) return sendJson(ctx.res, result.httpStatus, failure(result.errorCode, result.message, null));
    return sendJson(ctx.res, 200, success(result.data));
  });

  addRoute('GET', '/api/ai/assistant/overview', (ctx) => {
    if (!ctx.user) return sendJson(ctx.res, 401, failure('UNAUTHORIZED', '未登录', null));
    const result = getAiAssistantOverviewWorkflow(db, ctx.user);
    if (!result.ok) return sendJson(ctx.res, result.httpStatus, failure(result.errorCode, result.message, null));
    return sendJson(ctx.res, 200, success(result.data));
  });

  addRoute('POST', '/api/ai/assistant', async (ctx) => {
    if (!ctx.user) return sendJson(ctx.res, 401, failure('UNAUTHORIZED', '未登录', null));
    const body = (ctx.body || {}) as { question?: string };
    const question = normalizeString(body.question);
    const result = await askAiAssistantWorkflowAsync(db, ctx.user, question);
    if (!result.ok) return sendJson(ctx.res, result.httpStatus, failure(result.errorCode, result.message, null));
    return sendJson(ctx.res, 200, success(result.data));
  });

  addRoute('GET', '/api/sales-kpi/snapshots', (ctx) => {
    if (!ctx.user) return sendJson(ctx.res, 401, failure('UNAUTHORIZED', '未登录', []));
    const snapshots = salesInScope(db, ctx.user).map((sales) => buildSalesKpiSnapshot(db, sales)).sort((a, b) => a.totalScore - b.totalScore);
    return sendJson(ctx.res, 200, success(snapshots));
  });

  addRoute('GET', '/api/sales-kpi/snapshots/:salesId', (ctx) => {
    if (!ctx.user) return sendJson(ctx.res, 401, failure('UNAUTHORIZED', '未登录', null));
    const sales = salesInScope(db, ctx.user).find((item) => item.id === ctx.params.salesId);
    if (!sales) return sendJson(ctx.res, 404, failure('NOT_FOUND', '销售不存在或无权查看', null));
    return sendJson(ctx.res, 200, success(buildSalesKpiSnapshot(db, sales)));
  });

  addRoute('GET', '/api/sales-kpi/summary', (ctx) => {
    if (!ctx.user) return sendJson(ctx.res, 401, failure('UNAUTHORIZED', '未登录', null));
    const snapshots = salesInScope(db, ctx.user).map((sales) => buildSalesKpiSnapshot(db, sales));
    const riskSales = snapshots.filter((item) => item.riskLevel !== '达标').length;
    const avgScore = snapshots.length ? Math.round(snapshots.reduce((sum, item) => sum + item.totalScore, 0) / snapshots.length) : 0;
    const renewGap = snapshots.reduce((sum, item) => sum + (item.metrics.find((metric) => metric.key === 'renewAmount')?.gap || 0), 0);
    const trainingCount = snapshots.filter((item) => item.suggestedTrainingScenarioIds.length > 0).length;
    return sendJson(ctx.res, 200, success({ salesCount: snapshots.length, riskSales, avgScore, renewGap, trainingCount }));
  });

  addRoute('GET', '/api/sales-kpi/training-tasks', (ctx) => {
    if (!ctx.user) return sendJson(ctx.res, 401, failure('UNAUTHORIZED', '未登录', []));
    const snapshots = salesInScope(db, ctx.user).map((sales) => buildSalesKpiSnapshot(db, sales));
    return sendJson(ctx.res, 200, success(buildTrainingTasks(db, snapshots).sort((a, b) => (a.priority === '高' ? -1 : b.priority === '高' ? 1 : 0))));
  });

  addRoute('GET', '/api/ai-coach/reviews', (ctx) => {
    if (!ctx.user) return sendJson(ctx.res, 401, failure('UNAUTHORIZED', '未登录', []));
    const result = getSalesActionReviewsWorkflow(db, ctx.user);
    if (!result.ok) return sendJson(ctx.res, result.httpStatus, failure(result.errorCode, result.message, []));
    return sendJson(ctx.res, 200, success(result.data));
  });

  addRoute('GET', '/api/ai-coach/reviews/:id', (ctx) => {
    if (!ctx.user) return sendJson(ctx.res, 401, failure('UNAUTHORIZED', '未登录', null));
    const result = getSalesActionReviewWorkflow(db, ctx.user, ctx.params.id);
    if (!result.ok) return sendJson(ctx.res, result.httpStatus, failure(result.errorCode, result.message, null));
    return sendJson(ctx.res, 200, success(result.data));
  });

  addRoute('GET', '/api/ai-coach/profiles', (ctx) => {
    if (!ctx.user) return sendJson(ctx.res, 401, failure('UNAUTHORIZED', '未登录', []));
    const salesIds = new Set(salesInScope(db, ctx.user).map((item) => item.id));
    return sendJson(ctx.res, 200, success(db.salesCapabilityProfiles.filter((profile) => salesIds.has(profile.salesId))));
  });

  addRoute('GET', '/api/ai-coach/scenarios', (ctx) => {
    if (!ctx.user) return sendJson(ctx.res, 401, failure('UNAUTHORIZED', '未登录', []));
    return sendJson(ctx.res, 200, success(db.trainingScenarios.filter((item) => item.enabled)));
  });

  addRoute('GET', '/api/ai-coach/customer-tags', (ctx) => {
    if (!ctx.user) return sendJson(ctx.res, 401, failure('UNAUTHORIZED', '未登录', []));
    const customerId = normalizeString(ctx.query.get('customerId'));
    const result = getCustomerTagsWorkflow(db, ctx.user, customerId);
    if (!result.ok) return sendJson(ctx.res, result.httpStatus, failure(result.errorCode, result.message, []));
    return sendJson(ctx.res, 200, success(result.data));
  });

  addRoute('PUT', '/api/ai-coach/customer-tags/:id', async (ctx) => {
    if (!ctx.user) return sendJson(ctx.res, 401, failure('UNAUTHORIZED', '未登录', null));
    const result = updateCustomerTagWorkflow(db, ctx.user, ctx.params.id, (ctx.body || {}) as never);
    if (!result.ok) return sendJson(ctx.res, result.httpStatus, failure(result.errorCode, result.message, null));
    await persistCoreBusinessBatch({ customerTags: [result.data] });
    return sendJson(ctx.res, 200, success(result.data));
  });

  addRoute('GET', '/api/ai-coach/node-metrics', (ctx) => {
    if (!ctx.user) return sendJson(ctx.res, 401, failure('UNAUTHORIZED', '未登录', []));
    const result = getNodeMetricsWorkflow(db, ctx.user);
    if (!result.ok) return sendJson(ctx.res, result.httpStatus, failure(result.errorCode, result.message, []));
    return sendJson(ctx.res, 200, success(result.data));
  });

  addRoute('POST', '/api/ai-coach/reviews/generate', async (ctx) => {
    if (!ctx.user) return sendJson(ctx.res, 401, failure('UNAUTHORIZED', '未登录', null));
    const body = (ctx.body || {}) as { taskId?: string };
    const result = generateSalesActionReviewWorkflow(db, ctx.user, body.taskId);
    if (!result.ok) return sendJson(ctx.res, result.httpStatus, failure(result.errorCode, result.message, null));
    await persistCoreBusinessBatch({ salesActionReviews: [result.data] });
    return sendJson(ctx.res, 200, success(result.data));
  });

  addRoute('POST', '/api/ai-coach/reviews/:id/review', async (ctx) => {
    if (!ctx.user) return sendJson(ctx.res, 401, failure('UNAUTHORIZED', '未登录', null));
    const result = reviewSalesActionReviewWorkflow(db, ctx.user, ctx.params.id, (ctx.body || {}) as never);
    if (!result.ok) return sendJson(ctx.res, result.httpStatus, failure(result.errorCode, result.message, null));
    await persistCoreBusinessBatch({ salesActionReviews: [result.data] });
    return sendJson(ctx.res, 200, success(result.data));
  });

  addRoute('POST', '/api/ai-coach/reviews/:id/appeal', async (ctx) => {
    if (!ctx.user) return sendJson(ctx.res, 401, failure('UNAUTHORIZED', '未登录', null));
    const result = appealSalesActionReviewWorkflow(db, ctx.user, ctx.params.id, (ctx.body || {}) as never);
    if (!result.ok) return sendJson(ctx.res, result.httpStatus, failure(result.errorCode, result.message, null));
    await persistCoreBusinessBatch({ salesActionReviews: [result.data] });
    return sendJson(ctx.res, 200, success(result.data));
  });

  addRoute('POST', '/api/ai-coach/reviews/:id/appeal/resolve', async (ctx) => {
    if (!ctx.user) return sendJson(ctx.res, 401, failure('UNAUTHORIZED', '未登录', null));
    const result = resolveSalesActionReviewAppealWorkflow(db, ctx.user, ctx.params.id, (ctx.body || {}) as never);
    if (!result.ok) return sendJson(ctx.res, result.httpStatus, failure(result.errorCode, result.message, null));
    await persistCoreBusinessBatch({ salesActionReviews: [result.data] });
    return sendJson(ctx.res, 200, success(result.data));
  });

  addRoute('GET', '/api/ai-coach/summary', (ctx) => {
    if (!ctx.user) return sendJson(ctx.res, 401, failure('UNAUTHORIZED', '未登录', null));
    const salesIds = new Set(salesInScope(db, ctx.user).map((item) => item.id));
    const reviews = db.salesActionReviews.filter((review) => salesIds.has(review.salesId));
    const profiles = db.salesCapabilityProfiles.filter((profile) => salesIds.has(profile.salesId));
    const lowScore = reviews.filter((review) => review.score < 75).length;
    const avgScore = reviews.length ? Math.round(reviews.reduce((sum, item) => sum + item.score, 0) / reviews.length) : 0;
    return sendJson(ctx.res, 200, success({
      reviewCount: reviews.length,
      avgScore,
      lowScore,
      trainingSalesCount: profiles.filter((profile) => profile.weaknesses.length > 0).length,
      activeScenarios: db.trainingScenarios.filter((item) => item.enabled).length
    }));
  });

  addRoute('GET', '/api/ai-coach/training-tasks', (ctx) => {
    if (!ctx.user) return sendJson(ctx.res, 401, failure('UNAUTHORIZED', '未登录', []));
    const snapshots = salesInScope(db, ctx.user).map((sales) => buildSalesKpiSnapshot(db, sales));
    return sendJson(ctx.res, 200, success(buildTrainingTasks(db, snapshots)));
  });

  addRoute('GET', '/api/script-templates', (ctx) => {
    if (!ctx.user) return sendJson(ctx.res, 401, failure('UNAUTHORIZED', '未登录', []));
    const result = getScriptTemplatesWorkflow(db, ctx.user);
    if (!result.ok) return sendJson(ctx.res, result.httpStatus, failure(result.errorCode, result.message, []));
    const coreModel = loadCoreOperationsReadModel();
    const useCoreModel = Boolean(coreModel?.customers.length);
    return sendJson(ctx.res, 200, success(useCoreModel ? visibleScriptTemplatesFromCore(coreModel!, ctx.user) : result.data));
  });

  addRoute('POST', '/api/script-templates', async (ctx) => {
    if (!ctx.user) return sendJson(ctx.res, 401, failure('UNAUTHORIZED', '未登录', null));
    const result = createScriptTemplateWorkflow(db, ctx.user, (ctx.body || {}) as Record<string, unknown>);
    if (!result.ok) return sendJson(ctx.res, result.httpStatus, failure(result.errorCode, result.message, null));
    await persistScriptTemplateBusinessRecord(result.data);
    return sendJson(ctx.res, 200, success(result.data));
  });

  addRoute('PATCH', '/api/script-templates/:id', async (ctx) => {
    if (!ctx.user) return sendJson(ctx.res, 401, failure('UNAUTHORIZED', '未登录', null));
    const result = updateScriptTemplateWorkflow(db, ctx.user, ctx.params.id, (ctx.body || {}) as Record<string, unknown>);
    if (!result.ok) return sendJson(ctx.res, result.httpStatus, failure(result.errorCode, result.message, null));
    await persistScriptTemplateBusinessRecord(result.data);
    return sendJson(ctx.res, 200, success(result.data));
  });

  addRoute('POST', '/api/script-templates/:id/disable', async (ctx) => {
    if (!ctx.user) return sendJson(ctx.res, 401, failure('UNAUTHORIZED', '未登录', null));
    const result = disableScriptTemplateWorkflow(db, ctx.user, ctx.params.id);
    if (!result.ok) return sendJson(ctx.res, result.httpStatus, failure(result.errorCode, result.message, null));
    await persistScriptTemplateBusinessRecord(result.data);
    return sendJson(ctx.res, 200, success(result.data));
  });

  addRoute('GET', '/api/script-templates/:id/preview', (ctx) => {
    if (!ctx.user) return sendJson(ctx.res, 401, failure('UNAUTHORIZED', '未登录', ''));
    const customerId = normalizeString(ctx.query.get('customerId'));
    const coreModel = loadCoreOperationsReadModel();
    const useCoreModel = Boolean(coreModel?.customers.length);
    if (useCoreModel) {
      if (!canUseOperationAssets(ctx.user)) return sendJson(ctx.res, 403, failure('FORBIDDEN', '当前角色不能预览话术模板', ''));
      const template = visibleScriptTemplatesFromCore(coreModel!, ctx.user).find((item) => item.id === ctx.params.id);
      if (!template) return sendJson(ctx.res, 404, failure('NOT_FOUND', '话术模板不存在', ''));
      if (customerId) {
        const customer = coreModel!.customers.find((item) => item.id === customerId);
        if (!customer) return sendJson(ctx.res, 404, failure('NOT_FOUND', '客户不存在', ''));
        if (!canAccessCustomer(ctx.user, customer)) return sendJson(ctx.res, 403, failure('FORBIDDEN', '无权使用该客户上下文预览话术', ''));
      }
      return sendJson(ctx.res, 200, success(replaceTemplateVariables(template.content, buildTemplateContextFromCore(coreModel!, customerId))));
    }
    const result = previewScriptTemplateWorkflow(db, ctx.user, ctx.params.id, customerId);
    if (!result.ok) return sendJson(ctx.res, result.httpStatus, failure(result.errorCode, result.message, ''));
    return sendJson(ctx.res, 200, success(result.data));
  });

  addRoute('GET', '/api/knowledge-items', (ctx) => {
    if (!ctx.user) return sendJson(ctx.res, 401, failure('UNAUTHORIZED', '未登录', []));
    const query = {
      category: normalizeString(ctx.query.get('category')),
      status: normalizeString(ctx.query.get('status')),
      keyword: normalizeString(ctx.query.get('keyword'))
    };
    const result = getKnowledgeItemsWorkflow(db, ctx.user, query);
    if (!result.ok) return sendJson(ctx.res, result.httpStatus, failure(result.errorCode, result.message, []));
    const coreModel = loadCoreOperationsReadModel();
    const useCoreModel = Boolean(coreModel?.customers.length);
    return sendJson(ctx.res, 200, success(listResponse(useCoreModel ? visibleKnowledgeItemsFromCore(coreModel!, ctx.user, query) : result.data, ctx.query)));
  });

  addRoute('POST', '/api/knowledge-items', async (ctx) => {
    if (!ctx.user) return sendJson(ctx.res, 401, failure('UNAUTHORIZED', '未登录', null));
    const result = createKnowledgeItemWorkflow(db, ctx.user, (ctx.body || {}) as Record<string, unknown>);
    if (!result.ok) return sendJson(ctx.res, result.httpStatus, failure(result.errorCode, result.message, null));
    await persistKnowledgeItemBusinessRecord(result.data);
    return sendJson(ctx.res, 200, success(result.data));
  });

  addRoute('PATCH', '/api/knowledge-items/:id', async (ctx) => {
    if (!ctx.user) return sendJson(ctx.res, 401, failure('UNAUTHORIZED', '未登录', null));
    const result = updateKnowledgeItemWorkflow(db, ctx.user, ctx.params.id, (ctx.body || {}) as Record<string, unknown>);
    if (!result.ok) return sendJson(ctx.res, result.httpStatus, failure(result.errorCode, result.message, null));
    await persistKnowledgeItemBusinessRecord(result.data);
    return sendJson(ctx.res, 200, success(result.data));
  });

  addRoute('POST', '/api/knowledge-items/:id/disable', async (ctx) => {
    if (!ctx.user) return sendJson(ctx.res, 401, failure('UNAUTHORIZED', '未登录', null));
    const result = disableKnowledgeItemWorkflow(db, ctx.user, ctx.params.id);
    if (!result.ok) return sendJson(ctx.res, result.httpStatus, failure(result.errorCode, result.message, null));
    await persistKnowledgeItemBusinessRecord(result.data);
    return sendJson(ctx.res, 200, success(result.data));
  });

  addRoute('POST', '/api/knowledge-items/:id/review', async (ctx) => {
    if (!ctx.user) return sendJson(ctx.res, 401, failure('UNAUTHORIZED', '未登录', null));
    const result = reviewKnowledgeItemWorkflow(db, ctx.user, ctx.params.id, (ctx.body || {}) as never);
    if (!result.ok) return sendJson(ctx.res, result.httpStatus, failure(result.errorCode, result.message, null));
    await persistKnowledgeItemBusinessRecord(result.data);
    return sendJson(ctx.res, 200, success(result.data));
  });

  addRoute('POST', '/api/knowledge-items/:id/reference', async (ctx) => {
    if (!ctx.user) return sendJson(ctx.res, 401, failure('UNAUTHORIZED', '未登录', null));
    const result = recordKnowledgeReferenceWorkflow(db, ctx.user, ctx.params.id, (ctx.body || {}) as never);
    if (!result.ok) return sendJson(ctx.res, result.httpStatus, failure(result.errorCode, result.message, null));
    await persistKnowledgeItemBusinessRecord(result.data);
    return sendJson(ctx.res, 200, success(result.data));
  });

  addRoute('GET', '/api/knowledge-items/retrieve', (ctx) => {
    if (!ctx.user) return sendJson(ctx.res, 401, failure('UNAUTHORIZED', '未登录', []));
    const query = normalizeString(ctx.query.get('query'));
    const customerId = normalizeString(ctx.query.get('customerId'));
    const coreModel = loadCoreOperationsReadModel();
    const useCoreModel = Boolean(coreModel?.customers.length);
    if (useCoreModel) {
      if (!canUseOperationAssets(ctx.user)) return sendJson(ctx.res, 403, failure('FORBIDDEN', '当前角色不能检索AI知识库', []));
      const customer = customerId ? coreModel!.customers.find((item) => item.id === customerId) : undefined;
      if (customerId && !customer) return sendJson(ctx.res, 404, failure('NOT_FOUND', '客户不存在', []));
      if (customer && !canAccessCustomer(ctx.user, customer)) return sendJson(ctx.res, 403, failure('FORBIDDEN', '无权使用该客户上下文检索知识', []));
      const keywords = new Set([query, ...(customer?.tags || []), ...(customer?.preference.favoriteDishes || [])].map((item) => item.trim()).filter(Boolean));
      const items = coreModel!.knowledgeItems
        .filter((item) => item.status === '已启用')
        .map((item) => ({
          item,
          score:
            item.tags.filter((tag) => Array.from(keywords).some((keyword) => tag.includes(keyword) || keyword.includes(tag))).length +
            (query && (item.title.includes(query) || item.content.includes(query)) ? 2 : 0)
        }))
        .filter((row) => row.score > 0)
        .sort((a, b) => b.score - a.score)
        .slice(0, 6)
        .map((row) => row.item);
      return sendJson(ctx.res, 200, success(items));
    }
    const result = retrieveKnowledgeWorkflow(db, ctx.user, query, customerId);
    if (!result.ok) return sendJson(ctx.res, result.httpStatus, failure(result.errorCode, result.message, []));
    return sendJson(ctx.res, 200, success(result.data));
  });

  addRoute('GET', '/api/vip/customers', (ctx) => {
    if (!ctx.user) return sendJson(ctx.res, 401, failure('UNAUTHORIZED', '未登录', []));
    const result = getVipCustomersWorkflow(db, ctx.user);
    if (!result.ok) return sendJson(ctx.res, result.httpStatus, failure(result.errorCode, result.message, []));
    const keyword = normalizeString(ctx.query.get('keyword'));
    const storeId = normalizeString(ctx.query.get('storeId'));
    const salesId = normalizeString(ctx.query.get('salesId'));
    const vipLevel = parseVipLevel(normalizeString(ctx.query.get('vipLevel')));
    let rows = result.data;
    if (keyword) {
      rows = rows.filter(
        (item) => item.name.includes(keyword) || item.phone.includes(keyword) || item.memberId?.includes(keyword) || item.companyName?.includes(keyword)
      );
    }
    if (storeId) rows = rows.filter((item) => item.storeId === storeId);
    if (salesId) rows = rows.filter((item) => item.salesId === salesId);
    if (vipLevel) {
      rows = rows.filter(
        (item) =>
          item.vipLevel === vipLevel ||
          calculateSpendingVipLevel(item) === vipLevel ||
          item.manualVipLevel === vipLevel ||
          (vipLevel === '老板重点客户' && item.tags.includes('老板重点客户')) ||
          (vipLevel === '企业VIP' && (item.isEnterprise || item.tags.includes('企业客户'))) ||
          (vipLevel === '待确认VIP' && item.tags.includes('CRM重点客户'))
      );
    }
    rows = [...rows].sort((a, b) => b.totalSpend - a.totalSpend || dayjs(b.recentConsumeAt || b.createdAt).valueOf() - dayjs(a.recentConsumeAt || a.createdAt).valueOf());
    return sendJson(ctx.res, 200, success(listResponse(rows.map((customer) => sanitizeCustomerForRole(ctx.user!, customer, db)), ctx.query)));
  });

  addRoute('POST', '/api/vip/customers/:id/mark', (ctx) => {
    if (!ctx.user) return sendJson(ctx.res, 401, failure('UNAUTHORIZED', '未登录', null));
    const body = (ctx.body || {}) as { vipLevel?: VipLevel };
    const result = manualMarkVipWorkflow(db, ctx.user, ctx.params.id, body.vipLevel);
    if (!result.ok) return sendJson(ctx.res, result.httpStatus, failure(result.errorCode, result.message, null));
    return sendJson(ctx.res, 200, success(sanitizeCustomerForRole(ctx.user, result.data, db)));
  });

  addRoute('POST', '/api/vip/customers/batch-assign', async (ctx) => {
    if (!ctx.user) return sendJson(ctx.res, 401, failure('UNAUTHORIZED', '未登录', false));
    const body = (ctx.body || {}) as { customerIds?: string[]; salesId?: string };
    const result = batchAssignVipWorkflow(db, ctx.user, body.customerIds, body.salesId);
    if (!result.ok) return sendJson(ctx.res, result.httpStatus, failure(result.errorCode, result.message, false));
    await persistCoreBusinessBatch({
      customers: result.data.assignedCustomers,
      followTasks: result.data.followTasks,
      customerTransfers: result.data.customerTransfers,
      interactions: result.data.interactions
    });
    const { assignedCustomers, followTasks, customerTransfers, interactions, ...publicResult } = result.data;
    return sendJson(ctx.res, 200, success(publicResult));
  });

  addRoute('GET', '/api/vip/calculate/:id', (ctx) => {
    if (!ctx.user) return sendJson(ctx.res, 401, failure('UNAUTHORIZED', '未登录', null));
    const result = calculateCustomerVipLevelWorkflow(db, ctx.user, ctx.params.id);
    if (!result.ok) return sendJson(ctx.res, result.httpStatus, failure(result.errorCode, result.message, null));
    return sendJson(ctx.res, 200, success(result.data));
  });

  addRoute('POST', '/api/reception/arrival', (ctx) => {
    if (!ctx.user) return sendJson(ctx.res, 401, failure('UNAUTHORIZED', '未登录', null));
    const body = (ctx.body || {}) as { customerId?: string };
    const result = notifyCustomerArrivalWorkflow(db, ctx.user, body.customerId);
    if (!result.ok) return sendJson(ctx.res, result.httpStatus, failure(result.errorCode, result.message, null));
    return sendJson(ctx.res, 200, success({ task: result.task, created: result.created }));
  });

  addRoute('GET', '/api/audits', async (ctx) => {
    if (!ctx.user) return sendJson(ctx.res, 401, failure('UNAUTHORIZED', '未登录', []));
    if (!requireRoles(ctx.user, ['boss', 'admin', 'store_manager', 'sales', 'system_admin'])) return sendJson(ctx.res, 403, failure('FORBIDDEN', '当前角色不能查看审计', []));
    const auditRows = (await loadOperationalEvidenceReadModelAsync())?.operationAudits || db.operationAudits;
    return sendJson(ctx.res, 200, success(listResponse(filterAuditRows(auditRows, ctx.user, ctx.query), ctx.query)));
  });

  addRoute('GET', '/api/reports/boss', (ctx) => {
    if (!ctx.user) return sendJson(ctx.res, 401, failure('UNAUTHORIZED', '未登录', null));
    const result = getBossReportWorkflow(db, ctx.user);
    if (!result.ok) return sendJson(ctx.res, result.httpStatus, failure(result.errorCode, result.message, null));
    return sendJson(ctx.res, 200, success(result.data));
  });

  addRoute('GET', '/api/reports/store/:storeId', (ctx) => {
    if (!ctx.user) return sendJson(ctx.res, 401, failure('UNAUTHORIZED', '未登录', null));
    const result = getStoreReportWorkflow(db, ctx.user, ctx.params.storeId);
    if (!result.ok) return sendJson(ctx.res, result.httpStatus, failure(result.errorCode, result.message, null));
    return sendJson(ctx.res, 200, success(result.data));
  });

  addRoute('GET', '/api/reports/sales/:salesId', (ctx) => {
    if (!ctx.user) return sendJson(ctx.res, 401, failure('UNAUTHORIZED', '未登录', null));
    const result = getSalesReportWorkflow(db, ctx.user, ctx.params.salesId);
    if (!result.ok) return sendJson(ctx.res, result.httpStatus, failure(result.errorCode, result.message, null));
    return sendJson(ctx.res, 200, success(result.data));
  });

  addRoute('GET', '/api/reports/risk-customers', (ctx) => {
    if (!ctx.user) return sendJson(ctx.res, 401, failure('UNAUTHORIZED', '未登录', []));
    const result = getRiskCustomersWorkflow(db, ctx.user);
    if (!result.ok) return sendJson(ctx.res, result.httpStatus, failure(result.errorCode, result.message, []));
    return sendJson(ctx.res, 200, success(listResponse(result.data.map((customer) => sanitizeCustomerForRole(ctx.user!, customer, db)), ctx.query)));
  });

  addRoute('GET', '/api/reports/sales-ranking', (ctx) => {
    if (!ctx.user) return sendJson(ctx.res, 401, failure('UNAUTHORIZED', '未登录', []));
    const result = getSalesRankingWorkflow(db, ctx.user);
    if (!result.ok) return sendJson(ctx.res, result.httpStatus, failure(result.errorCode, result.message, []));
    return sendJson(ctx.res, 200, success(listResponse(result.data, ctx.query)));
  });

  addRoute('GET', '/api/reports/drilldown', (ctx) => {
    if (!ctx.user) return sendJson(ctx.res, 401, failure('UNAUTHORIZED', '未登录', null));
    const result = getReportDrilldownWorkflow(db, ctx.user, {
      metricKey: normalizeString(ctx.query.get('metricKey')),
      scope: normalizeString(ctx.query.get('scope')) as DrilldownQuery['scope'],
      storeId: normalizeString(ctx.query.get('storeId')) || undefined,
      salesId: normalizeString(ctx.query.get('salesId')) || undefined,
      customerId: normalizeString(ctx.query.get('customerId')) || undefined,
      from: normalizeString(ctx.query.get('from')) || undefined,
      to: normalizeString(ctx.query.get('to')) || undefined
    });
    if (!result.ok) return sendJson(ctx.res, result.httpStatus, failure(result.errorCode, result.message, null));
    return sendJson(ctx.res, 200, success(result.data));
  });

  const handle = async (req: IncomingMessage, res: ServerResponse) => {
    try {
      res.setHeader('access-control-allow-origin', '*');
      res.setHeader('access-control-allow-methods', 'GET,POST,PUT,PATCH,DELETE,OPTIONS');
      res.setHeader('access-control-allow-headers', 'content-type,authorization,x-payment-callback-token,x-sms-callback-token,x-conversation-analysis-callback-token');
      if (req.method === 'OPTIONS') {
        res.statusCode = 204;
        return res.end();
      }
      const url = new URL(req.url || '/', 'http://localhost');
      const method = req.method || 'GET';
      for (const route of routes) {
        if (route.method !== method) continue;
        const matched = route.pattern.exec(url.pathname);
        if (!matched) continue;
        const params = route.keys.reduce<RouteParams>((acc, key, index) => {
          acc[key] = decodeURIComponent(matched[index + 1]);
          return acc;
        }, {});
        const user = getUserFromRequest(req, db);
        if (route.auth && !user) return sendJson(res, 401, failure('UNAUTHORIZED', '未登录或登录已过期', null));
        if (
          route.auth &&
          user?.mustChangePassword &&
          !['/api/auth/me', '/api/auth/change-password'].includes(url.pathname)
        ) {
          return sendJson(res, 403, failure('MUST_CHANGE_PASSWORD', '当前账号需要先修改密码后才能继续使用系统', null));
        }
        const body = method === 'GET' || method === 'HEAD' ? undefined : await readBody(req);
        const writeRequest = isWriteMethod(method);
        const executeRoute = async () => {
          const transaction = writeRequest ? beginRepositoryTransaction(db) : undefined;
          const deferred = writeRequest ? deferResponse(res) : undefined;
          try {
            const result = await withAuditRequestContext(
              { ip: resolveRequestIp(req), userAgent: resolveUserAgent(req) },
              () => route.handler({ req, res, db, user, params, query: url.searchParams, body })
            );
            if (writeRequest) {
              await persistRepositoryAsync(db);
              transaction?.commit();
              deferred?.flush();
            }
            return result;
          } catch (error) {
            transaction?.rollback();
            deferred?.discard();
            throw error;
          }
        };
        return await (writeRequest ? runWithPostgresWriteContext(executeRoute) : executeRoute());
      }
      if (serveStaticFrontend && tryServeStaticFrontend(req, res, staticRoot)) return;
      return sendJson(res, 404, failure('NOT_FOUND', '接口不存在', null));
    } catch (error) {
      return sendJson(res, 500, failure('SERVER_ERROR', error instanceof Error ? error.message : '服务异常', null));
    }
  };

  return { handle, db };
}

export async function createServerAppAsync(options: CreateAppOptions = {}) {
  if (options.db) return createServerApp(options);
  const db = await createRepositoryAsync();
  return createServerApp({ ...options, db });
}
