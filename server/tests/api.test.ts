import { createServer, Server } from 'node:http';
import { generateKeyPairSync } from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import dayjs from 'dayjs';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { FollowTask, OperationAudit, SmsSendRecord, TicNoteRecord } from '../../src/types';
import { createServerApp } from '../app';
import { createSessionToken, hashPassword } from '../auth';
import { getDatabaseBackendConfig, getProductionStartupCheck } from '../db/databaseConfig';
import { getBusinessReadRepositoryStatus, loadBusinessCoreOperationsReadModel, loadBusinessOperationalEvidenceReadModel } from '../db/businessReadRepository';
import { appendOperationAuditRecord, getBusinessWriteRepositoryStatus, persistBusinessWriteBatch } from '../db/businessWriteRepository';
import { getPostgresMigrationPlan } from '../db/postgres/migrationPlan';
import {
  buildCustomerUpsertStatement,
  buildOperationAuditInsertStatement,
  buildPostgresCoreBusinessWriteStatements,
  buildPostgresSnapshotMirrorCleanupStatements,
  buildPostgresSnapshotMirrorStatements
} from '../db/postgres/postgresSqlBuilders';
import { assertPostgresDatabaseUrl, executePostgresStatements, type PostgresQueryable } from '../db/postgres/postgresExecutor';
import { loadPostgresCoreOperationsReadModel, loadPostgresOperationalEvidenceReadModel } from '../db/postgres/postgresReadRepository';
import { acquirePostgresSchedulerLock, releasePostgresSchedulerLock } from '../db/postgres/postgresSchedulerLock';
import { persistPostgresSnapshot } from '../db/postgres/postgresSnapshotRepository';
import {
  createPostgresBackupManifest,
  exportPostgresSnapshotBackup,
  readPostgresBackupFile,
  restorePostgresSnapshotBackup,
  verifyPostgresBackupManifest
} from '../db/postgres/postgresBackup';
import { appendPostgresOperationAudit, persistPostgresCoreBusinessWriteBatch } from '../db/postgres/postgresWriteRepository';
import { runWithPostgresWriteContext } from '../db/postgres/postgresWriteContext';
import { completeFollowTask } from '../domain/followTaskDomain';
import { applyPaymentProviderCallbackWorkflow, confirmOfflinePaymentWorkflow, createPaymentOrderWorkflow } from '../domain/paymentDomain';
import { runIntegrationSyncWorkflow } from '../domain/integrationDomain';
import {
  createFollowRecordFromTicNoteRecord,
  depositTicNoteRecordToKnowledgeBase,
  linkTicNoteRecordToCustomer
} from '../domain/ticNoteDomain';
import { addSmsBlacklistWorkflow, removeSmsBlacklistWorkflow, sendPaymentLinkBySmsWorkflow, sendSmsMessageWorkflow } from '../domain/smsDomain';
import { sendPaymentLinkByWecomWorkflow, sendWecomMessageWorkflow } from '../domain/wecomDomain';
import { generateMembershipExpiryTasksWorkflow, generateServiceFollowTasksWorkflow } from '../domain/taskGenerationDomain';
import { createMembershipWorkflow, manualRenewMembershipWorkflow, updateMembershipWorkflow } from '../domain/membershipDomain';
import { getBossReportWorkflow, getReportDrilldownWorkflow, getRiskCustomersWorkflow, getSalesReportWorkflow } from '../domain/reportDomain';
import { askAiAssistantWorkflow, askAiAssistantWorkflowAsync, getAiAssistantOverviewWorkflow, getAiSuggestionWorkflow, getAiSuggestionWorkflowAsync } from '../domain/aiDomain';
import { createCustomerWorkflow, mergeCustomerWorkflow, updateCustomerWorkflow } from '../domain/customerDomain';
import { beginRepositoryTransaction, createRepository, persistRepository } from '../repository';
import { acquireSchedulerLock, processDueTaskGenerationRetryJobs, runLockedTaskGenerationScheduler } from '../scheduler';
import {
  clearExternalProviderAdapters,
  externalProviderMode,
  getExternalProviderContracts,
  getExternalProviderReadiness,
  registerExternalProviderAdapter,
  registerHttpProviderAdaptersFromEnv,
  sendSmsProviderMessage,
  testExternalProviderConnection
} from '../providers/externalProviders';
import { createWuuxiangCrmProviderAdapter } from '../providers/wuuxiangCrmProvider';
import { createWuuxiangPosProviderAdapter } from '../providers/wuuxiangPosProvider';
import { getLlmProviderStatus } from '../providers/llmProvider';

let server: Server;
let baseUrl = '';

function listen(server: Server) {
  return new Promise<void>((resolve) => {
    server.listen(0, '127.0.0.1', () => {
      const address = server.address();
      if (address && typeof address === 'object') baseUrl = `http://127.0.0.1:${address.port}`;
      resolve();
    });
  });
}

async function api(path: string, options: RequestInit = {}) {
  const response = await fetch(`${baseUrl}${path}`, {
    ...options,
    headers: {
      'content-type': 'application/json',
      ...(options.headers || {})
    }
  });
  return {
    status: response.status,
    body: await response.json()
  };
}

async function raw(path: string, options: RequestInit = {}) {
  const response = await fetch(`${baseUrl}${path}`, options);
  return {
    status: response.status,
    contentType: response.headers.get('content-type') || '',
    text: await response.text()
  };
}

async function login(role: string, userId?: string, password?: string) {
  const result = await api('/api/auth/login', {
    method: 'POST',
    body: JSON.stringify({ role, userId, password })
  });
  return result.body.data.token as string;
}

describe('server api main loop', () => {
  beforeEach(async () => {
    const app = createServerApp();
    server = createServer(app.handle);
    await listen(server);
  });

  afterEach(async () => {
    await new Promise<void>((resolve) => server.close(() => resolve()));
  });

  it('health and login return ApiResponse', async () => {
    const health = await api('/api/health');
    expect(health.status).toBe(200);
    expect(health.body.success).toBe(true);
    expect(health.body.traceId).toBeTruthy();

    const loginOptions = await api('/api/auth/login-options?role=sales');
    expect(loginOptions.status).toBe(200);
    expect(loginOptions.body.data.length).toBeGreaterThan(0);
    expect(loginOptions.body.data.every((user: { role: string; phone: string }) => user.role === 'sales' && user.phone.includes('****'))).toBe(true);

    const token = await login('sales', 'u-sales-1');
    expect(token.startsWith('lvip.')).toBe(true);
  });

  it('manual customer, CRM CSV import and POS CSV import persist data with clear error rows', async () => {
    const bossToken = await login('boss', 'u-boss');

    const created = await api('/api/customers', {
      method: 'POST',
      headers: { authorization: `Bearer ${bossToken}` },
      body: JSON.stringify({
        id: 'customer-csv-import-001',
        name: 'CSV导入客户',
        phone: '13990000001',
        storeId: 'store-001',
        salesId: 'u-sales-1',
        source: '手动录入',
        tags: ['手工创建'],
        vipLevel: '非VIP',
        isEnterprise: false,
        totalSpend: 0,
        consumeCount: 0,
        avgOrderAmount: 0
      })
    });
    expect(created.status).toBe(200);
    expect(created.body.data.id).toBe('customer-csv-import-001');

    const crmUpload = await api('/api/crm/upload', {
      method: 'POST',
      headers: { authorization: `Bearer ${bossToken}` },
      body: JSON.stringify({
        fileName: 'crm-manual-import.csv',
        rows: [
          { 姓名: 'CSV导入客户', 手机号: '13990000001', 会员编号: 'CSV-M001', 门店ID: 'store-001', 会员等级: '金卡', 企业客户: '是', 公司名称: '测试公司', 标签: 'CRM重点客户;企业客户', 生日: '1990-01-02' },
          { 姓名: '待确认会员', 手机号: '13990000002', 会员编号: 'CSV-M002', 门店名称: '泰华店', 会员等级: '银卡' },
          { 姓名: '', 手机号: '13990000003', 会员编号: 'CSV-M003', 门店ID: 'store-001' },
          { 姓名: '门店异常会员', 手机号: '13990000004', 会员编号: 'CSV-M004', 门店ID: 'missing-store' }
        ]
      })
    });
    expect(crmUpload.status).toBe(200);
    expect(crmUpload.body.data.rows).toBe(4);
    expect(crmUpload.body.data.successCount).toBe(2);
    expect(crmUpload.body.data.failedCount).toBe(2);
    expect(crmUpload.body.data.errorRows).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ row: 4, reason: '缺少会员姓名' }),
        expect.objectContaining({ row: 5, reason: '门店无法匹配' })
      ])
    );

    const crmMembers = await api('/api/crm/members', { headers: { authorization: `Bearer ${bossToken}` } });
    const matchedMember = crmMembers.body.data.find((item: { memberNo: string }) => item.memberNo === 'CSV-M001');
    const pendingMember = crmMembers.body.data.find((item: { memberNo: string }) => item.memberNo === 'CSV-M002');
    expect(matchedMember.customerId).toBe('customer-csv-import-001');
    expect(pendingMember.customerId).toBeUndefined();

    const afterCrmDetail = await api('/api/customers/customer-csv-import-001', { headers: { authorization: `Bearer ${bossToken}` } });
    expect(afterCrmDetail.body.data.customer.crmStatus).toBe('已同步');
    expect(afterCrmDetail.body.data.customer.memberId).toBe('CSV-M001');
    expect(afterCrmDetail.body.data.customer.companyName).toBe('测试公司');

    const bootstrapCrmUpload = await api('/api/crm/upload', {
      method: 'POST',
      headers: { authorization: `Bearer ${bossToken}` },
      body: JSON.stringify({
        fileName: 'crm-bootstrap-import.csv',
        createMissingCustomers: true,
        rows: [
          { 姓名: 'CRM启动客户', 手机号: '139 9000 0010', 会员编号: 'CSV-M010', 门店ID: 'store-001', 会员等级: '金卡', 标签: 'CRM重点客户', 储值余额: '21000', 积分: '300', 券包数量: '2' }
        ]
      })
    });
    expect(bootstrapCrmUpload.status).toBe(200);
    expect(bootstrapCrmUpload.body.data.successCount).toBe(1);
    expect(bootstrapCrmUpload.body.data.createdCustomerCount).toBe(1);
    expect(bootstrapCrmUpload.body.data.pendingCustomerCount).toBe(0);

    const customersAfterBootstrap = await api('/api/customers?keyword=CRM%E5%90%AF%E5%8A%A8%E5%AE%A2%E6%88%B7', { headers: { authorization: `Bearer ${bossToken}` } });
    const bootstrappedCustomers = Array.isArray(customersAfterBootstrap.body.data) ? customersAfterBootstrap.body.data : customersAfterBootstrap.body.data.list;
    const bootstrappedCustomer = bootstrappedCustomers.find((item: { name: string }) => item.name === 'CRM启动客户');
    expect(bootstrappedCustomer).toBeTruthy();
    expect(bootstrappedCustomer.phone).toBe('13990000010');
    expect(bootstrappedCustomer.memberId).toBe('CSV-M010');
    expect(bootstrappedCustomer.vipLevel).toBe('VIP-2W');

    const bootstrapPosUpload = await api('/api/pos/upload', {
      method: 'POST',
      headers: { authorization: `Bearer ${bossToken}` },
      body: JSON.stringify({
        fileName: 'pos-bootstrap-import.csv',
        rows: [
          { 订单号: 'POS-CSV-010', 手机号: '139-9000-0010', 门店ID: 'store-001', 消费时间: '2026-06-05 20:00:00', 实付金额: '88', 菜品明细: '测试菜品*1*88' }
        ]
      })
    });
    expect(bootstrapPosUpload.status).toBe(200);
    expect(bootstrapPosUpload.body.data.successCount).toBe(1);

    const posUpload = await api('/api/pos/upload', {
      method: 'POST',
      headers: { authorization: `Bearer ${bossToken}` },
      body: JSON.stringify({
        fileName: 'pos-manual-import.csv',
        rows: [
          { 订单号: 'POS-CSV-001', 手机号: '13990000001', 门店ID: 'store-001', 消费时间: '2026-06-05 19:30:00', 消费金额: '268', 实付金额: '258', 菜品明细: '榴莲披萨*1*158;意面*2*110', 支付方式: '微信支付', 桌台: 'A08', 收银员: '张三' },
          { 订单号: '', 手机号: '13990000001', 门店ID: 'store-001', 实付金额: '50' },
          { 订单号: 'POS-CSV-003', 手机号: '13990000001', 门店ID: 'store-001', 实付金额: '0' },
          { 订单号: 'POS-CSV-004', 手机号: '13990000001', 门店ID: 'missing-store', 实付金额: '30' },
          { 订单号: 'POS-CSV-005', 手机号: '13990009999', 门店ID: 'store-001', 实付金额: '30' }
        ]
      })
    });
    expect(posUpload.status).toBe(200);
    expect(posUpload.body.data.rows).toBe(5);
    expect(posUpload.body.data.successCount).toBe(1);
    expect(posUpload.body.data.failedCount).toBe(4);
    expect(posUpload.body.data.errorRows).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ row: 3, reason: '缺少订单号' }),
        expect.objectContaining({ row: 4, reason: '消费金额无效' }),
        expect.objectContaining({ row: 5, reason: '门店无法匹配' }),
        expect.objectContaining({ row: 6, reason: '客户无法匹配，请先创建客户或导入CRM会员' })
      ])
    );

    const afterPosDetail = await api('/api/customers/customer-csv-import-001', { headers: { authorization: `Bearer ${bossToken}` } });
    expect(afterPosDetail.body.data.customer.totalSpend).toBe(258);
    expect(afterPosDetail.body.data.customer.consumeCount).toBe(1);
    expect(afterPosDetail.body.data.customer.avgOrderAmount).toBe(258);
    expect(afterPosDetail.body.data.orders).toHaveLength(1);
    expect(afterPosDetail.body.data.orders[0].dishes).toHaveLength(2);

    const duplicateUpload = await api('/api/pos/upload', {
      method: 'POST',
      headers: { authorization: `Bearer ${bossToken}` },
      body: JSON.stringify({
        fileName: 'pos-manual-import-duplicate.csv',
        rows: [
          { 订单号: 'POS-CSV-001', 手机号: '13990000001', 门店ID: 'store-001', 消费时间: '2026-06-05 19:30:00', 消费金额: '268', 实付金额: '258', 菜品明细: '榴莲披萨*1*158;意面*2*110', 支付方式: '微信支付' }
        ]
      })
    });
    expect(duplicateUpload.status).toBe(200);
    expect(duplicateUpload.body.data.successCount).toBe(1);
    const afterDuplicateDetail = await api('/api/customers/customer-csv-import-001', { headers: { authorization: `Bearer ${bossToken}` } });
	    expect(afterDuplicateDetail.body.data.customer.totalSpend).toBe(258);
	    expect(afterDuplicateDetail.body.data.customer.consumeCount).toBe(1);
	    expect(afterDuplicateDetail.body.data.orders).toHaveLength(1);

	    const correctedDuplicateUpload = await api('/api/pos/upload', {
	      method: 'POST',
	      headers: { authorization: `Bearer ${bossToken}` },
	      body: JSON.stringify({
	        fileName: 'pos-manual-import-corrected-duplicate.csv',
	        rows: [
	          { 订单号: 'POS-CSV-001', 手机号: '13990000001', 门店ID: 'store-001', 消费时间: '2026-06-05 20:30:00', 消费金额: '310', 实付金额: '300', 菜品明细: '榴莲披萨*1*158;牛排*1*142', 支付方式: '微信支付' }
	        ]
	      })
	    });
	    expect(correctedDuplicateUpload.status).toBe(200);
	    expect(correctedDuplicateUpload.body.data.successCount).toBe(1);
	    const afterCorrectedDuplicateDetail = await api('/api/customers/customer-csv-import-001', { headers: { authorization: `Bearer ${bossToken}` } });
	    expect(afterCorrectedDuplicateDetail.body.data.customer.totalSpend).toBe(300);
	    expect(afterCorrectedDuplicateDetail.body.data.customer.consumeCount).toBe(1);
	    expect(afterCorrectedDuplicateDetail.body.data.customer.avgOrderAmount).toBe(300);
	    expect(afterCorrectedDuplicateDetail.body.data.orders).toHaveLength(1);
	    expect(afterCorrectedDuplicateDetail.body.data.orders[0].paidAmount).toBe(300);

	    const posLogs = await api('/api/pos/logs', { headers: { authorization: `Bearer ${bossToken}` } });
	    const crmLogs = await api('/api/crm/logs', { headers: { authorization: `Bearer ${bossToken}` } });
    expect(posLogs.body.data.some((log: { errorMessage?: string }) => log.errorMessage?.includes('POS CSV导入'))).toBe(true);
    expect(crmLogs.body.data.some((log: { errorMessage?: string }) => log.errorMessage?.includes('CRM CSV导入'))).toBe(true);

    const frontdeskToken = await login('frontdesk');
    const denied = await api('/api/pos/upload', {
      method: 'POST',
      headers: { authorization: `Bearer ${frontdeskToken}` },
      body: JSON.stringify({ rows: [{ orderNo: 'O-9', phone: '13800000009', amount: 10 }] })
	    });
	    expect(denied.status).toBe(403);
	    expect(denied.body.errorCode).toBe('FORBIDDEN');

	    const salesToken = await login('sales', 'u-sales-1');
	    const salesPosDenied = await api('/api/pos/upload', {
	      method: 'POST',
	      headers: { authorization: `Bearer ${salesToken}` },
	      body: JSON.stringify({ rows: [{ 订单号: 'O-SALES-DENIED', 手机号: '13990000001', 门店ID: 'store-001', 实付金额: '10' }] })
	    });
	    expect(salesPosDenied.status).toBe(403);
	    const salesCrmDenied = await api('/api/crm/upload', {
	      method: 'POST',
	      headers: { authorization: `Bearer ${salesToken}` },
	      body: JSON.stringify({ rows: [{ 姓名: '销售越权', 手机号: '13990000001', 门店ID: 'store-001' }] })
	    });
	    expect(salesCrmDenied.status).toBe(403);
	  });

  it('imports communication and payment samples into the customer evidence chain', async () => {
    const bossToken = await login('boss', 'u-boss');

    const crmUpload = await api('/api/crm/upload', {
      method: 'POST',
      headers: { authorization: `Bearer ${bossToken}` },
      body: JSON.stringify({
        fileName: 'evidence-crm-import.csv',
        createMissingCustomers: true,
        rows: [
          { 姓名: '证据链导入客户', 手机号: '13991009901', 会员编号: 'EVID-M001', 门店ID: 'store-001', 会员等级: '金卡', 标签: '证据链样本' }
        ]
      })
    });
    expect(crmUpload.status).toBe(200);
    expect(crmUpload.body.data.successCount).toBe(1);

    const ticNoteUpload = await api('/api/ticnote/upload', {
      method: 'POST',
      headers: { authorization: `Bearer ${bossToken}` },
      body: JSON.stringify({
        fileName: 'evidence-ticnote.csv',
        rows: [
          { 听记ID: 'EVID-TN-001', 手机号: '13991009901', 门店ID: 'store-001', 通话时间: '2026-06-06 10:00:00', 逐字稿: '客户确认企业用餐和发票安排', 摘要: '客户需要企业用餐方案', 下一步动作: '发送企业套餐' },
          { 听记ID: 'EVID-TN-ERR', 手机号: '13991009999', 门店ID: 'store-001', 逐字稿: '无法匹配客户' }
        ]
      })
    });
    expect(ticNoteUpload.status).toBe(200);
    expect(ticNoteUpload.body.data.successCount).toBe(1);
    expect(ticNoteUpload.body.data.failedCount).toBe(1);
    expect(ticNoteUpload.body.data.errorRows).toEqual(expect.arrayContaining([expect.objectContaining({ row: 3 })]));

    const wecomUpload = await api('/api/wecom/upload', {
      method: 'POST',
      headers: { authorization: `Bearer ${bossToken}` },
      body: JSON.stringify({
        fileName: 'evidence-wecom.csv',
        rows: [
          { 消息ID: 'EVID-WECOM-001', 手机号: '13991009901', 门店ID: 'store-001', 销售ID: 'u-sales-1', 消息内容: '企业套餐方案已发送', 状态: '已回复', 客户回复: '收到稍后确认', 发送时间: '2026-06-06 10:20:00', 回复时间: '2026-06-06 10:30:00' }
        ]
      })
    });
    expect(wecomUpload.status).toBe(200);
    expect(wecomUpload.body.data.successCount).toBe(1);

    const smsUpload = await api('/api/sms/upload', {
      method: 'POST',
      headers: { authorization: `Bearer ${bossToken}` },
      body: JSON.stringify({
        fileName: 'evidence-sms.csv',
        rows: [
          { 短信ID: 'EVID-SMS-001', 手机号: '13991009901', 门店ID: 'store-001', 发送人ID: 'u-sales-1', 短信内容: '老友披萨企业套餐方案已发送', 状态: 'delivered', 发送时间: '2026-06-06 10:40:00', 送达时间: '2026-06-06 10:40:05', 服务商消息ID: 'SMS-EVID-001' }
        ]
      })
    });
    expect(smsUpload.status).toBe(200);
    expect(smsUpload.body.data.successCount).toBe(1);

    const paymentUpload = await api('/api/payments/upload', {
      method: 'POST',
      headers: { authorization: `Bearer ${bossToken}` },
      body: JSON.stringify({
        fileName: 'evidence-payment.csv',
        rows: [
          { 支付订单ID: 'EVID-PAY-001', 手机号: '13991009901', 门店ID: 'store-001', 订单类型: '会员续费', 商品名称: '企业权益包', 订单金额: '1200', 实付金额: '1200', 支付渠道: 'offline_transfer', 支付状态: 'offline_pending_confirm', 交易号: 'TXN-EVID-001', 创建时间: '2026-06-06 11:00:00' }
        ]
      })
    });
    expect(paymentUpload.status).toBe(200);
    expect(paymentUpload.body.data.successCount).toBe(1);

    const communications = await api('/api/communications/context', { headers: { authorization: `Bearer ${bossToken}` } });
    expect(communications.status).toBe(200);
    expect(communications.body.data.ticNoteRecords.some((record: { recordId: string }) => record.recordId === 'EVID-TN-001')).toBe(true);
    expect(communications.body.data.wecomMessages.some((message: { content: string }) => message.content === '企业套餐方案已发送')).toBe(true);
    expect(communications.body.data.smsSendRecords.some((record: { content: string }) => record.content === '老友披萨企业套餐方案已发送')).toBe(true);
    expect(communications.body.data.paymentOrders.some((order: { transactionNo: string }) => order.transactionNo === 'TXN-EVID-001')).toBe(true);
    expect(communications.body.data.interactions.some((interaction: { relatedId: string }) => interaction.relatedId === wecomUpload.body.data.preview[0].id)).toBe(true);
    expect(communications.body.data.interactions.some((interaction: { relatedId: string }) => interaction.relatedId === smsUpload.body.data.preview[0].id)).toBe(true);
    expect(communications.body.data.interactions.some((interaction: { relatedId: string }) => interaction.relatedId === paymentUpload.body.data.preview[0].id)).toBe(true);

    const logs = await api('/api/integrations/logs', { headers: { authorization: `Bearer ${bossToken}` } });
    expect(['TicNote', '企业微信', '短信', '支付'].every((provider) => logs.body.data.some((log: { provider: string }) => log.provider === provider))).toBe(true);

    const salesToken = await login('sales', 'u-sales-1');
    const denied = await api('/api/ticnote/upload', {
      method: 'POST',
      headers: { authorization: `Bearer ${salesToken}` },
      body: JSON.stringify({ rows: [{ 听记ID: 'DENIED', 手机号: '13991009901', 逐字稿: '销售不可导入' }] })
    });
    expect(denied.status).toBe(403);
  });

  it('backend can serve built frontend assets without breaking api json routes', async () => {
    await new Promise<void>((resolve) => server.close(() => resolve()));
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'laoyou-vip-static-'));
    fs.mkdirSync(path.join(dir, 'assets'));
    fs.writeFileSync(path.join(dir, 'index.html'), '<!doctype html><div id="root">老友批萨VIP运营后台</div>');
    fs.writeFileSync(path.join(dir, 'assets', 'app.js'), 'window.__LAOYOU_STATIC_TEST__ = true;');

    const app = createServerApp({ staticRoot: dir, serveStaticFrontend: true });
    server = createServer(app.handle);
    await listen(server);

    try {
      const health = await api('/api/health');
      expect(health.status).toBe(200);
      expect(health.body.success).toBe(true);

      const root = await raw('/');
      expect(root.status).toBe(200);
      expect(root.contentType).toContain('text/html');
      expect(root.text).toContain('老友批萨VIP运营后台');

      const spaRoute = await raw('/customers/customer-001');
      expect(spaRoute.status).toBe(200);
      expect(spaRoute.text).toContain('老友批萨VIP运营后台');

      const asset = await raw('/assets/app.js');
      expect(asset.status).toBe(200);
      expect(asset.contentType).toContain('text/javascript');
      expect(asset.text).toContain('__LAOYOU_STATIC_TEST__');

      const missingApi = await api('/api/not-exists');
      expect(missingApi.status).toBe(404);
      expect(missingApi.body.errorCode).toBe('NOT_FOUND');
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });

  it('signed auth tokens reject tampering and expiration', async () => {
    const token = await login('sales', 'u-sales-1');
    const valid = await api('/api/auth/me', { headers: { authorization: `Bearer ${token}` } });
    expect(valid.status).toBe(200);
    expect(valid.body.data.id).toBe('u-sales-1');

    const tampered = `${token.slice(0, -3)}abc`;
    const tamperedResponse = await api('/api/auth/me', { headers: { authorization: `Bearer ${tampered}` } });
    expect(tamperedResponse.status).toBe(401);

    const app = createServerApp();
    const sales = app.db.users.find((user) => user.id === 'u-sales-1');
    if (!sales) throw new Error('缺少测试销售用户');
    const expiredToken = createSessionToken(sales, { now: new Date(Date.now() - 120_000), ttlSeconds: 60 });
    const expiredResponse = await api('/api/auth/me', { headers: { authorization: `Bearer ${expiredToken}` } });
    expect(expiredResponse.status).toBe(401);
  });

  it('production mode rejects legacy dev tokens', async () => {
    const previousMode = process.env.APP_MODE;
    process.env.APP_MODE = 'production';
    try {
      const response = await api('/api/auth/me', { headers: { authorization: 'Bearer dev-token-u-sales-1' } });
      expect(response.status).toBe(401);
    } finally {
      if (previousMode === undefined) delete process.env.APP_MODE;
      else process.env.APP_MODE = previousMode;
    }
  });

  it('production login requires account password and never exposes password hash', async () => {
    const previousMode = process.env.APP_MODE;
    const previousSecret = process.env.SESSION_SECRET;
    process.env.APP_MODE = 'production';
    process.env.SESSION_SECRET = 'test-session-secret-for-production-login-32';
    await new Promise<void>((resolve) => server.close(() => resolve()));
    const app = createServerApp();
    const boss = app.db.users.find((user) => user.id === 'u-boss');
    if (!boss) throw new Error('缺少老板测试用户');
    (boss as typeof boss & { passwordHash?: string }).passwordHash = hashPassword('Correct#123');
    server = createServer(app.handle);
    await listen(server);
    try {
      const roleOnly = await api('/api/auth/login', {
        method: 'POST',
        body: JSON.stringify({ role: 'boss' })
      });
      expect(roleOnly.status).toBe(422);

      const wrongPassword = await api('/api/auth/login', {
        method: 'POST',
        body: JSON.stringify({ userId: 'u-boss', password: 'wrong-password' })
      });
      expect(wrongPassword.status).toBe(401);

      const loginResult = await api('/api/auth/login', {
        method: 'POST',
        body: JSON.stringify({ userId: 'u-boss', password: 'Correct#123' })
      });
      expect(loginResult.status).toBe(200);
      expect(loginResult.body.data.token).toMatch(/^lvip\./);
      expect(loginResult.body.data.user.passwordHash).toBeUndefined();

      const me = await api('/api/auth/me', { headers: { authorization: `Bearer ${loginResult.body.data.token}` } });
      expect(me.status).toBe(200);
      expect(me.body.data.passwordHash).toBeUndefined();

      const options = await api('/api/auth/login-options?role=boss');
      expect(options.status).toBe(200);
      expect(options.body.data.every((user: { passwordHash?: string }) => user.passwordHash === undefined)).toBe(true);
    } finally {
      if (previousMode === undefined) delete process.env.APP_MODE;
      else process.env.APP_MODE = previousMode;
      if (previousSecret === undefined) delete process.env.SESSION_SECRET;
      else process.env.SESSION_SECRET = previousSecret;
    }
  });

  it('production login locks repeated failures and admin reset clears account lock', async () => {
    const previousMode = process.env.APP_MODE;
    const previousSecret = process.env.SESSION_SECRET;
    const previousThreshold = process.env.LOGIN_LOCK_THRESHOLD;
    const previousLockMinutes = process.env.LOGIN_LOCK_MINUTES;
    process.env.APP_MODE = 'production';
    process.env.SESSION_SECRET = 'test-session-secret-for-production-lock-32';
    process.env.LOGIN_LOCK_THRESHOLD = '3';
    process.env.LOGIN_LOCK_MINUTES = '30';
    await new Promise<void>((resolve) => server.close(() => resolve()));
    const app = createServerApp();
    const boss = app.db.users.find((user) => user.id === 'u-boss');
    const sales = app.db.users.find((user) => user.id === 'u-sales-1');
    if (!boss || !sales) throw new Error('缺少测试老板或销售用户');
    (boss as typeof boss & { passwordHash?: string }).passwordHash = hashPassword('BossCorrect123');
    (sales as typeof sales & { passwordHash?: string }).passwordHash = hashPassword('SalesCorrect123');
    server = createServer(app.handle);
    await listen(server);
    try {
      for (let index = 0; index < 3; index += 1) {
        const wrong = await api('/api/auth/login', {
          method: 'POST',
          body: JSON.stringify({ userId: 'u-sales-1', password: 'wrong-password' })
        });
        expect(wrong.status).toBe(401);
      }
      expect(sales.failedLoginCount).toBe(3);
      expect(sales.lockedUntil).toBeTruthy();

      const locked = await api('/api/auth/login', {
        method: 'POST',
        body: JSON.stringify({ userId: 'u-sales-1', password: 'SalesCorrect123' })
      });
      expect(locked.status).toBe(423);
      expect(locked.body.errorCode).toBe('ACCOUNT_LOCKED');

      const bossLogin = await api('/api/auth/login', {
        method: 'POST',
        body: JSON.stringify({ userId: 'u-boss', password: 'BossCorrect123' })
      });
      const bossToken = bossLogin.body.data.token as string;
      const reset = await api('/api/users/u-sales-1/reset-password', {
        method: 'POST',
        headers: { authorization: `Bearer ${bossToken}` },
        body: JSON.stringify({ newPassword: 'SalesReset123', mustChangePassword: true })
      });
      expect(reset.status).toBe(200);
      expect(reset.body.data.passwordHash).toBeUndefined();
      expect(reset.body.data.lockedUntil).toBeUndefined();
      expect(reset.body.data.failedLoginCount).toBe(0);
      expect(reset.body.data.mustChangePassword).toBe(true);

      const salesLogin = await api('/api/auth/login', {
        method: 'POST',
        body: JSON.stringify({ userId: 'u-sales-1', password: 'SalesReset123' })
      });
      expect(salesLogin.status).toBe(200);
      expect(salesLogin.body.data.user.mustChangePassword).toBe(true);
      const salesToken = salesLogin.body.data.token as string;
      const blockedBeforePasswordChange = await api('/api/stores', {
        headers: { authorization: `Bearer ${salesToken}` }
      });
      expect(blockedBeforePasswordChange.status).toBe(403);
      expect(blockedBeforePasswordChange.body.errorCode).toBe('MUST_CHANGE_PASSWORD');

      const changed = await api('/api/auth/change-password', {
        method: 'POST',
        headers: { authorization: `Bearer ${salesToken}` },
        body: JSON.stringify({ currentPassword: 'SalesReset123', newPassword: 'SalesFinal123' })
      });
      expect(changed.status).toBe(200);
      expect(changed.body.data.mustChangePassword).toBe(false);
      const storesAfterPasswordChange = await api('/api/stores', {
        headers: { authorization: `Bearer ${salesToken}` }
      });
      expect(storesAfterPasswordChange.status).toBe(200);

      const audits = await api('/api/audits?keyword=%E9%94%81%E5%AE%9A', {
        headers: { authorization: `Bearer ${bossToken}` }
      });
      expect(audits.body.data.some((audit: { action: string }) => audit.action === '登录失败并锁定账号')).toBe(true);
      expect(app.db.operationAudits.some((audit) => audit.action === '重置员工密码' && audit.targetId === 'u-sales-1')).toBe(true);
    } finally {
      if (previousMode === undefined) delete process.env.APP_MODE;
      else process.env.APP_MODE = previousMode;
      if (previousSecret === undefined) delete process.env.SESSION_SECRET;
      else process.env.SESSION_SECRET = previousSecret;
      if (previousThreshold === undefined) delete process.env.LOGIN_LOCK_THRESHOLD;
      else process.env.LOGIN_LOCK_THRESHOLD = previousThreshold;
      if (previousLockMinutes === undefined) delete process.env.LOGIN_LOCK_MINUTES;
      else process.env.LOGIN_LOCK_MINUTES = previousLockMinutes;
    }
  });

  it('audit records include request source and support responsibility filters', async () => {
    const loginResult = await api('/api/auth/login', {
      method: 'POST',
      headers: {
        'x-forwarded-for': '203.0.113.10',
        'user-agent': 'AuditTest/1.0'
      },
      body: JSON.stringify({ role: 'boss', userId: 'u-boss' })
    });
    expect(loginResult.status).toBe(200);
    const token = loginResult.body.data.token as string;
    const params = new URLSearchParams({
      operatorId: 'u-boss',
      targetType: '系统',
      targetId: 'u-boss',
      keyword: '203.0.113.10'
    });
    const audits = await api(`/api/audits?${params.toString()}`, {
      headers: { authorization: `Bearer ${token}` }
    });
    expect(audits.status).toBe(200);
    expect(audits.body.data.some((audit: { action: string; ip?: string; userAgent?: string }) => audit.action === '用户登录' && audit.ip === '203.0.113.10' && audit.userAgent === 'AuditTest/1.0')).toBe(true);
  });

  it('repository can persist server data to an optional data file', async () => {
    const previous = process.env.SERVER_DATA_FILE;
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'laoyou-vip-'));
    const file = path.join(dir, 'db.json');
    process.env.SERVER_DATA_FILE = file;
    try {
      const db = createRepository();
      db.systemSettings.dataRetentionDays = 730;
      persistRepository(db);
      const restored = createRepository();
      expect(restored.systemSettings.dataRetentionDays).toBe(730);
      expect(fs.existsSync(file)).toBe(true);
    } finally {
      if (previous === undefined) delete process.env.SERVER_DATA_FILE;
      else process.env.SERVER_DATA_FILE = previous;
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });

  it('database backend config detects postgres without silently using memory repository', () => {
    const previousDatabaseUrl = process.env.DATABASE_URL;
    const previousSqlite = process.env.SERVER_SQLITE_FILE;
    const previousJson = process.env.SERVER_DATA_FILE;
    delete process.env.SERVER_SQLITE_FILE;
    delete process.env.SERVER_DATA_FILE;
    process.env.DATABASE_URL = 'postgres://vip_user:secret-password@db.example.com:5432/laoyou_vip';
    try {
      const config = getDatabaseBackendConfig();
      expect(config.backend).toBe('postgres');
      expect(config.adapterStatus).toBe('active');
      expect(config.productionReady).toBe(true);
      expect(config.safeLocation).toContain('****');
      expect(config.safeLocation).not.toContain('secret-password');
      expect(() => createRepository()).toThrow(/async bootstrap/);
    } finally {
      if (previousDatabaseUrl === undefined) delete process.env.DATABASE_URL;
      else process.env.DATABASE_URL = previousDatabaseUrl;
      if (previousSqlite === undefined) delete process.env.SERVER_SQLITE_FILE;
      else process.env.SERVER_SQLITE_FILE = previousSqlite;
      if (previousJson === undefined) delete process.env.SERVER_DATA_FILE;
      else process.env.SERVER_DATA_FILE = previousJson;
    }
  });

  it('production startup check blocks unsafe repositories and allows explicit sqlite trial mode', () => {
    const previousMode = process.env.APP_MODE;
    const previousDatabaseUrl = process.env.DATABASE_URL;
    const previousSqlite = process.env.SERVER_SQLITE_FILE;
    const previousJson = process.env.SERVER_DATA_FILE;
    const previousAllowTrial = process.env.ALLOW_TRIAL_DATABASE_IN_PRODUCTION;
    const previousSessionSecret = process.env.SESSION_SECRET;
    process.env.APP_MODE = 'production';
    delete process.env.DATABASE_URL;
    delete process.env.SERVER_SQLITE_FILE;
    delete process.env.SERVER_DATA_FILE;
    delete process.env.ALLOW_TRIAL_DATABASE_IN_PRODUCTION;
    delete process.env.SESSION_SECRET;
    try {
      expect(getProductionStartupCheck().allowed).toBe(false);

      process.env.SERVER_SQLITE_FILE = '/tmp/laoyou-vip-production-trial.sqlite';
      const blockedSqlite = getProductionStartupCheck();
      expect(blockedSqlite.allowed).toBe(false);
      expect(blockedSqlite.message).toContain('默认禁止使用SQLite');

      process.env.ALLOW_TRIAL_DATABASE_IN_PRODUCTION = 'true';
      process.env.SESSION_SECRET = 'test-session-secret-for-production-startup-32';
      const allowedTrial = getProductionStartupCheck();
      expect(allowedTrial.allowed).toBe(true);
      expect(allowedTrial.warnings.length).toBeGreaterThan(0);

      delete process.env.SERVER_SQLITE_FILE;
      delete process.env.ALLOW_TRIAL_DATABASE_IN_PRODUCTION;
      process.env.DATABASE_URL = 'postgres://vip_user:secret-password@db.example.com:5432/laoyou_vip';
      const allowedPostgres = getProductionStartupCheck();
      expect(allowedPostgres.allowed).toBe(true);
      expect(allowedPostgres.database.adapterStatus).toBe('active');
    } finally {
      if (previousMode === undefined) delete process.env.APP_MODE;
      else process.env.APP_MODE = previousMode;
      if (previousDatabaseUrl === undefined) delete process.env.DATABASE_URL;
      else process.env.DATABASE_URL = previousDatabaseUrl;
      if (previousSqlite === undefined) delete process.env.SERVER_SQLITE_FILE;
      else process.env.SERVER_SQLITE_FILE = previousSqlite;
      if (previousJson === undefined) delete process.env.SERVER_DATA_FILE;
      else process.env.SERVER_DATA_FILE = previousJson;
      if (previousAllowTrial === undefined) delete process.env.ALLOW_TRIAL_DATABASE_IN_PRODUCTION;
      else process.env.ALLOW_TRIAL_DATABASE_IN_PRODUCTION = previousAllowTrial;
      if (previousSessionSecret === undefined) delete process.env.SESSION_SECRET;
      else process.env.SESSION_SECRET = previousSessionSecret;
    }
  });

  it('postgres migration plan exposes the initial production schema contract', () => {
    const plan = getPostgresMigrationPlan();
    expect(plan.length).toBeGreaterThan(0);
    expect(plan[0].id).toBe('001_initial_core_schema');
    expect(plan[0].file).toContain('server/db/schema.sql');
    expect(plan[0].checksum).toMatch(/^[a-f0-9]{64}$/);
    expect(plan[0].bytes).toBeGreaterThan(10000);
  });

  it('production deployment keeps executable smoke and postgres backup gates', () => {
    const packageJson = JSON.parse(fs.readFileSync(path.resolve(process.cwd(), 'package.json'), 'utf8')) as { scripts?: Record<string, string> };
    expect(packageJson.scripts?.['smoke:production']).toContain('scripts/production-smoke.ts');
    expect(packageJson.scripts?.['go-live:check']).toContain('npm run test:e2e');
    expect(packageJson.scripts?.['go-live:check']).toContain('npm run env:production-check');
    expect(packageJson.scripts?.['go-live:check']).toContain('npm run ci:check');
    expect(packageJson.scripts?.['go-live:check']).toContain('npm run preprod:check');
    expect(packageJson.scripts?.['go-live:check']).toContain('npm run handoff:provider-pack');
    expect(packageJson.scripts?.['go-live:check']).toContain('npm run handoff:target-pack');
    expect(packageJson.scripts?.['go-live:check']).toContain('npm run release:check');
    expect(packageJson.scripts?.['go-live:check']).toContain('npm run provider:contract-check');
    expect(packageJson.scripts?.['go-live:check']).toContain('npm run load:production');
    expect(packageJson.scripts?.['release:evidence']).toContain('scripts/release-evidence.ts');
    expect(packageJson.scripts?.['go-live:target-check']).toContain('scripts/target-go-live-check.ts');
    expect(packageJson.scripts?.['provider:stub']).toContain('scripts/provider-proxy-stub.ts');
    expect(packageJson.scripts?.['ci:check']).toContain('scripts/ci-workflow-check.ts');
    expect(packageJson.scripts?.['provider:contract-stub-check']).toContain('scripts/provider-contract-stub-check.ts');
    expect(packageJson.scripts?.['handoff:provider-pack']).toContain('scripts/provider-handoff-pack.ts');
    expect(packageJson.scripts?.['handoff:target-pack']).toContain('scripts/target-readiness-pack.ts');
    expect(packageJson.scripts?.['preprod:check']).toContain('scripts/preprod-deployment-check.ts');
    expect(packageJson.scripts?.['release:check']).toContain('scripts/release-package-check.ts');
    expect(packageJson.scripts?.['release:bundle']).toContain('scripts/release-bundle.ts');
    expect(packageJson.scripts?.['release:verify']).toContain('scripts/release-bundle-verify.ts');
    expect(packageJson.scripts?.['release:smoke']).toContain('scripts/release-bundle-smoke.ts');
    expect(packageJson.scripts?.['db:postgres:backup']).toContain('server/db/postgres/postgresBackup.ts backup');
    expect(packageJson.scripts?.['db:postgres:backup:verify']).toContain('server/db/postgres/postgresBackup.ts verify');
    expect(packageJson.scripts?.['db:postgres:restore']).toContain('server/db/postgres/postgresBackup.ts restore');
    expect(packageJson.scripts?.['db:postgres:rehearsal']).toContain('scripts/postgres-production-rehearsal.ts');
    expect(fs.existsSync(path.resolve(process.cwd(), 'scripts/production-smoke.ts'))).toBe(true);
    expect(fs.existsSync(path.resolve(process.cwd(), 'scripts/release-evidence.ts'))).toBe(true);
    expect(fs.existsSync(path.resolve(process.cwd(), 'scripts/target-go-live-check.ts'))).toBe(true);
    expect(fs.existsSync(path.resolve(process.cwd(), 'Dockerfile'))).toBe(true);
    expect(fs.existsSync(path.resolve(process.cwd(), 'docker-compose.preprod.yml'))).toBe(true);
    expect(fs.existsSync(path.resolve(process.cwd(), '.env.preprod.example'))).toBe(true);
    expect(fs.existsSync(path.resolve(process.cwd(), 'docs/provider-proxy-openapi.yaml'))).toBe(true);
    expect(fs.existsSync(path.resolve(process.cwd(), 'scripts/provider-proxy-stub.ts'))).toBe(true);
    expect(fs.existsSync(path.resolve(process.cwd(), 'scripts/ci-workflow-check.ts'))).toBe(true);
    expect(fs.existsSync(path.resolve(process.cwd(), 'scripts/provider-contract-stub-check.ts'))).toBe(true);
    expect(fs.existsSync(path.resolve(process.cwd(), 'scripts/preprod-deployment-check.ts'))).toBe(true);
    expect(fs.existsSync(path.resolve(process.cwd(), 'scripts/release-package-check.ts'))).toBe(true);
    expect(fs.existsSync(path.resolve(process.cwd(), 'scripts/release-bundle.ts'))).toBe(true);
    expect(fs.existsSync(path.resolve(process.cwd(), 'scripts/release-bundle-verify.ts'))).toBe(true);
    expect(fs.existsSync(path.resolve(process.cwd(), 'scripts/release-bundle-smoke.ts'))).toBe(true);
    expect(fs.existsSync(path.resolve(process.cwd(), 'docs/release-manifest.json'))).toBe(true);
    expect(fs.existsSync(path.resolve(process.cwd(), '.github/workflows/quality-gates.yml'))).toBe(true);
    expect(fs.existsSync(path.resolve(process.cwd(), '.github/workflows/target-go-live.yml'))).toBe(true);
    expect(fs.existsSync(path.resolve(process.cwd(), 'server/db/postgres/postgresBackup.ts'))).toBe(true);
    const rehearsalScript = fs.readFileSync(path.resolve(process.cwd(), 'scripts/postgres-production-rehearsal.ts'), 'utf8');
    expect(rehearsalScript).toContain('runPostgresMigrations');
    expect(rehearsalScript).toContain('exportPostgresSnapshotBackup');
    expect(rehearsalScript).toContain('production-smoke.ts');
  });

  it('postgres backup manifest verifies checksum and restore confirmation', async () => {
    const previousDatabaseUrl = process.env.DATABASE_URL;
    const db = createRepository();
    const dataJson = JSON.stringify({ version: 1, data: db });
    const backupFile = path.join(os.tmpdir(), `laoyou-postgres-backup-${Date.now()}.json`);
    try {
      process.env.DATABASE_URL = 'postgres://vip_user:secret-password@db.example.com:5432/laoyou_vip';
      const manifest = createPostgresBackupManifest({
        dataJson,
        schemaVersion: 'schema-test',
        snapshotUpdatedAt: '2026-05-31T12:00:00.000Z',
        coreTableCounts: { customers: db.customers.length, follow_tasks: db.followTasks.length },
        createdAt: '2026-05-31T12:00:00.000Z'
      });
      expect(verifyPostgresBackupManifest(manifest).customers.length).toBe(db.customers.length);
      expect(() => verifyPostgresBackupManifest({ ...manifest, checksum: 'bad-checksum' })).toThrow('checksum');

      await fs.promises.writeFile(backupFile, JSON.stringify(manifest), 'utf8');
      const loaded = await readPostgresBackupFile(backupFile);
      expect(loaded.checksum).toBe(manifest.checksum);

      const calls: Array<{ text: string; values?: unknown[] }> = [];
      const client: PostgresQueryable = {
        query: vi.fn(async (text: string, values?: unknown[]) => {
          calls.push({ text: text.trim(), values });
          return { rowCount: text.trim().startsWith('insert') ? 1 : null, rows: [] };
        })
      };
      await expect(restorePostgresSnapshotBackup({ inputFile: backupFile, client })).rejects.toThrow('POSTGRES_RESTORE_CONFIRM');
      await restorePostgresSnapshotBackup({ inputFile: backupFile, client, confirmation: 'I_UNDERSTAND_OVERWRITE' });
      expect(calls.some((call) => call.text.includes('insert into app_snapshots'))).toBe(true);
      expect(calls.some((call) => call.text.includes('insert into customers'))).toBe(true);
    } finally {
      await fs.promises.rm(backupFile, { force: true });
      if (previousDatabaseUrl === undefined) delete process.env.DATABASE_URL;
      else process.env.DATABASE_URL = previousDatabaseUrl;
    }
  });

  it('postgres backup export writes a portable current snapshot file', async () => {
    const db = createRepository();
    const dataJson = JSON.stringify({ version: 1, data: db });
    const outputFile = path.join(os.tmpdir(), `laoyou-postgres-export-${Date.now()}.json`);
    const client: PostgresQueryable = {
      query: vi.fn(async (text: string) => {
        const sql = text.trim();
        if (sql.includes('from app_meta')) return { rowCount: 1, rows: [{ value: 'schema-test' }] };
        if (sql.includes('from app_snapshots')) {
          return {
            rowCount: 1,
            rows: [{ version: 1, data_json: dataJson, updated_at: '2026-05-31T12:00:00.000Z' }]
          };
        }
        if (sql.includes('count(*)')) return { rowCount: 1, rows: [{ count: 3 }] };
        return { rowCount: 0, rows: [] };
      })
    };

    const result = await exportPostgresSnapshotBackup({ client, outputFile });
    expect(result.outputFile).toBe(outputFile);
    expect(result.manifest.schemaVersion).toBe('schema-test');
    const loaded = await readPostgresBackupFile(outputFile);
    expect(loaded.snapshot.dataJson).toBe(dataJson);
    expect(loaded.coreTableCounts.customers).toBe(3);
    await fs.promises.rm(outputFile, { force: true });
  });

  it('postgres SQL builders map core business writes to parameterized upserts', () => {
    const db = createRepository();
    const conversationAnalysisResult = {
      id: 'conv-sql-builder-test',
      sourceType: 'TicNote' as const,
      sourceId: db.ticNoteRecords[0].id,
      customerId: db.customers[0].id,
      salesId: db.customers[0].salesId,
      storeId: db.customers[0].storeId,
      provider: '对话分析',
      analysisStatus: 'success' as const,
      customerIntent: '测试客户意图',
      emotion: '中性' as const,
      riskSignals: [],
      objections: [],
      preferences: ['靠窗座位'],
      nextActions: ['继续跟进'],
      qualityScore: 82,
      qualityDimensions: [],
      suggestedTags: ['靠窗'],
      confidence: 88,
      modelVersion: 'conversation-analysis-test',
      createdAt: '2026-06-06 00:00:00',
      updatedAt: '2026-06-06 00:00:00'
    };
    const customerStatement = buildCustomerUpsertStatement(db.customers[0]);
    expect(customerStatement.table).toBe('customers');
    expect(customerStatement.text).toContain('on conflict(id) do update');
    expect(customerStatement.text).toContain('$1');
    expect(customerStatement.values[0]).toBe(db.customers[0].id);
    expect(customerStatement.values).toContain(db.customers[0].phone);
    expect(customerStatement.values.some((value) => typeof value === 'string' && value.includes('familyBirthdays'))).toBe(true);

    const auditStatement = buildOperationAuditInsertStatement(db.operationAudits[0]);
    expect(auditStatement.table).toBe('operation_audits');
    expect(auditStatement.values).toContain(db.operationAudits[0].summary);
    expect(auditStatement.text).not.toContain(db.operationAudits[0].summary);

    const statements = buildPostgresCoreBusinessWriteStatements({
      customers: [db.customers[0]],
      followTasks: [db.followTasks[0]],
      interactions: [db.interactions[0]],
      customerTransfers: [db.customerTransfers[0]],
      memberships: [db.memberships[0]],
      paymentOrders: [db.paymentOrders[0]],
      smsSendRecords: [db.smsSendRecords[0]],
      smsConsents: [db.smsConsents[0]],
      wecomMessages: [db.wecomMessages[0]],
      ticNoteRecords: [db.ticNoteRecords[0]],
      customerTags: [db.customerTags[0]],
      salesActionReviews: [db.salesActionReviews[0]],
      conversationAnalysisResults: [conversationAnalysisResult],
      providerCallbackEvents: [db.providerCallbackEvents[0]]
    });
    expect(statements.map((statement) => statement.table)).toEqual([
      'customers',
      'follow_tasks',
      'interactions',
      'customer_transfers',
      'memberships',
      'payment_orders',
      'sms_send_records',
      'sms_consents',
      'wecom_messages',
      'ticnote_records',
      'customer_tags',
      'sales_action_reviews',
      'conversation_analysis_results',
      'provider_callback_events'
    ]);
    expect(statements.every((statement) => statement.values.length > 0 && statement.text.includes('on conflict'))).toBe(true);

    const mirrorStatements = buildPostgresSnapshotMirrorStatements({
      customers: [db.customers[0]],
      followTasks: [db.followTasks[0]],
      interactions: [db.interactions[0]],
      memberships: [db.memberships[0]],
      paymentOrders: [db.paymentOrders[0]],
      smsSendRecords: [db.smsSendRecords[0]],
      operationAudits: [db.operationAudits[0]]
    });
    expect(mirrorStatements.map((statement) => statement.table)).toEqual([
      'customers',
      'memberships',
      'follow_tasks',
      'interactions',
      'payment_orders',
      'sms_send_records',
      'operation_audits'
    ]);

    const fullMirrorStatements = buildPostgresSnapshotMirrorStatements({
      stores: [db.stores[0]],
      users: [db.users[0]],
      followNodes: [db.followNodes[0]],
      scriptTemplates: [db.scriptTemplates[0]],
      knowledgeItems: [db.knowledgeItems[0]],
      customers: [db.customers[0]],
      crmMembers: [db.crmMembers[0]],
      posOrders: [db.posOrders[0]],
      coupons: [db.coupons[0]],
      pointRecords: [db.pointRecords[0]],
      storedValueRecords: [db.storedValueRecords[0]],
      memberships: [db.memberships[0]],
      followTasks: [db.followTasks[0]],
      interactions: [db.interactions[0]],
      ticNoteRecords: [db.ticNoteRecords[0]],
      conversationAnalysisResults: [conversationAnalysisResult],
      customerTags: [db.customerTags[0]],
      salesActionReviews: [db.salesActionReviews[0]],
      customerTransfers: [db.customerTransfers[0]],
      paymentOrders: [db.paymentOrders[0]],
      smsSendRecords: [db.smsSendRecords[0]],
      smsConsents: [db.smsConsents[0]],
      wecomMessages: [db.wecomMessages[0]],
      providerCallbackEvents: [db.providerCallbackEvents[0]],
      operationAudits: [db.operationAudits[0]]
    });
    expect(fullMirrorStatements.map((statement) => statement.table)).toEqual([
      'stores',
      'users',
      'follow_nodes',
      'script_templates',
      'knowledge_items',
      'customers',
      'crm_members',
      'pos_orders',
      'coupons',
      'point_records',
      'stored_value_records',
      'memberships',
      'follow_tasks',
      'interactions',
      'ticnote_records',
      'conversation_analysis_results',
      'customer_tags',
      'sales_action_reviews',
      'customer_transfers',
      'payment_orders',
      'sms_send_records',
      'sms_consents',
      'wecom_messages',
      'provider_callback_events',
      'operation_audits'
    ]);

	    const cleanupStatements = buildPostgresSnapshotMirrorCleanupStatements({
	      customers: [db.customers[0]],
	      crmMembers: [db.crmMembers[0]],
	      posOrders: [db.posOrders[0]],
      coupons: [db.coupons[0]],
      pointRecords: [db.pointRecords[0]],
      storedValueRecords: [db.storedValueRecords[0]],
      memberships: [db.memberships[0]],
      interactions: [db.interactions[0]],
      conversationAnalysisResults: [conversationAnalysisResult],
      ticNoteRecords: [db.ticNoteRecords[0]],
      customerTags: [db.customerTags[0]],
      salesActionReviews: [db.salesActionReviews[0]],
      customerTransfers: [db.customerTransfers[0]],
      paymentOrders: [db.paymentOrders[0]],
      smsSendRecords: [db.smsSendRecords[0]],
      smsConsents: [db.smsConsents[0]],
      wecomMessages: [db.wecomMessages[0]],
      providerCallbackEvents: [db.providerCallbackEvents[0]],
      operationAudits: [db.operationAudits[0]]
    });
    expect(cleanupStatements.map((statement) => statement.table)).toEqual([
      'operation_audits',
      'provider_callback_events',
      'wecom_messages',
      'sms_send_records',
      'payment_orders',
      'interactions',
      'conversation_analysis_results',
      'ticnote_records',
      'sales_action_reviews',
      'customer_tags',
      'customer_transfers',
      'sms_consents',
      'crm_members',
      'pos_orders',
      'coupons',
	      'point_records',
	      'stored_value_records',
	      'memberships',
	      'customers'
	    ]);
	    expect(cleanupStatements.find((statement) => statement.table === 'sms_consents')?.text).toContain('customer_id <> all');
  });

  it('postgres snapshot persistence mirrors core business tables inside the same transaction', async () => {
    const previousDatabaseUrl = process.env.DATABASE_URL;
    const db = createRepository();
    process.env.DATABASE_URL = 'postgres://vip_user:secret-password@db.example.com:5432/laoyou_vip';
    const calls: Array<{ text: string; values?: unknown[] }> = [];
    const client: PostgresQueryable = {
      query: vi.fn(async (text: string, values?: unknown[]) => {
        calls.push({ text: text.trim(), values });
        return { rowCount: text.trim().startsWith('insert') ? 1 : null, rows: [] };
      })
    };

    try {
      await persistPostgresSnapshot(db, { client, skipHealthCheck: true });
      expect(calls[0].text).toBe('begin');
      expect(calls.at(-1)?.text).toBe('commit');
      const appSnapshotIndex = calls.findIndex((call) => call.text.includes('insert into app_snapshots'));
      const smsCleanupIndex = calls.findIndex((call) => call.text.includes('delete from sms_send_records'));
      const storeIndex = calls.findIndex((call) => call.text.includes('insert into stores'));
      const userIndex = calls.findIndex((call) => call.text.includes('insert into users'));
      const nodeIndex = calls.findIndex((call) => call.text.includes('insert into follow_nodes'));
      const customerIndex = calls.findIndex((call) => call.text.includes('insert into customers'));
      const paymentIndex = calls.findIndex((call) => call.text.includes('insert into payment_orders'));
      const auditIndex = calls.findIndex((call) => call.text.includes('insert into operation_audits'));
      expect(appSnapshotIndex).toBeGreaterThan(0);
      expect(smsCleanupIndex).toBeGreaterThan(appSnapshotIndex);
      expect(storeIndex).toBeGreaterThan(smsCleanupIndex);
      expect(userIndex).toBeGreaterThan(storeIndex);
      expect(nodeIndex).toBeGreaterThan(userIndex);
      expect(customerIndex).toBeGreaterThan(nodeIndex);
      expect(paymentIndex).toBeGreaterThan(customerIndex);
      expect(auditIndex).toBeGreaterThan(paymentIndex);
      expect(calls.some((call) => call.text.includes('insert into sms_send_records'))).toBe(true);
      expect(calls.some((call) => call.text.includes('insert into wecom_messages'))).toBe(true);
      expect(calls.some((call) => call.text.includes('insert into provider_callback_events'))).toBe(true);
    } finally {
      if (previousDatabaseUrl === undefined) delete process.env.DATABASE_URL;
      else process.env.DATABASE_URL = previousDatabaseUrl;
    }
  });

  it('postgres executor wraps DAO statements in a transaction boundary', async () => {
    expect(() => assertPostgresDatabaseUrl('')).toThrow(/DATABASE_URL=postgres/);
    expect(assertPostgresDatabaseUrl('postgresql://vip_user:secret@localhost:5432/laoyou')).toContain('postgresql://');

    const db = createRepository();
    const statements = [
      buildCustomerUpsertStatement(db.customers[0]),
      buildOperationAuditInsertStatement(db.operationAudits[0])
    ];
    const calls: Array<{ text: string; values?: unknown[] }> = [];
    const client: PostgresQueryable = {
      query: vi.fn(async (text: string, values?: unknown[]) => {
        calls.push({ text, values });
        return { rowCount: text.trim().startsWith('insert') ? 1 : null, rows: [] };
      })
    };

    const result = await executePostgresStatements(statements, { client });
    expect(result.statementCount).toBe(2);
    expect(result.affectedRows).toBe(2);
    expect(result.tables).toEqual(['customers', 'operation_audits']);
    expect(calls[0].text).toBe('begin');
    expect(calls.at(-1)?.text).toBe('commit');
    expect(calls[1].values?.[0]).toBe(db.customers[0].id);
  });

  it('postgres executor rolls back failed DAO statements', async () => {
    const db = createRepository();
    const statement = buildCustomerUpsertStatement(db.customers[0]);
    const calls: string[] = [];
    const client: PostgresQueryable = {
      query: vi.fn(async (text: string) => {
        calls.push(text);
        if (text.includes('insert into customers')) throw new Error('database unavailable');
        return { rowCount: null, rows: [] };
      })
    };

    await expect(executePostgresStatements([statement], { client })).rejects.toThrow(/database unavailable/);
    expect(calls[0]).toBe('begin');
    expect(calls.at(-1)).toBe('rollback');
  });

  it('postgres scheduler lock acquires with one atomic upsert and blocks active owners', async () => {
    const calls: Array<{ text: string; values?: unknown[] }> = [];
    let insertAttempts = 0;
    const lockedRow = {
      key: 'task_generation',
      owner_id: 'scheduler-owner-1',
      owner_type: 'scheduler',
      status: 'locked',
      locked_at: new Date('2026-05-31T10:00:00+08:00'),
      expires_at: new Date('2026-05-31T10:30:00+08:00'),
      released_at: null,
      last_error: null
    };
    const client: PostgresQueryable = {
      query: vi.fn(async (text: string, values?: unknown[]) => {
        calls.push({ text: text.trim(), values });
        if (text.includes('insert into scheduler_locks')) {
          insertAttempts += 1;
          return { rowCount: insertAttempts === 1 ? 1 : 0, rows: insertAttempts === 1 ? [lockedRow] : [] };
        }
        if (text.includes('update scheduler_locks')) {
          return {
            rowCount: 1,
            rows: [
              {
                ...lockedRow,
                status: 'released',
                released_at: new Date('2026-05-31T10:05:00+08:00'),
                last_error: 'manual stop'
              }
            ]
          };
        }
        if (text.includes('from scheduler_locks')) return { rowCount: 1, rows: [lockedRow] };
        return { rowCount: 0, rows: [] };
      })
    };

    const acquired = await acquirePostgresSchedulerLock({
      client,
      ownerId: 'scheduler-owner-1',
      ownerType: 'scheduler',
      lockedAt: '2026-05-31 10:00:00',
      expiresAt: '2026-05-31 10:30:00'
    });
    expect(acquired.acquired).toBe(true);
    expect(acquired.lock?.ownerId).toBe('scheduler-owner-1');

    const blocked = await acquirePostgresSchedulerLock({
      client,
      ownerId: 'scheduler-owner-2',
      ownerType: 'scheduler',
      lockedAt: '2026-05-31 10:01:00',
      expiresAt: '2026-05-31 10:31:00'
    });
    expect(blocked.acquired).toBe(false);
    expect(blocked.lock?.ownerId).toBe('scheduler-owner-1');

    const released = await releasePostgresSchedulerLock({
      client,
      ownerId: 'scheduler-owner-1',
      releasedAt: '2026-05-31 10:05:00',
      lastError: 'manual stop'
    });
    expect(released?.status).toBe('released');
    expect(released?.lastError).toBe('manual stop');
    expect(calls[0].text).toContain('on conflict(key) do update');
    expect(calls[0].text).toContain('where scheduler_locks.status <>');
    expect(calls[0].values).toEqual(['task_generation', 'tenant-laoyou', 'scheduler-owner-1', 'scheduler', '2026-05-31 10:00:00', '2026-05-31 10:30:00']);
    expect(calls.some((call) => call.text.includes('update scheduler_locks') && call.values?.[1] === 'scheduler-owner-1')).toBe(true);
  });

  it('postgres table read repository maps core operations and evidence rows', async () => {
    const db = createRepository();
    const customer = db.customers[0];
    const task = db.followTasks[0];
    const payment = db.paymentOrders[0];
    const sms = db.smsSendRecords[0];
    const consent = db.smsConsents[0];
    const audit = db.operationAudits[0];
    const rowsByTable: Record<string, Record<string, unknown>[]> = {
      customers: [{
        id: customer.id,
        store_id: customer.storeId,
        sales_id: customer.salesId,
        name: customer.name,
        phone: customer.phone,
        member_id: customer.memberId,
        external_user_id: customer.externalUserId,
        source: customer.source,
        vip_level: customer.vipLevel,
        manual_vip_level: customer.manualVipLevel,
        risk_level: customer.riskLevel,
        is_enterprise: customer.isEnterprise,
        company_name: customer.companyName,
        total_spend: customer.totalSpend,
        consume_count: customer.consumeCount,
        avg_order_amount: customer.avgOrderAmount,
        stored_value_balance: customer.storedValueBalance,
        points: customer.points,
        coupon_count: customer.couponCount,
        recent_consume_at: customer.recentConsumeAt,
        wecom_added_at: customer.wecomAddedAt,
        crm_status: customer.crmStatus,
        wecom_status: customer.wecomStatus,
        profile_json: JSON.stringify(customer.profile),
        preference_json: JSON.stringify(customer.preference),
        tags_json: JSON.stringify(customer.tags),
        created_at: customer.createdAt
      }],
      follow_tasks: [{
        id: task.id,
        customer_id: task.customerId,
        node_id: task.nodeId,
        source: task.source,
        status: task.status,
        due_at: task.dueAt,
        created_at: task.createdAt,
        completed_at: task.completedAt,
        assigned_sales_id: task.assignedSalesId,
        store_id: task.storeId,
        priority: task.priority,
        last_interaction_summary: task.lastInteractionSummary,
        recommended_script_id: task.recommendedScriptId,
        membership_id: task.membershipId,
        payment_order_id: task.paymentOrderId,
        sms_template_id: task.smsTemplateId,
        result: task.result,
        remark: task.remark
      }],
      payment_orders: [{
        id: payment.id,
        customer_id: payment.customerId,
        membership_id: payment.membershipId,
        order_type: payment.orderType,
        product_name: payment.productName,
        amount: payment.amount,
        discount_amount: payment.discountAmount,
        actual_amount: payment.actualAmount,
        payment_channel: payment.paymentChannel,
        payment_status: payment.paymentStatus,
        payment_url: payment.paymentUrl,
        qr_code_url: payment.qrCodeUrl,
        transaction_no: payment.transactionNo,
        created_at: payment.createdAt,
        paid_at: payment.paidAt,
        expired_at: payment.expiredAt,
        refund_status: payment.refundStatus,
        operator_id: payment.operatorId,
        store_id: payment.storeId,
        remark: payment.remark
      }],
      sms_send_records: [{
        id: sms.id,
        customer_id: sms.customerId,
        task_id: sms.taskId,
        template_id: sms.templateId,
        phone_masked: sms.phoneMasked,
        content: sms.content,
        variables_json: JSON.stringify(sms.variables),
        sender_id: sms.senderId,
        store_id: sms.storeId,
        status: sms.status,
        provider_message_id: sms.providerMessageId,
        failure_reason: sms.failureReason,
        sent_at: sms.sentAt,
        delivered_at: sms.deliveredAt,
        created_at: sms.createdAt
      }],
      sms_consents: [{
        customer_id: consent.customerId,
        phone: consent.phone,
        sms_allowed: consent.smsAllowed,
        unsubscribed: consent.unsubscribed,
        blacklisted: consent.blacklisted,
        last_consent_at: consent.lastConsentAt,
        unsubscribe_at: consent.unsubscribeAt,
        reason: consent.reason
      }],
      operation_audits: [{
        id: audit.id,
        module: audit.module,
        action: audit.action,
        operator_id: audit.operatorId,
        operator_name: audit.operatorName,
        operator_role: audit.operatorRole,
        operator_role_name: audit.operatorRoleName,
        store_id: audit.storeId,
        target_type: audit.targetType,
        target_id: audit.targetId,
        target_name: audit.targetName,
        before_value: audit.before,
        after_value: audit.after,
        summary: audit.summary,
        result: audit.result,
        ip: audit.ip,
        user_agent: audit.userAgent,
        created_at: audit.createdAt
      }]
    };
    const client: PostgresQueryable = {
      query: vi.fn(async (text: string) => {
        const table = /from ([a-z_]+)/.exec(text)?.[1] || '';
        return { rowCount: null, rows: rowsByTable[table] || [] };
      })
    };

    const core = await loadPostgresCoreOperationsReadModel({ client });
    const evidence = await loadPostgresOperationalEvidenceReadModel({ client });
    expect(core.customers[0].id).toBe(customer.id);
    expect(core.followTasks[0].id).toBe(task.id);
    expect(core.paymentOrders[0].id).toBe(payment.id);
    expect(core.smsSendRecords[0].id).toBe(sms.id);
    expect(core.smsConsents[0].customerId).toBe(consent.customerId);
    expect(evidence.operationAudits[0].id).toBe(audit.id);
    expect((client.query as ReturnType<typeof vi.fn>).mock.calls.some(([text]) => String(text).includes('profile_json::text as profile_json'))).toBe(true);
  });

  it('postgres table write repository persists core batches and audits through parameterized statements', async () => {
    const db = createRepository();
    const customer = db.customers[0];
    const task = db.followTasks[0];
    const interaction = db.interactions[0];
    const audit = db.operationAudits[0];
    const calls: Array<{ text: string; values?: unknown[] }> = [];
    const client: PostgresQueryable = {
      query: vi.fn(async (text: string, values?: unknown[]) => {
        calls.push({ text: text.trim(), values });
        return { rowCount: text.trim().startsWith('insert') ? 1 : null, rows: [] };
      })
    };

    await expect(persistPostgresCoreBusinessWriteBatch({ customers: [customer], followTasks: [task], interactions: [interaction] }, { client })).resolves.toBe(true);
    await expect(appendPostgresOperationAudit(audit, { client })).resolves.toBe(true);
    expect(calls.filter((call) => call.text === 'begin')).toHaveLength(2);
    expect(calls.filter((call) => call.text === 'commit')).toHaveLength(2);
    expect(calls.some((call) => call.text.includes('insert into customers') && call.values?.[0] === customer.id)).toBe(true);
    expect(calls.some((call) => call.text.includes('insert into follow_tasks') && call.values?.[0] === task.id)).toBe(true);
    expect(calls.some((call) => call.text.includes('insert into interactions') && call.values?.[0] === interaction.id)).toBe(true);
    expect(calls.some((call) => call.text.includes('insert into operation_audits') && call.values?.[0] === audit.id)).toBe(true);
    expect(calls.some((call) => call.text.includes(customer.name))).toBe(false);
    expect(calls.some((call) => call.text.includes(audit.summary))).toBe(false);
  });

  it('postgres write context flushes table writes inside the snapshot transaction', async () => {
    const previousDatabaseUrl = process.env.DATABASE_URL;
    const db = createRepository();
    const customer = db.customers[0];
    const interaction = db.interactions[0];
    process.env.DATABASE_URL = 'postgres://vip_user:secret-password@db.example.com:5432/laoyou_vip';
    const calls: Array<{ text: string; values?: unknown[] }> = [];
    const client: PostgresQueryable = {
      query: vi.fn(async (text: string, values?: unknown[]) => {
        calls.push({ text: text.trim(), values });
        return { rowCount: text.trim().startsWith('insert') ? 1 : null, rows: [] };
      })
    };

    try {
      await runWithPostgresWriteContext(async () => {
        await persistPostgresCoreBusinessWriteBatch({ customers: [customer], interactions: [interaction] });
        expect(calls).toHaveLength(0);
        await persistPostgresSnapshot(db, { client, skipHealthCheck: true, syncCoreTables: false });
      });
      expect(calls.filter((call) => call.text === 'begin')).toHaveLength(1);
      expect(calls.filter((call) => call.text === 'commit')).toHaveLength(1);
      const snapshotIndex = calls.findIndex((call) => call.text.includes('insert into app_snapshots'));
      const customerIndex = calls.findIndex((call) => call.text.includes('insert into customers'));
      const interactionIndex = calls.findIndex((call) => call.text.includes('insert into interactions'));
      expect(snapshotIndex).toBeGreaterThan(0);
      expect(customerIndex).toBeGreaterThan(snapshotIndex);
      expect(interactionIndex).toBeGreaterThan(customerIndex);
      expect(calls.at(-1)?.text).toBe('commit');
    } finally {
      if (previousDatabaseUrl === undefined) delete process.env.DATABASE_URL;
      else process.env.DATABASE_URL = previousDatabaseUrl;
    }
  });

  it('repository transaction can rollback in-memory mutations before persistence', async () => {
    const db = createRepository();
    const originalName = db.customers[0].name;
    const originalTaskCount = db.followTasks.length;
    const transaction = beginRepositoryTransaction(db);
    db.customers[0].name = '应被回滚的客户';
    db.followTasks.pop();
    transaction.rollback();

    expect(db.customers[0].name).toBe(originalName);
    expect(db.followTasks.length).toBe(originalTaskCount);
  });

  it('business repository ports stay inert when no sqlite backend is configured', () => {
    const previousSqlite = process.env.SERVER_SQLITE_FILE;
    const previousDatabaseUrl = process.env.DATABASE_URL;
    delete process.env.SERVER_SQLITE_FILE;
    delete process.env.DATABASE_URL;
    try {
      const audit: OperationAudit = {
        id: 'audit-port-noop',
        module: '系统配置',
        action: '业务仓库端口空实现验证',
        operatorId: 'u-system-admin',
        operatorName: '系统管理员',
        operatorRole: 'system_admin',
        operatorRoleName: '系统管理员',
        targetType: '系统',
        targetId: 'business-repository',
        summary: '未启用SQLite时业务仓库端口不直接写文件',
        result: '成功',
        createdAt: new Date().toISOString()
      };

      expect(loadBusinessCoreOperationsReadModel()).toBeUndefined();
      expect(loadBusinessOperationalEvidenceReadModel()).toBeUndefined();
      expect(persistBusinessWriteBatch({ customers: [] })).toBe(false);
      expect(appendOperationAuditRecord(audit)).toBe(false);
    } finally {
      if (previousSqlite === undefined) delete process.env.SERVER_SQLITE_FILE;
      else process.env.SERVER_SQLITE_FILE = previousSqlite;
      if (previousDatabaseUrl === undefined) delete process.env.DATABASE_URL;
      else process.env.DATABASE_URL = previousDatabaseUrl;
    }
  });

  it('postgres business repository status is explicit about partial table DAO coverage', () => {
    const previousSqlite = process.env.SERVER_SQLITE_FILE;
    const previousDatabaseUrl = process.env.DATABASE_URL;
    delete process.env.SERVER_SQLITE_FILE;
    process.env.DATABASE_URL = 'postgres://vip_user:secret-password@db.example.com:5432/laoyou_vip';
    try {
      const readStatus = getBusinessReadRepositoryStatus();
      const writeStatus = getBusinessWriteRepositoryStatus();
      expect(readStatus.backend).toBe('postgres');
      expect(readStatus.implementation).toBe('PostgresTableBusinessReadRepository');
      expect(readStatus.adapterStatus).toBe('contract_only');
      expect(readStatus.snapshotPersistence).toBe(true);
      expect(readStatus.coreOperationsReadModel).toBe(true);
      expect(readStatus.operationalEvidenceReadModel).toBe(true);
      expect(writeStatus.backend).toBe('postgres');
      expect(writeStatus.implementation).toBe('PostgresTableBusinessWriteRepository');
      expect(writeStatus.adapterStatus).toBe('contract_only');
      expect(writeStatus.snapshotPersistence).toBe(true);
      expect(writeStatus.coreBatchWrites).toBe(true);
      expect(writeStatus.auditWrites).toBe(true);
      expect(writeStatus.configAssetWrites).toBe(true);
    } finally {
      if (previousSqlite === undefined) delete process.env.SERVER_SQLITE_FILE;
      else process.env.SERVER_SQLITE_FILE = previousSqlite;
      if (previousDatabaseUrl === undefined) delete process.env.DATABASE_URL;
      else process.env.DATABASE_URL = previousDatabaseUrl;
    }
  });

  it('business repository ports read and write sqlite trial tables without app route coupling', () => {
    const previousSqlite = process.env.SERVER_SQLITE_FILE;
    const previousJson = process.env.SERVER_DATA_FILE;
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'laoyou-vip-business-repo-'));
    const file = path.join(dir, 'business-repo.sqlite');
    process.env.SERVER_SQLITE_FILE = file;
    delete process.env.SERVER_DATA_FILE;
    try {
      const db = createRepository();
      const now = new Date().toISOString();
      const customer = {
        ...db.customers[0],
        name: '业务仓库端口客户',
        totalSpend: db.customers[0].totalSpend + 100
      };
      const interaction = {
        id: 'interaction-business-repo-001',
        customerId: customer.id,
        salesId: customer.salesId || 'u-sales-1',
        channel: '手动记录',
        type: '系统事件',
        summary: '业务仓库端口写入验证',
        content: '通过业务写仓库端口写入互动时间线',
        createdAt: now
      } as const;
      const audit: OperationAudit = {
        id: 'audit-business-repo-001',
        module: '系统配置',
        action: '业务仓库端口写入验证',
        operatorId: 'u-system-admin',
        operatorName: '系统管理员',
        operatorRole: 'system_admin',
        operatorRoleName: '系统管理员',
        targetType: '系统',
        targetId: 'business-repository',
        summary: '通过业务写仓库端口写入审计表',
        result: '成功',
        createdAt: now
      };

      expect(persistBusinessWriteBatch({ customers: [customer], interactions: [interaction] })).toBe(true);
      expect(appendOperationAuditRecord(audit)).toBe(true);

      const core = loadBusinessCoreOperationsReadModel();
      expect(core?.customers.find((item) => item.id === customer.id)?.name).toBe('业务仓库端口客户');
      expect(core?.interactions.find((item) => item.id === interaction.id)?.summary).toBe('业务仓库端口写入验证');

      const evidence = loadBusinessOperationalEvidenceReadModel();
      expect(evidence?.operationAudits.find((item) => item.id === audit.id)?.summary).toBe('通过业务写仓库端口写入审计表');
    } finally {
      if (previousSqlite === undefined) delete process.env.SERVER_SQLITE_FILE;
      else process.env.SERVER_SQLITE_FILE = previousSqlite;
      if (previousJson === undefined) delete process.env.SERVER_DATA_FILE;
      else process.env.SERVER_DATA_FILE = previousJson;
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });

  it('payment domain enforces sales creation and finance confirmation boundaries', async () => {
    const db = createRepository();
    const sales = db.users.find((user) => user.role === 'sales');
    const finance = db.users.find((user) => user.role === 'finance');
    if (!sales || !finance) throw new Error('缺少测试销售或财务用户');
    const customer = db.customers.find((item) => item.salesId === sales.id);
    if (!customer) throw new Error('缺少测试销售名下客户');
    const membership = db.memberships.find((item) => item.customerId === customer.id);

    const blockedCreate = await createPaymentOrderWorkflow(db, finance, {
      customerId: customer.id,
      productName: '财务越权创建续费订单',
      amount: 1888,
      paymentChannel: 'offline_transfer'
    });
    expect(blockedCreate.ok).toBe(false);
    if (!blockedCreate.ok) expect(blockedCreate.httpStatus).toBe(403);

    const created = await createPaymentOrderWorkflow(db, sales, {
      customerId: customer.id,
      membershipId: membership?.id,
      productName: 'VIP年度权益线下续费',
      amount: 1888,
      paymentChannel: 'offline_transfer'
    });
    expect(created.ok).toBe(true);
    if (!created.ok) throw new Error(created.message);
    expect(created.order.paymentStatus).toBe('offline_pending_confirm');
    expect(db.interactions.some((item) => item.relatedId === created.order.id && item.type === '支付记录')).toBe(true);

    const salesConfirm = confirmOfflinePaymentWorkflow(db, sales, created.order.id);
    expect(salesConfirm.ok).toBe(false);
    if (!salesConfirm.ok) expect(salesConfirm.httpStatus).toBe(403);

    const financeConfirm = confirmOfflinePaymentWorkflow(db, finance, created.order.id);
    expect(financeConfirm.ok).toBe(true);
    if (!financeConfirm.ok) throw new Error(financeConfirm.message);
    expect(financeConfirm.order.paymentStatus).toBe('success');
  });

  it('payment provider callback updates online orders without a frontend mock callback path', async () => {
    const db = createRepository();
    const sales = db.users.find((user) => user.role === 'sales');
    if (!sales) throw new Error('缺少测试销售用户');
    const customer = db.customers.find((item) => item.salesId === sales.id);
    if (!customer) throw new Error('缺少测试销售名下客户');
    const membership = db.memberships.find((item) => item.customerId === customer.id);
    const created = await createPaymentOrderWorkflow(db, sales, {
      customerId: customer.id,
      membershipId: membership?.id,
      productName: 'VIP年度权益线上续费',
      amount: 2688,
      paymentChannel: 'wecom_payment_link'
    });
    expect(created.ok).toBe(true);
    if (!created.ok) throw new Error(created.message);

    const callback = applyPaymentProviderCallbackWorkflow(db, created.order.id, 'success', '支付服务商支付成功回调', 'TX-PROVIDER-001');
    expect(callback.ok).toBe(true);
    if (!callback.ok) throw new Error(callback.message);
    expect(callback.order.paymentStatus).toBe('success');
    expect(callback.order.transactionNo).toBe('TX-PROVIDER-001');
    expect(db.memberships.find((item) => item.id === membership?.id)?.status).toBe('renewed');
    expect(db.operationAudits.some((item) => item.targetId === created.order.id && item.operatorId === 'system' && item.action === '支付成功并续费')).toBe(true);
  });

  it('membership domain blocks sales from bypassing payment while allowing finance correction with audit', () => {
    const db = createRepository();
    const sales = db.users.find((user) => user.role === 'sales');
    const finance = db.users.find((user) => user.role === 'finance');
    if (!sales || !finance) throw new Error('缺少测试销售或财务用户');
    const customer = db.customers.find((item) => item.salesId === sales.id);
    if (!customer) throw new Error('缺少测试销售名下客户');
    const membership = db.memberships.find((item) => item.customerId === customer.id);
    if (!membership) throw new Error('缺少测试会员权益');
    const originalExpireAt = membership.expireAt;

    const blocked = manualRenewMembershipWorkflow(db, sales, membership.id, 12);
    expect(blocked.ok).toBe(false);
    if (!blocked.ok) {
      expect(blocked.httpStatus).toBe(403);
      expect(blocked.message).toContain('不能绕过支付订单');
    }
    expect(membership.expireAt).toBe(originalExpireAt);
    expect(db.operationAudits.some((audit) => audit.module === '会员续费' && audit.action === '手动登记会员续费拦截')).toBe(true);

    const renewed = manualRenewMembershipWorkflow(db, finance, membership.id, 12);
    expect(renewed.ok).toBe(true);
    if (!renewed.ok) throw new Error(renewed.message);
    expect(renewed.membership.expireAt).not.toBe(originalExpireAt);
    expect(db.interactions.some((item) => item.relatedId === membership.id && item.type === '续费记录')).toBe(true);
    expect(db.operationAudits.some((audit) => audit.module === '会员续费' && audit.action === '管理员手动登记会员续费')).toBe(true);
  });

  it('membership domain protects identity fields and audits illegal status transitions', () => {
    const db = createRepository();
    const manager = db.users.find((user) => user.role === 'store_manager');
    if (!manager?.storeId) throw new Error('缺少测试店长用户');
    const membership = db.memberships.find((item) => item.storeId === manager.storeId);
    if (!membership) throw new Error('缺少本店会员权益');
    const originalCustomerId = membership.customerId;
    const originalStoreId = membership.storeId;

    const updated = updateMembershipWorkflow(db, manager, membership.id, {
      membershipName: '门店VIP年度权益包',
      customerId: 'customer-forbidden-change',
      storeId: 'store-forbidden-change'
    } as never);
    expect(updated.ok).toBe(true);
    if (!updated.ok) throw new Error(updated.message);
    expect(updated.membership.membershipName).toBe('门店VIP年度权益包');
    expect(updated.membership.customerId).toBe(originalCustomerId);
    expect(updated.membership.storeId).toBe(originalStoreId);

    updated.membership.status = 'cancelled';
    const blocked = updateMembershipWorkflow(db, manager, membership.id, { status: 'active' });
    expect(blocked.ok).toBe(false);
    if (!blocked.ok) expect(blocked.httpStatus).toBe(409);
    expect(db.operationAudits.some((audit) => audit.module === '会员续费' && audit.action === '会员权益状态流转拦截')).toBe(true);
  });

  it('membership domain only creates VIP renewal rights within manager scope', () => {
    const db = createRepository();
    const manager = db.users.find((user) => user.role === 'store_manager');
    if (!manager?.storeId) throw new Error('缺少测试店长用户');
    const nonVip = db.customers.find((customer) => customer.storeId === manager.storeId && customer.vipLevel === '非VIP');
    const vip = db.customers.find((customer) => customer.storeId === manager.storeId && customer.vipLevel !== '非VIP');
    if (!nonVip || !vip) throw new Error('缺少VIP或非VIP测试客户');

    const blocked = createMembershipWorkflow(db, manager, {
      customerId: nonVip.id,
      membershipType: '年度权益包',
      membershipName: '非VIP不应创建权益包',
      startAt: '2026-05-30 00:00:00',
      expireAt: '2027-05-30 23:59:59'
    });
    expect(blocked.ok).toBe(false);
    if (!blocked.ok) expect(blocked.httpStatus).toBe(409);

    const created = createMembershipWorkflow(db, manager, {
      customerId: vip.id,
      membershipType: '年度权益包',
      membershipName: '正式试点年度权益包',
      startAt: '2026-05-30 00:00:00',
      expireAt: '2027-05-30 23:59:59'
    });
    expect(created.ok).toBe(true);
    if (!created.ok) throw new Error(created.message);
    expect(created.membership.storeId).toBe(vip.storeId);
    expect(created.membership.assignedSalesId).toBe(vip.salesId);
  });

  it('report domain serves finance report without exposing risk customer list', async () => {
    const db = createRepository();
    const finance = db.users.find((user) => user.role === 'finance');
    const frontdesk = db.users.find((user) => user.role === 'frontdesk');
    if (!finance || !frontdesk) throw new Error('缺少财务或前台测试用户');

    const report = getBossReportWorkflow(db, finance);
    expect(report.ok).toBe(true);
    if (!report.ok) throw new Error(report.message);
    expect(report.data.metrics.some((metric) => metric.key === 'renewAmount')).toBe(true);
    expect(report.data.riskCustomers).toHaveLength(0);

    const blockedRisk = getRiskCustomersWorkflow(db, finance);
    expect(blockedRisk.ok).toBe(false);
    if (!blockedRisk.ok) expect(blockedRisk.httpStatus).toBe(403);

    const blockedDrilldown = getReportDrilldownWorkflow(db, frontdesk, { metricKey: 'overdue', scope: 'task' });
    expect(blockedDrilldown.ok).toBe(false);
    if (!blockedDrilldown.ok) expect(blockedDrilldown.httpStatus).toBe(403);

    const token = await login('finance');
    const apiReport = await api('/api/reports/boss', { headers: { authorization: `Bearer ${token}` } });
    expect(apiReport.status).toBe(200);
    expect(apiReport.body.data.riskCustomers).toHaveLength(0);
  });

  it('report domain enforces sales and store drilldown scope', () => {
    const db = createRepository();
    const managers = db.users.filter((user) => user.role === 'store_manager' && user.storeId);
    const firstManager = managers[0];
    const secondManager = managers.find((user) => user.storeId !== firstManager?.storeId);
    if (!firstManager || !secondManager) throw new Error('缺少跨门店店长测试数据');
    const ownSales = db.users.find((user) => user.role === 'sales' && user.storeId === firstManager.storeId);
    const otherSales = db.users.find((user) => user.role === 'sales' && user.storeId === secondManager.storeId);
    if (!ownSales || !otherSales) throw new Error('缺少跨门店销售测试数据');

    const ownReport = getSalesReportWorkflow(db, firstManager, ownSales.id);
    expect(ownReport.ok).toBe(true);

    const blockedSalesReport = getSalesReportWorkflow(db, firstManager, otherSales.id);
    expect(blockedSalesReport.ok).toBe(false);
    if (!blockedSalesReport.ok) expect(blockedSalesReport.httpStatus).toBe(403);

    const ownDrilldown = getReportDrilldownWorkflow(db, firstManager, { metricKey: 'overdue', scope: 'task', storeId: firstManager.storeId });
    expect(ownDrilldown.ok).toBe(true);
    if (!ownDrilldown.ok) throw new Error(ownDrilldown.message);
    expect(ownDrilldown.data.items.every((item) => (item as FollowTask).storeId === firstManager.storeId)).toBe(true);
    expect(ownDrilldown.data.summary?.title).toBeTruthy();
    expect(ownDrilldown.data.chains?.every((chain) => chain.storeId === firstManager.storeId)).toBe(true);
    expect((ownDrilldown.data.chains?.[0]?.evidence.length || 0) + (ownDrilldown.data.chains?.[0]?.audits.length || 0)).toBeGreaterThanOrEqual(0);

    const blockedDrilldown = getReportDrilldownWorkflow(db, firstManager, { metricKey: 'overdue', scope: 'task', storeId: secondManager.storeId });
    expect(blockedDrilldown.ok).toBe(false);
    if (!blockedDrilldown.ok) expect(blockedDrilldown.httpStatus).toBe(403);
  });

  it('report drilldown builds responsibility chains from metrics to evidence and audit', () => {
    const db = createRepository();
    const boss = db.users.find((user) => user.role === 'boss');
    const finance = db.users.find((user) => user.role === 'finance');
    if (!boss || !finance) throw new Error('缺少老板或财务测试用户');

    const overdue = getReportDrilldownWorkflow(db, boss, { metricKey: 'overdue', scope: 'task' });
    expect(overdue.ok).toBe(true);
    if (!overdue.ok) throw new Error(overdue.message);
    expect(overdue.data.summary?.overdueTasks).toBeGreaterThanOrEqual(0);
    expect(overdue.data.chains).toBeTruthy();
    if (overdue.data.chains?.length) {
      expect(overdue.data.chains[0].issue).toBeTruthy();
      expect(overdue.data.chains[0].nextAction).toBeTruthy();
      expect(overdue.data.chains[0].route).toBeTruthy();
    }

    const payment = getReportDrilldownWorkflow(db, finance, { metricKey: 'paymentFailed', scope: 'payment' });
    expect(payment.ok).toBe(true);
    if (!payment.ok) throw new Error(payment.message);
    expect(payment.data.chains?.every((chain) => !chain.customerName && chain.route === '/membership-payments')).toBe(true);
  });

  it('ai domain blocks finance and frontdesk from customer coaching evidence', () => {
    const db = createRepository();
    const finance = db.users.find((user) => user.role === 'finance');
    const frontdesk = db.users.find((user) => user.role === 'frontdesk');
    const customer = db.customers.find((item) => item.vipLevel !== '非VIP');
    if (!finance || !frontdesk || !customer) throw new Error('缺少AI权限测试数据');

    const financeSuggestion = getAiSuggestionWorkflow(db, finance, customer.id);
    expect(financeSuggestion.ok).toBe(false);
    if (!financeSuggestion.ok) expect(financeSuggestion.httpStatus).toBe(403);

    const overview = getAiAssistantOverviewWorkflow(db, finance);
    expect(overview.ok).toBe(true);
    if (!overview.ok) throw new Error(overview.message);
    expect(overview.data.metrics.riskCustomers).toBe(0);
    expect(overview.data.metrics.lowReviews).toBe(0);

    const blockedFrontdesk = askAiAssistantWorkflow(db, frontdesk, '今天有哪些支付失败？');
    expect(blockedFrontdesk.ok).toBe(true);
    if (!blockedFrontdesk.ok) throw new Error(blockedFrontdesk.message);
    expect(blockedFrontdesk.data.title).toContain('接待');
    expect(blockedFrontdesk.data.sources.some((source) => source.label === '数据范围')).toBe(true);
    expect(db.operationAudits.some((audit) => audit.module === 'AI销售教练' && audit.action === 'AI助手越权拦截' && audit.result === '拦截')).toBe(true);
  });

  it('ai domain validates task-customer match and writes audit for assistant answers', () => {
    const db = createRepository();
    const sales = db.users.find((user) => user.role === 'sales');
    if (!sales) throw new Error('缺少测试销售');
    const customer = db.customers.find((item) => item.salesId === sales.id);
    const mismatchedTask = db.followTasks.find((task) => task.customerId !== customer?.id);
    if (!customer || !mismatchedTask) throw new Error('缺少AI任务匹配测试数据');

    const blocked = getAiSuggestionWorkflow(db, sales, customer.id, mismatchedTask.id);
    expect(blocked.ok).toBe(false);
    if (!blocked.ok) expect(blocked.httpStatus).toBe(403);

    const allowed = getAiSuggestionWorkflow(db, sales, customer.id);
    expect(allowed.ok).toBe(true);
    if (!allowed.ok) throw new Error(allowed.message);
    expect(allowed.data.decisionReason).toContain('AI建议');
    expect(allowed.data.modelVersion).toMatch(/^rule-ai-coach/);
    expect(allowed.data.confidence).toBeGreaterThanOrEqual(45);
    expect(allowed.data.evidenceItems.some((item) => item.type === '客户画像')).toBe(true);
    expect(allowed.data.evidenceTimeRange).toBeTruthy();

    const answer = askAiAssistantWorkflow(db, sales, '今天哪些客户没有跟进？');
    expect(answer.ok).toBe(true);
    if (!answer.ok) throw new Error(answer.message);
    expect(answer.data.title).toContain('跟进');
    expect(answer.data.highlights.some((item) => item.includes('今日待办'))).toBe(true);
    expect(answer.data.sources.some((source) => source.label === '统计口径')).toBe(true);
    expect(answer.data.sources.some((source) => source.label === '数据范围')).toBe(true);
    expect(db.operationAudits.some((audit) => audit.module === 'AI销售教练' && audit.action === 'AI助手问答')).toBe(true);

    const todayAnswer = askAiAssistantWorkflow(db, sales, '我今天有什么任务？');
    expect(todayAnswer.ok).toBe(true);
    if (!todayAnswer.ok) throw new Error(todayAnswer.message);
    expect(todayAnswer.data.intent).toBe('my_tasks_today');
    const todoHighlight = todayAnswer.data.highlights.find((item) => item.startsWith('今日待办：'));
    expect(todoHighlight).toBeTruthy();
  });

  it('ai domain uses aliyun bailian compatible provider when enabled', async () => {
    const previousEnv = {
      REAL_LLM_PROVIDER_ENABLED: process.env.REAL_LLM_PROVIDER_ENABLED,
      AI_PROVIDER: process.env.AI_PROVIDER,
      BAILIAN_API_KEY: process.env.BAILIAN_API_KEY,
      BAILIAN_OPENAI_BASE_URL: process.env.BAILIAN_OPENAI_BASE_URL,
      BAILIAN_MODEL: process.env.BAILIAN_MODEL
    };
    let requestCount = 0;
    const llmServer = createServer((req, res) => {
      if (req.method !== 'POST' || !req.url?.endsWith('/chat/completions')) {
        res.statusCode = 404;
        res.end('not found');
        return;
      }
      requestCount += 1;
      let body = '';
      req.on('data', (chunk) => {
        body += chunk;
      });
      req.on('end', () => {
        const payload = JSON.parse(body) as { messages?: Array<{ role: string; content: string }> };
        const content = payload.messages?.map((message) => message.content).join('\n') || '';
        const isAssistant = content.includes('baseAnswer');
        const output = isAssistant
          ? {
              title: '百炼增强后的运营回答',
              content: '根据已授权系统数据，优先处理今日未完成和逾期任务，并进入任务总账查看责任人。',
              highlights: ['今日未完成需马上处理', '逾期任务先督办', '回答来自百炼增强']
            }
          : {
              riskJudgement: '百炼判断：客户仍有续费和复购价值，当前应先完成服务回访。',
              recommendedChannel: '电话',
              channelReason: '客户存在支付或跟进异常，电话能更快确认原因。',
              communicationTopic: '确认体验并推进下一步服务',
              decisionReason: '百炼结合客户价值、任务节点和最近互动，建议先电话再补企微文字。',
              actionChecklist: ['先电话确认体验', '记录客户关注点', '设置下一次跟进时间'],
              attentionPoints: ['不要直接强推储值', '先确认客户是否方便沟通'],
              recommendedScript: '您好，我是老友批萨专属销售，想先确认一下您最近一次用餐体验，并帮您安排后续权益。',
              avoidExpressions: ['不要直接催付'],
              nextAction: '电话确认后写入跟进记录，并按客户反馈设置后续任务。',
              confidence: 91
            };
        res.setHeader('content-type', 'application/json');
        res.end(JSON.stringify({ choices: [{ message: { content: JSON.stringify(output) } }] }));
      });
    });
    const llmUrl = await new Promise<string>((resolve) => {
      llmServer.listen(0, '127.0.0.1', () => {
        const address = llmServer.address();
        if (!address || typeof address === 'string') throw new Error('LLM test server listen failed');
        resolve(`http://127.0.0.1:${address.port}/compatible-mode/v1`);
      });
    });

    process.env.REAL_LLM_PROVIDER_ENABLED = 'true';
    process.env.AI_PROVIDER = 'bailian';
    process.env.BAILIAN_API_KEY = 'test-bailian-provider-key';
    process.env.BAILIAN_OPENAI_BASE_URL = llmUrl;
    process.env.BAILIAN_MODEL = 'qwen-test';

    try {
      const status = getLlmProviderStatus();
      expect(status.runtimeReady).toBe(true);
      expect(status.apiKeyMasked).not.toContain('test-bailian-provider-key');

      const db = createRepository();
      const sales = db.users.find((user) => user.role === 'sales');
      if (!sales) throw new Error('缺少测试销售');
      const customer = db.customers.find((item) => item.salesId === sales.id);
      if (!customer) throw new Error('缺少销售名下客户');

      const suggestion = await getAiSuggestionWorkflowAsync(db, sales, customer.id);
      expect(suggestion.ok).toBe(true);
      if (!suggestion.ok) throw new Error(suggestion.message);
      expect(suggestion.data.modelVersion).toBe('bailian:qwen-test');
      expect(suggestion.data.recommendedChannel).toBe('电话');
      expect(suggestion.data.recommendedScript).toContain('老友批萨');

      const answer = await askAiAssistantWorkflowAsync(db, sales, '哪些客户是高风险？');
      expect(answer.ok).toBe(true);
      if (!answer.ok) throw new Error(answer.message);
      expect(answer.data.title).toBe('百炼增强后的运营回答');
      expect(answer.data.sources.some((source) => source.label === '大模型')).toBe(true);
      expect(db.operationAudits.some((audit) => audit.action === '调用大模型生成销售建议')).toBe(true);
      expect(db.operationAudits.some((audit) => audit.action === 'AI助手大模型问答')).toBe(true);
      expect(requestCount).toBeGreaterThanOrEqual(2);

      const taskAnswer = await askAiAssistantWorkflowAsync(db, sales, '我今天有什么任务？');
      expect(taskAnswer.ok).toBe(true);
      if (!taskAnswer.ok) throw new Error(taskAnswer.message);
      expect(taskAnswer.data.intent).toBe('my_tasks_today');
      expect(taskAnswer.data.sources.some((source) => source.label === '大模型')).toBe(false);
      expect(taskAnswer.data.highlights.some((item) => item.startsWith('今日待办：'))).toBe(true);
    } finally {
      await new Promise<void>((resolve) => llmServer.close(() => resolve()));
      Object.entries(previousEnv).forEach(([key, value]) => {
        if (value === undefined) delete process.env[key];
        else process.env[key] = value;
      });
    }
  });

  it('ticnote domain links call evidence, writes timeline once, and audits knowledge deposit', () => {
    const db = createRepository();
    const boss = db.users.find((user) => user.id === 'u-boss');
    const sales = db.users.find((user) => user.role === 'sales');
    if (!boss || !sales) throw new Error('缺少测试老板或销售用户');
    const customer = db.customers.find((item) => item.salesId === sales.id);
    if (!customer) throw new Error('缺少测试销售名下客户');
    const record: TicNoteRecord = {
      id: 'ticnote-domain-test',
      recordId: 'TN-DOMAIN-TEST',
      callTime: '2026-05-30 14:00:00',
      caller: sales.id,
      callee: customer.phone,
      duration: 180,
      transcript: '客户提到孩子喜欢芝士，生日需要提前留靠窗座位。',
      summary: '客户关注生日聚餐安排，偏好芝士类产品和靠窗座位。',
      sentiment: '积极',
      keywords: ['生日聚餐', '芝士', '靠窗'],
      nextAction: '生日到店前确认座位和菜品偏好',
      followUpTime: '2026-06-01 10:00:00',
      syncStatus: '待关联'
    };
    db.ticNoteRecords.unshift(record);

    const linked = linkTicNoteRecordToCustomer(db, boss, record.id, customer.id);
    expect(linked.ok).toBe(true);
    if (!linked.ok) throw new Error(linked.message);
    expect(linked.data.customerId).toBe(customer.id);

    const firstFollow = createFollowRecordFromTicNoteRecord(db, sales, record.id);
    expect(firstFollow.ok).toBe(true);
    if (!firstFollow.ok) throw new Error(firstFollow.message);
    const secondFollow = createFollowRecordFromTicNoteRecord(db, sales, record.id);
    expect(secondFollow.ok).toBe(true);
    if (!secondFollow.ok) throw new Error(secondFollow.message);
    expect(secondFollow.data.id).toBe(firstFollow.data.id);
    expect(db.interactions.filter((item) => item.relatedId === record.id && item.type === 'TicNote摘要')).toHaveLength(1);

    const deposited = depositTicNoteRecordToKnowledgeBase(db, boss, record.id);
    expect(deposited.ok).toBe(true);
    if (!deposited.ok) throw new Error(deposited.message);
    const depositedAgain = depositTicNoteRecordToKnowledgeBase(db, boss, record.id);
    expect(depositedAgain.ok).toBe(true);
    if (!depositedAgain.ok) throw new Error(depositedAgain.message);
    expect(depositedAgain.data.id).toBe(deposited.data.id);
    expect(db.knowledgeItems.filter((item) => item.id === deposited.data.id)).toHaveLength(1);
    expect(db.operationAudits.some((audit) => audit.module === 'TicNote' && audit.action === '听记加入知识库')).toBe(true);
  });

  it('ticnote domain blocks cross-store relinking by store manager', () => {
    const db = createRepository();
    const managers = db.users.filter((user) => user.role === 'store_manager' && user.storeId);
    const firstManager = managers[0];
    const secondManager = managers.find((user) => user.storeId !== firstManager?.storeId);
    if (!firstManager || !secondManager) throw new Error('缺少跨门店店长测试数据');
    const firstStoreCustomer = db.customers.find((customer) => customer.storeId === firstManager.storeId);
    const secondStoreCustomer = db.customers.find((customer) => customer.storeId === secondManager.storeId);
    if (!firstStoreCustomer || !secondStoreCustomer) throw new Error('缺少跨门店客户测试数据');
    const record: TicNoteRecord = {
      id: 'ticnote-cross-store-test',
      recordId: 'TN-CROSS-STORE',
      customerId: firstStoreCustomer.id,
      callTime: '2026-05-30 15:00:00',
      caller: firstStoreCustomer.salesId || 'system',
      callee: firstStoreCustomer.phone,
      duration: 120,
      transcript: '跨店权限测试',
      summary: '跨店权限测试',
      sentiment: '中性',
      keywords: ['权限'],
      nextAction: '无需动作',
      syncStatus: '已同步'
    };
    db.ticNoteRecords.unshift(record);

    const blocked = linkTicNoteRecordToCustomer(db, secondManager, record.id, secondStoreCustomer.id);
    expect(blocked.ok).toBe(false);
    if (!blocked.ok) expect(blocked.httpStatus).toBe(403);
    expect(record.customerId).toBe(firstStoreCustomer.id);
  });

  it('sms domain sends messages with timeline and audit, then enforces blacklist lifecycle', async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date(2026, 4, 30, 12, 0, 0));
    try {
      const db = createRepository();
      const sales = db.users.find((user) => user.role === 'sales');
      if (!sales) throw new Error('缺少测试销售用户');
      const customer = db.customers.find((item) => item.salesId === sales.id);
      if (!customer) throw new Error('缺少测试销售名下客户');
      db.smsConfig.singleCustomerDailyLimit = 5;

      const sent = await sendSmsMessageWorkflow(db, sales, {
        customerId: customer.id,
        content: '【老友批萨】您的会员权益即将到期，可联系专属销售处理。',
        variables: { 客户名: customer.name }
      });
      expect(sent.ok).toBe(true);
      if (!sent.ok) throw new Error(sent.message);
      expect(sent.record.status).toBe('sent');
      expect(db.interactions.some((item) => item.relatedId === sent.record.id && item.channel === '短信')).toBe(true);
      expect(db.operationAudits.some((audit) => audit.module === '短信' && audit.action === '发送短信')).toBe(true);
      expect(db.providerRequestLogs.some((log) => log.provider === '短信' && log.operation === '发送短信' && log.requestId === sent.record.providerMessageId)).toBe(true);

      const blacklisted = addSmsBlacklistWorkflow(db, sales, customer.id, '客户要求停止短信');
      expect(blacklisted.ok).toBe(true);
      if (!blacklisted.ok) throw new Error(blacklisted.message);
      expect(blacklisted.consent?.blacklisted).toBe(true);

      const blocked = await sendSmsMessageWorkflow(db, sales, {
        customerId: customer.id,
        content: '【老友批萨】再次发送测试。'
      });
      expect(blocked.ok).toBe(false);
      if (!blocked.ok) {
        expect(blocked.httpStatus).toBe(409);
        expect(blocked.record?.status).toBe('blocked');
      }

      const removed = removeSmsBlacklistWorkflow(db, sales, customer.id);
      expect(removed.ok).toBe(true);
      if (!removed.ok) throw new Error(removed.message);
      expect(removed.consent?.blacklisted).toBe(false);
      expect(db.operationAudits.some((audit) => audit.module === '短信' && audit.action === '移出短信黑名单')).toBe(true);
    } finally {
      vi.useRealTimers();
    }
  });

  it('sms domain records provider failure without writing success interaction', async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date(2026, 4, 30, 12, 0, 0));
    try {
      const db = createRepository();
      const sales = db.users.find((user) => user.role === 'sales');
      if (!sales) throw new Error('缺少测试销售用户');
      const customer = db.customers.find((item) => item.salesId === sales.id);
      if (!customer) throw new Error('缺少测试销售名下客户');
      db.smsConfig.singleCustomerDailyLimit = 5;

      const failed = await sendSmsMessageWorkflow(db, sales, {
        customerId: customer.id,
        content: '【老友批萨】provider_fail'
      });
      expect(failed.ok).toBe(false);
      if (!failed.ok) {
        expect(failed.errorCode).toBe('PROVIDER_ERROR');
        expect(failed.record?.status).toBe('failed');
        expect(db.smsSendRecords.find((record) => record.id === failed.record?.id)?.failureReason).toBe('短信provider发送失败');
        expect(db.interactions.some((item) => item.relatedId === failed.record?.id)).toBe(false);
        expect(db.providerRequestLogs.some((log) => log.provider === '短信' && log.operation === '发送短信' && log.status === 'failed' && log.errorMessage === '短信provider发送失败')).toBe(true);
      }
    } finally {
      vi.useRealTimers();
    }
  });

  it('wecom domain sends customer messages and records provider failures with audit evidence', async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date(2026, 4, 30, 12, 0, 0));
    try {
      const db = createRepository();
      const sales = db.users.find((user) => user.role === 'sales');
      if (!sales) throw new Error('缺少测试销售用户');
      const customer = db.customers.find((item) => item.salesId === sales.id);
      if (!customer) throw new Error('缺少测试销售名下客户');

      const sent = await sendWecomMessageWorkflow(db, sales, {
        customerId: customer.id,
        content: '您好，老友批萨想回访一下上次用餐体验。'
      });
      expect(sent.ok).toBe(true);
      if (!sent.ok) throw new Error(sent.messageText);
      expect(sent.message.status).toBe('已发送');
      expect(db.interactions.some((item) => item.relatedId === sent.message.id && item.type === '企微消息')).toBe(true);
      expect(db.operationAudits.some((audit) => audit.module === '企业微信' && audit.action === '发送企微消息')).toBe(true);
      expect(db.providerRequestLogs.some((log) => log.provider === '企业微信' && log.operation === '发送企微消息' && log.status === 'success')).toBe(true);

      const failed = await sendWecomMessageWorkflow(db, sales, {
        customerId: customer.id,
        content: 'provider_fail'
      });
      expect(failed.ok).toBe(false);
      if (!failed.ok) {
        expect(failed.httpStatus).toBe(502);
        expect(failed.message?.status).toBe('失败');
        expect(db.interactions.some((item) => item.relatedId === failed.message?.id && item.result === '需再跟进')).toBe(true);
        expect(db.operationAudits.some((audit) => audit.module === '企业微信' && audit.result === '失败')).toBe(true);
        expect(db.providerRequestLogs.some((log) => log.provider === '企业微信' && log.operation === '发送企微消息' && log.status === 'failed')).toBe(true);
      }
    } finally {
      vi.useRealTimers();
    }
  });

  it('real provider mode blocks outbound actions when provider runtime is not configured', async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date(2026, 4, 30, 12, 0, 0));
    const previousMode = process.env.EXTERNAL_PROVIDER_MODE;
    const previousSms = process.env.REAL_SMS_PROVIDER_ENABLED;
    const previousWecom = process.env.REAL_WECOM_PROVIDER_ENABLED;
    const previousPayment = process.env.REAL_PAYMENT_PROVIDER_ENABLED;
    process.env.EXTERNAL_PROVIDER_MODE = 'real';
    delete process.env.REAL_SMS_PROVIDER_ENABLED;
    delete process.env.REAL_WECOM_PROVIDER_ENABLED;
    delete process.env.REAL_PAYMENT_PROVIDER_ENABLED;
    try {
      const db = createRepository();
      const sales = db.users.find((user) => user.role === 'sales');
      if (!sales) throw new Error('缺少测试销售用户');
      const customer = db.customers.find((item) => item.salesId === sales.id);
      if (!customer) throw new Error('缺少测试销售名下客户');
      db.smsConfig.singleCustomerDailyLimit = 5;

      const sms = await sendSmsMessageWorkflow(db, sales, {
        customerId: customer.id,
        content: '【老友批萨】您的会员权益即将到期。'
      });
      expect(sms.ok).toBe(false);
      if (!sms.ok) expect(sms.errorCode).toBe('NOT_CONFIGURED');

      const wecom = await sendWecomMessageWorkflow(db, sales, {
        customerId: customer.id,
        content: '您好，老友批萨想回访一下上次用餐体验。'
      });
      expect(wecom.ok).toBe(false);
      if (!wecom.ok) expect(wecom.errorCode).toBe('NOT_CONFIGURED');

      const payment = await createPaymentOrderWorkflow(db, sales, {
        customerId: customer.id,
        productName: 'VIP年度权益包',
        amount: 1299,
        paymentChannel: 'wechat_pay'
      });
      expect(payment.ok).toBe(false);
      if (!payment.ok) expect(payment.errorCode).toBe('NOT_CONFIGURED');
    } finally {
      if (previousMode === undefined) delete process.env.EXTERNAL_PROVIDER_MODE;
      else process.env.EXTERNAL_PROVIDER_MODE = previousMode;
      if (previousSms === undefined) delete process.env.REAL_SMS_PROVIDER_ENABLED;
      else process.env.REAL_SMS_PROVIDER_ENABLED = previousSms;
      if (previousWecom === undefined) delete process.env.REAL_WECOM_PROVIDER_ENABLED;
      else process.env.REAL_WECOM_PROVIDER_ENABLED = previousWecom;
      if (previousPayment === undefined) delete process.env.REAL_PAYMENT_PROVIDER_ENABLED;
      else process.env.REAL_PAYMENT_PROVIDER_ENABLED = previousPayment;
      vi.useRealTimers();
    }
  });

  it('core provider contract matrix defines required gates and evidence', () => {
    const contracts = getExternalProviderContracts();
    const coreContracts = contracts.filter((item) => item.tier === 'core');
    expect(coreContracts.map((item) => item.provider)).toEqual(['POS', 'CRM', '企业微信', 'TicNote', '短信', '支付']);
    expect(contracts.find((item) => item.provider === '评价')?.tier).toBe('reserved');
    coreContracts.forEach((contract) => {
      expect(contract.envKey).toMatch(/^REAL_.+_PROVIDER_ENABLED$/);
      expect(contract.requiredCapabilities).toContain('testConnection');
      expect(contract.evidenceTables).toContain('provider_request_logs');
      expect(contract.idempotencyKey.length).toBeGreaterThan(8);
      expect(contract.notConfiguredBehavior).toContain('NOT_CONFIGURED');
    });
    expect(coreContracts.find((item) => item.provider === '支付')?.optionalCapabilities).toContain('queryPaymentStatus');
  });

  it('real provider mode blocks every core sync provider without runtime adapter and records blocked evidence', async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date(2026, 4, 30, 12, 0, 0));
    const previousMode = process.env.EXTERNAL_PROVIDER_MODE;
    const previousEnv: Record<string, string | undefined> = {
      REAL_POS_PROVIDER_ENABLED: process.env.REAL_POS_PROVIDER_ENABLED,
      REAL_CRM_PROVIDER_ENABLED: process.env.REAL_CRM_PROVIDER_ENABLED,
      REAL_WECOM_PROVIDER_ENABLED: process.env.REAL_WECOM_PROVIDER_ENABLED,
      REAL_TICNOTE_PROVIDER_ENABLED: process.env.REAL_TICNOTE_PROVIDER_ENABLED
    };
    process.env.EXTERNAL_PROVIDER_MODE = 'real';
    delete process.env.REAL_POS_PROVIDER_ENABLED;
    delete process.env.REAL_CRM_PROVIDER_ENABLED;
    delete process.env.REAL_WECOM_PROVIDER_ENABLED;
    delete process.env.REAL_TICNOTE_PROVIDER_ENABLED;
    clearExternalProviderAdapters();
    try {
      const db = createRepository();
      const boss = db.users.find((user) => user.role === 'boss');
      if (!boss) throw new Error('缺少老板账号');
      for (const provider of ['POS', 'CRM', '企业微信', 'TicNote'] as const) {
        const result = await runIntegrationSyncWorkflow(db, boss, provider);
        expect(result.ok).toBe(false);
        if (!result.ok) expect(result.errorCode).toBe('NOT_CONFIGURED');
        expect(db.providerRequestLogs.some((log) => log.provider === provider && log.operation === '手动同步' && log.status === 'blocked' && log.httpStatus === 503)).toBe(true);
        expect(db.syncLogs.some((log) => log.provider === provider && log.status === '失败' && log.errorMessage?.includes('真实 provider 未就绪'))).toBe(true);
      }
    } finally {
      clearExternalProviderAdapters();
      if (previousMode === undefined) delete process.env.EXTERNAL_PROVIDER_MODE;
      else process.env.EXTERNAL_PROVIDER_MODE = previousMode;
      Object.entries(previousEnv).forEach(([key, value]) => {
        if (value === undefined) delete process.env[key];
        else process.env[key] = value;
      });
      vi.useRealTimers();
    }
  });

  it('real provider mode still blocks when env switches are enabled but adapters are not registered', async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date(2026, 4, 30, 12, 0, 0));
    const previousMode = process.env.EXTERNAL_PROVIDER_MODE;
    const previousSms = process.env.REAL_SMS_PROVIDER_ENABLED;
    const previousWecom = process.env.REAL_WECOM_PROVIDER_ENABLED;
    const previousPayment = process.env.REAL_PAYMENT_PROVIDER_ENABLED;
    process.env.EXTERNAL_PROVIDER_MODE = 'real';
    process.env.REAL_SMS_PROVIDER_ENABLED = 'true';
    process.env.REAL_WECOM_PROVIDER_ENABLED = 'true';
    process.env.REAL_PAYMENT_PROVIDER_ENABLED = 'true';
    clearExternalProviderAdapters();
    try {
      const db = createRepository();
      const readiness = getExternalProviderReadiness(db);
      expect(readiness.find((item) => item.provider === '短信')?.missingRequirements).toContain('adapter');
      expect(readiness.find((item) => item.provider === '企业微信')?.missingRequirements).toContain('adapter');
      expect(readiness.find((item) => item.provider === '支付')?.missingRequirements).toContain('adapter');

      const sales = db.users.find((user) => user.role === 'sales');
      if (!sales) throw new Error('缺少测试销售用户');
      const customer = db.customers.find((item) => item.salesId === sales.id);
      if (!customer) throw new Error('缺少测试销售名下客户');
      db.smsConfig.singleCustomerDailyLimit = 5;

      const sms = await sendSmsMessageWorkflow(db, sales, {
        customerId: customer.id,
        content: '【老友批萨】您的会员权益即将到期。'
      });
      expect(sms.ok).toBe(false);
      if (!sms.ok) expect(sms.errorCode).toBe('NOT_CONFIGURED');

      const wecom = await sendWecomMessageWorkflow(db, sales, {
        customerId: customer.id,
        content: '您好，老友批萨想回访一下上次用餐体验。'
      });
      expect(wecom.ok).toBe(false);
      if (!wecom.ok) expect(wecom.errorCode).toBe('NOT_CONFIGURED');

      const payment = await createPaymentOrderWorkflow(db, sales, {
        customerId: customer.id,
        productName: 'VIP年度权益包',
        amount: 1299,
        paymentChannel: 'wechat_pay'
      });
      expect(payment.ok).toBe(false);
      if (!payment.ok) expect(payment.errorCode).toBe('NOT_CONFIGURED');
    } finally {
      clearExternalProviderAdapters();
      if (previousMode === undefined) delete process.env.EXTERNAL_PROVIDER_MODE;
      else process.env.EXTERNAL_PROVIDER_MODE = previousMode;
      if (previousSms === undefined) delete process.env.REAL_SMS_PROVIDER_ENABLED;
      else process.env.REAL_SMS_PROVIDER_ENABLED = previousSms;
      if (previousWecom === undefined) delete process.env.REAL_WECOM_PROVIDER_ENABLED;
      else process.env.REAL_WECOM_PROVIDER_ENABLED = previousWecom;
      if (previousPayment === undefined) delete process.env.REAL_PAYMENT_PROVIDER_ENABLED;
      else process.env.REAL_PAYMENT_PROVIDER_ENABLED = previousPayment;
      vi.useRealTimers();
    }
  });

  it('registered real provider adapters are the only path to real outbound success', async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date(2026, 4, 30, 12, 0, 0));
    const previousMode = process.env.EXTERNAL_PROVIDER_MODE;
    const previousSms = process.env.REAL_SMS_PROVIDER_ENABLED;
    const previousWecom = process.env.REAL_WECOM_PROVIDER_ENABLED;
    const previousPayment = process.env.REAL_PAYMENT_PROVIDER_ENABLED;
    process.env.EXTERNAL_PROVIDER_MODE = 'real';
    process.env.REAL_SMS_PROVIDER_ENABLED = 'true';
    process.env.REAL_WECOM_PROVIDER_ENABLED = 'true';
    process.env.REAL_PAYMENT_PROVIDER_ENABLED = 'true';
    clearExternalProviderAdapters();
    try {
      registerExternalProviderAdapter('短信', {
        testConnection: () => ({ provider: '短信', ok: true, mode: 'real', message: '短信真实provider连接正常' }),
        sendSmsMessage: () => ({ providerMessageId: 'REAL-SMS-001', status: 'sent', deliveredAt: '2026-05-30 12:00:00' })
      });
      registerExternalProviderAdapter('企业微信', {
        testConnection: () => ({ provider: '企业微信', ok: true, mode: 'real', message: '企业微信真实provider连接正常' }),
        sync: (db, provider) => {
          const log = {
            id: 'sync-real-wecom-001',
            provider,
            startedAt: '2026-05-30 12:00:00',
            finishedAt: '2026-05-30 12:00:00',
            status: '成功' as const,
            successCount: 1,
            failedCount: 0
          };
          db.syncLogs.unshift(log);
          return { log, mode: 'real' };
        },
        sendWecomMessage: () => ({ providerMessageId: 'REAL-WECOM-001', status: '已发送' })
      });
      registerExternalProviderAdapter('支付', {
        testConnection: () => ({ provider: '支付', ok: true, mode: 'real', message: '支付真实provider连接正常' }),
        createPaymentOrder: (orderId) => ({
          paymentStatus: 'pending',
          paymentUrl: `https://pay.example.test/${orderId}`,
          qrCodeUrl: `https://pay.example.test/${orderId}/qr`
        })
      });

      const db = createRepository();
      const readiness = getExternalProviderReadiness(db);
      expect(readiness.find((item) => item.provider === '短信')?.runtimeReady).toBe(true);
      expect(readiness.find((item) => item.provider === '企业微信')?.runtimeReady).toBe(true);
      expect(readiness.find((item) => item.provider === '支付')?.runtimeReady).toBe(true);

      const sales = db.users.find((user) => user.role === 'sales');
      if (!sales) throw new Error('缺少测试销售用户');
      const customer = db.customers.find((item) => item.salesId === sales.id);
      if (!customer) throw new Error('缺少测试销售名下客户');
      customer.externalUserId ||= 'external-real-provider-test';
      db.smsConfig.singleCustomerDailyLimit = 5;

      const sms = await sendSmsMessageWorkflow(db, sales, {
        customerId: customer.id,
        content: '【老友批萨】您的会员权益即将到期。'
      });
      expect(sms.ok).toBe(true);
      if (sms.ok) expect(sms.record.providerMessageId).toBe('REAL-SMS-001');

      const wecom = await sendWecomMessageWorkflow(db, sales, {
        customerId: customer.id,
        content: '您好，老友批萨想回访一下上次用餐体验。'
      });
      expect(wecom.ok).toBe(true);
      if (wecom.ok) expect(wecom.message.status).toBe('已发送');

      const payment = await createPaymentOrderWorkflow(db, sales, {
        customerId: customer.id,
        productName: 'VIP年度权益包',
        amount: 1299,
        paymentChannel: 'wechat_pay'
      });
      expect(payment.ok).toBe(true);
      if (payment.ok) expect(payment.order.paymentUrl).toContain('https://pay.example.test/');
    } finally {
      clearExternalProviderAdapters();
      if (previousMode === undefined) delete process.env.EXTERNAL_PROVIDER_MODE;
      else process.env.EXTERNAL_PROVIDER_MODE = previousMode;
      if (previousSms === undefined) delete process.env.REAL_SMS_PROVIDER_ENABLED;
      else process.env.REAL_SMS_PROVIDER_ENABLED = previousSms;
      if (previousWecom === undefined) delete process.env.REAL_WECOM_PROVIDER_ENABLED;
      else process.env.REAL_WECOM_PROVIDER_ENABLED = previousWecom;
      if (previousPayment === undefined) delete process.env.REAL_PAYMENT_PROVIDER_ENABLED;
      else process.env.REAL_PAYMENT_PROVIDER_ENABLED = previousPayment;
      vi.useRealTimers();
    }
  });

  it('env HTTP provider proxy adapter can satisfy real provider runtime without code registration', async () => {
    const previousMode = process.env.EXTERNAL_PROVIDER_MODE;
    const previousSmsEnabled = process.env.REAL_SMS_PROVIDER_ENABLED;
    const previousSmsProxy = process.env.SMS_PROVIDER_PROXY_URL;
    const previousSmsToken = process.env.SMS_PROVIDER_PROXY_TOKEN;
    const previousTimeout = process.env.PROVIDER_PROXY_TIMEOUT_MS;
    let smsProxyBody: Record<string, unknown> | undefined;
    const proxyServer = createServer((req, res) => {
      res.setHeader('content-type', 'application/json');
      if (req.url?.startsWith('/health')) {
        res.end(JSON.stringify({ success: true, data: { ok: true, message: '短信HTTP代理连接正常' } }));
        return;
      }
      if (req.url === '/sms/send' && req.method === 'POST') {
        let body = '';
        req.on('data', (chunk) => {
          body += String(chunk);
        });
        req.on('end', () => {
          smsProxyBody = JSON.parse(body) as Record<string, unknown>;
          res.end(JSON.stringify({
            success: true,
            data: {
              providerMessageId: 'HTTP-SMS-001',
              status: 'sent',
              deliveredAt: '2026-05-30 12:00:00'
            }
          }));
        });
        return;
      }
      res.statusCode = 404;
      res.end(JSON.stringify({ success: false, message: 'not found' }));
    });
    const proxyUrl = await new Promise<string>((resolve) => {
      proxyServer.listen(0, '127.0.0.1', () => {
        const address = proxyServer.address();
        if (!address || typeof address === 'string') throw new Error('HTTP proxy server listen failed');
        resolve(`http://127.0.0.1:${address.port}`);
      });
    });

    process.env.EXTERNAL_PROVIDER_MODE = 'real';
    process.env.REAL_SMS_PROVIDER_ENABLED = 'true';
    process.env.SMS_PROVIDER_PROXY_URL = proxyUrl;
    process.env.SMS_PROVIDER_PROXY_TOKEN = 'masked-runtime-token';
    process.env.PROVIDER_PROXY_TIMEOUT_MS = '3000';
    clearExternalProviderAdapters();
    const unregister = registerHttpProviderAdaptersFromEnv();
    try {
      const db = createRepository();
      const readiness = getExternalProviderReadiness(db).find((item) => item.provider === '短信');
      expect(readiness?.runtimeReady).toBe(true);
      expect(readiness?.adapterRegistered).toBe(true);

      const connection = await testExternalProviderConnection(db, '短信');
      expect(connection.ok).toBe(true);
      expect(connection.message).toBe('短信HTTP代理连接正常');

      const sent = await sendSmsProviderMessage('【老友批萨】HTTP代理短信测试', {
        customerId: 'cust-http-proxy',
        phone: '13900001111',
        taskId: 'task-http-proxy',
        templateId: 'tpl-http-proxy',
        operation: '发送短信'
      });
      expect(sent.status).toBe('sent');
      expect(sent.providerMessageId).toBe('HTTP-SMS-001');
      expect(smsProxyBody).toMatchObject({
        provider: '短信',
        dryRun: false,
        contractCheck: false,
        customerId: 'cust-http-proxy',
        phone: '13900001111',
        taskId: 'task-http-proxy',
        templateId: 'tpl-http-proxy',
        operation: '发送短信',
        content: '【老友批萨】HTTP代理短信测试'
      });
      expect(String(smsProxyBody?.idempotencyKey)).toMatch(/^runtime:/);
    } finally {
      unregister();
      clearExternalProviderAdapters();
      await new Promise<void>((resolve) => proxyServer.close(() => resolve()));
      if (previousMode === undefined) delete process.env.EXTERNAL_PROVIDER_MODE;
      else process.env.EXTERNAL_PROVIDER_MODE = previousMode;
      if (previousSmsEnabled === undefined) delete process.env.REAL_SMS_PROVIDER_ENABLED;
      else process.env.REAL_SMS_PROVIDER_ENABLED = previousSmsEnabled;
      if (previousSmsProxy === undefined) delete process.env.SMS_PROVIDER_PROXY_URL;
      else process.env.SMS_PROVIDER_PROXY_URL = previousSmsProxy;
      if (previousSmsToken === undefined) delete process.env.SMS_PROVIDER_PROXY_TOKEN;
      else process.env.SMS_PROVIDER_PROXY_TOKEN = previousSmsToken;
      if (previousTimeout === undefined) delete process.env.PROVIDER_PROXY_TIMEOUT_MS;
      else process.env.PROVIDER_PROXY_TIMEOUT_MS = previousTimeout;
    }
  });

  it('wuuxiang POS adapter syncs matched bill details into POS orders in real provider mode', async () => {
    const previousMode = process.env.EXTERNAL_PROVIDER_MODE;
    const previousPosEnabled = process.env.REAL_POS_PROVIDER_ENABLED;
    const db = createRepository();
    const matchedCustomer = db.customers[0];
    const seen: { tokenCalled?: boolean; shopHeaders?: Record<string, string | string[] | undefined>; serialQuery?: URLSearchParams } = {};
    const posServer = createServer((req, res) => {
      res.setHeader('content-type', 'application/json');
      const url = new URL(req.url || '/', 'http://127.0.0.1');
      if (url.pathname.endsWith('/api/auth/accesstoken') && req.method === 'GET') {
        seen.tokenCalled = true;
        res.end(JSON.stringify({ code: '0', msg: 'success', access_token: 'POS-TOKEN-001', refresh_token: 'REFRESH-001', expires_in: 3600 }));
        return;
      }
      if (url.pathname.endsWith('/api/datatransfer/getshops') && req.method === 'GET') {
        seen.shopHeaders = req.headers;
        res.end(JSON.stringify({
          code: '0',
          msg: 'success',
          data: { list: [{ shop_code: '4079', shop_name: '测试门店' }], pageNo: 1, pageSize: 1, pageTotal: 1 }
        }));
        return;
      }
      if (url.pathname.endsWith('/api/datatransfer/getserialdata') && req.method === 'GET') {
        seen.serialQuery = url.searchParams;
        res.end(JSON.stringify({
          code: '0',
          msg: 'success',
          data: {
            billList: [
              {
                bs_code: 'YS-TEST-001',
                ts_code: 'TS-TEST-001',
                shop_code: '4079',
                point_code: 'A12',
                settle_time: '2026-06-03 12:30:00',
                income_total: 168,
                member_card_no: matchedCustomer.memberId,
                mobile: matchedCustomer.phone,
                item: [
                  { item_code: 'PIZZA01', item_name: '测试披萨', small_class_name: '披萨', qty: 1, item_money: 128 },
                  { item_code: 'DRINK01', item_name: '测试饮品', small_class_name: '饮品', qty: 2, item_money: 40 }
                ],
                payway: [{ payway_name: '微信' }]
              }
            ],
            pageNo: 1,
            pageSize: 1,
            pageTotal: 1
          }
        }));
        return;
      }
      res.statusCode = 404;
      res.end(JSON.stringify({ code: '-1', msg: 'not found' }));
    });
    const posBaseUrl = await new Promise<string>((resolve) => {
      posServer.listen(0, '127.0.0.1', () => {
        const address = posServer.address();
        if (!address || typeof address === 'string') throw new Error('Wuuxiang POS fake server listen failed');
        resolve(`http://127.0.0.1:${address.port}/api/`);
      });
    });

    process.env.EXTERNAL_PROVIDER_MODE = 'real';
    process.env.REAL_POS_PROVIDER_ENABLED = 'true';
    clearExternalProviderAdapters();
    registerExternalProviderAdapter('POS', createWuuxiangPosProviderAdapter({
      baseUrl: posBaseUrl,
      appId: 'app-test',
      accessId: 'access-test',
      centerId: '357',
      timeoutMs: 3000,
      pageSize: 1,
      maxPages: 1,
      syncDays: 1,
      dateType: '2',
      authPath: 'auth/accesstoken',
      shopsPath: 'datatransfer/getshops',
      serialDataPath: 'datatransfer/getserialdata',
      defaultStoreId: 'store-001',
      shopIds: ['4079'],
      shopIdStoreMap: { '4079': 'store-001' }
    }));
    try {
      const boss = db.users.find((user) => user.role === 'boss');
      if (!boss) throw new Error('缺少老板账号');
      const connection = await testExternalProviderConnection(db, 'POS');
      expect(connection.ok).toBe(true);
      expect(connection.message).toContain('吴享POS连接正常');
      expect(seen.tokenCalled).toBe(true);
      expect(seen.shopHeaders?.access_token).toBe('POS-TOKEN-001');

      const synced = await runIntegrationSyncWorkflow(db, boss, 'POS');
      expect(synced.ok).toBe(true);
      if (!synced.ok) throw new Error(synced.message);
      expect(synced.data.successCount).toBe(1);
      expect(seen.serialQuery?.get('isNeedMember')).toBe('1');
      expect(seen.serialQuery?.get('isNeedThirdSerial')).toBe('1');
      const order = db.posOrders.find((item) => item.orderNo === 'YS-TEST-001');
      expect(order?.customerId).toBe(matchedCustomer.id);
      expect(order?.storeId).toBe('store-001');
      expect(order?.paidAmount).toBe(168);
      expect(order?.dishes.map((item) => item.name)).toContain('测试披萨');
      expect(db.providerRequestLogs.some((log) => log.provider === 'POS' && log.operation === '手动同步' && log.status === 'success')).toBe(true);
    } finally {
      clearExternalProviderAdapters();
      await new Promise<void>((resolve) => posServer.close(() => resolve()));
      if (previousMode === undefined) delete process.env.EXTERNAL_PROVIDER_MODE;
      else process.env.EXTERNAL_PROVIDER_MODE = previousMode;
      if (previousPosEnabled === undefined) delete process.env.REAL_POS_PROVIDER_ENABLED;
      else process.env.REAL_POS_PROVIDER_ENABLED = previousPosEnabled;
    }
  });

  it('wuuxiang CRM adapter syncs member list into CRM members in real provider mode', async () => {
    const previousMode = process.env.EXTERNAL_PROVIDER_MODE;
    const previousCrmEnabled = process.env.REAL_CRM_PROVIDER_ENABLED;
    const { publicKey } = generateKeyPairSync('rsa', {
      modulusLength: 1024,
      publicKeyEncoding: { type: 'spki', format: 'pem' },
      privateKeyEncoding: { type: 'pkcs8', format: 'pem' }
    });
    const seen: { sign?: string | null; productId?: string | null; shardingKey?: string | string[] } = {};
    const crmServer = createServer((req, res) => {
      res.setHeader('content-type', 'application/json');
      const url = new URL(req.url || '/', 'http://127.0.0.1');
      if (url.pathname.endsWith('/crm7api/api/member/list.do') && req.method === 'GET') {
        seen.sign = url.searchParams.get('sign');
        seen.productId = url.searchParams.get('productId');
        seen.shardingKey = req.headers['tcsl-shardingkey'];
        res.end(JSON.stringify({
          status: 1,
          msg: 'ok',
          traceid: 'trace-wuuxiang-crm-test',
          rpData: {
            list: [
              {
                id: 1000280561,
                accountTypeName: '微信',
                cardCount: 1,
                companyId: 1000001056,
                createTime: '2017-07-03 17:32:46',
                isMobileValidated: 1,
                mobile: '13512999001',
                name: '吴享测试会员',
                note: 'CRM历史备注',
                shopId: 1000000362,
                birthday: '1990-01-01'
              }
            ],
            pageNum: 1,
            pageSize: 1,
            pages: 1,
            total: 1,
            hasNextPage: false
          }
        }));
        return;
      }
      res.statusCode = 404;
      res.end(JSON.stringify({ status: 0, errMessage: 'not found' }));
    });
    const crmBaseUrl = await new Promise<string>((resolve) => {
      crmServer.listen(0, '127.0.0.1', () => {
        const address = crmServer.address();
        if (!address || typeof address === 'string') throw new Error('Wuuxiang CRM fake server listen failed');
        resolve(`http://127.0.0.1:${address.port}/crm7api/`);
      });
    });

    process.env.EXTERNAL_PROVIDER_MODE = 'real';
    process.env.REAL_CRM_PROVIDER_ENABLED = 'true';
    clearExternalProviderAdapters();
    registerExternalProviderAdapter('CRM', createWuuxiangCrmProviderAdapter({
      baseUrl: crmBaseUrl,
      productId: '1000001056',
      companyId: '1000001056',
      version: '1.0.0',
      publicKey,
      timeoutMs: 3000,
      pageCount: 1,
      maxPages: 1,
      memberStatus: 0,
      memberListPath: 'api/member/list.do',
      defaultStoreId: 'store-001',
      shopIdStoreMap: { '1000000362': 'store-001' }
    }));
    try {
      const db = createRepository();
      const boss = db.users.find((user) => user.role === 'boss');
      if (!boss) throw new Error('缺少老板账号');
      const connection = await testExternalProviderConnection(db, 'CRM');
      expect(connection.ok).toBe(true);
      expect(connection.message).toContain('吴享CRM连接正常');
      expect(seen.productId).toBe('1000001056');
      expect(seen.sign).toBeTruthy();
      expect(seen.shardingKey).toBe('1000001056');

      const synced = await runIntegrationSyncWorkflow(db, boss, 'CRM');
      expect(synced.ok).toBe(true);
      if (!synced.ok) throw new Error(synced.message);
      expect(synced.data.successCount).toBe(1);
      const member = db.crmMembers.find((item) => item.memberNo === '1000280561');
      expect(member?.name).toBe('吴享测试会员');
      expect(member?.phone).toBe('13512999001');
      expect(member?.storeId).toBe('store-001');
      expect(member?.tags).toContain('微信来源');
      expect(db.providerRequestLogs.some((log) => log.provider === 'CRM' && log.operation === '手动同步' && log.status === 'success')).toBe(true);
    } finally {
      clearExternalProviderAdapters();
      await new Promise<void>((resolve) => crmServer.close(() => resolve()));
      if (previousMode === undefined) delete process.env.EXTERNAL_PROVIDER_MODE;
      else process.env.EXTERNAL_PROVIDER_MODE = previousMode;
      if (previousCrmEnabled === undefined) delete process.env.REAL_CRM_PROVIDER_ENABLED;
      else process.env.REAL_CRM_PROVIDER_ENABLED = previousCrmEnabled;
    }
  });

  it('production server mode defaults external providers to real mode', () => {
    const previousAppMode = process.env.APP_MODE;
    const previousProviderMode = process.env.EXTERNAL_PROVIDER_MODE;
    process.env.APP_MODE = 'production';
    delete process.env.EXTERNAL_PROVIDER_MODE;
    try {
      expect(externalProviderMode()).toBe('real');
    } finally {
      if (previousAppMode === undefined) delete process.env.APP_MODE;
      else process.env.APP_MODE = previousAppMode;
      if (previousProviderMode === undefined) delete process.env.EXTERNAL_PROVIDER_MODE;
      else process.env.EXTERNAL_PROVIDER_MODE = previousProviderMode;
    }
  });

  it('wecom domain sends payment links only for reachable customers and online orders', async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date(2026, 4, 30, 12, 0, 0));
    try {
      const db = createRepository();
      const sales = db.users.find((user) => user.role === 'sales');
      const finance = db.users.find((user) => user.role === 'finance');
      if (!sales || !finance) throw new Error('缺少测试销售或财务用户');
      const customer = db.customers.find((item) => item.salesId === sales.id);
      if (!customer) throw new Error('缺少测试销售名下客户');
      const membership = db.memberships.find((item) => item.customerId === customer.id);

      const onlineOrder = await createPaymentOrderWorkflow(db, sales, {
        customerId: customer.id,
        membershipId: membership?.id,
        productName: 'VIP年度权益包',
        amount: 1999,
        paymentChannel: 'wecom_payment_link'
      });
      expect(onlineOrder.ok).toBe(true);
      if (!onlineOrder.ok) throw new Error(onlineOrder.message);
      expect(db.providerRequestLogs.some((log) => log.provider === '支付' && log.operation === '创建支付订单' && log.requestId === onlineOrder.order.id)).toBe(true);

      const financeBlocked = await sendPaymentLinkByWecomWorkflow(db, finance, onlineOrder.order.id);
      expect(financeBlocked.ok).toBe(false);
      if (!financeBlocked.ok) expect(financeBlocked.httpStatus).toBe(403);

      const sent = await sendPaymentLinkByWecomWorkflow(db, sales, onlineOrder.order.id);
      expect(sent.ok).toBe(true);
      if (!sent.ok) throw new Error(sent.messageText);
      expect(sent.message.content).toContain(onlineOrder.order.paymentUrl);
      expect(db.interactions.some((item) => item.relatedId === onlineOrder.order.id && item.type === '支付记录')).toBe(true);
      expect(db.operationAudits.some((audit) => audit.module === '支付' && audit.action === '发送企微支付链接')).toBe(true);
      expect(db.providerRequestLogs.some((log) => log.provider === '企业微信' && log.operation === '发送企微支付链接' && log.status === 'success')).toBe(true);

      const offlineOrder = await createPaymentOrderWorkflow(db, sales, {
        customerId: customer.id,
        productName: 'VIP线下权益包',
        amount: 1888,
        paymentChannel: 'offline_transfer'
      });
      expect(offlineOrder.ok).toBe(true);
      if (!offlineOrder.ok) throw new Error(offlineOrder.message);
      const noLink = await sendPaymentLinkByWecomWorkflow(db, sales, offlineOrder.order.id);
      expect(noLink.ok).toBe(false);
      if (!noLink.ok) expect(noLink.httpStatus).toBe(409);
    } finally {
      vi.useRealTimers();
    }
  });

  it('sms domain sends payment links with payment evidence and sms compliance checks', async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date(2026, 4, 30, 12, 0, 0));
    try {
      const db = createRepository();
      db.smsConfig.singleCustomerDailyLimit = 5;
      const sales = db.users.find((user) => user.role === 'sales');
      const finance = db.users.find((user) => user.role === 'finance');
      if (!sales || !finance) throw new Error('缺少测试销售或财务用户');
      const customer = db.customers.find((item) => item.salesId === sales.id);
      if (!customer) throw new Error('缺少测试销售名下客户');
      const membership = db.memberships.find((item) => item.customerId === customer.id);

      const onlineOrder = await createPaymentOrderWorkflow(db, sales, {
        customerId: customer.id,
        membershipId: membership?.id,
        productName: 'VIP年度权益包',
        amount: 1999,
        paymentChannel: 'wecom_payment_link'
      });
      expect(onlineOrder.ok).toBe(true);
      if (!onlineOrder.ok) throw new Error(onlineOrder.message);

      const financeBlocked = await sendPaymentLinkBySmsWorkflow(db, finance, onlineOrder.order.id);
      expect(financeBlocked.ok).toBe(false);
      if (!financeBlocked.ok) expect(financeBlocked.message).toContain('短信发送权限');

      const sent = await sendPaymentLinkBySmsWorkflow(db, sales, onlineOrder.order.id);
      expect(sent.ok).toBe(true);
      if (!sent.ok) throw new Error(sent.message);
      expect(sent.record.content).toContain(onlineOrder.order.paymentUrl);
      expect(db.interactions.some((item) => item.relatedId === sent.record.id && item.summary === '短信发送支付链接')).toBe(true);
      expect(db.operationAudits.some((audit) => audit.module === '短信' && audit.action === '发送短信支付链接')).toBe(true);
      expect(db.providerRequestLogs.some((log) => log.provider === '短信' && log.operation === '发送支付短信' && log.status === 'success')).toBe(true);

      const offlineOrder = await createPaymentOrderWorkflow(db, sales, {
        customerId: customer.id,
        productName: 'VIP线下权益包',
        amount: 1888,
        paymentChannel: 'offline_transfer'
      });
      expect(offlineOrder.ok).toBe(true);
      if (!offlineOrder.ok) throw new Error(offlineOrder.message);
      const noLink = await sendPaymentLinkBySmsWorkflow(db, sales, offlineOrder.order.id);
      expect(noLink.ok).toBe(false);
      if (!noLink.ok) expect(noLink.httpStatus).toBe(409);
    } finally {
      vi.useRealTimers();
    }
  });

  it('follow task completion creates channel evidence for wecom and sms follow-up actions', async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date(2026, 4, 30, 12, 0, 0));
    try {
      const db = createRepository();
      const sales = db.users.find((user) => user.role === 'sales');
      if (!sales) throw new Error('缺少测试销售用户');
      const customer = db.customers.find((item) => item.salesId === sales.id);
      if (!customer) throw new Error('缺少测试销售名下客户');
      db.smsConfig.singleCustomerDailyLimit = 5;
      const node = db.followNodes[0];
      const wecomTask: FollowTask = {
        id: 'task-domain-follow-wecom',
        customerId: customer.id,
        nodeId: node.id,
        source: '销售手动创建',
        status: '待跟进',
        dueAt: '2026-05-30 18:00:00',
        createdAt: '2026-05-30 09:00:00',
        assignedSalesId: sales.id,
        storeId: customer.storeId,
        priority: '中'
      };
      const smsTask: FollowTask = {
        ...wecomTask,
        id: 'task-domain-follow-sms'
      };
      db.followTasks.unshift(wecomTask, smsTask);

      const wecomCompleted = await completeFollowTask(db, sales, wecomTask.id, {
        result: '成功跟进',
        channel: '企业微信',
        content: '已向客户发送生日关怀，客户反馈满意。',
        sendChannelMessage: true
      });
      expect(wecomCompleted.ok).toBe(true);
      if (!wecomCompleted.ok) throw new Error(wecomCompleted.message);
      expect(wecomCompleted.wecomMessage?.status).toBe('已发送');
      expect(wecomCompleted.interaction.relatedId).toBe(wecomCompleted.wecomMessage?.id);
      expect(db.operationAudits.some((audit) => audit.module === '企业微信' && audit.action === '发送企微跟进消息')).toBe(true);

      const smsCompleted = await completeFollowTask(db, sales, smsTask.id, {
        result: '成功跟进',
        channel: '短信',
        content: '【老友批萨】您的会员权益提醒已发送。',
        sendChannelMessage: true
      });
      expect(smsCompleted.ok).toBe(true);
      if (!smsCompleted.ok) throw new Error(smsCompleted.message);
      expect(smsCompleted.smsRecord?.status).toBe('sent');
      expect(smsCompleted.interaction.relatedId).toBe(smsCompleted.smsRecord?.id);
      expect(db.operationAudits.some((audit) => audit.module === '短信' && audit.action === '发送短信跟进')).toBe(true);
    } finally {
      vi.useRealTimers();
    }
  });

  it('follow task completion records sms follow-up without sending and rejects forged sms evidence', async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date(2026, 4, 30, 12, 0, 0));
    try {
      const db = createRepository();
      const sales = db.users.find((user) => user.role === 'sales');
      if (!sales) throw new Error('缺少测试销售用户');
      const customer = db.customers.find((item) => item.salesId === sales.id);
      if (!customer) throw new Error('缺少测试销售名下客户');
      const node = db.followNodes[0];
      const bypassTask: FollowTask = {
        id: 'task-domain-follow-sms-bypass',
        customerId: customer.id,
        nodeId: node.id,
        source: '销售手动创建',
        status: '待跟进',
        dueAt: '2026-05-30 18:00:00',
        createdAt: '2026-05-30 09:00:00',
        assignedSalesId: sales.id,
        storeId: customer.storeId,
        priority: '中'
      };
      const failedRecordTask: FollowTask = {
        ...bypassTask,
        id: 'task-domain-follow-sms-failed-record'
      };
      const mismatchedEvidenceTask: FollowTask = {
        ...bypassTask,
        id: 'task-domain-follow-sms-mismatched-channel'
      };
      const failedRecord: SmsSendRecord = {
        id: 'sms-domain-failed-evidence',
        customerId: customer.id,
        taskId: failedRecordTask.id,
        templateId: 'sms-tpl-test',
        phoneMasked: '138****0000',
        content: '【老友批萨】provider_fail',
        variables: {},
        senderId: sales.id,
        storeId: customer.storeId,
        status: 'failed',
        failureReason: '短信provider发送失败',
        createdAt: '2026-05-30 12:00:00'
      };
      const sentRecord: SmsSendRecord = {
        ...failedRecord,
        id: 'sms-domain-sent-evidence',
        taskId: mismatchedEvidenceTask.id,
        content: '【老友批萨】已发送的短信证据',
        status: 'sent',
        failureReason: undefined,
        sentAt: '2026-05-30 12:00:00'
      };
      db.followTasks.unshift(bypassTask, failedRecordTask, mismatchedEvidenceTask);
      db.smsSendRecords.unshift(failedRecord, sentRecord);
      const smsRecordCountBeforeRecordOnly = db.smsSendRecords.length;

      const bypassed = await completeFollowTask(db, sales, bypassTask.id, {
        result: '成功跟进',
        channel: '短信',
        content: '【老友批萨】已通过短信跟进客户。',
        skipSmsSend: true
      });
      expect(bypassed.ok).toBe(true);
      if (!bypassed.ok) throw new Error(bypassed.message);
      expect(bypassed.smsRecord).toBeUndefined();
      expect(bypassed.interaction.relatedId).toBeUndefined();
      expect(bypassTask.status).toBe('已完成');
      expect(db.smsSendRecords.length).toBe(smsRecordCountBeforeRecordOnly);
      expect(db.interactions.some((interaction) => interaction.taskId === bypassTask.id)).toBe(true);

      const failedEvidence = await completeFollowTask(db, sales, failedRecordTask.id, {
        result: '成功跟进',
        channel: '短信',
        content: '【老友批萨】已通过短信跟进客户。',
        skipSmsSend: true,
        smsSendRecordId: failedRecord.id
      });
      expect(failedEvidence.ok).toBe(false);
      if (!failedEvidence.ok) {
        expect(failedEvidence.errorCode).toBe('VALIDATION_ERROR');
        expect(failedEvidence.message).toContain('未发送成功');
      }
      expect(failedRecordTask.status).toBe('待跟进');
      expect(db.interactions.some((interaction) => interaction.taskId === failedRecordTask.id)).toBe(false);

      const mismatchedEvidence = await completeFollowTask(db, sales, mismatchedEvidenceTask.id, {
        result: '成功跟进',
        channel: '电话',
        content: '电话已联系客户，但不应关联短信证据。',
        smsSendRecordId: sentRecord.id
      });
      expect(mismatchedEvidence.ok).toBe(false);
      if (!mismatchedEvidence.ok) expect(mismatchedEvidence.message).toContain('只有短信渠道');
      expect(mismatchedEvidenceTask.status).toBe('待跟进');
      expect(db.interactions.some((interaction) => interaction.taskId === mismatchedEvidenceTask.id)).toBe(false);
    } finally {
      vi.useRealTimers();
    }
  });

  it('follow task completion preserves failed channel evidence without changing task state', async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date(2026, 4, 30, 12, 0, 0));
    try {
      const db = createRepository();
      const sales = db.users.find((user) => user.role === 'sales');
      if (!sales) throw new Error('缺少测试销售用户');
      const customer = db.customers.find((item) => item.salesId === sales.id);
      if (!customer) throw new Error('缺少测试销售名下客户');
      const node = db.followNodes[0];
      const task: FollowTask = {
        id: 'task-domain-follow-wecom-fail',
        customerId: customer.id,
        nodeId: node.id,
        source: '销售手动创建',
        status: '待跟进',
        dueAt: '2026-05-30 18:00:00',
        createdAt: '2026-05-30 09:00:00',
        assignedSalesId: sales.id,
        storeId: customer.storeId,
        priority: '中'
      };
      db.followTasks.unshift(task);

      const failed = await completeFollowTask(db, sales, task.id, {
        result: '成功跟进',
        channel: '企业微信',
        content: 'provider_fail',
        sendChannelMessage: true
      });
      expect(failed.ok).toBe(false);
      if (!failed.ok) expect(failed.errorCode).toBe('PROVIDER_ERROR');
      expect(task.status).toBe('待跟进');
      expect(db.wecomMessages.some((message) => message.customerId === customer.id && message.status === '失败')).toBe(true);
      expect(db.interactions.some((interaction) => interaction.taskId === task.id)).toBe(false);
    } finally {
      vi.useRealTimers();
    }
  });

  it('task generation domain inserts service-node tasks idempotently within manager scope', () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date(2026, 4, 30, 12, 0, 0));
    try {
      const db = createRepository();
      const manager = db.users.find((user) => user.role === 'store_manager' && user.storeId);
      const sales = db.users.find((user) => user.role === 'sales' && user.storeId === manager?.storeId);
      const baseCustomer = db.customers.find((customer) => customer.storeId === manager?.storeId && customer.salesId);
      if (!manager || !sales || !baseCustomer) throw new Error('缺少任务生成测试数据');
      db.followNodes.unshift({
        id: 'node-domain-wecom-day1',
        name: 'Domain测试企微第1天',
        type: '企微添加',
        triggerCondition: '添加企微后第1天',
        triggerDays: 1,
        enabled: true,
        remindTime: '18:00',
        defaultChannel: '企业微信',
        autoGenerateTask: true,
        required: true,
        allowSkip: false,
        needManagerAudit: false,
        needAiSuggestion: true
      });
      db.customers.unshift({
        ...baseCustomer,
        id: 'customer-domain-service-generation',
        name: '任务生成测试客户',
        salesId: sales.id,
        storeId: manager.storeId!,
        vipLevel: 'VIP-5W',
        totalSpend: 68000,
        wecomAddedAt: '2026-05-29 10:00:00',
        profile: { ...baseCustomer.profile },
        preference: {
          ...baseCustomer.preference,
          taste: [...baseCustomer.preference.taste],
          allergies: [...baseCustomer.preference.allergies],
          avoidFood: [...baseCustomer.preference.avoidFood],
          favoriteDishes: [...baseCustomer.preference.favoriteDishes],
          companions: [...baseCustomer.preference.companions],
          serviceRequests: [...baseCustomer.preference.serviceRequests]
        }
      });

      const first = generateServiceFollowTasksWorkflow(db, manager);
      expect(first.ok).toBe(true);
      if (!first.ok) throw new Error(first.message);
      expect(first.tasks.some((task) => task.customerId === 'customer-domain-service-generation' && task.nodeId === 'node-domain-wecom-day1')).toBe(true);
      const second = generateServiceFollowTasksWorkflow(db, manager);
      expect(second.ok).toBe(true);
      if (!second.ok) throw new Error(second.message);
      expect(second.tasks.some((task) => task.customerId === 'customer-domain-service-generation' && task.nodeId === 'node-domain-wecom-day1')).toBe(false);
      expect(first.run.generationType).toBe('service_nodes');
      expect(first.run.candidateCount).toBeGreaterThan(0);
      expect(first.run.generatedCount).toBe(first.tasks.length);
      expect(second.run.skippedDuplicateCount).toBeGreaterThanOrEqual(first.tasks.length);
      expect(db.taskGenerationRuns[0].id).toBe(second.run.id);
      expect(db.operationAudits.some((audit) => audit.module === '跟进任务' && audit.action === '生成服务节点任务')).toBe(true);
    } finally {
      vi.useRealTimers();
    }
  });

  it('membership expiry generation creates scoped renewal tasks without orphan nodes', () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date(2026, 4, 30, 12, 0, 0));
    try {
      const db = createRepository();
      const manager = db.users.find((user) => user.role === 'store_manager' && user.storeId);
      const sales = db.users.find((user) => user.role === 'sales' && user.storeId === manager?.storeId);
      const baseCustomer = db.customers.find((customer) => customer.storeId === manager?.storeId && customer.salesId);
      if (!manager || !sales || !baseCustomer) throw new Error('缺少会员到期任务测试数据');
      if (!db.followNodes.some((node) => node.id === 'node-member-expire-7')) {
        db.followNodes.unshift({
          id: 'node-member-expire-7',
          name: '会员到期前7天',
          type: '会员到期',
          triggerCondition: '会员到期前7天',
          triggerDays: 7,
          enabled: true,
          remindTime: '12:00',
          defaultChannel: '企业微信',
          autoGenerateTask: true,
          required: true,
          allowSkip: false,
          needManagerAudit: false,
          needAiSuggestion: true
        });
      }
      db.customers.unshift({
        ...baseCustomer,
        id: 'customer-domain-membership-generation',
        name: '会员到期任务客户',
        salesId: sales.id,
        storeId: manager.storeId!,
        vipLevel: 'VIP-10W',
        totalSpend: 108000,
        profile: { ...baseCustomer.profile },
        preference: {
          ...baseCustomer.preference,
          taste: [...baseCustomer.preference.taste],
          allergies: [...baseCustomer.preference.allergies],
          avoidFood: [...baseCustomer.preference.avoidFood],
          favoriteDishes: [...baseCustomer.preference.favoriteDishes],
          companions: [...baseCustomer.preference.companions],
          serviceRequests: [...baseCustomer.preference.serviceRequests]
        }
      });
      db.memberships.unshift({
        id: 'membership-domain-expire-7',
        customerId: 'customer-domain-membership-generation',
        membershipType: 'annual',
        membershipName: 'VIP年度权益包',
        vipLevel: 'VIP-10W',
        startAt: '2025-06-06 00:00:00',
        expireAt: '2026-06-06 00:00:00',
        status: 'expiring',
        benefits: [],
        autoRemind: true,
        assignedSalesId: sales.id,
        storeId: manager.storeId!,
        createdAt: '2025-06-06 00:00:00',
        updatedAt: '2026-05-30 12:00:00'
      });

      const first = generateMembershipExpiryTasksWorkflow(db, manager);
      expect(first.ok).toBe(true);
      if (!first.ok) throw new Error(first.message);
      const generated = first.tasks.find((task) => task.membershipId === 'membership-domain-expire-7');
      expect(generated).toBeTruthy();
      expect(generated?.nodeId).toBe('node-member-expire-7');
      expect(db.followNodes.some((node) => node.id === generated?.nodeId)).toBe(true);
      expect(first.run.generationType).toBe('membership_expiry');
      expect(first.run.generatedCount).toBe(first.tasks.length);
      expect(first.run.candidateCount).toBeGreaterThanOrEqual(1);
      const second = generateMembershipExpiryTasksWorkflow(db, manager);
      expect(second.ok).toBe(true);
      if (!second.ok) throw new Error(second.message);
      expect(second.tasks.some((task) => task.membershipId === 'membership-domain-expire-7')).toBe(false);
      expect(second.run.skippedDuplicateCount).toBeGreaterThanOrEqual(1);
    } finally {
      vi.useRealTimers();
    }
  });

  it('task generation run logs are queryable by management roles and hidden from sales', async () => {
    const bossToken = await login('boss');
    const generated = await api('/api/follow-tasks/generate', {
      method: 'POST',
      headers: { authorization: `Bearer ${bossToken}` }
    });
    expect(generated.status).toBe(200);

    const runs = await api('/api/follow-tasks/generation-runs', {
      headers: { authorization: `Bearer ${bossToken}` }
    });
    expect(runs.status).toBe(200);
    expect(runs.body.data.length).toBeGreaterThan(0);
    expect(runs.body.data[0].generationType).toBe('service_nodes');
    expect(runs.body.data[0].generatedCount).toBeGreaterThanOrEqual(0);
    expect(runs.body.data[0].skippedDuplicateCount).toBeGreaterThanOrEqual(0);

    const salesToken = await login('sales');
    const salesRuns = await api('/api/follow-tasks/generation-runs', {
      headers: { authorization: `Bearer ${salesToken}` }
    });
    expect(salesRuns.status).toBe(403);
    expect(salesRuns.body.errorCode).toBe('FORBIDDEN');
  });

  it('backend scheduler endpoint runs task generation with scheduler trace source', async () => {
    const bossToken = await login('boss');
    const scheduled = await api('/api/system/scheduler/task-generation/run', {
      method: 'POST',
      headers: { authorization: `Bearer ${bossToken}` }
    });
    expect(scheduled.status).toBe(200);
    expect(scheduled.body.data.totalGenerated).toBeGreaterThanOrEqual(0);
    expect(scheduled.body.data.serviceRun.triggerSource).toBe('scheduler');
    expect(scheduled.body.data.membershipRun.triggerSource).toBe('scheduler');
    expect(scheduled.body.data.serviceRun.scope).toBe('all');

    const runs = await api('/api/follow-tasks/generation-runs', {
      headers: { authorization: `Bearer ${bossToken}` }
    });
    expect(runs.body.data.some((run: { triggerSource: string }) => run.triggerSource === 'scheduler')).toBe(true);

    const salesToken = await login('sales');
    const rejected = await api('/api/system/scheduler/task-generation/run', {
      method: 'POST',
      headers: { authorization: `Bearer ${salesToken}` }
    });
    expect(rejected.status).toBe(403);
    expect(rejected.body.errorCode).toBe('FORBIDDEN');
  });

  it('task generation scheduler lock blocks overlapping runs and can be retried after release', () => {
    const db = createRepository();
    const boss = db.users.find((user) => user.role === 'boss');
    if (!boss) throw new Error('缺少老板账号');
    const acquired = acquireSchedulerLock(db, { requestedBy: boss, ownerType: 'manual', lockTtlMs: 60_000 });
    expect(acquired.acquired).toBe(true);

    const blocked = runLockedTaskGenerationScheduler(db, { requestedBy: boss, ownerType: 'manual', lockTtlMs: 60_000 });
    expect(blocked.ok).toBe(false);
    if (blocked.ok) throw new Error('调度锁未生效');
    expect(blocked.errorCode).toBe('CONFLICT');
    expect(db.operationAudits.some((audit) => audit.action === '调度生成任务被锁拦截')).toBe(true);

    db.schedulerLocks[0].expiresAt = '2026-05-01 00:00:00';
    const retried = runLockedTaskGenerationScheduler(db, { requestedBy: boss, ownerType: 'manual', lockTtlMs: 60_000 });
    expect(retried.ok).toBe(true);
    if (!retried.ok) throw new Error(retried.message);
    expect(db.schedulerLocks[0].status).toBe('released');
    expect(db.schedulerLocks[0].ownerType).toBe('manual');
  });

  it('task generation scheduler creates retry jobs after failures and processes due retries', () => {
    const db = createRepository();
    db.users.forEach((user) => {
      if (['boss', 'admin', 'system_admin'].includes(user.role)) user.status = '停用';
    });

    const failed = runLockedTaskGenerationScheduler(db, {
      ownerType: 'scheduler',
      retryDelayMinutes: 1,
      maxRetryAttempts: 2
    });
    expect(failed.ok).toBe(false);
    if (failed.ok) throw new Error('缺少管理员账号时不应调度成功');
    expect(failed.errorCode).toBe('NOT_FOUND');
    expect(db.taskGenerationRetryJobs.length).toBe(1);
    expect(db.taskGenerationRetryJobs[0].status).toBe('pending');
    expect(db.taskGenerationRetryJobs[0].maxAttempts).toBe(2);

    const boss = db.users.find((user) => user.role === 'boss');
    if (!boss) throw new Error('缺少老板账号');
    boss.status = '在职';
    db.taskGenerationRetryJobs[0].nextRunAt = '2026-05-01 00:00:00';

    const retried = processDueTaskGenerationRetryJobs(db, 1);
    expect(retried.processed).toBe(1);
    expect(retried.succeeded).toBe(1);
    expect(db.taskGenerationRetryJobs[0].status).toBe('succeeded');
    expect(db.taskGenerationRuns.some((run) => run.triggerSource === 'scheduler')).toBe(true);
  });

  it('write request rolls back memory state when persistence fails before response flush', async () => {
    await new Promise<void>((resolve) => server.close(() => resolve()));
    const previousFile = process.env.SERVER_DATA_FILE;
    const previousSqlite = process.env.SERVER_SQLITE_FILE;
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'laoyou-vip-tx-'));
    const blocker = path.join(dir, 'not-a-directory');
    fs.writeFileSync(blocker, 'block persistence parent path');
    process.env.SERVER_DATA_FILE = path.join(blocker, 'db.json');
    delete process.env.SERVER_SQLITE_FILE;

    const app = createServerApp();
    server = createServer(app.handle);
    await listen(server);

    try {
      const boss = app.db.users.find((user) => user.id === 'u-boss');
      if (!boss) throw new Error('缺少测试老板用户');
      const token = createSessionToken(boss);
      const before = app.db.fieldPermissions.find((item) => item.role === 'sales');
      expect(before?.exportData).toBe('不可导出');

      const patched = await api('/api/system/field-permissions/sales', {
        method: 'PATCH',
        headers: { authorization: `Bearer ${token}` },
        body: JSON.stringify({ exportData: '可导出' })
      });
      expect(patched.status).toBe(500);
      expect(patched.body.success).toBe(false);

      const after = app.db.fieldPermissions.find((item) => item.role === 'sales');
      expect(after?.exportData).toBe('不可导出');
      expect(app.db.operationAudits.some((audit) => audit.action === '调整字段权限' && audit.targetId === 'sales')).toBe(false);
    } finally {
      await new Promise<void>((resolve) => server.close(() => resolve()));
      if (previousFile === undefined) delete process.env.SERVER_DATA_FILE;
      else process.env.SERVER_DATA_FILE = previousFile;
      if (previousSqlite === undefined) delete process.env.SERVER_SQLITE_FILE;
      else process.env.SERVER_SQLITE_FILE = previousSqlite;
      fs.rmSync(dir, { recursive: true, force: true });

      const restoredApp = createServerApp();
      server = createServer(restoredApp.handle);
      await listen(server);
    }
  });

  it('repository can persist server data to sqlite for trial backend deployment', async () => {
    const previousSqlite = process.env.SERVER_SQLITE_FILE;
    const previousJson = process.env.SERVER_DATA_FILE;
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'laoyou-vip-sqlite-'));
    const file = path.join(dir, 'trial.sqlite');
    process.env.SERVER_SQLITE_FILE = file;
    delete process.env.SERVER_DATA_FILE;
    try {
      const db = createRepository();
      const smsTemplateId = db.smsTemplates[0].id;
      const smsConsentCustomerId = db.smsConsents[0].customerId;
      const customerTagId = db.customerTags[0].id;
      const reviewId = db.salesActionReviews[0].id;
      const syncConfigId = db.syncConfigs[0].id;
      const syncLogId = db.syncLogs[0].id;
      const providerRequestLogId = db.providerRequestLogs[0].id;
      const providerCallbackEventId = db.providerCallbackEvents[0].id;
      const dataMappingVersionId = db.dataMappingVersions[0].id;
      const taskGenerationRunId = 'task-gen-run-sqlite-001';
      const taskGenerationRetryJobId = 'task-gen-retry-sqlite-001';
      const schedulerLockKey = 'task_generation';
      const crmMemberId = db.crmMembers[0].id;
      const posOrderId = db.posOrders[0].id;
      const couponId = db.coupons[0].id;
      const pointRecordId = db.pointRecords[0].id;
      const storedRecordId = db.storedValueRecords[0].id;
      const scriptTemplateId = db.scriptTemplates[0].id;
      const knowledgeItemId = db.knowledgeItems[0].id;
      const wecomMessageId = db.wecomMessages[0].id;
      const wecomContactId = db.wecomContacts[0].id;
      const ticNoteId = db.ticNoteRecords[0].id;
      const transferId = db.customerTransfers[0].id;
      const trainingScenarioId = db.trainingScenarios[0].id;
      const salesProfileId = db.salesCapabilityProfiles[0].salesId;
      const salesFieldPermission = db.fieldPermissions.find((item) => item.role === 'sales');
      const salesPermissionPolicy = db.permissionPolicies.find((item) => item.role === 'sales');
      db.systemSettings.dataRetentionDays = 1460;
      db.systemSettings.auditRetentionDays = 2190;
      if (!salesFieldPermission || !salesPermissionPolicy) throw new Error('缺少销售权限测试种子');
      salesFieldPermission.customerPhone = '脱敏';
      salesFieldPermission.note = 'SQLite字段权限验证';
      salesPermissionPolicy.routes = ['/workbench', '/tasks', '/sqlite-permission'];
      salesPermissionPolicy.permissions = ['view_own', 'write_follow'];
      db.customers[0].name = 'SQLite业务表客户';
      db.customers[0].profile.importantRemark = 'SQLite试点落库验证';
      db.crmMembers[0].historyRemark = 'SQLite CRM会员备注';
      db.posOrders[0].cashier = 'SQLite收银员';
      db.coupons[0].status = '已使用';
      db.pointRecords[0].reason = 'SQLite积分流水';
      db.storedValueRecords[0].type = '退款';
      db.scriptTemplates[0].name = 'SQLite话术模板';
      db.knowledgeItems[0].usageCount = 99;
      db.wecomContacts[0].status = '已流失';
      db.wecomMessages[0].status = '已读';
      db.ticNoteRecords[0].summary = 'SQLite TicNote摘要';
      db.customerTransfers[0].reason = 'SQLite销售转交原因';
      db.trainingScenarios[0].target = 'SQLite训练目标';
      db.salesCapabilityProfiles[0].weaknesses = ['SQLite能力短板'];
      db.smsConfig.provider = 'SQLite短信服务商';
      db.smsTemplates[0].templateName = 'SQLite短信模板';
      db.smsConsents[0].blacklisted = true;
      db.customerTags[0].value = 'SQLite客户标签';
      db.salesActionReviews[0].score = 88;
      db.syncConfigs[0].endpoint = 'https://sqlite-sync.example/api';
      db.syncLogs[0].errorMessage = 'SQLite同步日志验证';
      db.providerRequestLogs[0].responseSummary = 'SQLite接口请求日志验证';
      db.providerCallbackEvents[0].rawPayloadMasked = '{"sqlite":"callback"}';
      db.dataMappingVersions[0].changeSummary = 'SQLite字段映射版本验证';
      db.taskGenerationRuns.unshift({
        id: taskGenerationRunId,
        generationType: 'membership_expiry',
        triggerSource: 'manual',
        status: 'partial_success',
        operatorId: 'u-manager-1',
        operatorRole: 'store_manager',
        storeId: 'store-001',
        scope: 'store',
        candidateCount: 12,
        generatedCount: 5,
        skippedDuplicateCount: 6,
        skippedOutOfScopeCount: 1,
        missingNodeCount: 0,
        idempotencyKeys: ['cust-001:node-member-expire-7:2026-06-01'],
        startedAt: '2026-05-31 10:00:00',
        finishedAt: '2026-05-31 10:00:01'
      });
      db.schedulerLocks.unshift({
        key: schedulerLockKey,
        ownerId: 'sqlite-lock-owner',
        ownerType: 'scheduler',
        status: 'released',
        lockedAt: '2026-05-31 09:59:00',
        expiresAt: '2026-05-31 10:29:00',
        releasedAt: '2026-05-31 10:00:01',
        lastError: 'SQLite调度锁验证'
      });
      db.taskGenerationRetryJobs.unshift({
        id: taskGenerationRetryJobId,
        jobType: 'task_generation',
        status: 'pending',
        triggerSource: 'scheduler',
        attempts: 1,
        maxAttempts: 3,
        nextRunAt: '2026-05-31 10:15:00',
        lastRunAt: '2026-05-31 10:00:00',
        lastError: 'SQLite任务生成重试验证',
        sourceOwnerId: 'sqlite-lock-owner',
        createdAt: '2026-05-31 10:00:00',
        updatedAt: '2026-05-31 10:01:00'
      });
      db.operationAudits[0].ip = '198.51.100.7';
      db.operationAudits[0].userAgent = 'SQLiteAudit/1.0';
      persistRepository(db);

      const restored = createRepository();
      expect(restored.systemSettings.dataRetentionDays).toBe(1460);
      expect(restored.systemSettings.auditRetentionDays).toBe(2190);
      expect(restored.fieldPermissions.find((item) => item.role === 'sales')?.customerPhone).toBe('脱敏');
      expect(restored.fieldPermissions.find((item) => item.role === 'sales')?.note).toBe('SQLite字段权限验证');
      expect(restored.permissionPolicies.find((item) => item.role === 'sales')?.routes).toEqual(['/workbench', '/tasks', '/sqlite-permission']);
      expect(restored.permissionPolicies.find((item) => item.role === 'sales')?.permissions).toEqual(['view_own', 'write_follow']);
      expect(restored.customers[0].profile.importantRemark).toBe('SQLite试点落库验证');
      expect(restored.crmMembers.find((item) => item.id === crmMemberId)?.historyRemark).toBe('SQLite CRM会员备注');
      expect(restored.posOrders.find((item) => item.id === posOrderId)?.cashier).toBe('SQLite收银员');
      expect(restored.coupons.find((item) => item.id === couponId)?.status).toBe('已使用');
      expect(restored.pointRecords.find((item) => item.id === pointRecordId)?.reason).toBe('SQLite积分流水');
      expect(restored.storedValueRecords.find((item) => item.id === storedRecordId)?.type).toBe('退款');
      expect(restored.scriptTemplates.find((item) => item.id === scriptTemplateId)?.name).toBe('SQLite话术模板');
      expect(restored.knowledgeItems.find((item) => item.id === knowledgeItemId)?.usageCount).toBe(99);
      expect(restored.wecomContacts.find((item) => item.id === wecomContactId)?.status).toBe('已流失');
      expect(restored.wecomMessages.find((item) => item.id === wecomMessageId)?.status).toBe('已读');
      expect(restored.ticNoteRecords.find((item) => item.id === ticNoteId)?.summary).toBe('SQLite TicNote摘要');
      expect(restored.customerTransfers.find((item) => item.id === transferId)?.reason).toBe('SQLite销售转交原因');
      expect(restored.trainingScenarios.find((item) => item.id === trainingScenarioId)?.target).toBe('SQLite训练目标');
      expect(restored.salesCapabilityProfiles.find((item) => item.salesId === salesProfileId)?.weaknesses).toEqual(['SQLite能力短板']);
      expect(restored.smsConfig.provider).toBe('SQLite短信服务商');
      expect(restored.smsTemplates.find((item) => item.id === smsTemplateId)?.templateName).toBe('SQLite短信模板');
      expect(restored.smsConsents.find((item) => item.customerId === smsConsentCustomerId)?.blacklisted).toBe(true);
      expect(restored.customerTags.find((item) => item.id === customerTagId)?.value).toBe('SQLite客户标签');
      expect(restored.salesActionReviews.find((item) => item.id === reviewId)?.score).toBe(88);
      expect(restored.syncConfigs.find((item) => item.id === syncConfigId)?.endpoint).toBe('https://sqlite-sync.example/api');
      expect(restored.syncLogs.find((item) => item.id === syncLogId)?.errorMessage).toBe('SQLite同步日志验证');
      expect(restored.providerRequestLogs.find((item) => item.id === providerRequestLogId)?.responseSummary).toBe('SQLite接口请求日志验证');
      expect(restored.providerCallbackEvents.find((item) => item.id === providerCallbackEventId)?.rawPayloadMasked).toBe('{"sqlite":"callback"}');
      expect(restored.dataMappingVersions.find((item) => item.id === dataMappingVersionId)?.changeSummary).toBe('SQLite字段映射版本验证');
      expect(restored.taskGenerationRuns.find((item) => item.id === taskGenerationRunId)?.skippedDuplicateCount).toBe(6);
      expect(restored.taskGenerationRuns.find((item) => item.id === taskGenerationRunId)?.idempotencyKeys).toEqual(['cust-001:node-member-expire-7:2026-06-01']);
      expect(restored.schedulerLocks.find((item) => item.key === schedulerLockKey)?.lastError).toBe('SQLite调度锁验证');
      expect(restored.taskGenerationRetryJobs.find((item) => item.id === taskGenerationRetryJobId)?.lastError).toBe('SQLite任务生成重试验证');
      expect(restored.operationAudits[0].ip).toBe('198.51.100.7');
      expect(restored.operationAudits[0].userAgent).toBe('SQLiteAudit/1.0');
      expect(fs.existsSync(file)).toBe(true);

      const sqlite = await import('node:sqlite') as unknown as { DatabaseSync: new (filename: string) => { prepare: (sql: string) => { get: () => { count: number; data_json?: string }; run: (...params: unknown[]) => void }; close: () => void } };
      const sqliteDb = new sqlite.DatabaseSync(file);
      try {
        expect(sqliteDb.prepare('select count(*) as count from customers').get().count).toBe(restored.customers.length);
        expect(sqliteDb.prepare('select count(*) as count from crm_members').get().count).toBe(restored.crmMembers.length);
        expect(sqliteDb.prepare('select count(*) as count from pos_orders').get().count).toBe(restored.posOrders.length);
        expect(sqliteDb.prepare('select count(*) as count from coupons').get().count).toBe(restored.coupons.length);
        expect(sqliteDb.prepare('select count(*) as count from point_records').get().count).toBe(restored.pointRecords.length);
        expect(sqliteDb.prepare('select count(*) as count from stored_value_records').get().count).toBe(restored.storedValueRecords.length);
        expect(sqliteDb.prepare('select count(*) as count from script_templates').get().count).toBe(restored.scriptTemplates.length);
        expect(sqliteDb.prepare('select count(*) as count from knowledge_items').get().count).toBe(restored.knowledgeItems.length);
        expect(sqliteDb.prepare('select count(*) as count from wecom_contacts').get().count).toBe(restored.wecomContacts.length);
        expect(sqliteDb.prepare('select count(*) as count from follow_tasks').get().count).toBe(restored.followTasks.length);
        expect(sqliteDb.prepare('select count(*) as count from wecom_messages').get().count).toBe(restored.wecomMessages.length);
        expect(sqliteDb.prepare('select count(*) as count from ticnote_records').get().count).toBe(restored.ticNoteRecords.length);
        expect(sqliteDb.prepare('select count(*) as count from customer_transfers').get().count).toBe(restored.customerTransfers.length);
        expect(sqliteDb.prepare('select count(*) as count from sms_templates').get().count).toBe(restored.smsTemplates.length);
        expect(sqliteDb.prepare('select count(*) as count from sms_consents').get().count).toBe(restored.smsConsents.length);
        expect(sqliteDb.prepare('select count(*) as count from customer_tags').get().count).toBe(restored.customerTags.length);
        expect(sqliteDb.prepare('select count(*) as count from training_scenarios').get().count).toBe(restored.trainingScenarios.length);
        expect(sqliteDb.prepare('select count(*) as count from sales_capability_profiles').get().count).toBe(restored.salesCapabilityProfiles.length);
        expect(sqliteDb.prepare('select count(*) as count from sales_action_reviews').get().count).toBe(restored.salesActionReviews.length);
        expect(sqliteDb.prepare('select count(*) as count from sync_configs').get().count).toBe(restored.syncConfigs.length);
        expect(sqliteDb.prepare('select count(*) as count from sync_logs').get().count).toBe(restored.syncLogs.length);
        expect(sqliteDb.prepare('select count(*) as count from provider_request_logs').get().count).toBe(restored.providerRequestLogs.length);
        expect(sqliteDb.prepare('select count(*) as count from provider_callback_events').get().count).toBe(restored.providerCallbackEvents.length);
        expect(sqliteDb.prepare('select count(*) as count from data_mapping_versions').get().count).toBe(restored.dataMappingVersions.length);
        expect(sqliteDb.prepare('select count(*) as count from task_generation_runs').get().count).toBe(restored.taskGenerationRuns.length);
        expect(sqliteDb.prepare('select count(*) as count from scheduler_locks').get().count).toBe(restored.schedulerLocks.length);
        expect(sqliteDb.prepare('select count(*) as count from task_generation_retry_jobs').get().count).toBe(restored.taskGenerationRetryJobs.length);
        expect(sqliteDb.prepare('select count(*) as count from field_permissions').get().count).toBe(restored.fieldPermissions.length);
        expect(sqliteDb.prepare('select count(*) as count from permission_policies').get().count).toBe(restored.permissionPolicies.length);
        expect(sqliteDb.prepare('select count(*) as count from system_settings').get().count).toBe(1);
        expect(sqliteDb.prepare('select count(*) as count from app_snapshots').get().count).toBe(1);

        const snapshot = sqliteDb.prepare('select data_json from app_snapshots where id = ?').get('current');
        const payload = JSON.parse(snapshot.data_json || '{}');
        payload.data.systemSettings.dataRetentionDays = 1;
        payload.data.systemSettings.auditRetentionDays = 1;
        payload.data.fieldPermissions.find((item: { role: string }) => item.role === 'sales').note = '过期快照字段权限';
        payload.data.fieldPermissions.find((item: { role: string }) => item.role === 'sales').customerPhone = '完整';
        payload.data.permissionPolicies.find((item: { role: string }) => item.role === 'sales').routes = ['/expired-snapshot'];
        payload.data.permissionPolicies.find((item: { role: string }) => item.role === 'sales').permissions = ['view_all'];
        payload.data.customers[0].name = '过期快照客户';
        payload.data.crmMembers[0].historyRemark = '过期快照CRM会员备注';
        payload.data.posOrders[0].cashier = '过期快照收银员';
        payload.data.coupons[0].status = '已过期';
        payload.data.pointRecords[0].reason = '过期快照积分流水';
        payload.data.storedValueRecords[0].type = '消费';
        payload.data.scriptTemplates[0].name = '过期快照话术模板';
        payload.data.knowledgeItems[0].usageCount = 1;
        payload.data.wecomContacts[0].status = '待绑定';
        payload.data.wecomMessages[0].status = '失败';
        payload.data.ticNoteRecords[0].summary = '过期快照TicNote摘要';
        payload.data.customerTransfers[0].reason = '过期快照转交原因';
        payload.data.trainingScenarios[0].target = '过期快照训练目标';
        payload.data.salesCapabilityProfiles[0].weaknesses = ['过期快照能力短板'];
        payload.data.smsConfig.provider = '过期快照短信服务商';
        payload.data.smsTemplates[0].templateName = '过期快照短信模板';
        payload.data.customerTags[0].value = '过期快照客户标签';
        payload.data.salesActionReviews[0].score = 1;
        payload.data.syncConfigs[0].endpoint = 'https://expired-snapshot.example/api';
        payload.data.providerRequestLogs[0].responseSummary = '过期快照接口请求日志';
        payload.data.providerCallbackEvents[0].rawPayloadMasked = '{"expired":"callback"}';
        payload.data.dataMappingVersions[0].changeSummary = '过期快照字段映射';
        payload.data.taskGenerationRuns[0].generatedCount = 1;
        payload.data.schedulerLocks[0].lastError = '过期快照调度锁';
        payload.data.taskGenerationRetryJobs[0].lastError = '过期快照重试任务';
        sqliteDb.prepare('update app_snapshots set data_json = ? where id = ?').run(JSON.stringify(payload), 'current');
      } finally {
        sqliteDb.close();
      }

      const restoredFromBusinessTables = createRepository();
      expect(restoredFromBusinessTables.systemSettings.dataRetentionDays).toBe(1460);
      expect(restoredFromBusinessTables.systemSettings.auditRetentionDays).toBe(2190);
      expect(restoredFromBusinessTables.fieldPermissions.find((item) => item.role === 'sales')?.note).toBe('SQLite字段权限验证');
      expect(restoredFromBusinessTables.fieldPermissions.find((item) => item.role === 'sales')?.customerPhone).toBe('脱敏');
      expect(restoredFromBusinessTables.permissionPolicies.find((item) => item.role === 'sales')?.routes).toEqual(['/workbench', '/tasks', '/sqlite-permission']);
      expect(restoredFromBusinessTables.permissionPolicies.find((item) => item.role === 'sales')?.permissions).toEqual(['view_own', 'write_follow']);
      expect(restoredFromBusinessTables.customers[0].name).toBe('SQLite业务表客户');
      expect(restoredFromBusinessTables.crmMembers.find((item) => item.id === crmMemberId)?.historyRemark).toBe('SQLite CRM会员备注');
      expect(restoredFromBusinessTables.posOrders.find((item) => item.id === posOrderId)?.cashier).toBe('SQLite收银员');
      expect(restoredFromBusinessTables.coupons.find((item) => item.id === couponId)?.status).toBe('已使用');
      expect(restoredFromBusinessTables.pointRecords.find((item) => item.id === pointRecordId)?.reason).toBe('SQLite积分流水');
      expect(restoredFromBusinessTables.storedValueRecords.find((item) => item.id === storedRecordId)?.type).toBe('退款');
      expect(restoredFromBusinessTables.scriptTemplates.find((item) => item.id === scriptTemplateId)?.name).toBe('SQLite话术模板');
      expect(restoredFromBusinessTables.knowledgeItems.find((item) => item.id === knowledgeItemId)?.usageCount).toBe(99);
      expect(restoredFromBusinessTables.wecomContacts.find((item) => item.id === wecomContactId)?.status).toBe('已流失');
      expect(restoredFromBusinessTables.wecomMessages.find((item) => item.id === wecomMessageId)?.status).toBe('已读');
      expect(restoredFromBusinessTables.ticNoteRecords.find((item) => item.id === ticNoteId)?.summary).toBe('SQLite TicNote摘要');
      expect(restoredFromBusinessTables.customerTransfers.find((item) => item.id === transferId)?.reason).toBe('SQLite销售转交原因');
      expect(restoredFromBusinessTables.trainingScenarios.find((item) => item.id === trainingScenarioId)?.target).toBe('SQLite训练目标');
      expect(restoredFromBusinessTables.salesCapabilityProfiles.find((item) => item.salesId === salesProfileId)?.weaknesses).toEqual(['SQLite能力短板']);
      expect(restoredFromBusinessTables.smsConfig.provider).toBe('SQLite短信服务商');
      expect(restoredFromBusinessTables.smsTemplates.find((item) => item.id === smsTemplateId)?.templateName).toBe('SQLite短信模板');
      expect(restoredFromBusinessTables.customerTags.find((item) => item.id === customerTagId)?.value).toBe('SQLite客户标签');
      expect(restoredFromBusinessTables.salesActionReviews.find((item) => item.id === reviewId)?.score).toBe(88);
      expect(restoredFromBusinessTables.syncConfigs.find((item) => item.id === syncConfigId)?.endpoint).toBe('https://sqlite-sync.example/api');
      expect(restoredFromBusinessTables.providerRequestLogs.find((item) => item.id === providerRequestLogId)?.responseSummary).toBe('SQLite接口请求日志验证');
      expect(restoredFromBusinessTables.providerCallbackEvents.find((item) => item.id === providerCallbackEventId)?.rawPayloadMasked).toBe('{"sqlite":"callback"}');
      expect(restoredFromBusinessTables.dataMappingVersions.find((item) => item.id === dataMappingVersionId)?.changeSummary).toBe('SQLite字段映射版本验证');
      expect(restoredFromBusinessTables.taskGenerationRuns.find((item) => item.id === taskGenerationRunId)?.generatedCount).toBe(5);
      expect(restoredFromBusinessTables.schedulerLocks.find((item) => item.key === schedulerLockKey)?.lastError).toBe('SQLite调度锁验证');
      expect(restoredFromBusinessTables.taskGenerationRetryJobs.find((item) => item.id === taskGenerationRetryJobId)?.lastError).toBe('SQLite任务生成重试验证');
    } finally {
      if (previousSqlite === undefined) delete process.env.SERVER_SQLITE_FILE;
      else process.env.SERVER_SQLITE_FILE = previousSqlite;
      if (previousJson === undefined) delete process.env.SERVER_DATA_FILE;
      else process.env.SERVER_DATA_FILE = previousJson;
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });

  it('sales can only see scoped customers and tasks', async () => {
    const token = await login('sales', 'u-sales-1');
    const customers = await api('/api/customers', { headers: { authorization: `Bearer ${token}` } });
    expect(customers.status).toBe(200);
    expect(customers.body.data.length).toBeGreaterThan(0);
    expect(customers.body.data.every((customer: { salesId?: string }) => customer.salesId === 'u-sales-1')).toBe(true);

    const tasks = await api('/api/follow-tasks', { headers: { authorization: `Bearer ${token}` } });
    expect(tasks.status).toBe(200);
    expect(tasks.body.data.every((task: { assignedSalesId: string }) => task.assignedSalesId === 'u-sales-1')).toBe(true);

    const context = await api('/api/follow-task-context', { headers: { authorization: `Bearer ${token}` } });
    expect(context.status).toBe(200);
    expect(context.body.data.nodes.length).toBeGreaterThan(0);
    expect(context.body.data.users.every((user: { id: string }) => user.id === 'u-sales-1' || tasks.body.data.some((task: { assignedSalesId: string }) => task.assignedSalesId === user.id))).toBe(true);

    const workbenchContext = await api('/api/workbench/context', { headers: { authorization: `Bearer ${token}` } });
    expect(workbenchContext.status).toBe(200);
    expect(Array.isArray(workbenchContext.body.data.orders)).toBe(true);
    expect(workbenchContext.body.data.users.every((user: { id: string }) => user.id === 'u-sales-1' || Boolean(user.storeId))).toBe(true);

    const communicationContext = await api('/api/communications/context', { headers: { authorization: `Bearer ${token}` } });
    expect(communicationContext.status).toBe(200);
    expect(Array.isArray(communicationContext.body.data.wecomMessages)).toBe(true);
    expect(Array.isArray(communicationContext.body.data.ticNoteRecords)).toBe(true);
    expect(communicationContext.body.data.customers.every((customer: { salesId?: string }) => customer.salesId === 'u-sales-1')).toBe(true);
  });

  it('core list endpoints support compatible PageResult pagination', async () => {
    const bossToken = await login('boss', 'u-boss');
    const financeToken = await login('finance');

    const defaultCustomers = await api('/api/customers', { headers: { authorization: `Bearer ${bossToken}` } });
    expect(defaultCustomers.status).toBe(200);
    expect(Array.isArray(defaultCustomers.body.data)).toBe(true);

    const customers = await api('/api/customers?page=2&pageSize=5', { headers: { authorization: `Bearer ${bossToken}` } });
    expect(customers.status).toBe(200);
    expect(customers.body.data.page).toBe(2);
    expect(customers.body.data.pageSize).toBe(5);
    expect(customers.body.data.total).toBeGreaterThan(5);
    expect(customers.body.data.list.length).toBeLessThanOrEqual(5);

    const tasks = await api('/api/follow-tasks?page=1&pageSize=3', { headers: { authorization: `Bearer ${bossToken}` } });
    expect(tasks.status).toBe(200);
    expect(tasks.body.data.page).toBe(1);
    expect(tasks.body.data.list.length).toBeLessThanOrEqual(3);

    const payments = await api('/api/payments?page=1&pageSize=4', { headers: { authorization: `Bearer ${financeToken}` } });
    expect(payments.status).toBe(200);
    expect(payments.body.data.pageSize).toBe(4);
    expect(payments.body.data.list.every((order: { paymentUrl?: string }) => order.paymentUrl === undefined)).toBe(true);

    const audits = await api('/api/audits?page=1&pageSize=5', { headers: { authorization: `Bearer ${bossToken}` } });
    expect(audits.status).toBe(200);
    expect(audits.body.data.total).toBeGreaterThan(0);
    expect(audits.body.data.list.length).toBeLessThanOrEqual(5);
  });

  it('governed VIP export returns watermarked CSV and writes blocked audit', async () => {
    const bossToken = await login('boss', 'u-boss');
    const salesToken = await login('sales', 'u-sales-1');

    const approved = await api('/api/exports/vip-customers', {
      method: 'POST',
      headers: { authorization: `Bearer ${bossToken}` },
      body: JSON.stringify({ vipLevel: 'VIP-2W' })
    });
    expect(approved.status).toBe(200);
    expect(approved.body.data.status).toBe('approved');
    expect(approved.body.data.watermark).toContain('老板');
    expect(approved.body.data.content).toContain('# 老友批萨VIP系统 / VIP客户导出');
    expect(approved.body.data.content).toContain('"客户","手机号","VIP等级"');
    expect(approved.body.data.rowCount).toBeGreaterThan(0);

    const denied = await api('/api/exports/vip-customers', {
      method: 'POST',
      headers: { authorization: `Bearer ${salesToken}` },
      body: JSON.stringify({})
    });
    expect(denied.status).toBe(403);
    expect(denied.body.data.status).toBe('rejected');
    expect(denied.body.data.content).toBeUndefined();

    const audits = await api('/api/audits?module=客户主档案&targetId=vip_customers', {
      headers: { authorization: `Bearer ${bossToken}` }
    });
    expect(audits.status).toBe(200);
    expect(audits.body.data.some((audit: { action: string; result: string }) => audit.action === '导出敏感数据' && audit.result === '成功')).toBe(true);
    expect(audits.body.data.some((audit: { action: string; result: string }) => audit.action === '导出敏感数据拦截' && audit.result === '拦截')).toBe(true);
  });

  it('governed payment link copy enforces field permission and audits attempts', async () => {
    const salesToken = await login('sales', 'u-sales-1');
    const managerToken = await login('store_manager', 'u-manager-1');
    const bossToken = await login('boss', 'u-boss');
    const customers = await api('/api/customers', { headers: { authorization: `Bearer ${salesToken}` } });
    const customer = customers.body.data[0];
    const membershipResponse = await api(`/api/memberships?customerId=${customer.id}`, { headers: { authorization: `Bearer ${salesToken}` } });
    const membership = membershipResponse.body.data[0];

    const order = await api('/api/payments', {
      method: 'POST',
      headers: { authorization: `Bearer ${salesToken}` },
      body: JSON.stringify({
        customerId: customer.id,
        membershipId: membership?.id,
        productName: '治理复制测试权益包',
        amount: 699,
        paymentChannel: 'wecom_payment_link'
      })
    });
    expect(order.status).toBe(200);

    const copied = await api(`/api/payments/${order.body.data.id}/copy-link`, {
      method: 'POST',
      headers: { authorization: `Bearer ${salesToken}` }
    });
    expect(copied.status).toBe(200);
    expect(copied.body.data.status).toBe('approved');
    expect(copied.body.data.value).toContain(`/pay/renewal/${order.body.data.id}`);
    expect(copied.body.data.watermark).toContain('复制支付链接');

    const managerBlocked = await api(`/api/payments/${order.body.data.id}/copy-link`, {
      method: 'POST',
      headers: { authorization: `Bearer ${managerToken}` }
    });
    expect(managerBlocked.status).toBe(403);
    expect(managerBlocked.body.data.status).toBe('rejected');
    expect(managerBlocked.body.data.value).toBeUndefined();

    const patched = await api('/api/system/field-permissions/sales', {
      method: 'PATCH',
      headers: { authorization: `Bearer ${bossToken}` },
      body: JSON.stringify({ paymentLink: '不可查看' })
    });
    expect(patched.status).toBe(200);

    const salesBlocked = await api(`/api/payments/${order.body.data.id}/copy-link`, {
      method: 'POST',
      headers: { authorization: `Bearer ${salesToken}` }
    });
    expect(salesBlocked.status).toBe(403);
    expect(salesBlocked.body.data.reason).toContain('无权查看或复制支付链接');

    const audits = await api(`/api/audits?module=支付&targetId=${order.body.data.id}`, {
      headers: { authorization: `Bearer ${bossToken}` }
    });
    expect(audits.body.data.some((audit: { action: string; result: string }) => audit.action === '复制敏感字段' && audit.result === '成功')).toBe(true);
    expect(audits.body.data.filter((audit: { action: string }) => audit.action === '复制敏感字段拦截').length).toBeGreaterThanOrEqual(2);
  });

  it('governed audit, integration log and report exports use backend policy and watermarks', async () => {
    const bossToken = await login('boss', 'u-boss');
    const financeToken = await login('finance');
    const salesToken = await login('sales', 'u-sales-1');
    const managerToken = await login('store_manager', 'u-manager-1');
    const frontdeskToken = await login('frontdesk');

    const auditExport = await api('/api/exports/audits', {
      method: 'POST',
      headers: { authorization: `Bearer ${bossToken}` },
      body: JSON.stringify({ module: '系统配置' })
    });
    expect(auditExport.status).toBe(200);
    expect(auditExport.body.data.status).toBe('approved');
    expect(auditExport.body.data.content).toContain('# 老友批萨VIP系统 / 审计记录导出');
    expect(auditExport.body.data.content).toContain('"时间","模块","动作"');

    const salesAuditExport = await api('/api/exports/audits', {
      method: 'POST',
      headers: { authorization: `Bearer ${salesToken}` },
      body: JSON.stringify({})
    });
    expect(salesAuditExport.status).toBe(403);
    expect(salesAuditExport.body.data.status).toBe('rejected');

    const integrationExport = await api('/api/exports/integration-logs', {
      method: 'POST',
      headers: { authorization: `Bearer ${financeToken}` },
      body: JSON.stringify({ provider: 'POS' })
    });
    expect(integrationExport.status).toBe(200);
    expect(integrationExport.body.data.content).toContain('# 老友批萨VIP系统 / 接口同步日志导出');
    expect(integrationExport.body.data.content).toContain('"接口","开始时间","结束时间"');

    const managerIntegrationExport = await api('/api/exports/integration-logs', {
      method: 'POST',
      headers: { authorization: `Bearer ${managerToken}` },
      body: JSON.stringify({})
    });
    expect(managerIntegrationExport.status).toBe(403);
    expect(managerIntegrationExport.body.data.status).toBe('rejected');

    const reportExport = await api('/api/exports/report-drilldown', {
      method: 'POST',
      headers: { authorization: `Bearer ${bossToken}` },
      body: JSON.stringify({ metricKey: 'overdue', scope: 'task' })
    });
    expect(reportExport.status).toBe(200);
    expect(reportExport.body.data.status).toBe('approved');
    expect(reportExport.body.data.content).toContain('# 老友批萨VIP系统 / 报表责任链导出');
    expect(reportExport.body.data.content).toContain('"指标","范围","门店"');

    const frontdeskReportExport = await api('/api/exports/report-drilldown', {
      method: 'POST',
      headers: { authorization: `Bearer ${frontdeskToken}` },
      body: JSON.stringify({ metricKey: 'overdue', scope: 'task' })
    });
    expect(frontdeskReportExport.status).toBe(403);
    expect(frontdeskReportExport.body.data.status).toBe('rejected');

    const exportAudits = await api('/api/audits?targetId=report_drilldown', {
      headers: { authorization: `Bearer ${bossToken}` }
    });
    expect(exportAudits.body.data.some((audit: { action: string; result: string }) => audit.action === '导出敏感数据' && audit.result === '成功')).toBe(true);
    expect(exportAudits.body.data.some((audit: { action: string; result: string }) => audit.action === '导出敏感数据拦截' && audit.result === '拦截')).toBe(true);
  });

  it('customer domain creates, updates and merges master records with audit and protected fields', async () => {
    const db = createRepository();
    const boss = db.users.find((user) => user.id === 'u-boss');
    const sales = db.users.find((user) => user.role === 'sales');
    if (!boss || !sales?.storeId) throw new Error('缺少老板或销售测试用户');

    const created = createCustomerWorkflow(db, boss, {
      name: '接口新客户',
	      phone: '139-0000-1111',
      storeId: sales.storeId,
      salesId: sales.id,
      vipLevel: 'VIP-2W',
      source: '手动录入',
      totalSpend: 22000,
      consumeCount: 8,
      tags: ['测试客户'],
      isEnterprise: false
	    });
	    expect(created.ok).toBe(true);
	    if (!created.ok) throw new Error(created.message);
	    expect(created.data.phone).toBe('13900001111');
	    expect(created.data.riskLevel).toBeTruthy();

    const salesUpdate = updateCustomerWorkflow(db, sales, created.data.id, {
      totalSpend: 999999,
      preference: { ...created.data.preference, seatPreference: '靠窗' }
    });
    expect(salesUpdate.ok).toBe(true);
    if (!salesUpdate.ok) throw new Error(salesUpdate.message);
    expect(salesUpdate.data.totalSpend).toBe(22000);
    expect(salesUpdate.data.preference.seatPreference).toBe('靠窗');

    const source = createCustomerWorkflow(db, boss, {
      name: '接口重复客户',
      phone: '13900002222',
      storeId: sales.storeId,
      salesId: sales.id,
      vipLevel: 'VIP-3W',
      source: 'CRM同步',
      totalSpend: 33000,
      consumeCount: 11,
      tags: ['重复主档'],
      isEnterprise: false
    });
	    expect(source.ok).toBe(true);
	    if (!source.ok) throw new Error(source.message);
	    const duplicatePhoneUpdate = updateCustomerWorkflow(db, boss, source.data.id, {
	      phone: '139-0000-1111'
	    });
	    expect(duplicatePhoneUpdate.ok).toBe(false);
	    if (!duplicatePhoneUpdate.ok) expect(duplicatePhoneUpdate.errorCode).toBe('CONFLICT');
	    db.interactions.unshift({
      id: 'interaction-merge-source-test',
      customerId: source.data.id,
      salesId: sales.id,
      channel: '手动记录',
      type: '系统事件',
      summary: '合并前源客户记录',
      content: '合并测试',
      createdAt: '2026-05-30 12:00:00'
    });

    const merged = mergeCustomerWorkflow(db, boss, {
      sourceCustomerId: source.data.id,
      targetCustomerId: created.data.id,
      reason: '手机号和CRM会员编号确认属于同一客户'
    });
    expect(merged.ok).toBe(true);
    if (!merged.ok) throw new Error(merged.message);
    expect(db.customers.some((customer) => customer.id === source.data.id)).toBe(false);
    expect(merged.data.totalSpend).toBe(55000);
    expect(db.interactions.some((interaction) => interaction.id === 'interaction-merge-source-test' && interaction.customerId === created.data.id)).toBe(true);
    expect(db.operationAudits.some((audit) => audit.module === '客户主档案' && audit.action === '合并客户主档案')).toBe(true);
  });

  it('customer api persists create update merge and keeps role redaction', async () => {
    const bossToken = await login('boss', 'u-boss');
    const financeToken = await login('finance');

    const created = await api('/api/customers', {
      method: 'POST',
      headers: { authorization: `Bearer ${bossToken}` },
      body: JSON.stringify({
        name: 'API客户主档',
        phone: '13910001111',
        storeId: 'store-001',
        salesId: 'u-sales-1',
        vipLevel: 'VIP-2W',
        source: '手动录入',
        totalSpend: 26000,
        consumeCount: 10,
        isEnterprise: false
      })
    });
    expect(created.status).toBe(200);
    expect(created.body.data.name).toBe('API客户主档');

    const updated = await api(`/api/customers/${created.body.data.id}`, {
      method: 'PATCH',
      headers: { authorization: `Bearer ${bossToken}` },
      body: JSON.stringify({ tags: ['API更新'], profile: { ...created.body.data.profile, vehiclePlate: '鲁A12345' } })
    });
    expect(updated.status).toBe(200);
    expect(updated.body.data.tags).toContain('API更新');

    const source = await api('/api/customers', {
      method: 'POST',
      headers: { authorization: `Bearer ${bossToken}` },
      body: JSON.stringify({
        name: 'API重复主档',
        phone: '13910002222',
        storeId: 'store-001',
        salesId: 'u-sales-1',
        vipLevel: 'VIP-2W',
        source: 'CRM同步',
        totalSpend: 12000,
        consumeCount: 3,
        isEnterprise: false
      })
    });
    expect(source.status).toBe(200);

    const merged = await api('/api/customers/merge', {
      method: 'POST',
      headers: { authorization: `Bearer ${bossToken}` },
      body: JSON.stringify({ sourceCustomerId: source.body.data.id, targetCustomerId: created.body.data.id, reason: 'API测试确认重复客户' })
    });
    expect(merged.status).toBe(200);
    expect(merged.body.data.totalSpend).toBe(38000);

    const bossCustomersAfterMerge = await api('/api/customers?keyword=API重复主档', { headers: { authorization: `Bearer ${bossToken}` } });
    expect(bossCustomersAfterMerge.status).toBe(200);
    expect(bossCustomersAfterMerge.body.data.some((item: { id: string }) => item.id === source.body.data.id)).toBe(false);

    const financeCustomers = await api('/api/customers?keyword=API客户主档', { headers: { authorization: `Bearer ${financeToken}` } });
    expect(financeCustomers.status).toBe(200);
    expect(financeCustomers.body.data[0].phone).toContain('****');
  });

  it('manager can assign vip customer to store sales with audit', async () => {
    const token = await login('store_manager', 'u-manager-1');
    const membershipsBefore = await api('/api/memberships', { headers: { authorization: `Bearer ${token}` } });
    const membershipCustomerIds = new Set(membershipsBefore.body.data.map((item: { customerId: string }) => item.customerId));
    const customers = await api('/api/customers', { headers: { authorization: `Bearer ${token}` } });
    const customer = customers.body.data.find(
      (item: { id: string; storeId: string; vipLevel: string; salesId?: string }) =>
        item.storeId === 'store-001' && item.vipLevel !== '非VIP' && item.salesId !== 'u-sales-2' && membershipCustomerIds.has(item.id)
    );
    expect(customer).toBeTruthy();

    const assigned = await api(`/api/customers/${customer.id}/assign`, {
      method: 'POST',
      headers: { authorization: `Bearer ${token}` },
      body: JSON.stringify({ salesId: 'u-sales-2', reason: '店长根据客户价值重新分配专属销售' })
    });
    expect(assigned.status).toBe(200);
    expect(assigned.body.data.customer.salesId).toBe('u-sales-2');
    expect(assigned.body.data.task.assignedSalesId).toBe('u-sales-2');
    expect(assigned.body.data.task.source).toBe('老板或店长指派');

    const membershipsAfter = await api(`/api/memberships?customerId=${customer.id}`, { headers: { authorization: `Bearer ${token}` } });
    expect(membershipsAfter.body.data.length).toBeGreaterThan(0);
    expect(membershipsAfter.body.data.every((membership: { assignedSalesId?: string }) => membership.assignedSalesId === 'u-sales-2')).toBe(true);

    const tasksAfter = await api('/api/follow-tasks?salesId=u-sales-2', { headers: { authorization: `Bearer ${token}` } });
    expect(tasksAfter.body.data.some((task: { customerId: string; source: string; assignedSalesId: string }) => task.customerId === customer.id && task.source === '老板或店长指派' && task.assignedSalesId === 'u-sales-2')).toBe(true);

    const detail = await api(`/api/customers/${customer.id}`, { headers: { authorization: `Bearer ${token}` } });
    expect(detail.body.data.transfers.some((transfer: { toSalesId: string }) => transfer.toSalesId === 'u-sales-2')).toBe(true);
    expect(detail.body.data.interactions.some((interaction: { type: string; summary: string }) => interaction.type === '系统事件' && interaction.summary.includes('已分配给'))).toBe(true);

    const audits = await api('/api/audits?module=客户分配', { headers: { authorization: `Bearer ${token}` } });
    expect(audits.body.data.some((audit: { targetId: string }) => audit.targetId === customer.id)).toBe(true);
  });

  it('assignment queue hands off to sales acceptance task and does not repeat after acceptance', async () => {
    const managerToken = await login('store_manager', 'u-manager-1');
    const salesToken = await login('sales', 'u-sales-2');
    const uniquePhone = `13988${String(Date.now()).slice(-6)}`;
    const created = await api('/api/customers', {
      method: 'POST',
      headers: { authorization: `Bearer ${managerToken}` },
      body: JSON.stringify({
        name: '承接闭环客户',
        phone: uniquePhone,
        storeId: 'store-001',
        source: 'API测试',
        vipLevel: 'VIP-2W',
        totalSpend: 26800,
        consumeCount: 12
      })
    });
    expect(created.status).toBe(200);
    const customer = created.body.data as { id: string };

    const beforeCandidates = await api('/api/assignments/candidates', { headers: { authorization: `Bearer ${managerToken}` } });
    expect(beforeCandidates.status).toBe(200);
    expect(beforeCandidates.body.data.some((item: { customerId: string; queueType: string }) => item.customerId === customer.id && item.queueType === '待分配VIP')).toBe(true);

    const assigned = await api('/api/assignments/confirm', {
      method: 'POST',
      headers: { authorization: `Bearer ${managerToken}` },
      body: JSON.stringify({
        customerId: customer.id,
        salesId: 'u-sales-2',
        source: '店长手动',
        reason: '新VIP客户进入专属服务池，需要分配销售完成首触达承接'
      })
    });
    expect(assigned.status).toBe(200);
    const acceptanceTask = assigned.body.data.task as { id: string; source: string; assignedSalesId: string };
    expect(acceptanceTask.source).toBe('老板或店长指派');
    expect(acceptanceTask.assignedSalesId).toBe('u-sales-2');

    const pendingCandidates = await api('/api/assignments/candidates', { headers: { authorization: `Bearer ${managerToken}` } });
    expect(pendingCandidates.body.data.some((item: { customerId: string }) => item.customerId === customer.id)).toBe(false);

    const accepted = await api(`/api/follow-tasks/${acceptanceTask.id}/complete`, {
      method: 'POST',
      headers: { authorization: `Bearer ${salesToken}` },
      body: JSON.stringify({
        result: '成功跟进',
        channel: '电话',
        content: '已查看客户画像、历史消费和会员权益，完成首次电话承接并约定下次到店前提醒。'
      })
    });
    expect(accepted.status).toBe(200);
    expect(accepted.body.data.task.status).toBe('已完成');

    const finishedCandidates = await api('/api/assignments/candidates', { headers: { authorization: `Bearer ${managerToken}` } });
    expect(finishedCandidates.body.data.some((item: { customerId: string }) => item.customerId === customer.id)).toBe(false);
  });

  it('vip customer pool marks valid VIPs and batch assignment follows assignment workflow', async () => {
    const bossToken = await login('boss', 'u-boss');
    const managerToken = await login('store_manager', 'u-manager-1');
    const salesToken = await login('sales', 'u-sales-1');

    const customers = await api('/api/customers', { headers: { authorization: `Bearer ${bossToken}` } });
    const nonVip = customers.body.data.find((item: { storeId: string; vipLevel: string }) => item.storeId === 'store-001' && item.vipLevel === '非VIP');
    const storeTwoCustomer = customers.body.data.find((item: { storeId: string }) => item.storeId === 'store-002');
    expect(nonVip).toBeTruthy();
    expect(storeTwoCustomer).toBeTruthy();

    const salesMark = await api(`/api/vip/customers/${nonVip.id}/mark`, {
      method: 'POST',
      headers: { authorization: `Bearer ${salesToken}` },
      body: JSON.stringify({ vipLevel: 'VIP-2W' })
    });
    expect(salesMark.status).toBe(403);

    const crossStoreMark = await api(`/api/vip/customers/${storeTwoCustomer.id}/mark`, {
      method: 'POST',
      headers: { authorization: `Bearer ${managerToken}` },
      body: JSON.stringify({ vipLevel: 'VIP-2W' })
    });
    expect(crossStoreMark.status).toBe(403);

    const invalidMark = await api(`/api/vip/customers/${nonVip.id}/mark`, {
      method: 'POST',
      headers: { authorization: `Bearer ${managerToken}` },
      body: JSON.stringify({ vipLevel: '非VIP' })
    });
    expect(invalidMark.status).toBe(422);

    const marked = await api(`/api/vip/customers/${nonVip.id}/mark`, {
      method: 'POST',
      headers: { authorization: `Bearer ${managerToken}` },
      body: JSON.stringify({ vipLevel: 'VIP-2W' })
    });
    expect(marked.status).toBe(200);
    expect(marked.body.data.vipLevel).toBe('VIP-2W');
    expect(marked.body.data.tags).toContain('手动指定VIP');

    const filteredVipPage = await api('/api/vip/customers?vipLevel=VIP-2W&page=1&pageSize=100', { headers: { authorization: `Bearer ${managerToken}` } });
    expect(filteredVipPage.status).toBe(200);
    const filteredVipRows = filteredVipPage.body.data.list as Array<{
      id: string;
      vipLevel: string;
      manualVipLevel?: string;
      totalSpend: number;
      storedValueBalance: number;
    }>;
    const spendingVip2w = (customer: { totalSpend: number; storedValueBalance: number }) => {
      const amount = Math.max(customer.totalSpend, customer.storedValueBalance);
      return amount >= 20000 && amount < 30000;
    };
    expect(filteredVipRows.some((item) => item.id === nonVip.id)).toBe(true);
    expect(filteredVipRows.every((item) => item.vipLevel === 'VIP-2W' || item.manualVipLevel === 'VIP-2W' || spendingVip2w(item))).toBe(true);
    expect(filteredVipPage.body.data.total).toBeGreaterThanOrEqual(filteredVipRows.length);

    const assigned = await api('/api/vip/customers/batch-assign', {
      method: 'POST',
      headers: { authorization: `Bearer ${managerToken}` },
      body: JSON.stringify({ customerIds: [nonVip.id, storeTwoCustomer.id], salesId: 'u-sales-2' })
    });
    expect(assigned.status).toBe(200);
    expect(assigned.body.data.success).toBe(true);
    expect(assigned.body.data.successCount).toBe(1);
    expect(assigned.body.data.failedCount).toBe(1);
    expect(assigned.body.data.skippedCustomerIds).toContain(storeTwoCustomer.id);

    const detail = await api(`/api/customers/${nonVip.id}`, { headers: { authorization: `Bearer ${managerToken}` } });
    expect(detail.body.data.customer.salesId).toBe('u-sales-2');
    expect(detail.body.data.tasks.some((task: { source: string; assignedSalesId: string }) => task.source === '老板或店长指派' && task.assignedSalesId === 'u-sales-2')).toBe(true);

    const audits = await api('/api/audits?module=客户分配', { headers: { authorization: `Bearer ${managerToken}` } });
    expect(audits.body.data.some((item: { action: string; targetName?: string }) => item.action === '批量分配VIP' && item.targetName === '小杨')).toBe(true);
  });

  it('task state machine blocks invalid retry and allows successful follow-up', async () => {
    const token = await login('sales', 'u-sales-1');
    const tasks = await api('/api/follow-tasks', { headers: { authorization: `Bearer ${token}` } });
    const task = tasks.body.data.find((item: { status: string }) => !['已完成', '已取消'].includes(item.status));
    expect(task).toBeTruthy();

    const blocked = await api(`/api/follow-tasks/${task.id}/complete`, {
      method: 'POST',
      headers: { authorization: `Bearer ${token}` },
      body: JSON.stringify({ result: '需再跟进', channel: '电话', content: '客户需要稍后联系' })
    });
    expect(blocked.status).toBe(409);
    expect(blocked.body.errorCode).toBe('STATE_TRANSITION_DENIED');

    const completed = await api(`/api/follow-tasks/${task.id}/complete`, {
      method: 'POST',
      headers: { authorization: `Bearer ${token}` },
      body: JSON.stringify({ result: '成功跟进', channel: '电话', content: '已完成体验回访，客户反馈满意' })
    });
    expect(completed.status).toBe(200);
    expect(completed.body.data.task.status).toBe('已完成');
    expect(completed.body.data.interaction.customerId).toBe(task.customerId);

    const noReplyTask = await api('/api/follow-tasks', {
      method: 'POST',
      headers: { authorization: `Bearer ${token}` },
      body: JSON.stringify({
        id: `task-test-no-reply-${Date.now()}`,
        customerId: task.customerId,
        nodeId: task.nodeId,
        source: '销售手动创建',
        status: '待跟进',
        dueAt: '2026-06-01 18:00:00',
        createdAt: '2026-05-30 12:00:00',
        assignedSalesId: 'u-sales-1',
        storeId: task.storeId,
        priority: '中'
      })
    });
    expect(noReplyTask.status).toBe(200);

    const noReply = await api(`/api/follow-tasks/${noReplyTask.body.data.id}/complete`, {
      method: 'POST',
      headers: { authorization: `Bearer ${token}` },
      body: JSON.stringify({
        result: '无回应',
        channel: '企业微信',
        content: '客户企微暂未回复，系统应自动生成后续提醒',
        nextFollowTime: dayjs().add(2, 'day').format('YYYY-MM-DD HH:mm:ss')
      })
    });
    expect(noReply.status).toBe(200);
    expect(noReply.body.data.task.status).toBe('无回应');
    expect(noReply.body.data.retryTask.status).toBe('待跟进');
    expect(noReply.body.data.retryTask.dueAt).toBeTruthy();
  });

  it('manager task actions supervise, return, complete and audit exceptional follow-up tasks', async () => {
    const managerToken = await login('store_manager', 'u-manager-1');
    const salesToken = await login('sales', 'u-sales-1');
    const created = await api('/api/customers', {
      method: 'POST',
      headers: { authorization: `Bearer ${managerToken}` },
      body: JSON.stringify({
        name: '店长督办客户',
        phone: `13977${String(Date.now()).slice(-6)}`,
        storeId: 'store-001',
        salesId: 'u-sales-1',
        source: 'API测试',
        vipLevel: 'VIP-2W',
        totalSpend: 26000,
        consumeCount: 10
      })
    });
    expect(created.status).toBe(200);
    const customer = created.body.data as { id: string };
    const context = await api('/api/follow-task-context', { headers: { authorization: `Bearer ${managerToken}` } });
    const nodeId = context.body.data.nodes[0].id;

    const waitingTask = await api('/api/follow-tasks', {
      method: 'POST',
      headers: { authorization: `Bearer ${managerToken}` },
      body: JSON.stringify({
        id: `task-manager-waiting-${Date.now()}`,
        customerId: customer.id,
        nodeId,
        source: '销售手动创建',
        status: '等待店长处理',
        dueAt: '2026-06-01 18:00:00',
        assignedSalesId: 'u-sales-1',
        priority: '中'
      })
    });
    expect(waitingTask.status).toBe(200);

    const salesBlocked = await api(`/api/follow-tasks/${waitingTask.body.data.id}/manager-action`, {
      method: 'POST',
      headers: { authorization: `Bearer ${salesToken}` },
      body: JSON.stringify({ action: '退回销售处理', reason: '销售尝试越权执行店长处理动作' })
    });
    expect(salesBlocked.status).toBe(403);

    const returned = await api(`/api/follow-tasks/${waitingTask.body.data.id}/manager-action`, {
      method: 'POST',
      headers: { authorization: `Bearer ${managerToken}` },
      body: JSON.stringify({ action: '退回销售处理', reason: '店长已判断需要销售重新电话联系并补充客户反馈', nextDueAt: dayjs().add(2, 'day').format('YYYY-MM-DD HH:mm:ss') })
    });
    expect(returned.status).toBe(200);
    expect(returned.body.data.task.status).toBe('需再跟进');
    expect(returned.body.data.interaction.summary).toBe('退回销售处理');

    const secondTask = await api('/api/follow-tasks', {
      method: 'POST',
      headers: { authorization: `Bearer ${managerToken}` },
      body: JSON.stringify({
        id: `task-manager-handle-${Date.now()}`,
        customerId: customer.id,
        nodeId,
        source: '老板或店长指派',
        status: '等待店长处理',
        dueAt: '2026-06-01 18:00:00',
        assignedSalesId: 'u-sales-1',
        priority: '高'
      })
    });
    expect(secondTask.status).toBe(200);

    const handled = await api(`/api/follow-tasks/${secondTask.body.data.id}/manager-action`, {
      method: 'POST',
      headers: { authorization: `Bearer ${managerToken}` },
      body: JSON.stringify({ action: '店长已处理', reason: '店长已联系客户完成投诉解释并确认下次到店服务安排' })
    });
    expect(handled.status).toBe(200);
    expect(handled.body.data.task.status).toBe('已完成');

    const audits = await api('/api/audits?module=跟进任务', { headers: { authorization: `Bearer ${managerToken}` } });
    expect(audits.body.data.some((item: { action: string; targetId?: string }) => item.action === '退回销售处理' && item.targetId === waitingTask.body.data.id)).toBe(true);
    expect(audits.body.data.some((item: { action: string; targetId?: string }) => item.action === '店长已处理' && item.targetId === secondTask.body.data.id)).toBe(true);
  });

  it('follow-up context exposes customer evidence and deposits communication material', async () => {
    const token = await login('sales', 'u-sales-1');
    const communicationContext = await api('/api/communications/context', { headers: { authorization: `Bearer ${token}` } });
    expect(communicationContext.status).toBe(200);
    const linkedTicNote = communicationContext.body.data.ticNoteRecords.find((item: { id: string; customerId?: string }) => Boolean(item.customerId));
    const wecomMessage = communicationContext.body.data.wecomMessages[0] as { id: string; customerId: string } | undefined;
    const smsRecord = communicationContext.body.data.smsSendRecords[0] as { id: string; customerId: string } | undefined;
    const evidence = linkedTicNote
      ? {
          source: 'TicNote',
          materialId: `comm-ticnote-${linkedTicNote.id}`,
          customerId: linkedTicNote.customerId
        }
      : wecomMessage
        ? {
            source: '企微',
            materialId: `comm-wecom-${wecomMessage.id}`,
            customerId: wecomMessage.customerId
          }
        : smsRecord
          ? {
              source: '短信',
              materialId: `comm-sms-${smsRecord.id}`,
              customerId: smsRecord.customerId
            }
          : null;
    expect(evidence).toBeTruthy();
    if (!evidence) throw new Error('缺少沟通证据测试数据');
    const customer = communicationContext.body.data.customers.find((item: { id: string }) => item.id === evidence.customerId);
    expect(customer).toBeTruthy();

    const context = await api(`/api/customers/${customer.id}/follow-up-context`, { headers: { authorization: `Bearer ${token}` } });
    expect(context.status).toBe(200);
    expect(context.body.data.customer.id).toBe(customer.id);
    expect(Array.isArray(context.body.data.orders)).toBe(true);
    expect(Array.isArray(context.body.data.ticNotes)).toBe(true);
    expect(context.body.data.templateContext.客户名).toBe(customer.name);
    expect(context.body.data.templateContext.会员权益名称).toBeTruthy();
    expect(context.body.data.templateContext.到期时间).toBeTruthy();
    expect(context.body.data.templateContext.支付链接).toBeTruthy();
    expect(context.body.data.templateContext.券包名称).toBeTruthy();

    const detailBeforeManual = await api(`/api/customers/${customer.id}`, { headers: { authorization: `Bearer ${token}` } });
    const taskSnapshot = detailBeforeManual.body.data.tasks.map((task: { id: string; status: string }) => `${task.id}:${task.status}`).join('|');
    const manualInteraction = await api(`/api/customers/${customer.id}/interactions`, {
      method: 'POST',
      headers: { authorization: `Bearer ${token}` },
      body: JSON.stringify({
        channel: '电话',
        summary: '补记客户电话沟通',
        content: '客户刚才电话说明本周会确认续费计划，本条只进入时间线。',
        result: '等待客户回复',
        occurredAt: dayjs().subtract(1, 'hour').format('YYYY-MM-DD HH:mm:ss')
      })
    });
    expect(manualInteraction.status).toBe(200);
    expect(manualInteraction.body.data.taskId).toBeUndefined();
    const detailAfterManual = await api(`/api/customers/${customer.id}`, { headers: { authorization: `Bearer ${token}` } });
    expect(detailAfterManual.body.data.interactions.some((interaction: { id: string }) => interaction.id === manualInteraction.body.data.id)).toBe(true);
    expect(detailAfterManual.body.data.tasks.map((task: { id: string; status: string }) => `${task.id}:${task.status}`).join('|')).toBe(taskSnapshot);

    const deposited = await api(`/api/customers/${customer.id}/follow-materials/deposit`, {
      method: 'POST',
      headers: { authorization: `Bearer ${token}` },
      body: JSON.stringify({
        materialId: evidence.materialId,
        source: evidence.source,
        communication: '客户认可菜品，偏好靠窗座位，希望下次到店前确认座位',
        preference: '靠窗座位',
        nextAction: '下次到店前确认座位和菜品偏好'
      })
    });
    expect(deposited.status).toBe(200);
    expect(deposited.body.data.tag.customerId).toBe(customer.id);
    expect(deposited.body.data.knowledge.status).toBe('待审核');
    expect(deposited.body.data.knowledge.meta.evidenceId).toBeTruthy();

    const otherCustomer = communicationContext.body.data.customers.find((item: { id: string }) => item.id !== customer.id);
    if (otherCustomer) {
      const mismatched = await api(`/api/customers/${otherCustomer.id}/follow-materials/deposit`, {
        method: 'POST',
        headers: { authorization: `Bearer ${token}` },
        body: JSON.stringify({
          materialId: evidence.materialId,
          source: evidence.source,
          communication: '尝试错挂沟通证据',
          preference: '错挂偏好',
          nextAction: '不应生成'
        })
      });
      expect(mismatched.status).toBe(409);
    }

    const fakeEvidence = await api(`/api/customers/${customer.id}/follow-materials/deposit`, {
      method: 'POST',
      headers: { authorization: `Bearer ${token}` },
      body: JSON.stringify({
        materialId: `comm-ticnote-not-exists-${Date.now()}`,
        source: 'TicNote',
        communication: '伪造听记证据',
        preference: '无',
        nextAction: '不应生成'
      })
    });
    expect(fakeEvidence.status).toBe(422);
  });

  it('task create update delay retry and generate endpoints enforce backend workflow', async () => {
    const salesToken = await login('sales', 'u-sales-1');
    const managerToken = await login('store_manager', 'u-manager-1');
    const customers = await api('/api/customers', { headers: { authorization: `Bearer ${salesToken}` } });
    const customer = customers.body.data[0];
    const existingTasks = await api('/api/follow-tasks', { headers: { authorization: `Bearer ${salesToken}` } });
    const nodeId = existingTasks.body.data[0].nodeId;

    const created = await api('/api/follow-tasks', {
      method: 'POST',
      headers: { authorization: `Bearer ${salesToken}` },
      body: JSON.stringify({
        id: `task-test-${Date.now()}`,
        customerId: customer.id,
        nodeId,
        source: '销售手动创建',
        status: '待跟进',
        dueAt: '2026-06-01 18:00:00',
        createdAt: '2026-05-30 12:00:00',
        assignedSalesId: 'u-sales-1',
        storeId: customer.storeId,
        priority: '中'
      })
    });
    expect(created.status).toBe(200);
    expect(created.body.data.customerId).toBe(customer.id);

    const delayed = await api(`/api/follow-tasks/${created.body.data.id}/delay`, {
      method: 'POST',
      headers: { authorization: `Bearer ${salesToken}` },
      body: JSON.stringify({ nextTime: dayjs().add(2, 'day').format('YYYY-MM-DD HH:mm:ss') })
    });
    expect(delayed.status).toBe(200);
    expect(delayed.body.data.status).toBe('需再跟进');

    const retry = await api('/api/follow-tasks/retry', {
      method: 'POST',
      headers: { authorization: `Bearer ${salesToken}` },
      body: JSON.stringify({ customerId: customer.id, dueAt: dayjs().add(3, 'day').format('YYYY-MM-DD HH:mm:ss') })
    });
    expect(retry.status).toBe(200);
    expect(retry.body.data.source).toBe('销售手动创建');

    const generated = await api('/api/follow-tasks/generate', {
      method: 'POST',
      headers: { authorization: `Bearer ${managerToken}` }
    });
    expect(generated.status).toBe(200);
    expect(Array.isArray(generated.body.data)).toBe(true);
  });

  it('membership, payment and ai suggestion endpoints support scoped sales workflow', async () => {
    const token = await login('sales', 'u-sales-1');
    const financeToken = await login('finance');
    const customers = await api('/api/customers', { headers: { authorization: `Bearer ${token}` } });
    const customer = customers.body.data[0];
    expect(customer).toBeTruthy();

    const memberships = await api(`/api/memberships?customerId=${customer.id}`, { headers: { authorization: `Bearer ${token}` } });
    expect(memberships.status).toBe(200);
    const membership = memberships.body.data[0];

    const order = await api('/api/payments', {
      method: 'POST',
      headers: { authorization: `Bearer ${token}` },
      body: JSON.stringify({
        customerId: customer.id,
        membershipId: membership?.id,
        productName: membership?.membershipName || 'VIP年度权益包',
        amount: 999,
        paymentChannel: 'wecom_payment_link'
      })
    });
    expect(order.status).toBe(200);
    expect(order.body.data.paymentStatus).toBe('pending');
    expect(order.body.data.paymentUrl).toContain(`/pay/renewal/${order.body.data.id}`);

    const sentPaymentLink = await api(`/api/payments/${order.body.data.id}/send-wecom`, {
      method: 'POST',
      headers: { authorization: `Bearer ${token}` }
    });
    expect(sentPaymentLink.status).toBe(200);

    const providerOrder = await api('/api/payments', {
      method: 'POST',
      headers: { authorization: `Bearer ${token}` },
      body: JSON.stringify({
        customerId: customer.id,
        membershipId: membership?.id,
        productName: `${membership?.membershipName || 'VIP年度权益包'}线上回调续费`,
        amount: 1000,
        paymentChannel: 'wecom_payment_link'
      })
    });
    expect(providerOrder.status).toBe(200);

    const providerCallback = await api('/api/payment-provider/callback', {
      method: 'POST',
      body: JSON.stringify({
        orderId: providerOrder.body.data.id,
        status: 'success',
        transactionNo: 'TX-ROUTE-001',
        remark: '支付服务商回调'
      })
    });
    expect(providerCallback.status).toBe(200);
    expect(providerCallback.body.data.paymentStatus).toBe('success');
    expect(providerCallback.body.data.transactionNo).toBe('TX-ROUTE-001');

    const offlineOrder = await api('/api/payments', {
      method: 'POST',
      headers: { authorization: `Bearer ${token}` },
      body: JSON.stringify({
        customerId: customer.id,
        membershipId: membership?.id,
        productName: `${membership?.membershipName || 'VIP年度权益包'}线下续费`,
        amount: 1200,
        paymentChannel: 'offline_transfer'
      })
    });
    expect(offlineOrder.status).toBe(200);
    expect(offlineOrder.body.data.paymentStatus).toBe('offline_pending_confirm');

    const confirmed = await api(`/api/payments/${offlineOrder.body.data.id}/confirm-offline`, {
      method: 'POST',
      headers: { authorization: `Bearer ${financeToken}` }
    });
    expect(confirmed.status).toBe(200);
    expect(confirmed.body.data.paymentStatus).toBe('success');
    expect(confirmed.body.data.paidAt).toBeTruthy();

    const renewedMembership = await api(`/api/memberships?customerId=${customer.id}`, { headers: { authorization: `Bearer ${token}` } });
    expect(renewedMembership.body.data.find((item: { id: string; status: string }) => item.id === membership?.id)?.status).toBe('renewed');

    const payments = await api(`/api/payments?customerId=${customer.id}`, { headers: { authorization: `Bearer ${token}` } });
    expect(payments.body.data.some((item: { id: string }) => item.id === order.body.data.id)).toBe(true);

    const suggestion = await api(`/api/ai/suggestions?customerId=${customer.id}`, { headers: { authorization: `Bearer ${token}` } });
    expect(suggestion.status).toBe(200);
    expect(suggestion.body.data.recommendedChannel).toBeTruthy();
    expect(suggestion.body.data.decisionReason).toContain('AI建议');
    expect(suggestion.body.data.modelVersion).toMatch(/^rule-ai-coach/);
    expect(suggestion.body.data.confidence).toBeGreaterThan(0);
    expect(suggestion.body.data.evidenceItems.some((item: { type: string }) => item.type === '客户画像')).toBe(true);
    expect(suggestion.body.data.evidenceTimeRange).toBeTruthy();
  });

  it('sms endpoint writes blocked records when customer is blacklisted', async () => {
    const salesToken = await login('sales', 'u-sales-1');
    const managerToken = await login('store_manager', 'u-manager-1');
    const customers = await api('/api/customers', { headers: { authorization: `Bearer ${salesToken}` } });
    const customer = customers.body.data[0];
    expect(customer).toBeTruthy();

    const blacklisted = await api('/api/sms/blacklist', {
      method: 'POST',
      headers: { authorization: `Bearer ${managerToken}` },
      body: JSON.stringify({ customerId: customer.id, reason: '客户明确要求停止短信' })
    });
    expect(blacklisted.status).toBe(200);
    expect(blacklisted.body.data.blacklisted).toBe(true);

    const sent = await api('/api/sms/send', {
      method: 'POST',
      headers: { authorization: `Bearer ${salesToken}` },
      body: JSON.stringify({ customerId: customer.id, content: '【老友批萨】会员权益提醒。' })
    });
    expect(sent.status).toBe(409);
    expect(sent.body.data.record.status).toBe('blocked');

    const consents = await api('/api/sms/consents', { headers: { authorization: `Bearer ${salesToken}` } });
    expect(consents.status).toBe(200);
    expect(consents.body.data.some((item: { customerId: string; blacklisted?: boolean }) => item.customerId === customer.id && item.blacklisted)).toBe(true);
  });

  it('sms provider callback updates send status and stores callback evidence', async () => {
    const bossToken = await login('boss', 'u-boss');
    const records = await api('/api/sms/records', { headers: { authorization: `Bearer ${bossToken}` } });
    expect(records.status).toBe(200);
    const record = records.body.data.find((item: { providerMessageId?: string }) => item.providerMessageId);
    expect(record).toBeTruthy();

    const callback = await api('/api/sms/provider-callback', {
      method: 'POST',
      body: JSON.stringify({ providerMessageId: record.providerMessageId, status: 'delivered', callbackToken: 'demo-token', phone: '13988880000' })
    });
    expect(callback.status).toBe(200);
    expect(callback.body.data.status).toBe('delivered');
    expect(callback.body.data.deliveredAt).toBeTruthy();

    const callbackLogs = await api('/api/sms/callback-logs', { headers: { authorization: `Bearer ${bossToken}` } });
    expect(callbackLogs.status).toBe(200);
    expect(callbackLogs.body.data.callbackEvents.some((event: { provider: string; eventId?: string; rawPayloadMasked: string }) => (
      event.provider === '短信' &&
      event.eventId === record.providerMessageId &&
      event.rawPayloadMasked.includes('139****0000')
    ))).toBe(true);
  });

  it('sms config and templates use backend permission, masking, validation and audit rules', async () => {
    const bossToken = await login('boss', 'u-boss');
    const salesToken = await login('sales', 'u-sales-1');
    const financeToken = await login('finance', 'u-finance-1');

    const financeConfig = await api('/api/sms/config', { headers: { authorization: `Bearer ${financeToken}` } });
    expect(financeConfig.status).toBe(403);

    const savedConfig = await api('/api/sms/config', {
      method: 'PUT',
      headers: { authorization: `Bearer ${bossToken}` },
      body: JSON.stringify({
        provider: '阿里云短信',
        signName: '老友批萨',
        callbackUrl: 'https://api.laoyou.example/sms/callback',
        accessKeySecret: 'plain-secret-123456',
        dailyLimit: 3000,
        singleCustomerDailyLimit: 3,
        enabled: true
      })
    });
    expect(savedConfig.status).toBe(200);
    expect(JSON.stringify(savedConfig.body.data)).not.toContain('plain-secret');
    expect(savedConfig.body.data.accessKeyMasked).toContain('****');
    expect(savedConfig.body.data.singleCustomerDailyLimit).toBe(3);

    const invalidConfig = await api('/api/sms/config', {
      method: 'PUT',
      headers: { authorization: `Bearer ${bossToken}` },
      body: JSON.stringify({ provider: '阿里云短信', signName: '老友批萨', callbackUrl: '短信状态回执已配置' })
    });
    expect(invalidConfig.status).toBe(422);

    const financeTemplates = await api('/api/sms/templates', { headers: { authorization: `Bearer ${financeToken}` } });
    expect(financeTemplates.status).toBe(403);

    const salesTemplates = await api('/api/sms/templates', { headers: { authorization: `Bearer ${salesToken}` } });
    expect(salesTemplates.status).toBe(200);
    expect(salesTemplates.body.data.every((item: { enabled: boolean; auditStatus: string }) => item.enabled && item.auditStatus === '审核通过')).toBe(true);

    const bossTemplates = await api('/api/sms/templates', { headers: { authorization: `Bearer ${bossToken}` } });
    expect(bossTemplates.status).toBe(200);
    const restrictedTemplate = bossTemplates.body.data.find((item: { enabled: boolean; auditStatus: string }) => !item.enabled || item.auditStatus !== '审核通过');
    expect(restrictedTemplate).toBeTruthy();
    if (!restrictedTemplate) throw new Error('缺少销售不可用短信模板');

    const salesPreviewRestricted = await api('/api/sms/preview', {
      method: 'POST',
      headers: { authorization: `Bearer ${salesToken}` },
      body: JSON.stringify({ templateId: restrictedTemplate.id, context: { 客户名: '测试客户' } })
    });
    expect(salesPreviewRestricted.status).toBe(403);

    const salesBatchRestricted = await api('/api/sms/batch-send', {
      method: 'POST',
      headers: { authorization: `Bearer ${salesToken}` },
      body: JSON.stringify({ customerIds: ['customer-001'], templateId: restrictedTemplate.id })
    });
    expect(salesBatchRestricted.status).toBe(403);

    const communicationContext = await api('/api/communications/context', { headers: { authorization: `Bearer ${salesToken}` } });
    expect(communicationContext.status).toBe(200);
    expect(communicationContext.body.data.smsTemplates.every((item: { enabled: boolean; auditStatus: string }) => item.enabled && item.auditStatus === '审核通过')).toBe(true);

    const rejectedTemplate = await api('/api/sms/templates', {
      method: 'POST',
      headers: { authorization: `Bearer ${bossToken}` },
      body: JSON.stringify({
        templateName: '违规短信模板',
        scene: '销售手动发送',
        content: '【老友批萨】最低价返现活动马上开始。',
        signName: '老友批萨',
        auditStatus: '审核通过',
        enabled: true
      })
    });
    expect(rejectedTemplate.status).toBe(422);

    const createdTemplate = await api('/api/sms/templates', {
      method: 'POST',
      headers: { authorization: `Bearer ${bossToken}` },
      body: JSON.stringify({
        templateName: '续费支付提醒',
        providerTemplateCode: 'SMS_FORMAL_001',
        scene: '支付未完成提醒',
        content: '【老友批萨】{客户名}您好，续费链接有效期至{支付截止时间}。',
        variables: ['客户名', '支付截止时间'],
        signName: '老友批萨',
        auditStatus: '审核通过',
        enabled: true
      })
    });
    expect(createdTemplate.status).toBe(200);
    expect(createdTemplate.body.data.enabled).toBe(true);

    const salesPatch = await api(`/api/sms/templates/${createdTemplate.body.data.id}`, {
      method: 'PATCH',
      headers: { authorization: `Bearer ${salesToken}` },
      body: JSON.stringify({ content: '销售不能改模板' })
    });
    expect(salesPatch.status).toBe(403);

    const disabled = await api(`/api/sms/templates/${createdTemplate.body.data.id}/disable`, {
      method: 'POST',
      headers: { authorization: `Bearer ${bossToken}` }
    });
    expect(disabled.status).toBe(200);
    expect(disabled.body.data.enabled).toBe(false);
  });

  it('follow task create, update, delay and retry use formal backend workflow rules', async () => {
    const salesToken = await login('sales', 'u-sales-1');
    const managerToken = await login('store_manager', 'u-manager-1');
    const customers = await api('/api/customers', { headers: { authorization: `Bearer ${salesToken}` } });
    const customer = customers.body.data[0];
    const dueAt = new Date(Date.now() + 3 * 24 * 60 * 60 * 1000).toISOString();

    const salesCreateForOther = await api('/api/follow-tasks', {
      method: 'POST',
      headers: { authorization: `Bearer ${salesToken}` },
      body: JSON.stringify({
        customerId: customer.id,
        nodeId: 'node-manual',
        source: `销售越权转派测试-${Date.now()}`,
        assignedSalesId: 'u-sales-2',
        dueAt
      })
    });
    expect(salesCreateForOther.status).toBe(403);

    const created = await api('/api/follow-tasks', {
      method: 'POST',
      headers: { authorization: `Bearer ${managerToken}` },
      body: JSON.stringify({
        customerId: customer.id,
        nodeId: 'node-manual',
        source: `店长创建测试-${Date.now()}`,
        assignedSalesId: 'u-sales-2',
        dueAt
      })
    });
    expect(created.status).toBe(200);
    expect(created.body.data.assignedSalesId).toBe('u-sales-2');
    expect(created.body.data.storeId).toBe(customer.storeId);

    const invalidStoreTransfer = await api(`/api/follow-tasks/${created.body.data.id}`, {
      method: 'PATCH',
      headers: { authorization: `Bearer ${managerToken}` },
      body: JSON.stringify({ assignedSalesId: 'u-sales-3' })
    });
    expect(invalidStoreTransfer.status).toBe(422);

    const cancelled = await api(`/api/follow-tasks/${created.body.data.id}`, {
      method: 'PATCH',
      headers: { authorization: `Bearer ${managerToken}` },
      body: JSON.stringify({ status: '已取消' })
    });
    expect(cancelled.status).toBe(200);
    expect(cancelled.body.data.status).toBe('已取消');

    const delayedCancelled = await api(`/api/follow-tasks/${created.body.data.id}/delay`, {
      method: 'POST',
      headers: { authorization: `Bearer ${managerToken}` },
      body: JSON.stringify({ nextTime: new Date(Date.now() + 5 * 24 * 60 * 60 * 1000).toISOString() })
    });
    expect(delayedCancelled.status).toBe(409);

    const retryPast = await api('/api/follow-tasks/retry', {
      method: 'POST',
      headers: { authorization: `Bearer ${managerToken}` },
      body: JSON.stringify({ customerId: customer.id, dueAt: new Date(Date.now() - 60 * 60 * 1000).toISOString() })
    });
    expect(retryPast.status).toBe(422);

    const retry = await api('/api/follow-tasks/retry', {
      method: 'POST',
      headers: { authorization: `Bearer ${managerToken}` },
      body: JSON.stringify({ customerId: customer.id, dueAt: new Date(Date.now() + 6 * 24 * 60 * 60 * 1000).toISOString() })
    });
    expect(retry.status).toBe(200);
    expect(retry.body.data.status).toBe('待跟进');
    expect(retry.body.data.aiSuggestion).toBeTruthy();
  });

  it('manager assignment candidates and ai assistant are served by backend scope', async () => {
    const token = await login('store_manager', 'u-manager-1');
    const candidates = await api('/api/assignments/candidates', { headers: { authorization: `Bearer ${token}` } });
    expect(candidates.status).toBe(200);
    expect(Array.isArray(candidates.body.data)).toBe(true);

    const answer = await api('/api/ai/assistant', {
      method: 'POST',
      headers: { authorization: `Bearer ${token}` },
      body: JSON.stringify({ question: '今天哪些销售没有完成跟进？' })
    });
    expect(answer.status).toBe(200);
    expect(answer.body.data.title).toContain('跟进');
    expect(answer.body.data.sources.some((source: { label: string }) => source.label === '数据范围')).toBe(true);

    const overview = await api('/api/ai/assistant/overview', { headers: { authorization: `Bearer ${token}` } });
    expect(overview.status).toBe(200);
    expect(overview.body.data.metrics).toBeTruthy();
  });

  it('integration adapters expose POS CRM WeCom and TicNote sync endpoints', async () => {
    const token = await login('boss', 'u-boss');
    const salesToken = await login('sales', 'u-sales-1');
    const frontdeskToken = await login('frontdesk', 'u-front-1');
    const integrations = await api('/api/integrations', { headers: { authorization: `Bearer ${token}` } });
    expect(integrations.status).toBe(200);
    expect(integrations.body.data.length).toBeGreaterThan(0);

    const contracts = await api('/api/integrations/provider-contracts', { headers: { authorization: `Bearer ${token}` } });
    expect(contracts.status).toBe(200);
    expect(contracts.body.data.filter((item: { tier: string }) => item.tier === 'core')).toHaveLength(6);
    expect(contracts.body.data.find((item: { provider: string }) => item.provider === '支付')?.optionalCapabilities).toContain('queryPaymentStatus');

    const frontdeskIntegrations = await api('/api/integrations', { headers: { authorization: `Bearer ${frontdeskToken}` } });
    expect(frontdeskIntegrations.status).toBe(403);

    const salesSync = await api('/api/integrations/POS/sync', { method: 'POST', headers: { authorization: `Bearer ${salesToken}` } });
    expect(salesSync.status).toBe(403);

    const invalidProvider = await api('/api/integrations/Unknown/sync', { method: 'POST', headers: { authorization: `Bearer ${token}` } });
    expect(invalidProvider.status).toBe(400);

    const providerTest = await api('/api/integrations/POS/test', { method: 'POST', headers: { authorization: `Bearer ${token}` } });
    expect(providerTest.status).toBe(200);
    expect(providerTest.body.data.provider).toBe('POS');
    expect(providerTest.body.data.mode).toBe('mock');

    const requestLogsAfterTest = await api('/api/integrations/provider-requests?provider=POS', { headers: { authorization: `Bearer ${token}` } });
    expect(requestLogsAfterTest.status).toBe(200);
    expect(requestLogsAfterTest.body.data.some((log: { operation: string }) => log.operation === '连接测试')).toBe(true);

    const deniedPosConfig = await api('/api/pos/config', {
      method: 'PUT',
      headers: { authorization: `Bearer ${salesToken}` },
      body: JSON.stringify({ endpoint: 'https://pos.example.internal', appKey: 'sales-should-not-save' })
    });
    expect(deniedPosConfig.status).toBe(403);

    const savedPosConfig = await api('/api/pos/config', {
      method: 'PUT',
      headers: { authorization: `Bearer ${token}` },
      body: JSON.stringify({
        endpoint: 'https://pos.example.internal',
        appKey: 'pos-plain-app-key',
        syncFrequency: '每10分钟',
        fieldMappings: [
          { id: 'map-pos-phone-v2', sourceField: 'customer_mobile', targetField: 'phone', required: true, example: '13988880000' },
          { id: 'map-pos-paid-v2', sourceField: 'real_pay_amount', targetField: 'paidAmount', required: true, example: '328' }
        ]
      })
    });
    expect(savedPosConfig.status).toBe(200);
    expect(savedPosConfig.body.data.endpoint).toBe('https://pos.example.internal');
    expect(savedPosConfig.body.data.maskedCredential).toContain('****');
    expect(JSON.stringify(savedPosConfig.body.data)).not.toContain('pos-plain-app-key');

    const mappingVersions = await api('/api/integrations/mapping-versions?provider=POS', { headers: { authorization: `Bearer ${token}` } });
    expect(mappingVersions.status).toBe(200);
    expect(mappingVersions.body.data[0].changeSummary).toContain('POS字段映射已由');
    expect(mappingVersions.body.data[0].mappingRules[0].sourceField).toBe('customer_mobile');

    const savedCrmConfig = await api('/api/crm/config', {
      method: 'PUT',
      headers: { authorization: `Bearer ${token}` },
      body: JSON.stringify({ endpoint: 'https://crm.example.internal', token: 'crm-plain-token', syncFrequency: '每30分钟' })
    });
    expect(savedCrmConfig.status).toBe(200);
    expect(savedCrmConfig.body.data.endpoint).toBe('https://crm.example.internal');
    expect(savedCrmConfig.body.data.maskedCredential).toContain('****');
    expect(JSON.stringify(savedCrmConfig.body.data)).not.toContain('crm-plain-token');

    const savedWecomConfig = await api('/api/wecom/config', {
      method: 'PUT',
      headers: { authorization: `Bearer ${token}` },
      body: JSON.stringify({ corpId: 'ww1234567890', agentId: '1000008', corpSecret: 'plain-secret-must-not-return', syncFrequency: '每5分钟' })
    });
    expect(savedWecomConfig.status).toBe(200);
    expect(savedWecomConfig.body.data.maskedCredential).toContain('****');
    expect(JSON.stringify(savedWecomConfig.body.data)).not.toContain('plain-secret-must-not-return');

    const savedTicNoteConfig = await api('/api/ticnote/config', {
      method: 'PUT',
      headers: { authorization: `Bearer ${token}` },
      body: JSON.stringify({ projectId: 'pizza-vip-call-center', apiKey: 'ticnote-plain-api-key', syncFrequency: '每15分钟' })
    });
    expect(savedTicNoteConfig.status).toBe(200);
    expect(savedTicNoteConfig.body.data.maskedCredential).toContain('****');
    expect(JSON.stringify(savedTicNoteConfig.body.data)).not.toContain('ticnote-plain-api-key');

    const disabledSync = await api('/api/integrations/%E8%AF%84%E4%BB%B7/sync', { method: 'POST', headers: { authorization: `Bearer ${token}` } });
    expect(disabledSync.status).toBe(409);

    const providerSync = await api('/api/integrations/POS/sync', { method: 'POST', headers: { authorization: `Bearer ${token}` } });
    expect(providerSync.status).toBe(200);
    expect(providerSync.body.data.provider).toBe('POS');

    const requestLogsAfterSync = await api('/api/integrations/provider-requests?provider=POS', { headers: { authorization: `Bearer ${token}` } });
    expect(requestLogsAfterSync.status).toBe(200);
    expect(requestLogsAfterSync.body.data.some((log: { operation: string; requestSummary: string }) => log.operation === '手动同步' && log.requestSummary.includes('字段映射'))).toBe(true);

    const pos = await api('/api/pos/orders', { headers: { authorization: `Bearer ${token}` } });
    expect(pos.status).toBe(200);
    expect(pos.body.data.length).toBeGreaterThan(0);

    const crm = await api('/api/crm/members', { headers: { authorization: `Bearer ${token}` } });
    expect(crm.status).toBe(200);
    expect(crm.body.data.length).toBeGreaterThan(0);

    const crmStoreOne = crm.body.data.find((item: { customerId?: string; storeId: string }) => item.customerId && item.storeId === 'store-001');
    const crmStoreTwo = crm.body.data.find((item: { customerId?: string; storeId: string }) => item.customerId && item.storeId === 'store-002');
    expect(crmStoreOne).toBeTruthy();
    expect(crmStoreTwo).toBeTruthy();

    const crmMerge = await api(`/api/crm/members/${crmStoreOne.id}/merge`, {
      method: 'POST',
      headers: { authorization: `Bearer ${token}` },
      body: JSON.stringify({ customerId: crmStoreOne.customerId })
    });
    expect(crmMerge.status).toBe(200);
    expect(crmMerge.body.data.customerId).toBe(crmStoreOne.customerId);

    const crmCrossStore = await api(`/api/crm/members/${crmStoreTwo.id}/merge`, {
      method: 'POST',
      headers: { authorization: `Bearer ${token}` },
      body: JSON.stringify({ customerId: crmStoreOne.customerId })
    });
    expect(crmCrossStore.status).toBe(409);

    const wecomSync = await api('/api/wecom/messages/sync', { method: 'POST', headers: { authorization: `Bearer ${token}` } });
    expect(wecomSync.status).toBe(200);
    expect(wecomSync.body.data.provider).toBe('企业微信');

    const customer = (await api('/api/customers', { headers: { authorization: `Bearer ${salesToken}` } })).body.data[0];
    const wecomSend = await api('/api/wecom/messages', {
      method: 'POST',
      headers: { authorization: `Bearer ${salesToken}` },
      body: JSON.stringify({ customerId: customer.id, content: '老友批萨服务提醒：本周可提前联系专属销售安排座位。' })
    });
    expect(wecomSend.status).toBe(200);
    expect(wecomSend.body.data.status).toBe('已发送');

    const smsProviderTest = await api('/api/sms/test', { method: 'POST', headers: { authorization: `Bearer ${token}` } });
    expect(smsProviderTest.status).toBe(200);
    expect(smsProviderTest.body.data.provider).toBe('短信');
    expect(smsProviderTest.body.data.mode).toBe('mock');

    const ticNotes = await api('/api/ticnote/records', { headers: { authorization: `Bearer ${token}` } });
    expect(ticNotes.status).toBe(200);
    expect(ticNotes.body.data.length).toBeGreaterThan(0);
  });

  it('system config APIs expose mode, field permissions and role policies with audit', async () => {
    const bossToken = await login('boss', 'u-boss');
    const salesToken = await login('sales', 'u-sales-1');
    const managerToken = await login('store_manager', 'u-manager-1');

    const forbidden = await api('/api/system/field-permissions', { headers: { authorization: `Bearer ${salesToken}` } });
    expect(forbidden.status).toBe(403);

    const forbiddenPatch = await api('/api/system/field-permissions/sales', {
      method: 'PATCH',
      headers: { authorization: `Bearer ${managerToken}` },
      body: JSON.stringify({ exportData: '可导出' })
    });
    expect(forbiddenPatch.status).toBe(403);

    const status = await api('/api/system/status', { headers: { authorization: `Bearer ${bossToken}` } });
    expect(status.status).toBe(200);
    expect(status.body.data.mode).toBeTruthy();
    expect(status.body.data.externalProviderMode).toBe('mock');
    expect(status.body.data.externalProviderCount).toBe(6);
    expect(status.body.data.externalProviderReadiness.filter((item: { tier?: string }) => item.tier === 'core')).toHaveLength(6);
    expect(status.body.data.externalProviderReadiness.some((item: { provider: string; tier?: string }) => item.provider === '评价' && item.tier === 'reserved')).toBe(true);

    const permissions = await api('/api/system/field-permissions', { headers: { authorization: `Bearer ${bossToken}` } });
    expect(permissions.status).toBe(200);
    expect(permissions.body.data.some((item: { role: string }) => item.role === 'sales')).toBe(true);

    const patched = await api('/api/system/field-permissions/sales', {
      method: 'PATCH',
      headers: { authorization: `Bearer ${bossToken}` },
      body: JSON.stringify({ exportData: '可导出', roleName: '老板', arbitraryField: 'bad' })
    });
    expect(patched.status).toBe(200);
    expect(patched.body.data.exportData).toBe('可导出');
    expect(patched.body.data.roleName).toBe('销售');

    const tightenedSalesFields = await api('/api/system/field-permissions/sales', {
      method: 'PATCH',
      headers: { authorization: `Bearer ${bossToken}` },
      body: JSON.stringify({ customerPhone: '脱敏', paymentLink: '不可查看', messageAction: '不可触达' })
    });
    expect(tightenedSalesFields.status).toBe(200);
    expect(tightenedSalesFields.body.data.customerPhone).toBe('脱敏');
    expect(tightenedSalesFields.body.data.paymentLink).toBe('不可查看');
    expect(tightenedSalesFields.body.data.messageAction).toBe('不可触达');

    const salesCustomersAfterPolicy = await api('/api/customers', { headers: { authorization: `Bearer ${salesToken}` } });
    expect(salesCustomersAfterPolicy.status).toBe(200);
    expect(salesCustomersAfterPolicy.body.data.length).toBeGreaterThan(0);
    expect(salesCustomersAfterPolicy.body.data.every((customer: { phone: string }) => customer.phone.includes('****'))).toBe(true);
    const scopedCustomer = salesCustomersAfterPolicy.body.data[0];
    const policyPayment = await api('/api/payments', {
      method: 'POST',
      headers: { authorization: `Bearer ${salesToken}` },
      body: JSON.stringify({
        customerId: scopedCustomer.id,
        productName: '字段权限动态生效权益包',
        amount: 699,
        paymentChannel: 'wecom_payment_link'
      })
    });
    expect(policyPayment.status).toBe(200);
    expect(policyPayment.body.data.paymentUrl).toBeUndefined();
    const blockedWecomByPolicy = await api('/api/wecom/messages', {
      method: 'POST',
      headers: { authorization: `Bearer ${salesToken}` },
      body: JSON.stringify({ customerId: scopedCustomer.id, content: '字段权限动态生效测试' })
    });
    expect(blockedWecomByPolicy.status).toBe(403);

    const deniedConfigLock = await api('/api/system/field-permissions/system_admin', {
      method: 'PATCH',
      headers: { authorization: `Bearer ${bossToken}` },
      body: JSON.stringify({ configAction: '不可配置' })
    });
    expect(deniedConfigLock.status).toBe(409);

    const policies = await api('/api/system/permission-policies', { headers: { authorization: `Bearer ${bossToken}` } });
    expect(policies.status).toBe(200);
    expect(policies.body.data.some((item: { role: string; dataScope: string }) => item.role === 'sales' && item.dataScope === 'own')).toBe(true);

    const policyPatch = await api('/api/system/permission-policies/sales', {
      method: 'PATCH',
      headers: { authorization: `Bearer ${bossToken}` },
      body: JSON.stringify({ routes: ['/workbench', '/tasks', '/tasks', ''], permissions: ['view_own', 'write_follow', 'not-real'], dataScope: 'own', role: 'boss' })
    });
    expect(policyPatch.status).toBe(200);
    expect(policyPatch.body.data.role).toBe('sales');
    expect(policyPatch.body.data.routes).toEqual(['/workbench', '/tasks']);
    expect(policyPatch.body.data.permissions).toEqual(['view_own', 'write_follow']);

    const deniedPolicyLock = await api('/api/system/permission-policies/system_admin', {
      method: 'PATCH',
      headers: { authorization: `Bearer ${bossToken}` },
      body: JSON.stringify({ routes: ['/workbench'], permissions: ['view_all'], dataScope: 'all' })
    });
    expect(deniedPolicyLock.status).toBe(409);

    const audits = await api('/api/audits?module=系统配置', { headers: { authorization: `Bearer ${bossToken}` } });
    expect(audits.body.data.some((item: { action: string; targetId?: string }) => item.action === '调整字段权限' && item.targetId === 'sales')).toBe(true);
    expect(audits.body.data.some((item: { action: string; targetId?: string; result: string }) => item.action === '调整角色权限拦截' && item.targetId === 'system_admin' && item.result === '拦截')).toBe(true);
  });

  it('store and user APIs enforce data scope, masking and organization safety rules', async () => {
    const bossToken = await login('boss', 'u-boss');
    const salesToken = await login('sales', 'u-sales-1');
    const financeToken = await login('finance', 'u-finance-1');
    const managerToken = await login('store_manager', 'u-manager-1');

    const salesStores = await api('/api/stores', { headers: { authorization: `Bearer ${salesToken}` } });
    expect(salesStores.status).toBe(200);
    expect(salesStores.body.data).toHaveLength(1);
    expect(salesStores.body.data[0].id).toBe('store-001');

    const financeUsers = await api('/api/users?role=sales', { headers: { authorization: `Bearer ${financeToken}` } });
    expect(financeUsers.status).toBe(200);
    expect(financeUsers.body.data.length).toBeGreaterThan(0);
    expect(financeUsers.body.data.every((user: { phone: string }) => user.phone.includes('****'))).toBe(true);

    const managerPatchUser = await api('/api/users/u-sales-1', {
      method: 'PATCH',
      headers: { authorization: `Bearer ${managerToken}` },
      body: JSON.stringify({ status: '停用' })
    });
    expect(managerPatchUser.status).toBe(403);

    const invalidStoreBinding = await api('/api/users/u-sales-1', {
      method: 'PATCH',
      headers: { authorization: `Bearer ${bossToken}` },
      body: JSON.stringify({ storeId: 'missing-store' })
    });
    expect(invalidStoreBinding.status).toBe(422);

    const systemAdminLock = await api('/api/users/u-system', {
      method: 'PATCH',
      headers: { authorization: `Bearer ${bossToken}` },
      body: JSON.stringify({ status: '停用' })
    });
    expect(systemAdminLock.status).toBe(409);

    const invalidStoreManager = await api('/api/stores/store-001', {
      method: 'PATCH',
      headers: { authorization: `Bearer ${bossToken}` },
      body: JSON.stringify({ managerId: 'u-manager-2' })
    });
    expect(invalidStoreManager.status).toBe(422);

    const storePatch = await api('/api/stores/store-001', {
      method: 'PATCH',
      headers: { authorization: `Bearer ${bossToken}` },
      body: JSON.stringify({ city: '杭州', status: '营业中', id: 'store-evil' })
    });
    expect(storePatch.status).toBe(200);
    expect(storePatch.body.data.id).toBe('store-001');

    const audits = await api('/api/audits?module=系统配置', { headers: { authorization: `Bearer ${bossToken}` } });
    expect(audits.body.data.some((item: { action: string; targetId?: string; result: string }) => item.action === '更新员工信息拦截' && item.targetId === 'u-system' && item.result === '拦截')).toBe(true);
  });

  it('follow node APIs validate service rules before they affect task generation', async () => {
    const bossToken = await login('boss', 'u-boss');
    const managerToken = await login('store_manager', 'u-manager-1');
    const salesToken = await login('sales', 'u-sales-1');

    const managerNodes = await api('/api/follow-nodes', { headers: { authorization: `Bearer ${managerToken}` } });
    expect(managerNodes.status).toBe(200);
    expect(managerNodes.body.data.length).toBeGreaterThan(0);

    const salesNodes = await api('/api/follow-nodes', { headers: { authorization: `Bearer ${salesToken}` } });
    expect(salesNodes.status).toBe(403);

    const managerPatch = await api('/api/follow-nodes/node-day1', {
      method: 'PATCH',
      headers: { authorization: `Bearer ${managerToken}` },
      body: JSON.stringify({ enabled: false })
    });
    expect(managerPatch.status).toBe(403);

    const duplicate = await api('/api/follow-nodes', {
      method: 'POST',
      headers: { authorization: `Bearer ${bossToken}` },
      body: JSON.stringify({
        id: 'node-day1',
        name: '重复节点',
        type: '手动任务',
        triggerCondition: '重复测试',
        triggerDays: 0,
        remindTime: '18:00',
        defaultChannel: '企业微信'
      })
    });
    expect(duplicate.status).toBe(409);

    const invalidTemplateChannel = await api('/api/follow-nodes', {
      method: 'POST',
      headers: { authorization: `Bearer ${bossToken}` },
      body: JSON.stringify({
        id: 'node-test-invalid-template',
        name: '渠道不匹配节点',
        type: '手动任务',
        triggerCondition: '测试话术渠道校验',
        triggerDays: 0,
        remindTime: '18:00',
        defaultChannel: '电话',
        scriptTemplateId: 'tpl-day1'
      })
    });
    expect(invalidTemplateChannel.status).toBe(422);

    const created = await api('/api/follow-nodes', {
      method: 'POST',
      headers: { authorization: `Bearer ${bossToken}` },
      body: JSON.stringify({
        id: 'node-test-service-rule',
        name: '测试服务节点',
        type: '手动任务',
        triggerCondition: '用于验证正式后端服务节点规则',
        triggerDays: 0,
        remindTime: '18:00',
        defaultChannel: '企业微信',
        autoGenerateTask: false,
        required: false,
        allowSkip: true,
        needManagerAudit: false,
        needAiSuggestion: true
      })
    });
    expect(created.status).toBe(200);

    const patched = await api('/api/follow-nodes/node-test-service-rule', {
      method: 'PATCH',
      headers: { authorization: `Bearer ${bossToken}` },
      body: JSON.stringify({ id: 'node-evil', triggerDays: 7, remindTime: '19:30' })
    });
    expect(patched.status).toBe(200);
    expect(patched.body.data.id).toBe('node-test-service-rule');
    expect(patched.body.data.triggerDays).toBe(7);
    expect(patched.body.data.remindTime).toBe('19:30');

    const invalidDays = await api('/api/follow-nodes/node-test-service-rule', {
      method: 'PATCH',
      headers: { authorization: `Bearer ${bossToken}` },
      body: JSON.stringify({ triggerDays: 500 })
    });
    expect(invalidDays.status).toBe(422);
  });

  it('sales KPI and AI coach endpoints expose training data by role scope', async () => {
    const token = await login('store_manager', 'u-manager-1');
    const financeToken = await login('finance', 'u-finance-1');
    const snapshots = await api('/api/sales-kpi/snapshots', { headers: { authorization: `Bearer ${token}` } });
    expect(snapshots.status).toBe(200);
    expect(snapshots.body.data.length).toBeGreaterThan(0);
    expect(snapshots.body.data.every((item: { storeId?: string }) => item.storeId === 'store-001')).toBe(true);

    const financeReviews = await api('/api/ai-coach/reviews', { headers: { authorization: `Bearer ${financeToken}` } });
    expect(financeReviews.status).toBe(403);

    const summary = await api('/api/ai-coach/summary', { headers: { authorization: `Bearer ${token}` } });
    expect(summary.status).toBe(200);
    expect(summary.body.data.reviewCount).toBeGreaterThanOrEqual(0);

    const tags = await api('/api/ai-coach/customer-tags', { headers: { authorization: `Bearer ${token}` } });
    expect(tags.status).toBe(200);
    const editableTag = tags.body.data.find((item: { editable: boolean }) => item.editable);
    expect(editableTag).toBeTruthy();
    if (!editableTag) throw new Error('缺少可编辑客户标签');
    const updatedTag = await api(`/api/ai-coach/customer-tags/${editableTag.id}`, {
      method: 'PUT',
      headers: { authorization: `Bearer ${token}` },
      body: JSON.stringify({ value: `${editableTag.value}-已核实`, confidence: 91, customerId: 'should-not-change' })
    });
    expect(updatedTag.status).toBe(200);
    expect(updatedTag.body.data.customerId).toBe(editableTag.customerId);
    expect(updatedTag.body.data.confidence).toBe(91);

    const customers = await api('/api/customers', { headers: { authorization: `Bearer ${token}` } });
    const customer = customers.body.data.find((item: { storeId: string; salesId?: string }) => item.storeId === 'store-001' && item.salesId);
    const createdTask = await api('/api/follow-tasks', {
      method: 'POST',
      headers: { authorization: `Bearer ${token}` },
      body: JSON.stringify({
        customerId: customer.id,
        nodeId: 'node-manual',
        source: `AI质检生成测试-${Date.now()}`,
        assignedSalesId: customer.salesId,
        dueAt: new Date(Date.now() + 4 * 24 * 60 * 60 * 1000).toISOString()
      })
    });
    expect(createdTask.status).toBe(200);

    const generatedReview = await api('/api/ai-coach/reviews/generate', {
      method: 'POST',
      headers: { authorization: `Bearer ${token}` },
      body: JSON.stringify({ taskId: createdTask.body.data.id })
    });
    expect(generatedReview.status).toBe(200);
    expect(generatedReview.body.data.taskId).toBe(createdTask.body.data.id);
    expect(generatedReview.body.data.how).toContain('销售需要');
    expect(generatedReview.body.data.why).toContain('节点');
    expect(generatedReview.body.data.reviewStatus).toBe('待复核');
    expect(generatedReview.body.data.appealStatus).toBe('未申诉');
    expect(generatedReview.body.data.rubricVersion).toMatch(/^sales-review-rubric/);
    expect(generatedReview.body.data.modelVersion).toMatch(/^rule-ai-coach-review/);

    const duplicateReview = await api('/api/ai-coach/reviews/generate', {
      method: 'POST',
      headers: { authorization: `Bearer ${token}` },
      body: JSON.stringify({ taskId: createdTask.body.data.id })
    });
    expect(duplicateReview.status).toBe(200);
    expect(duplicateReview.body.data.id).toBe(generatedReview.body.data.id);

    const reviewed = await api(`/api/ai-coach/reviews/${generatedReview.body.data.id}/review`, {
      method: 'POST',
      headers: { authorization: `Bearer ${token}` },
      body: JSON.stringify({ decision: 'approve', comment: '店长复核通过，作为训练样本。', score: 82 })
    });
    expect(reviewed.status).toBe(200);
    expect(reviewed.body.data.reviewStatus).toBe('已复核');
    expect(reviewed.body.data.reviewerId).toBe('u-manager-1');
    expect(reviewed.body.data.reviewComment).toContain('复核通过');

    const salesOwnerToken = await login('sales', customer.salesId);
    const appealed = await api(`/api/ai-coach/reviews/${generatedReview.body.data.id}/appeal`, {
      method: 'POST',
      headers: { authorization: `Bearer ${salesOwnerToken}` },
      body: JSON.stringify({ reason: '销售认为质检没有完整参考客户实际回复，请店长复核。' })
    });
    expect(appealed.status).toBe(200);
    expect(appealed.body.data.reviewStatus).toBe('需申诉处理');
    expect(appealed.body.data.appealStatus).toBe('申诉中');

    const resolved = await api(`/api/ai-coach/reviews/${generatedReview.body.data.id}/appeal/resolve`, {
      method: 'POST',
      headers: { authorization: `Bearer ${token}` },
      body: JSON.stringify({ decision: 'reject', comment: '已复核沟通证据，原质检结论维持。' })
    });
    expect(resolved.status).toBe(200);
    expect(resolved.body.data.reviewStatus).toBe('已复核');
    expect(resolved.body.data.appealStatus).toBe('申诉驳回');

    const financeGenerate = await api('/api/ai-coach/reviews/generate', {
      method: 'POST',
      headers: { authorization: `Bearer ${financeToken}` },
      body: JSON.stringify({ taskId: createdTask.body.data.id })
    });
    expect(financeGenerate.status).toBe(403);

    const financeReview = await api(`/api/ai-coach/reviews/${generatedReview.body.data.id}/review`, {
      method: 'POST',
      headers: { authorization: `Bearer ${financeToken}` },
      body: JSON.stringify({ decision: 'approve', comment: '无权限测试' })
    });
    expect(financeReview.status).toBe(403);

    const training = await api('/api/sales-kpi/training-tasks', { headers: { authorization: `Bearer ${token}` } });
    expect(training.status).toBe(200);
    expect(Array.isArray(training.body.data)).toBe(true);
  });

  it('operations assets expose script, knowledge, vip and reception endpoints', async () => {
    const bossToken = await login('boss', 'u-boss');
    const salesToken = await login('sales', 'u-sales-1');
    const financeToken = await login('finance');
    const frontdeskToken = await login('frontdesk');

    const scripts = await api('/api/script-templates', { headers: { authorization: `Bearer ${bossToken}` } });
    expect(scripts.status).toBe(200);
    expect(scripts.body.data.length).toBeGreaterThan(0);

    const frontdeskScripts = await api('/api/script-templates', { headers: { authorization: `Bearer ${frontdeskToken}` } });
    expect(frontdeskScripts.status).toBe(403);

    const duplicateScript = await api('/api/script-templates', {
      method: 'POST',
      headers: { authorization: `Bearer ${bossToken}` },
      body: JSON.stringify({ id: 'tpl-day1', name: '重复话术', channel: '企业微信', content: '重复', variables: [] })
    });
    expect(duplicateScript.status).toBe(409);

    const mismatchScript = await api('/api/script-templates', {
      method: 'POST',
      headers: { authorization: `Bearer ${bossToken}` },
      body: JSON.stringify({ id: 'tpl-test-mismatch', name: '渠道不匹配话术', nodeId: 'node-day1', channel: '电话', content: '测试', variables: [] })
    });
    expect(mismatchScript.status).toBe(422);

    const createdScript = await api('/api/script-templates', {
      method: 'POST',
      headers: { authorization: `Bearer ${bossToken}` },
      body: JSON.stringify({ id: 'tpl-test-assets', name: '测试话术', channel: '企业微信', content: '{客户名}您好', variables: ['客户名'], enabled: true })
    });
    expect(createdScript.status).toBe(200);

    const salesDisableScript = await api('/api/script-templates/tpl-test-assets/disable', {
      method: 'POST',
      headers: { authorization: `Bearer ${salesToken}` }
    });
    expect(salesDisableScript.status).toBe(403);

    const knowledge = await api('/api/knowledge-items?status=已启用', { headers: { authorization: `Bearer ${bossToken}` } });
    expect(knowledge.status).toBe(200);
    expect(knowledge.body.data.length).toBeGreaterThan(0);

    const financeKnowledge = await api('/api/knowledge-items', { headers: { authorization: `Bearer ${financeToken}` } });
    expect(financeKnowledge.status).toBe(403);

    const invalidKnowledge = await api('/api/knowledge-items', {
      method: 'POST',
      headers: { authorization: `Bearer ${bossToken}` },
      body: JSON.stringify({
        id: 'kb-test-invalid-store',
        category: '服务规则库',
        title: '测试知识',
        content: '测试',
        source: '运营录入',
        status: '已启用',
        tags: ['测试'],
        applicableStores: ['missing-store']
      })
    });
    expect(invalidKnowledge.status).toBe(422);

    const createdKnowledge = await api('/api/knowledge-items', {
      method: 'POST',
      headers: { authorization: `Bearer ${bossToken}` },
      body: JSON.stringify({
        id: 'kb-test-assets',
        category: '服务规则库',
        title: '测试知识',
        content: '用于验证正式后端知识库规则',
        source: '运营录入',
        status: '已启用',
        tags: ['测试']
      })
    });
    expect(createdKnowledge.status).toBe(200);
    expect(createdKnowledge.body.data.status).toBe('待审核');
    expect(createdKnowledge.body.data.version).toMatch(/^v/);
    expect(createdKnowledge.body.data.referenceCount).toBe(0);

    const reviewedKnowledge = await api('/api/knowledge-items/kb-test-assets/review', {
      method: 'POST',
      headers: { authorization: `Bearer ${bossToken}` },
      body: JSON.stringify({ decision: 'approve', comment: '测试知识审核通过，可用于AI检索。' })
    });
    expect(reviewedKnowledge.status).toBe(200);
    expect(reviewedKnowledge.body.data.status).toBe('已启用');
    expect(reviewedKnowledge.body.data.reviewerId).toBe('u-boss');

    const referencedKnowledge = await api('/api/knowledge-items/kb-test-assets/reference', {
      method: 'POST',
      headers: { authorization: `Bearer ${bossToken}` },
      body: JSON.stringify({ sourceType: 'AI建议', sourceId: 'test-suggestion-001', reason: '测试AI建议引用追踪' })
    });
    expect(referencedKnowledge.status).toBe(200);
    expect(referencedKnowledge.body.data.referenceCount).toBeGreaterThan(0);

    const salesDisableKnowledge = await api('/api/knowledge-items/kb-test-assets/disable', {
      method: 'POST',
      headers: { authorization: `Bearer ${salesToken}` }
    });
    expect(salesDisableKnowledge.status).toBe(403);

    const financeReviewKnowledge = await api('/api/knowledge-items/kb-test-assets/review', {
      method: 'POST',
      headers: { authorization: `Bearer ${financeToken}` },
      body: JSON.stringify({ decision: 'approve', comment: '无权测试' })
    });
    expect(financeReviewKnowledge.status).toBe(403);

    const vip = await api('/api/vip/customers', { headers: { authorization: `Bearer ${bossToken}` } });
    expect(vip.status).toBe(200);
    const customer = vip.body.data.find((item: { salesId?: string; storeId: string }) => item.salesId && item.storeId === 'store-001');
    const storeTwoCustomer = vip.body.data.find((item: { salesId?: string; storeId: string }) => item.salesId && item.storeId === 'store-002');
    expect(customer).toBeTruthy();
    expect(storeTwoCustomer).toBeTruthy();

    const arrival = await api('/api/reception/arrival', {
      method: 'POST',
      headers: { authorization: `Bearer ${frontdeskToken}` },
      body: JSON.stringify({ customerId: customer.id })
    });
    expect(arrival.status).toBe(200);
    expect(arrival.body.data.task.source).toBe('前台到店通知');
    expect(arrival.body.data.created).toBe(true);

    const duplicateArrival = await api('/api/reception/arrival', {
      method: 'POST',
      headers: { authorization: `Bearer ${frontdeskToken}` },
      body: JSON.stringify({ customerId: customer.id })
    });
    expect(duplicateArrival.status).toBe(200);
    expect(duplicateArrival.body.data.created).toBe(false);

    const crossStoreArrival = await api('/api/reception/arrival', {
      method: 'POST',
      headers: { authorization: `Bearer ${frontdeskToken}` },
      body: JSON.stringify({ customerId: storeTwoCustomer.id })
    });
    expect(crossStoreArrival.status).toBe(403);
  });

  it('backend redacts customer fields and communication evidence by role', async () => {
    const financeToken = await login('finance');
    const frontdeskToken = await login('frontdesk');
    const managerToken = await login('store_manager', 'u-manager-1');
    const salesToken = await login('sales', 'u-sales-1');

    const financeCustomers = await api('/api/customers', { headers: { authorization: `Bearer ${financeToken}` } });
    expect(financeCustomers.status).toBe(200);
    expect(financeCustomers.body.data.length).toBeGreaterThan(0);
    expect(financeCustomers.body.data.every((customer: { phone: string }) => customer.phone.includes('****'))).toBe(true);
    expect(financeCustomers.body.data.every((customer: { profile: { birthday?: string; familyBirthdays: unknown[] } }) => !customer.profile.birthday && customer.profile.familyBirthdays.length === 0)).toBe(true);

    const frontdeskCustomers = await api('/api/customers', { headers: { authorization: `Bearer ${frontdeskToken}` } });
    expect(frontdeskCustomers.status).toBe(200);
    expect(frontdeskCustomers.body.data.length).toBeGreaterThan(0);
    expect(frontdeskCustomers.body.data.every((customer: { phone: string; totalSpend: number; storedValueBalance: number }) => customer.phone.includes('****') && customer.totalSpend === 0 && customer.storedValueBalance === 0)).toBe(true);

    const financeLedgerCustomer = financeCustomers.body.data[0];
    const financeLedger = await api(`/api/customers/${financeLedgerCustomer.id}/financial-ledger`, { headers: { authorization: `Bearer ${financeToken}` } });
    expect(financeLedger.status).toBe(200);
    expect(financeLedger.body.data.customerId).toBe(financeLedgerCustomer.id);
    expect(Array.isArray(financeLedger.body.data.coupons)).toBe(true);
    expect(Array.isArray(financeLedger.body.data.pointRecords)).toBe(true);
    expect(Array.isArray(financeLedger.body.data.storedValueRecords)).toBe(true);

    const frontdeskLedger = await api(`/api/customers/${financeLedgerCustomer.id}/financial-ledger`, { headers: { authorization: `Bearer ${frontdeskToken}` } });
    expect(frontdeskLedger.status).toBe(403);

    const financeCommunication = await api('/api/communications/context', { headers: { authorization: `Bearer ${financeToken}` } });
    expect(financeCommunication.status).toBe(403);

    const frontdeskCommunication = await api('/api/communications/context', { headers: { authorization: `Bearer ${frontdeskToken}` } });
    expect(frontdeskCommunication.status).toBe(403);

    const unauthenticatedPosMapping = await api('/api/pos/map-fields', {
      method: 'POST',
      body: JSON.stringify({ importData: [], mappingRules: [] })
    });
    expect(unauthenticatedPosMapping.status).toBe(401);

    const unauthenticatedCrmMapping = await api('/api/crm/map-fields', {
      method: 'POST',
      body: JSON.stringify({ importData: [], mappingRules: [] })
    });
    expect(unauthenticatedCrmMapping.status).toBe(401);

    const frontdeskPos = await api('/api/pos/orders', { headers: { authorization: `Bearer ${frontdeskToken}` } });
    expect(frontdeskPos.status).toBe(403);

    const frontdeskSmsConsents = await api('/api/sms/consents', { headers: { authorization: `Bearer ${frontdeskToken}` } });
    expect(frontdeskSmsConsents.status).toBe(403);

    const financeWecomMessages = await api('/api/wecom/messages', { headers: { authorization: `Bearer ${financeToken}` } });
    expect(financeWecomMessages.status).toBe(403);

    const frontdeskTicNotes = await api('/api/ticnote/records', { headers: { authorization: `Bearer ${frontdeskToken}` } });
    expect(frontdeskTicNotes.status).toBe(403);

    const financeCrmMembers = await api('/api/crm/members', { headers: { authorization: `Bearer ${financeToken}` } });
    expect(financeCrmMembers.status).toBe(200);
    expect(financeCrmMembers.body.data.every((member: { phone: string; birthday?: string; historyRemark: string }) => member.phone.includes('****') && !member.birthday && member.historyRemark === '按权限隐藏')).toBe(true);

    const frontdeskWorkbench = await api('/api/workbench/context', { headers: { authorization: `Bearer ${frontdeskToken}` } });
    expect(frontdeskWorkbench.status).toBe(200);
    expect(frontdeskWorkbench.body.data.orders.every((order: { phone: string; amount: number; paidAmount: number }) => order.phone.includes('****') && order.amount === 0 && order.paidAmount === 0)).toBe(true);
    expect(frontdeskWorkbench.body.data.crmMembers.every((member: { phone: string; storedCardInfo: string }) => member.phone.includes('****') && member.storedCardInfo === '按权限隐藏')).toBe(true);

    const salesCustomers = await api('/api/customers', { headers: { authorization: `Bearer ${salesToken}` } });
    const customer = salesCustomers.body.data.find((item: { storeId: string }) => item.storeId === 'store-001') || salesCustomers.body.data[0];
    expect(customer).toBeTruthy();
    const memberships = await api(`/api/memberships?customerId=${customer.id}`, { headers: { authorization: `Bearer ${salesToken}` } });
    const membership = memberships.body.data[0];
    const payment = await api('/api/payments', {
      method: 'POST',
      headers: { authorization: `Bearer ${salesToken}` },
      body: JSON.stringify({
        customerId: customer.id,
        membershipId: membership?.id,
        productName: '字段权限测试权益包',
        amount: 699,
        paymentChannel: 'wecom_payment_link'
      })
    });
    expect(payment.status).toBe(200);
    expect(payment.body.data.paymentUrl).toContain(`/pay/renewal/${payment.body.data.id}`);

    const managerPayment = await api(`/api/payments/${payment.body.data.id}`, { headers: { authorization: `Bearer ${managerToken}` } });
    expect(managerPayment.status).toBe(200);
    expect(managerPayment.body.data.paymentUrl).toBeUndefined();

    const financePayment = await api(`/api/payments/${payment.body.data.id}`, { headers: { authorization: `Bearer ${financeToken}` } });
    expect(financePayment.status).toBe(200);
    expect(financePayment.body.data.paymentUrl).toBeUndefined();
  });

  it('backend audits sensitive field reads and applies invisible phone policy dynamically', async () => {
    const bossToken = await login('boss', 'u-boss');
    const salesToken = await login('sales', 'u-sales-1');

    const customers = await api('/api/customers', { headers: { authorization: `Bearer ${salesToken}` } });
    expect(customers.status).toBe(200);
    expect(customers.body.data.length).toBeGreaterThan(0);
    const customer = customers.body.data[0];

    const detail = await api(`/api/customers/${customer.id}`, { headers: { authorization: `Bearer ${salesToken}` } });
    expect(detail.status).toBe(200);

    const sensitiveAudits = await api('/api/audits?keyword=%E6%95%8F%E6%84%9F%E5%AD%97%E6%AE%B5', { headers: { authorization: `Bearer ${salesToken}` } });
    expect(sensitiveAudits.status).toBe(200);
    expect(
      sensitiveAudits.body.data.some((audit: { action: string; targetId?: string; after?: string }) =>
        audit.action === '查看敏感字段' && audit.targetId === customer.id && String(audit.after || '').includes('手机号')
      )
    ).toBe(true);

    const patched = await api('/api/system/field-permissions/sales', {
      method: 'PATCH',
      headers: { authorization: `Bearer ${bossToken}` },
      body: JSON.stringify({ customerPhone: '不可见' })
    });
    expect(patched.status).toBe(200);
    expect(patched.body.data.customerPhone).toBe('不可见');

    const hiddenCustomers = await api('/api/customers', { headers: { authorization: `Bearer ${salesToken}` } });
    expect(hiddenCustomers.status).toBe(200);
    expect(hiddenCustomers.body.data.every((item: { phone: string }) => item.phone === '按权限隐藏')).toBe(true);

    const latestAudits = await api('/api/audits?keyword=%E6%95%8F%E6%84%9F%E5%AD%97%E6%AE%B5', { headers: { authorization: `Bearer ${salesToken}` } });
    const latestListAudit = latestAudits.body.data.find((audit: { action: string; targetId?: string }) => audit.action === '查看敏感字段' && audit.targetId === 'GET /api/customers');
    expect(latestListAudit).toBeTruthy();
    expect(String(latestListAudit.after || '')).not.toContain('手机号');
  });
});

describe('payment provider callback security', () => {
  it('requires callback token in production mode before updating payment status', async () => {
    const previousAppMode = process.env.APP_MODE;
    const previousSessionSecret = process.env.SESSION_SECRET;
    const previousCallbackToken = process.env.PAYMENT_CALLBACK_TOKEN;
    const previousRealPayment = process.env.REAL_PAYMENT_PROVIDER_ENABLED;
    process.env.APP_MODE = 'production';
    process.env.SESSION_SECRET = 'test-session-secret-for-payment-callback-32';
    process.env.PAYMENT_CALLBACK_TOKEN = 'provider-token-for-test';
    process.env.REAL_PAYMENT_PROVIDER_ENABLED = 'true';
    clearExternalProviderAdapters();
    registerExternalProviderAdapter('支付', {
      testConnection: () => ({ provider: '支付', ok: true, mode: 'real', message: '支付真实provider连接正常' }),
      createPaymentOrder: (orderId) => ({
        paymentStatus: 'pending',
        paymentUrl: `https://pay.example.test/${orderId}`,
        qrCodeUrl: `https://pay.example.test/${orderId}/qr`
      })
    });

    const app = createServerApp();
    const boss = app.db.users.find((user) => user.id === 'u-boss');
    const sales = app.db.users.find((user) => user.id === 'u-sales-1');
    if (!boss || !sales) throw new Error('缺少生产回调测试账号');
    (boss as typeof boss & { passwordHash?: string }).passwordHash = hashPassword('Boss#123');
    (sales as typeof sales & { passwordHash?: string }).passwordHash = hashPassword('Sales#123');
    server = createServer(app.handle);
    await listen(server);

    try {
      const bossToken = await login('boss', 'u-boss', 'Boss#123');
      const salesToken = await login('sales', 'u-sales-1', 'Sales#123');
      const customers = await api('/api/customers', { headers: { authorization: `Bearer ${salesToken}` } });
      const customer = customers.body.data[0];
      const memberships = await api(`/api/memberships?customerId=${customer.id}`, { headers: { authorization: `Bearer ${salesToken}` } });
      const membership = memberships.body.data[0];
      const payment = await api('/api/payments', {
        method: 'POST',
        headers: { authorization: `Bearer ${salesToken}` },
        body: JSON.stringify({
          customerId: customer.id,
          membershipId: membership?.id,
          productName: '生产回调令牌测试权益包',
          amount: 888,
          paymentChannel: 'wecom_payment_link'
        })
      });
      expect(payment.status).toBe(200);
      expect(payment.body.data.paymentStatus).toBe('pending');

      const blocked = await api('/api/payment-provider/callback', {
        method: 'POST',
        body: JSON.stringify({ orderId: payment.body.data.id, status: 'success', transactionNo: 'TX-BLOCKED' })
      });
      expect(blocked.status).toBe(403);

      const blockedCallbacks = await api('/api/integrations/callback-events?provider=%E6%94%AF%E4%BB%98', { headers: { authorization: `Bearer ${bossToken}` } });
      expect(blockedCallbacks.status).toBe(200);
      expect(blockedCallbacks.body.data.some((event: { eventId?: string; signatureStatus: string; status: string }) => event.eventId === 'TX-BLOCKED' && event.signatureStatus === 'invalid' && event.status === 'blocked')).toBe(true);

      const allowed = await api('/api/payment-provider/callback', {
        method: 'POST',
        headers: { 'x-payment-callback-token': 'provider-token-for-test' },
        body: JSON.stringify({ orderId: payment.body.data.id, status: 'success', transactionNo: 'TX-ALLOWED' })
      });
      expect(allowed.status).toBe(200);
      expect(allowed.body.data.paymentStatus).toBe('success');
      expect(allowed.body.data.transactionNo).toBe('TX-ALLOWED');

      const allowedCallbacks = await api('/api/integrations/callback-events?provider=%E6%94%AF%E4%BB%98', { headers: { authorization: `Bearer ${bossToken}` } });
      expect(allowedCallbacks.body.data.some((event: { eventId?: string; signatureStatus: string; status: string }) => event.eventId === 'TX-ALLOWED' && event.signatureStatus === 'valid' && event.status === 'success')).toBe(true);
    } finally {
      if (server.listening) await new Promise<void>((resolve) => server.close(() => resolve()));
      if (previousAppMode === undefined) delete process.env.APP_MODE;
      else process.env.APP_MODE = previousAppMode;
      if (previousSessionSecret === undefined) delete process.env.SESSION_SECRET;
      else process.env.SESSION_SECRET = previousSessionSecret;
      if (previousCallbackToken === undefined) delete process.env.PAYMENT_CALLBACK_TOKEN;
      else process.env.PAYMENT_CALLBACK_TOKEN = previousCallbackToken;
      if (previousRealPayment === undefined) delete process.env.REAL_PAYMENT_PROVIDER_ENABLED;
      else process.env.REAL_PAYMENT_PROVIDER_ENABLED = previousRealPayment;
      clearExternalProviderAdapters();
    }
  });
});

describe('conversation analysis callback security', () => {
  it('requires TicNote analysis callback token in production mode before updating analysis result', async () => {
    const previousAppMode = process.env.APP_MODE;
    const previousSessionSecret = process.env.SESSION_SECRET;
    const previousCallbackToken = process.env.TICNOTE_ANALYSIS_CALLBACK_TOKEN;
    process.env.APP_MODE = 'production';
    process.env.SESSION_SECRET = 'test-session-secret-for-conversation-callback-32';
    process.env.TICNOTE_ANALYSIS_CALLBACK_TOKEN = 'conversation-token-for-test';

    const app = createServerApp();
    const boss = app.db.users.find((user) => user.id === 'u-boss');
    if (!boss) throw new Error('缺少生产回调测试账号');
    (boss as typeof boss & { passwordHash?: string }).passwordHash = hashPassword('Boss#123');
    server = createServer(app.handle);
    await listen(server);

    try {
      const bossToken = await login('boss', 'u-boss', 'Boss#123');
      const customer = app.db.customers.find((item) => item.salesId);
      if (!customer) throw new Error('缺少对话分析回调测试客户');
      const sourceId = `ticnote-callback-security-${Date.now()}`;

      const blocked = await api('/api/conversation-analysis/callback', {
        method: 'POST',
        body: JSON.stringify({
          sourceType: 'TicNote',
          sourceId,
          customerId: customer.id,
          analysisStatus: 'success',
          customerIntent: '补充联系方式'
        })
      });
      expect(blocked.status).toBe(403);

      const blockedCallbacks = await api('/api/integrations/callback-events?provider=TicNote', { headers: { authorization: `Bearer ${bossToken}` } });
      expect(blockedCallbacks.status).toBe(200);
      expect(blockedCallbacks.body.data.some((event: { eventId?: string; signatureStatus: string; status: string }) => (
        event.eventId === sourceId && event.signatureStatus === 'invalid' && event.status === 'blocked'
      ))).toBe(true);

      const allowed = await api('/api/conversation-analysis/callback', {
        method: 'POST',
        headers: { 'x-conversation-analysis-callback-token': 'conversation-token-for-test' },
        body: JSON.stringify({
          sourceType: 'TicNote',
          sourceId,
          customerId: customer.id,
          salesId: customer.salesId,
          storeId: customer.storeId,
          analysisStatus: 'success',
          provider: '对话分析',
          customerIntent: '客户确认线下支付安排',
          emotion: '中性',
          riskSignals: [],
          nextActions: ['提醒财务确认线下支付'],
          confidence: 91,
          modelVersion: 'conversation-callback-test-v1'
        })
      });
      expect(allowed.status).toBe(200);
      expect(allowed.body.data.analysisStatus).toBe('success');
      expect(allowed.body.data.customerIntent).toBe('客户确认线下支付安排');

      const results = await api('/api/conversation-analysis/results?sourceType=TicNote', { headers: { authorization: `Bearer ${bossToken}` } });
      expect(results.status).toBe(200);
      const resultList = Array.isArray(results.body.data) ? results.body.data : results.body.data.list;
      expect(resultList.some((item: { sourceId: string; confidence: number }) => item.sourceId === sourceId && item.confidence === 91)).toBe(true);

      const allowedCallbacks = await api('/api/integrations/callback-events?provider=TicNote', { headers: { authorization: `Bearer ${bossToken}` } });
      expect(allowedCallbacks.body.data.some((event: { eventId?: string; signatureStatus: string; status: string }) => (
        event.eventId === sourceId && event.signatureStatus === 'valid' && event.status === 'success'
      ))).toBe(true);
    } finally {
      if (server.listening) await new Promise<void>((resolve) => server.close(() => resolve()));
      if (previousAppMode === undefined) delete process.env.APP_MODE;
      else process.env.APP_MODE = previousAppMode;
      if (previousSessionSecret === undefined) delete process.env.SESSION_SECRET;
      else process.env.SESSION_SECRET = previousSessionSecret;
      if (previousCallbackToken === undefined) delete process.env.TICNOTE_ANALYSIS_CALLBACK_TOKEN;
      else process.env.TICNOTE_ANALYSIS_CALLBACK_TOKEN = previousCallbackToken;
    }
  });
});

describe('sqlite-backed api persistence', () => {
  it('persists assignment and offline renewal mutations across repository reload', async () => {
    const previousSqlite = process.env.SERVER_SQLITE_FILE;
    const previousJson = process.env.SERVER_DATA_FILE;
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'laoyou-vip-api-sqlite-'));
    const file = path.join(dir, 'trial.sqlite');
    process.env.SERVER_SQLITE_FILE = file;
    delete process.env.SERVER_DATA_FILE;

    const app = createServerApp();
    server = createServer(app.handle);
    await listen(server);

    try {
      const bossToken = await login('boss', 'u-boss');
      const managerToken = await login('store_manager', 'u-manager-1');
      const financeToken = await login('finance');

      const memberships = await api('/api/memberships', { headers: { authorization: `Bearer ${bossToken}` } });
      const customers = await api('/api/customers', { headers: { authorization: `Bearer ${bossToken}` } });
      const membership = memberships.body.data.find((item: { storeId: string; customerId: string }) => {
        const customer = customers.body.data.find((row: { id: string; vipLevel: string }) => row.id === item.customerId);
        return item.storeId === 'store-001' && customer?.vipLevel !== '非VIP';
      });
      expect(membership).toBeTruthy();
      const customer = customers.body.data.find((item: { id: string; salesId?: string }) => item.id === membership.customerId);
      expect(customer).toBeTruthy();

      const targetSalesId = customer.salesId === 'u-sales-2' ? 'u-sales-1' : 'u-sales-2';
      const assigned = await api(`/api/customers/${customer.id}/assign`, {
        method: 'POST',
        headers: { authorization: `Bearer ${managerToken}` },
        body: JSON.stringify({ salesId: targetSalesId, reason: 'SQLite持久化验证：店长重新分配专属销售' })
      });
      expect(assigned.status).toBe(200);
      expect(assigned.body.data.customer.salesId).toBe(targetSalesId);

      const payment = await api('/api/payments', {
        method: 'POST',
        headers: { authorization: `Bearer ${bossToken}` },
        body: JSON.stringify({
          customerId: customer.id,
          membershipId: membership.id,
          productName: `${membership.membershipName} SQLite线下续费`,
          amount: 1888,
          paymentChannel: 'offline_transfer'
        })
      });
      expect(payment.status).toBe(200);
      expect(payment.body.data.paymentStatus).toBe('offline_pending_confirm');

      const confirmed = await api(`/api/payments/${payment.body.data.id}/confirm-offline`, {
        method: 'POST',
        headers: { authorization: `Bearer ${financeToken}` }
      });
      expect(confirmed.status).toBe(200);
      expect(confirmed.body.data.paymentStatus).toBe('success');

      const manualCustomer = await api('/api/customers', {
        method: 'POST',
        headers: { authorization: `Bearer ${bossToken}` },
        body: JSON.stringify({
          id: 'customer-sqlite-manual-import-001',
          name: 'SQLite手工导入客户',
          phone: '13991000001',
          storeId: 'store-001',
          salesId: 'u-sales-1',
          source: '手动录入',
          tags: ['SQLite导入验证'],
          vipLevel: '非VIP',
          isEnterprise: false,
          totalSpend: 0,
          consumeCount: 0,
          avgOrderAmount: 0
        })
      });
      expect(manualCustomer.status).toBe(200);

      const crmImport = await api('/api/crm/upload', {
        method: 'POST',
        headers: { authorization: `Bearer ${bossToken}` },
        body: JSON.stringify({
          fileName: 'sqlite-crm-import.csv',
          rows: [
            { 姓名: 'SQLite手工导入客户', 手机号: '13991000001', 会员编号: 'SQLITE-M001', 门店ID: 'store-001', 会员等级: '金卡' }
          ]
        })
      });
      expect(crmImport.status).toBe(200);
      expect(crmImport.body.data.successCount).toBe(1);

      const posImport = await api('/api/pos/upload', {
        method: 'POST',
        headers: { authorization: `Bearer ${bossToken}` },
        body: JSON.stringify({
          fileName: 'sqlite-pos-import.csv',
          rows: [
            { 订单号: 'SQLITE-POS-001', 手机号: '13991000001', 门店ID: 'store-001', 消费时间: '2026-06-05 18:00:00', 消费金额: '199', 实付金额: '188', 菜品明细: '测试披萨*1*188', 支付方式: '现金' }
          ]
        })
      });
      expect(posImport.status).toBe(200);
      expect(posImport.body.data.successCount).toBe(1);

      const bootstrapCrmImport = await api('/api/crm/upload', {
        method: 'POST',
        headers: { authorization: `Bearer ${bossToken}` },
        body: JSON.stringify({
          fileName: 'sqlite-crm-bootstrap-import.csv',
          createMissingCustomers: true,
          rows: [
            { 姓名: 'SQLite自动建档客户', 手机号: '139 9100 0020', 会员编号: 'SQLITE-M020', 门店ID: 'store-001', 会员等级: '金卡', 标签: 'CRM重点客户', 储值余额: '21000', 积分: '500', 券包数量: '3' }
          ]
        })
      });
      expect(bootstrapCrmImport.status).toBe(200);
      expect(bootstrapCrmImport.body.data.successCount).toBe(1);
      expect(bootstrapCrmImport.body.data.createdCustomerCount).toBe(1);
      expect(bootstrapCrmImport.body.data.pendingCustomerCount).toBe(0);

      const bootstrapPosImport = await api('/api/pos/upload', {
        method: 'POST',
        headers: { authorization: `Bearer ${bossToken}` },
        body: JSON.stringify({
          fileName: 'sqlite-pos-bootstrap-import.csv',
          rows: [
            { 订单号: 'SQLITE-POS-020', 手机号: '139-9100-0020', 门店ID: 'store-001', 消费时间: '2026-06-05 19:00:00', 消费金额: '108', 实付金额: '98', 菜品明细: '自动建档测试披萨*1*98', 支付方式: '现金' }
          ]
        })
      });
      expect(bootstrapPosImport.status).toBe(200);
      expect(bootstrapPosImport.body.data.successCount).toBe(1);

      const sqlite = await import('node:sqlite') as unknown as {
        DatabaseSync: new (filename: string) => {
          prepare: (sql: string) => { get: (...params: unknown[]) => unknown };
          close: () => void;
        };
      };
      const sqliteDb = new sqlite.DatabaseSync(file);
      try {
        const assignedCustomer = sqliteDb.prepare('select sales_id from customers where id = ?').get(customer.id) as { sales_id?: string } | undefined;
        expect(assignedCustomer?.sales_id).toBe(targetSalesId);

        const transferCount = sqliteDb.prepare('select count(*) as count from customer_transfers where customer_id = ? and to_sales_id = ?').get(customer.id, targetSalesId) as { count?: number } | undefined;
        expect(Number(transferCount?.count || 0)).toBeGreaterThan(0);

        const acceptanceTaskCount = sqliteDb.prepare(`
          select count(*) as count from follow_tasks
          where customer_id = ? and assigned_sales_id = ? and source = ?
        `).get(customer.id, targetSalesId, '老板或店长指派') as { count?: number } | undefined;
        expect(Number(acceptanceTaskCount?.count || 0)).toBeGreaterThan(0);

        const paymentRow = sqliteDb.prepare('select payment_status from payment_orders where id = ?').get(payment.body.data.id) as { payment_status?: string } | undefined;
        expect(paymentRow?.payment_status).toBe('success');

        const membershipRow = sqliteDb.prepare('select status from memberships where id = ?').get(membership.id) as { status?: string } | undefined;
        expect(membershipRow?.status).toBe('renewed');

        const manualCustomerRow = sqliteDb.prepare('select member_id, total_spend, consume_count, crm_status from customers where id = ?').get('customer-sqlite-manual-import-001') as { member_id?: string; total_spend?: number; consume_count?: number; crm_status?: string } | undefined;
        expect(manualCustomerRow?.member_id).toBe('SQLITE-M001');
        expect(Number(manualCustomerRow?.total_spend || 0)).toBe(188);
        expect(Number(manualCustomerRow?.consume_count || 0)).toBe(1);
        expect(manualCustomerRow?.crm_status).toBe('已同步');

        const crmMemberRow = sqliteDb.prepare('select customer_id from crm_members where member_no = ?').get('SQLITE-M001') as { customer_id?: string } | undefined;
        expect(crmMemberRow?.customer_id).toBe('customer-sqlite-manual-import-001');

        const posOrderRow = sqliteDb.prepare('select customer_id, paid_amount from pos_orders where order_no = ? and store_id = ?').get('SQLITE-POS-001', 'store-001') as { customer_id?: string; paid_amount?: number } | undefined;
        expect(posOrderRow?.customer_id).toBe('customer-sqlite-manual-import-001');
        expect(Number(posOrderRow?.paid_amount || 0)).toBe(188);

        const autoCustomerRow = sqliteDb.prepare('select id, phone, member_id, stored_value_balance, points, coupon_count, vip_level, crm_status from customers where member_id = ?').get('SQLITE-M020') as { id?: string; phone?: string; member_id?: string; stored_value_balance?: number; points?: number; coupon_count?: number; vip_level?: string; crm_status?: string } | undefined;
        expect(autoCustomerRow?.phone).toBe('13991000020');
        expect(autoCustomerRow?.crm_status).toBe('已同步');
        expect(Number(autoCustomerRow?.stored_value_balance || 0)).toBe(21000);
        expect(Number(autoCustomerRow?.points || 0)).toBe(500);
        expect(Number(autoCustomerRow?.coupon_count || 0)).toBe(3);
        expect(autoCustomerRow?.vip_level).toBe('VIP-2W');

        const autoCrmMemberRow = sqliteDb.prepare('select customer_id from crm_members where member_no = ?').get('SQLITE-M020') as { customer_id?: string } | undefined;
        expect(autoCrmMemberRow?.customer_id).toBe(autoCustomerRow?.id);

        const autoPosOrderRow = sqliteDb.prepare('select customer_id, phone, paid_amount from pos_orders where order_no = ? and store_id = ?').get('SQLITE-POS-020', 'store-001') as { customer_id?: string; phone?: string; paid_amount?: number } | undefined;
        expect(autoPosOrderRow?.customer_id).toBe(autoCustomerRow?.id);
        expect(autoPosOrderRow?.phone).toBe('13991000020');
        expect(Number(autoPosOrderRow?.paid_amount || 0)).toBe(98);

        const paymentTimelineCount = sqliteDb.prepare('select count(*) as count from interactions where related_id = ?').get(payment.body.data.id) as { count?: number } | undefined;
        expect(Number(paymentTimelineCount?.count || 0)).toBeGreaterThan(0);
      } finally {
        sqliteDb.close();
      }

      const systemStatus = await api('/api/system/status', { headers: { authorization: `Bearer ${bossToken}` } });
      expect(systemStatus.status).toBe(200);
      expect(systemStatus.body.data.storageBackend).toBe('sqlite');
      expect(systemStatus.body.data.storageHealth.ok).toBe(true);
      expect(systemStatus.body.data.storageHealth.foreignKeyViolationCount).toBe(0);
      expect(systemStatus.body.data.storageHealth.coreTableCounts.customers).toBeGreaterThan(0);
      expect(systemStatus.body.data.storageHealth.coreTableCounts.payment_orders).toBeGreaterThan(0);
      expect(systemStatus.body.data.storageHealth.snapshotUpdatedAt).toBeTruthy();
      expect(systemStatus.body.data.businessReadRepository.backend).toBe('sqlite');
      expect(systemStatus.body.data.businessWriteRepository.backend).toBe('sqlite');
      expect(systemStatus.body.data.businessWriteRepository.coreBatchWrites).toBe(true);
      const workflowControls = systemStatus.body.data.coreWorkflowControls as Array<{ id: string; backendEnforced: boolean; protectedRules: string[]; auditAction: string; persistenceBoundary: string }>;
      expect(workflowControls.map((item) => item.id).sort()).toEqual(['assignment', 'membership', 'payment', 'task']);
      expect(workflowControls.every((item) => item.backendEnforced && item.protectedRules.length > 0 && item.auditAction && item.persistenceBoundary)).toBe(true);
      expect(systemStatus.body.data.productionReadiness.items.some((item: { id: string; status: string }) => item.id === 'core-workflow-controls' && item.status === 'pass')).toBe(true);
      expect(systemStatus.body.data.productionReadiness.items.length).toBeGreaterThan(0);
      expect(systemStatus.body.data.productionReadiness.warningCount + systemStatus.body.data.productionReadiness.blockerCount).toBeGreaterThan(0);
      expect(systemStatus.body.data.goLiveChecklist.items.some((item: { id: string; command?: string }) => item.id === 'local-go-live-check' && item.command === 'npm run go-live:check')).toBe(true);
      expect(systemStatus.body.data.goLiveChecklist.items.some((item: { id: string; status: string }) => item.id === 'postgres-target-rehearsal' && item.status === 'external_required')).toBe(true);
      expect(systemStatus.body.data.goLiveChecklist.externalRequiredCount).toBeGreaterThan(0);

      await new Promise<void>((resolve) => server.close(() => resolve()));
      const restored = createRepository();

      expect(restored.customers.find((item) => item.id === customer.id)?.salesId).toBe(targetSalesId);
      expect(restored.customers.some((item) => item.memberId === 'SQLITE-M020' && item.phone === '13991000020' && item.crmStatus === '已同步')).toBe(true);
      const restoredAutoCustomer = restored.customers.find((item) => item.memberId === 'SQLITE-M020');
      expect(restored.crmMembers.some((item) => item.memberNo === 'SQLITE-M020' && item.customerId === restoredAutoCustomer?.id)).toBe(true);
      expect(restored.posOrders.some((item) => item.orderNo === 'SQLITE-POS-020' && item.customerId === restoredAutoCustomer?.id && item.paidAmount === 98)).toBe(true);
      expect(
        restored.followTasks.some(
          (task) => task.customerId === customer.id && task.assignedSalesId === targetSalesId && task.source === '老板或店长指派'
        )
      ).toBe(true);
      expect(restored.memberships.find((item) => item.id === membership.id)?.status).toBe('renewed');
      expect(restored.paymentOrders.find((item) => item.id === payment.body.data.id)?.paymentStatus).toBe('success');
      expect(restored.interactions.some((item) => item.customerId === customer.id && item.relatedId === payment.body.data.id)).toBe(true);
      expect(restored.operationAudits.some((item) => item.targetId === payment.body.data.id && item.action === '支付成功并续费')).toBe(true);
      expect(restored.customers.find((item) => item.id === 'customer-sqlite-manual-import-001')?.totalSpend).toBe(188);
      expect(restored.crmMembers.some((item) => item.memberNo === 'SQLITE-M001' && item.customerId === 'customer-sqlite-manual-import-001')).toBe(true);
      expect(restored.posOrders.some((item) => item.orderNo === 'SQLITE-POS-001' && item.customerId === 'customer-sqlite-manual-import-001')).toBe(true);
    } finally {
      if (server.listening) await new Promise<void>((resolve) => server.close(() => resolve()));
      if (previousSqlite === undefined) delete process.env.SERVER_SQLITE_FILE;
      else process.env.SERVER_SQLITE_FILE = previousSqlite;
      if (previousJson === undefined) delete process.env.SERVER_DATA_FILE;
      else process.env.SERVER_DATA_FILE = previousJson;
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });

  it('reads audit and provider evidence directly from sqlite business tables', async () => {
    const previousSqlite = process.env.SERVER_SQLITE_FILE;
    const previousJson = process.env.SERVER_DATA_FILE;
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'laoyou-vip-api-sqlite-readmodel-'));
    const file = path.join(dir, 'trial.sqlite');
    process.env.SERVER_SQLITE_FILE = file;
    delete process.env.SERVER_DATA_FILE;

    const app = createServerApp();
    server = createServer(app.handle);
    await listen(server);

    try {
      const bossToken = await login('boss', 'u-boss');
      const sqlite = await import('node:sqlite') as unknown as {
        DatabaseSync: new (filename: string) => {
          prepare: (sql: string) => {
            run: (...params: unknown[]) => void;
            get: (...params: unknown[]) => unknown;
          };
          close: () => void;
        };
      };
      const sqliteDb = new sqlite.DatabaseSync(file);
      try {
        sqliteDb.prepare(`
          insert into operation_audits(
            id, tenant_id, module, action, operator_id, operator_name,
            operator_role, operator_role_name, store_id, target_type, target_id,
            target_name, before_value, after_value, summary, result, ip, user_agent, created_at
          ) values(?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        `).run(
          'audit-sqlite-readmodel-001',
          'tenant-laoyou',
          '系统配置',
          'SQLite表级审计读取',
          'u-boss',
          '林总',
          'boss',
          '老板 / 管理员',
          null,
          '系统',
          'sqlite-readmodel',
          'SQLite读模型',
          null,
          null,
          '这条审计只写入SQLite业务表，不在内存快照中',
          '成功',
          '203.0.113.55',
          'SQLiteReadModel/1.0',
          '2026-05-31 11:20:00'
        );
        sqliteDb.prepare(`
          insert into provider_request_logs(
            id, tenant_id, provider, direction, operation, endpoint, method,
            status, http_status, request_id, trace_id, duration_ms, request_summary,
            response_summary, error_message, created_at
          ) values(?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        `).run(
          'provider-req-sqlite-readmodel-001',
          'tenant-laoyou',
          'POS',
          'outbound',
          'SQLite表级请求读取',
          'POS消费订单同步',
          'POST',
          'success',
          200,
          'REQ-SQLITE-READMODEL',
          'trace-sqlite-readmodel',
          35,
          '这条请求日志只写入SQLite业务表',
          '读取成功',
          null,
          '2026-05-31 11:21:00'
        );
        sqliteDb.prepare(`
          insert into provider_callback_events(
            id, tenant_id, provider, event_type, event_id, related_id, status,
            signature_status, raw_payload_masked, processed_at, error_message
          ) values(?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        `).run(
          'provider-callback-sqlite-readmodel-001',
          'tenant-laoyou',
          '短信',
          'sms_status',
          'SMS-SQLITE-READMODEL',
          'sms-sqlite-readmodel',
          'success',
          'valid',
          '{"messageId":"SMS-SQLITE-READMODEL","phone":"139****7788"}',
          '2026-05-31 11:22:00',
          null
        );
        sqliteDb.prepare(`
          insert into data_mapping_versions(
            id, tenant_id, provider, version, mapping_rules_json, change_summary,
            created_by, created_at, active
          ) values(?, ?, ?, ?, ?, ?, ?, ?, ?)
        `).run(
          'mapping-version-sqlite-readmodel-001',
          'tenant-laoyou',
          'CRM',
          99,
          JSON.stringify([{ id: 'map-readmodel', sourceField: 'crm_mobile', targetField: 'phone', required: true }]),
          'SQLite表级字段映射读取',
          'u-boss',
          '2026-05-31 11:23:00',
          1
        );
      } finally {
        sqliteDb.close();
      }

      const audits = await api('/api/audits?keyword=SQLite%E8%A1%A8%E7%BA%A7%E5%AE%A1%E8%AE%A1%E8%AF%BB%E5%8F%96', {
        headers: { authorization: `Bearer ${bossToken}` }
      });
      expect(audits.status).toBe(200);
      expect(audits.body.data.some((item: { id: string }) => item.id === 'audit-sqlite-readmodel-001')).toBe(true);

      const providerRequests = await api('/api/integrations/provider-requests?provider=POS', {
        headers: { authorization: `Bearer ${bossToken}` }
      });
      expect(providerRequests.status).toBe(200);
      expect(providerRequests.body.data.some((item: { id: string; operation: string }) => item.id === 'provider-req-sqlite-readmodel-001' && item.operation === 'SQLite表级请求读取')).toBe(true);

      const callbackEvents = await api('/api/integrations/callback-events?provider=%E7%9F%AD%E4%BF%A1', {
        headers: { authorization: `Bearer ${bossToken}` }
      });
      expect(callbackEvents.status).toBe(200);
      expect(callbackEvents.body.data.some((item: { id: string; eventId: string }) => item.id === 'provider-callback-sqlite-readmodel-001' && item.eventId === 'SMS-SQLITE-READMODEL')).toBe(true);

      const mappingVersions = await api('/api/integrations/mapping-versions?provider=CRM', {
        headers: { authorization: `Bearer ${bossToken}` }
      });
      expect(mappingVersions.status).toBe(200);
      expect(mappingVersions.body.data.some((item: { id: string; version: number; changeSummary: string }) => item.id === 'mapping-version-sqlite-readmodel-001' && item.version === 99 && item.changeSummary === 'SQLite表级字段映射读取')).toBe(true);
    } finally {
      if (server.listening) await new Promise<void>((resolve) => server.close(() => resolve()));
      if (previousSqlite === undefined) delete process.env.SERVER_SQLITE_FILE;
      else process.env.SERVER_SQLITE_FILE = previousSqlite;
      if (previousJson === undefined) delete process.env.SERVER_DATA_FILE;
      else process.env.SERVER_DATA_FILE = previousJson;
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });

  it('reads core operations lists directly from sqlite business tables', async () => {
    const previousSqlite = process.env.SERVER_SQLITE_FILE;
    const previousJson = process.env.SERVER_DATA_FILE;
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'laoyou-vip-api-sqlite-core-readmodel-'));
    const file = path.join(dir, 'trial.sqlite');
    process.env.SERVER_SQLITE_FILE = file;
    delete process.env.SERVER_DATA_FILE;

    const app = createServerApp();
    server = createServer(app.handle);
    await listen(server);

    try {
      const bossToken = await login('boss', 'u-boss');
      const node = app.db.followNodes[0];
      if (!node) throw new Error('缺少服务节点测试种子');

      const sqlite = await import('node:sqlite') as unknown as {
        DatabaseSync: new (filename: string) => {
          prepare: (sql: string) => { run: (...params: unknown[]) => void };
          close: () => void;
        };
      };

      const insertCustomer = (sqliteDb: InstanceType<typeof sqlite.DatabaseSync>) => {
        sqliteDb.prepare(`
          insert or ignore into customers(
            id, tenant_id, store_id, sales_id, name, phone, member_id, external_user_id, source,
            vip_level, manual_vip_level, risk_level, is_enterprise, company_name, total_spend,
            consume_count, avg_order_amount, stored_value_balance, points, coupon_count,
            recent_consume_at, wecom_added_at, crm_status, wecom_status, profile_json,
            preference_json, tags_json, created_at, updated_at
          ) values(?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        `).run(
          'customer-sqlite-core-readmodel-001',
          'tenant-laoyou',
          'store-001',
          'u-sales-1',
          'SQLite表级运营客户',
          '13900009999',
          'MBR-SQLITE-CORE',
          'ext-sqlite-core',
          'SQLite业务表直写',
          'VIP-5W',
          null,
          '中风险',
          0,
          null,
          58600,
          36,
          1628,
          3200,
          1888,
          4,
          '2026-05-25 18:30:00',
          '2026-05-20 12:00:00',
          '已同步',
          '已绑定',
          JSON.stringify({ gender: '女', birthday: '1988-06-08', familyBirthdays: [], attachmentUrls: [], importantRemark: '只存在于SQLite业务表' }),
          JSON.stringify({ taste: ['芝士'], allergies: [], avoidFood: [], seatPreference: '靠窗', favoriteDishes: ['榴莲披萨'], companions: [], serviceRequests: [] }),
          JSON.stringify(['SQLite直读', '高价值客户']),
          '2026-05-31 12:00:00',
          '2026-05-31 12:00:00'
        );
      };

      const sqliteDb = new sqlite.DatabaseSync(file);
      try {
        insertCustomer(sqliteDb);
        sqliteDb.prepare(`
          insert into follow_nodes(
            id, tenant_id, name, type, trigger_condition, trigger_days, enabled,
            remind_time, default_channel, script_template_id, auto_generate_task,
            required, allow_skip, need_manager_audit, need_ai_suggestion, updated_at
          ) values(?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        `).run(
          'node-sqlite-core-readmodel-001',
          'tenant-laoyou',
          'SQLite表级服务节点',
          '手动任务',
          'SQLite业务表直写节点',
          0,
          1,
          '18:00',
          '企业微信',
          'script-sqlite-core-readmodel-001',
          1,
          1,
          1,
          0,
          1,
          '2026-05-31 12:00:30'
        );
        sqliteDb.prepare(`
          insert into script_templates(
            id, tenant_id, name, node_id, vip_levels_json, channel, content,
            variables_json, scene, provider_template_code, sign_name, audit_status,
            allow_sales_edit, need_manager_audit, enabled, usage_count, reply_rate, updated_at
          ) values(?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        `).run(
          'script-sqlite-core-readmodel-001',
          'tenant-laoyou',
          'SQLite表级续费话术',
          'node-sqlite-core-readmodel-001',
          JSON.stringify(['VIP-5W']),
          '企业微信',
          '{客户名}您好，这是SQLite表级话术模板。',
          JSON.stringify(['客户名']),
          '会员到期提醒',
          null,
          null,
          '审核通过',
          1,
          0,
          1,
          7,
          42,
          '2026-05-31 12:00:40'
        );
        sqliteDb.prepare(`
          insert into knowledge_items(
            id, tenant_id, category, title, content, source, status, applicable_node,
            applicable_vip_levels_json, applicable_stores_json, tags_json, usage_count,
            updated_at, meta_json
          ) values(?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        `).run(
          'knowledge-sqlite-core-readmodel-001',
          'tenant-laoyou',
          '销售SOP知识库',
          'SQLite知识检索规则',
          'SQLite知识用于验证AI知识库可以从业务表直接读取。',
          '运营录入',
          '已启用',
          'node-sqlite-core-readmodel-001',
          JSON.stringify(['VIP-5W']),
          JSON.stringify(['store-001']),
          JSON.stringify(['SQLite知识', '续费']),
          11,
          '2026-05-31 12:00:50',
          JSON.stringify({ source: 'sqlite-direct-table' })
        );
        sqliteDb.prepare(`
          insert into sms_templates(
            id, tenant_id, template_name, provider_template_code, scene, content,
            variables_json, sign_name, audit_status, enabled, created_at, updated_at
          ) values(?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        `).run(
          'sms-template-sqlite-core-readmodel-001',
          'tenant-laoyou',
          'SQLite表级短信模板',
          'SMS_SQLITE_CORE',
          '支付链接发送',
          '{客户名}您好，您的续费链接已生成。',
          JSON.stringify(['客户名']),
          '老友批萨',
          '审核通过',
          1,
          '2026-05-31 12:00:55',
          '2026-05-31 12:00:55'
        );
        sqliteDb.prepare(`
          insert into follow_tasks(
            id, tenant_id, customer_id, node_id, source, status, due_at, created_at, completed_at,
            assigned_sales_id, store_id, priority, last_interaction_summary, recommended_script_id,
            membership_id, payment_order_id, sms_template_id, result, remark, idempotency_key
          ) values(?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        `).run(
          'task-sqlite-core-readmodel-001',
          'tenant-laoyou',
          'customer-sqlite-core-readmodel-001',
          'node-sqlite-core-readmodel-001',
          '销售手动创建',
          '待跟进',
          '2026-05-31 18:00:00',
          '2026-05-31 12:01:00',
          null,
          'u-sales-1',
          'store-001',
          '高',
          'SQLite表级运营任务，只写业务表',
          'script-sqlite-core-readmodel-001',
          null,
          null,
          'sms-template-sqlite-core-readmodel-001',
          null,
          '需要今天跟进',
          'sqlite-core-task-readmodel'
        );
        sqliteDb.prepare(`
          insert into memberships(
            id, tenant_id, customer_id, membership_type, membership_name, vip_level,
            start_at, expire_at, status, benefits_json, auto_remind, last_renew_at,
            assigned_sales_id, store_id, created_at, updated_at
          ) values(?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        `).run(
          'membership-sqlite-core-readmodel-001',
          'tenant-laoyou',
          'customer-sqlite-core-readmodel-001',
          '年度权益包',
          'SQLite表级权益包',
          'VIP-5W',
          '2026-01-01 00:00:00',
          '2026-06-07 23:59:59',
          'expiring',
          JSON.stringify([]),
          1,
          null,
          'u-sales-1',
          'store-001',
          '2026-05-31 12:02:00',
          '2026-05-31 12:02:00'
        );
      } finally {
        sqliteDb.close();
      }

      const tasks = await api('/api/follow-tasks?keyword=SQLite%E8%A1%A8%E7%BA%A7%E8%BF%90%E8%90%A5%E5%AE%A2%E6%88%B7', {
        headers: { authorization: `Bearer ${bossToken}` }
      });
      expect(tasks.status).toBe(200);
      expect(tasks.body.data.some((item: { id: string }) => item.id === 'task-sqlite-core-readmodel-001')).toBe(true);

      const memberships = await api('/api/memberships?keyword=SQLite%E8%A1%A8%E7%BA%A7%E6%9D%83%E7%9B%8A%E5%8C%85', {
        headers: { authorization: `Bearer ${bossToken}` }
      });
      expect(memberships.status).toBe(200);
      expect(memberships.body.data.some((item: { id: string }) => item.id === 'membership-sqlite-core-readmodel-001')).toBe(true);

      const followNodes = await api('/api/follow-nodes', {
        headers: { authorization: `Bearer ${bossToken}` }
      });
      expect(followNodes.status).toBe(200);
      expect(followNodes.body.data.some((item: { id: string; name: string }) => item.id === 'node-sqlite-core-readmodel-001' && item.name === 'SQLite表级服务节点')).toBe(true);

      const scriptTemplates = await api('/api/script-templates', {
        headers: { authorization: `Bearer ${bossToken}` }
      });
      expect(scriptTemplates.status).toBe(200);
      expect(scriptTemplates.body.data.some((item: { id: string; name: string }) => item.id === 'script-sqlite-core-readmodel-001' && item.name === 'SQLite表级续费话术')).toBe(true);

      const scriptPreview = await api('/api/script-templates/script-sqlite-core-readmodel-001/preview?customerId=customer-sqlite-core-readmodel-001', {
        headers: { authorization: `Bearer ${bossToken}` }
      });
      expect(scriptPreview.status).toBe(200);
      expect(scriptPreview.body.data).toContain('SQLite表级运营客户');

      const knowledgeItems = await api('/api/knowledge-items?keyword=SQLite%E7%9F%A5%E8%AF%86', {
        headers: { authorization: `Bearer ${bossToken}` }
      });
      expect(knowledgeItems.status).toBe(200);
      expect(knowledgeItems.body.data.some((item: { id: string; title: string }) => item.id === 'knowledge-sqlite-core-readmodel-001' && item.title === 'SQLite知识检索规则')).toBe(true);

      const knowledgeRetrieve = await api('/api/knowledge-items/retrieve?query=SQLite%E7%9F%A5%E8%AF%86&customerId=customer-sqlite-core-readmodel-001', {
        headers: { authorization: `Bearer ${bossToken}` }
      });
      expect(knowledgeRetrieve.status).toBe(200);
      expect(knowledgeRetrieve.body.data.some((item: { id: string }) => item.id === 'knowledge-sqlite-core-readmodel-001')).toBe(true);

      const smsTemplates = await api('/api/sms/templates', {
        headers: { authorization: `Bearer ${bossToken}` }
      });
      expect(smsTemplates.status).toBe(200);
      expect(smsTemplates.body.data.some((item: { id: string; templateName: string }) => item.id === 'sms-template-sqlite-core-readmodel-001' && item.templateName === 'SQLite表级短信模板')).toBe(true);

      const createNodeAfterDirectTableWrites = await api('/api/follow-nodes', {
        method: 'POST',
        headers: { authorization: `Bearer ${bossToken}` },
        body: JSON.stringify({
          id: 'node-sqlite-post-persist-001',
          name: 'SQLite写请求后保留节点',
          type: '手动任务',
          triggerCondition: '验证POST持久化不会覆盖直写业务表',
          triggerDays: 0,
          enabled: true,
          remindTime: '18:00',
          defaultChannel: '企业微信',
          autoGenerateTask: false,
          required: false,
          allowSkip: true,
          needManagerAudit: false,
          needAiSuggestion: true
        })
      });
      expect(createNodeAfterDirectTableWrites.status).toBe(200);

      const nodeTableWriteDb = new sqlite.DatabaseSync(file);
      try {
        const row = nodeTableWriteDb.prepare('select name, enabled from follow_nodes where id = ?').get('node-sqlite-post-persist-001') as { name?: string; enabled?: number } | undefined;
        expect(row?.name).toBe('SQLite写请求后保留节点');
        expect(row?.enabled).toBe(1);
      } finally {
        nodeTableWriteDb.close();
      }

      const patchNodeTableWrite = await api('/api/follow-nodes/node-sqlite-post-persist-001', {
        method: 'PATCH',
        headers: { authorization: `Bearer ${bossToken}` },
        body: JSON.stringify({
          name: 'SQLite API更新后节点',
          triggerDays: 3,
          enabled: false
        })
      });
      expect(patchNodeTableWrite.status).toBe(200);

      const nodePatchTableWriteDb = new sqlite.DatabaseSync(file);
      try {
        const row = nodePatchTableWriteDb.prepare('select name, trigger_days, enabled from follow_nodes where id = ?').get('node-sqlite-post-persist-001') as { name?: string; trigger_days?: number; enabled?: number } | undefined;
        expect(row?.name).toBe('SQLite API更新后节点');
        expect(row?.trigger_days).toBe(3);
        expect(row?.enabled).toBe(0);
      } finally {
        nodePatchTableWriteDb.close();
      }

      const createScriptTableWrite = await api('/api/script-templates', {
        method: 'POST',
        headers: { authorization: `Bearer ${bossToken}` },
        body: JSON.stringify({
          id: 'script-sqlite-post-upsert-001',
          name: 'SQLite API话术表级写入',
          vipLevels: ['VIP-5W'],
          channel: '企业微信',
          content: '{客户名}您好，这是API写入业务表的话术。',
          variables: ['客户名'],
          scene: '会员到期提醒',
          allowSalesEdit: true,
          needManagerAudit: false,
          enabled: true,
          usageCount: 2,
          replyRate: 10
        })
      });
      expect(createScriptTableWrite.status).toBe(200);

      const patchScriptTableWrite = await api('/api/script-templates/script-sqlite-post-upsert-001', {
        method: 'PATCH',
        headers: { authorization: `Bearer ${bossToken}` },
        body: JSON.stringify({
          name: 'SQLite API话术表级更新',
          replyRate: 28
        })
      });
      expect(patchScriptTableWrite.status).toBe(200);

      const scriptTableWriteDb = new sqlite.DatabaseSync(file);
      try {
        const row = scriptTableWriteDb.prepare('select name, reply_rate, enabled from script_templates where id = ?').get('script-sqlite-post-upsert-001') as { name?: string; reply_rate?: number; enabled?: number } | undefined;
        expect(row?.name).toBe('SQLite API话术表级更新');
        expect(row?.reply_rate).toBe(28);
        expect(row?.enabled).toBe(1);
      } finally {
        scriptTableWriteDb.close();
      }

      const disableScriptTableWrite = await api('/api/script-templates/script-sqlite-post-upsert-001/disable', {
        method: 'POST',
        headers: { authorization: `Bearer ${bossToken}` }
      });
      expect(disableScriptTableWrite.status).toBe(200);

      const disabledScriptTableWriteDb = new sqlite.DatabaseSync(file);
      try {
        const row = disabledScriptTableWriteDb.prepare('select enabled from script_templates where id = ?').get('script-sqlite-post-upsert-001') as { enabled?: number } | undefined;
        expect(row?.enabled).toBe(0);
      } finally {
        disabledScriptTableWriteDb.close();
      }

      const createKnowledgeTableWrite = await api('/api/knowledge-items', {
        method: 'POST',
        headers: { authorization: `Bearer ${bossToken}` },
        body: JSON.stringify({
          id: 'knowledge-sqlite-post-upsert-001',
          category: '销售SOP知识库',
          title: 'SQLite API知识表级写入',
          content: '用于验证AI知识库新增接口会直接写入SQLite业务表。',
          source: '运营录入',
          status: '已启用',
          applicableNode: 'node-sqlite-post-persist-001',
          applicableVipLevels: ['VIP-5W'],
          applicableStores: ['store-001'],
          tags: ['SQLite API', '知识库'],
          usageCount: 5
        })
      });
      expect(createKnowledgeTableWrite.status).toBe(200);
      expect(createKnowledgeTableWrite.body.data.status).toBe('待审核');

      const approveKnowledgeTableWrite = await api('/api/knowledge-items/knowledge-sqlite-post-upsert-001/review', {
        method: 'POST',
        headers: { authorization: `Bearer ${bossToken}` },
        body: JSON.stringify({ decision: 'approve', comment: 'SQLite知识表级审核通过。' })
      });
      expect(approveKnowledgeTableWrite.status).toBe(200);

      const patchKnowledgeTableWrite = await api('/api/knowledge-items/knowledge-sqlite-post-upsert-001', {
        method: 'PATCH',
        headers: { authorization: `Bearer ${bossToken}` },
        body: JSON.stringify({
          title: 'SQLite API知识表级更新',
          usageCount: 9
        })
      });
      expect(patchKnowledgeTableWrite.status).toBe(200);

      const knowledgeTableWriteDb = new sqlite.DatabaseSync(file);
      try {
        const row = knowledgeTableWriteDb.prepare('select title, usage_count, status, version, revision, reviewer_id from knowledge_items where id = ?').get('knowledge-sqlite-post-upsert-001') as { title?: string; usage_count?: number; status?: string; version?: string; revision?: number; reviewer_id?: string } | undefined;
        expect(row?.title).toBe('SQLite API知识表级更新');
        expect(row?.usage_count).toBe(9);
        expect(row?.status).toBe('待审核');
        expect(row?.version).toMatch(/^v/);
        expect(Number(row?.revision)).toBeGreaterThan(1);
        expect(row?.reviewer_id).toBe('u-boss');
      } finally {
        knowledgeTableWriteDb.close();
      }

      const disableKnowledgeTableWrite = await api('/api/knowledge-items/knowledge-sqlite-post-upsert-001/disable', {
        method: 'POST',
        headers: { authorization: `Bearer ${bossToken}` }
      });
      expect(disableKnowledgeTableWrite.status).toBe(200);

      const disabledKnowledgeTableWriteDb = new sqlite.DatabaseSync(file);
      try {
        const row = disabledKnowledgeTableWriteDb.prepare('select status from knowledge_items where id = ?').get('knowledge-sqlite-post-upsert-001') as { status?: string } | undefined;
        expect(row?.status).toBe('已停用');
      } finally {
        disabledKnowledgeTableWriteDb.close();
      }

      const customersAfterWrite = await api('/api/customers?keyword=SQLite%E8%A1%A8%E7%BA%A7%E8%BF%90%E8%90%A5%E5%AE%A2%E6%88%B7', {
        headers: { authorization: `Bearer ${bossToken}` }
      });
      expect(customersAfterWrite.status).toBe(200);
      expect(customersAfterWrite.body.data.some((item: { id: string }) => item.id === 'customer-sqlite-core-readmodel-001')).toBe(true);

      const templatesAfterWrite = await api('/api/script-templates', {
        headers: { authorization: `Bearer ${bossToken}` }
      });
      expect(templatesAfterWrite.status).toBe(200);
      expect(templatesAfterWrite.body.data.some((item: { id: string }) => item.id === 'script-sqlite-core-readmodel-001')).toBe(true);

      const followNodesAfterWrite = await api('/api/follow-nodes', {
        headers: { authorization: `Bearer ${bossToken}` }
      });
      expect(followNodesAfterWrite.status).toBe(200);
      expect(followNodesAfterWrite.body.data.some((item: { id: string }) => item.id === 'node-sqlite-core-readmodel-001')).toBe(true);
      expect(followNodesAfterWrite.body.data.some((item: { id: string }) => item.id === 'node-sqlite-post-persist-001')).toBe(true);

      const externalUpdateDb = new sqlite.DatabaseSync(file);
      try {
        externalUpdateDb.prepare('update script_templates set usage_count = ?, updated_at = ? where id = ?')
          .run(123, '2026-05-31 12:20:00', 'script-sqlite-core-readmodel-001');
      } finally {
        externalUpdateDb.close();
      }

      const createNodeAfterExternalUpdate = await api('/api/follow-nodes', {
        method: 'POST',
        headers: { authorization: `Bearer ${bossToken}` },
        body: JSON.stringify({
          id: 'node-sqlite-post-persist-002',
          name: 'SQLite外部更新保留节点',
          type: '手动任务',
          triggerCondition: '验证POST持久化不会覆盖外部更新的同ID业务表行',
          triggerDays: 0,
          enabled: true,
          remindTime: '18:00',
          defaultChannel: '企业微信',
          autoGenerateTask: false,
          required: false,
          allowSkip: true,
          needManagerAudit: false,
          needAiSuggestion: true
        })
      });
      expect(createNodeAfterExternalUpdate.status).toBe(200);

      const templatesAfterExternalUpdate = await api('/api/script-templates', {
        headers: { authorization: `Bearer ${bossToken}` }
      });
      expect(templatesAfterExternalUpdate.status).toBe(200);
      expect(templatesAfterExternalUpdate.body.data.find((item: { id: string; usageCount: number }) => item.id === 'script-sqlite-core-readmodel-001')?.usageCount).toBe(123);

      const customers = await api('/api/customers?keyword=SQLite%E8%A1%A8%E7%BA%A7%E8%BF%90%E8%90%A5%E5%AE%A2%E6%88%B7', {
        headers: { authorization: `Bearer ${bossToken}` }
      });
      expect(customers.status).toBe(200);
      expect(customers.body.data.some((item: { id: string; name: string }) => item.id === 'customer-sqlite-core-readmodel-001' && item.name === 'SQLite表级运营客户')).toBe(true);

      const paymentDb = new sqlite.DatabaseSync(file);
      try {
        insertCustomer(paymentDb);
        paymentDb.prepare(`
          insert into payment_orders(
            id, tenant_id, customer_id, membership_id, order_type, product_name,
            amount, discount_amount, actual_amount, payment_channel, payment_status,
            payment_url, qr_code_url, transaction_no, created_at, paid_at, expired_at,
            refund_status, operator_id, store_id, remark
          ) values(?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        `).run(
          'payment-sqlite-core-readmodel-001',
          'tenant-laoyou',
          'customer-sqlite-core-readmodel-001',
          null,
          '会员续费',
          'SQLite表级续费支付订单',
          1888,
          0,
          1888,
          'wecom_payment_link',
          'pending',
          'https://pay.laoyou.example/sqlite-core',
          'https://pay.laoyou.example/sqlite-core.png',
          null,
          '2026-05-31 12:03:00',
          null,
          '2026-06-02 12:03:00',
          '无退款',
          'u-sales-1',
          'store-001',
          '只存在于SQLite业务表'
        );
      } finally {
        paymentDb.close();
      }

      const payments = await api('/api/payments?customerId=customer-sqlite-core-readmodel-001', {
        headers: { authorization: `Bearer ${bossToken}` }
      });
      expect(payments.status).toBe(200);
      expect(payments.body.data.some((item: { id: string; productName: string }) => item.id === 'payment-sqlite-core-readmodel-001' && item.productName === 'SQLite表级续费支付订单')).toBe(true);

      const smsDb = new sqlite.DatabaseSync(file);
      try {
        insertCustomer(smsDb);
        smsDb.prepare(`
          insert into sms_send_records(
            id, tenant_id, customer_id, task_id, template_id, phone_masked, content,
            variables_json, sender_id, store_id, status, provider_message_id,
            failure_reason, sent_at, delivered_at, created_at
          ) values(?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        `).run(
          'sms-sqlite-core-readmodel-001',
          'tenant-laoyou',
          'customer-sqlite-core-readmodel-001',
          null,
          null,
          '139****9999',
          'SQLite表级短信触达记录',
          JSON.stringify({ 客户名: 'SQLite表级运营客户' }),
          'u-sales-1',
          'store-001',
          'sent',
          'SMS-SQLITE-CORE',
          null,
          '2026-05-31 12:04:00',
          null,
          '2026-05-31 12:04:00'
        );
      } finally {
        smsDb.close();
      }

      const smsRecords = await api('/api/sms/records?customerId=customer-sqlite-core-readmodel-001', {
        headers: { authorization: `Bearer ${bossToken}` }
      });
      expect(smsRecords.status).toBe(200);
      expect(smsRecords.body.data.some((item: { id: string; content: string }) => item.id === 'sms-sqlite-core-readmodel-001' && item.content === 'SQLite表级短信触达记录')).toBe(true);

      const evidenceDb = new sqlite.DatabaseSync(file);
      try {
        insertCustomer(evidenceDb);
        evidenceDb.prepare(`
          insert into crm_members(
            id, tenant_id, customer_id, name, phone, member_no, member_level,
            registered_at, store_id, source, is_enterprise, company_name, tags_json,
            birthday, benefits_json, stored_card_info, history_remark, status
          ) values(?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        `).run(
          'crm-sqlite-evidence-readmodel-001',
          'tenant-laoyou',
          'customer-sqlite-core-readmodel-001',
          'SQLite表级运营客户',
          '13900009999',
          'CRM-SQLITE-EVIDENCE',
          '金卡会员',
          '2026-05-31 12:05:00',
          'store-001',
          'CRM业务表直写',
          0,
          null,
          JSON.stringify(['CRM直读']),
          '1988-06-08',
          JSON.stringify(['生日留座']),
          '储值卡余额3200',
          'SQLite CRM证据备注',
          '正常'
        );
        evidenceDb.prepare(`
          insert into pos_orders(
            id, tenant_id, order_no, customer_id, member_id, phone, store_id,
            consumed_at, amount, paid_amount, dishes_json, guest_unit_price,
            payment_method, table_no, cashier
          ) values(?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        `).run(
          'pos-sqlite-evidence-readmodel-001',
          'tenant-laoyou',
          'POS-SQLITE-EVIDENCE-001',
          'customer-sqlite-core-readmodel-001',
          'MBR-SQLITE-CORE',
          '13900009999',
          'store-001',
          '2026-05-30 19:30:00',
          268,
          258,
          JSON.stringify([{ id: 'dish-sqlite-001', name: '榴莲披萨', category: '披萨', quantity: 1, unitPrice: 188, amount: 188 }]),
          129,
          '微信支付',
          'A08',
          'SQLite收银员'
        );
        evidenceDb.prepare(`
          insert into coupons(id, tenant_id, customer_id, name, count, expire_at, status)
          values(?, ?, ?, ?, ?, ?, ?)
        `).run('coupon-sqlite-evidence-readmodel-001', 'tenant-laoyou', 'customer-sqlite-core-readmodel-001', 'SQLite生日券包', 2, '2026-06-07 23:59:59', '可用');
        evidenceDb.prepare(`
          insert into point_records(id, tenant_id, customer_id, points, type, reason, created_at)
          values(?, ?, ?, ?, ?, ?, ?)
        `).run('point-sqlite-evidence-readmodel-001', 'tenant-laoyou', 'customer-sqlite-core-readmodel-001', 188, '增加', 'SQLite积分证据', '2026-05-31 12:06:00');
        evidenceDb.prepare(`
          insert into stored_value_records(id, tenant_id, customer_id, amount, balance, type, created_at)
          values(?, ?, ?, ?, ?, ?, ?)
        `).run('stored-sqlite-evidence-readmodel-001', 'tenant-laoyou', 'customer-sqlite-core-readmodel-001', 1000, 4200, '充值', '2026-05-31 12:07:00');
        evidenceDb.prepare(`
          insert into interactions(id, tenant_id, customer_id, task_id, sales_id, channel, type, summary, content, result, related_id, created_at)
          values(?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        `).run(
          'interaction-sqlite-evidence-readmodel-001',
          'tenant-laoyou',
          'customer-sqlite-core-readmodel-001',
          'task-sqlite-core-readmodel-001',
          'u-sales-1',
          '企业微信',
          '跟进记录',
          'SQLite表级互动摘要',
          '客户确认本周末家庭聚餐',
          '成功跟进',
          null,
          '2026-05-31 12:08:00'
        );
        evidenceDb.prepare(`
          insert into wecom_messages(id, tenant_id, customer_id, sales_id, content, template_id, status, reply_content, failed_reason, sent_at, read_at, replied_at)
          values(?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        `).run(
          'wecom-sqlite-evidence-readmodel-001',
          'tenant-laoyou',
          'customer-sqlite-core-readmodel-001',
          'u-sales-1',
          'SQLite企微证据内容',
          null,
          '已回复',
          '客户回复周末到店',
          null,
          '2026-05-31 12:09:00',
          '2026-05-31 12:10:00',
          '2026-05-31 12:11:00'
        );
        evidenceDb.prepare(`
          insert into ticnote_records(
            id, tenant_id, record_id, customer_id, call_time, caller, callee,
            duration, transcript, summary, sentiment, keywords_json, next_action,
            follow_up_time, related_task_id, audio_url, sync_status
          ) values(?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        `).run(
          'ticnote-sqlite-evidence-readmodel-001',
          'tenant-laoyou',
          'TN-SQLITE-EVIDENCE-001',
          'customer-sqlite-core-readmodel-001',
          '2026-05-31 12:12:00',
          'u-sales-1',
          '13900009999',
          180,
          '客户提到孩子喜欢芝士披萨',
          'SQLite TicNote证据摘要',
          '积极',
          JSON.stringify(['芝士披萨', '家庭聚餐']),
          '周末到店前确认靠窗座位',
          '2026-06-01 18:00:00',
          'task-sqlite-core-readmodel-001',
          null,
          '已同步'
        );
      } finally {
        evidenceDb.close();
      }

      const detail = await api('/api/customers/customer-sqlite-core-readmodel-001', {
        headers: { authorization: `Bearer ${bossToken}` }
      });
      expect(detail.status).toBe(200);
      expect(detail.body.data.crmMember.id).toBe('crm-sqlite-evidence-readmodel-001');
      expect(detail.body.data.orders.some((item: { id: string }) => item.id === 'pos-sqlite-evidence-readmodel-001')).toBe(true);
      expect(detail.body.data.wecomMessages.some((item: { id: string }) => item.id === 'wecom-sqlite-evidence-readmodel-001')).toBe(true);
      expect(detail.body.data.ticNotes.some((item: { id: string }) => item.id === 'ticnote-sqlite-evidence-readmodel-001')).toBe(true);

      const timeline = await api('/api/customers/customer-sqlite-core-readmodel-001/timeline', {
        headers: { authorization: `Bearer ${bossToken}` }
      });
      expect(timeline.status).toBe(200);
      expect(timeline.body.data.some((item: { id: string; summary: string }) => item.id === 'interaction-sqlite-evidence-readmodel-001' && item.summary === 'SQLite表级互动摘要')).toBe(true);

      const ledger = await api('/api/customers/customer-sqlite-core-readmodel-001/financial-ledger', {
        headers: { authorization: `Bearer ${bossToken}` }
      });
      expect(ledger.status).toBe(200);
      expect(ledger.body.data.coupons.some((item: { id: string }) => item.id === 'coupon-sqlite-evidence-readmodel-001')).toBe(true);
      expect(ledger.body.data.pointRecords.some((item: { id: string }) => item.id === 'point-sqlite-evidence-readmodel-001')).toBe(true);
      expect(ledger.body.data.storedValueRecords.some((item: { id: string }) => item.id === 'stored-sqlite-evidence-readmodel-001')).toBe(true);

      const followContext = await api('/api/customers/customer-sqlite-core-readmodel-001/follow-up-context', {
        headers: { authorization: `Bearer ${bossToken}` }
      });
      expect(followContext.status).toBe(200);
      expect(followContext.body.data.templateContext.最近消费菜品).toBe('榴莲披萨');

      const posOrders = await api('/api/pos/orders?customerId=customer-sqlite-core-readmodel-001', {
        headers: { authorization: `Bearer ${bossToken}` }
      });
      expect(posOrders.status).toBe(200);
      expect(posOrders.body.data.some((item: { id: string }) => item.id === 'pos-sqlite-evidence-readmodel-001')).toBe(true);

      const crmMembers = await api('/api/crm/members', {
        headers: { authorization: `Bearer ${bossToken}` }
      });
      expect(crmMembers.status).toBe(200);
      expect(crmMembers.body.data.some((item: { id: string; historyRemark: string }) => item.id === 'crm-sqlite-evidence-readmodel-001' && item.historyRemark === 'SQLite CRM证据备注')).toBe(true);

      const wecomTimeline = await api('/api/wecom/timeline/customer-sqlite-core-readmodel-001', {
        headers: { authorization: `Bearer ${bossToken}` }
      });
      expect(wecomTimeline.status).toBe(200);
      expect(wecomTimeline.body.data.some((item: { id: string }) => item.id === 'wecom-sqlite-evidence-readmodel-001')).toBe(true);

      const ticNoteRecords = await api('/api/ticnote/records', {
        headers: { authorization: `Bearer ${bossToken}` }
      });
      expect(ticNoteRecords.status).toBe(200);
      expect(ticNoteRecords.body.data.some((item: { id: string; summary: string }) => item.id === 'ticnote-sqlite-evidence-readmodel-001' && item.summary === 'SQLite TicNote证据摘要')).toBe(true);
    } finally {
      if (server.listening) await new Promise<void>((resolve) => server.close(() => resolve()));
      if (previousSqlite === undefined) delete process.env.SERVER_SQLITE_FILE;
      else process.env.SERVER_SQLITE_FILE = previousSqlite;
      if (previousJson === undefined) delete process.env.SERVER_DATA_FILE;
      else process.env.SERVER_DATA_FILE = previousJson;
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });
});
