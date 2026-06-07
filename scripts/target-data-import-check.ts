import { createServer, type Server } from 'node:http';
import { mkdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { createServerAppAsync } from '../server/app';

type CheckStatus = 'pass' | 'fail';
type Row = Record<string, unknown>;

interface ApiEnvelope<T = unknown> {
  success?: boolean;
  data?: T;
  message?: string;
  errorCode?: string;
  traceId?: string;
}

interface HttpResult<T = unknown> {
  status: number;
  body: ApiEnvelope<T>;
  text: string;
}

interface DataCheck {
  name: string;
  status: CheckStatus;
  detail: string;
}

interface DataImportReport {
  generatedAt: string;
  status: 'pass' | 'fail';
  baseUrl: string;
  expectProduction: boolean;
  thresholds: Record<string, number>;
  counts: Record<string, number>;
  summary: {
    total: number;
    pass: number;
    fail: number;
  };
  checks: DataCheck[];
}

interface CommunicationsContext {
  customers?: Row[];
  wecomMessages?: Row[];
  ticNoteRecords?: Row[];
  conversationAnalysisResults?: Row[];
  smsSendRecords?: Row[];
  interactions?: Row[];
  posOrders?: Row[];
  memberships?: Row[];
  paymentOrders?: Row[];
}

const baseUrlFromEnv = process.env.TARGET_DATA_IMPORT_BASE_URL || process.env.PRODUCTION_SMOKE_BASE_URL || process.env.DATA_IMPORT_BASE_URL || '';
const expectProduction = process.env.TARGET_DATA_IMPORT_EXPECT_PRODUCTION !== 'false';
const requestTimeoutMs = positiveInt(process.env.TARGET_DATA_IMPORT_TIMEOUT_MS, 8000);
const reportFile = process.env.TARGET_DATA_IMPORT_REPORT_FILE?.trim() || 'reports/target-data-import-check-latest.json';
const markdownFile = reportFile.replace(/\.json$/i, '.md');
const checks: DataCheck[] = [];
let token = '';
let baseUrl = baseUrlFromEnv.replace(/\/$/, '');
let localServer: Server | undefined;

const thresholds = {
  customers: minValue('TARGET_DATA_MIN_CUSTOMERS', expectProduction ? 10 : 1),
  crmMembers: minValue('TARGET_DATA_MIN_CRM_MEMBERS', expectProduction ? 10 : 1),
  posOrders: minValue('TARGET_DATA_MIN_POS_ORDERS', expectProduction ? 20 : 1),
  followTasks: minValue('TARGET_DATA_MIN_FOLLOW_TASKS', expectProduction ? 5 : 1),
  memberships: minValue('TARGET_DATA_MIN_MEMBERSHIPS', expectProduction ? 5 : 1),
  payments: minValue('TARGET_DATA_MIN_PAYMENTS', expectProduction ? 1 : 0),
  communicationRecords: minValue('TARGET_DATA_MIN_COMMUNICATION_RECORDS', expectProduction ? 5 : 1),
  ticNoteRecords: minValue('TARGET_DATA_MIN_TICNOTE_RECORDS', expectProduction ? 3 : 1),
  smsOrWecomRecords: minValue('TARGET_DATA_MIN_SMS_OR_WECOM_RECORDS', expectProduction ? 5 : 0),
  conversationAnalysis: minValue('TARGET_DATA_MIN_CONVERSATION_ANALYSIS', expectProduction ? 3 : 1),
  aiReviews: minValue('TARGET_DATA_MIN_AI_REVIEWS', 1),
  closedLoopCustomers: minValue('TARGET_DATA_MIN_CLOSED_LOOP_CUSTOMERS', 1),
  fullEvidenceLoopCustomers: minValue('TARGET_DATA_MIN_FULL_LOOP_CUSTOMERS', 1)
};

const rehearseEvidenceLoop = process.env.TARGET_DATA_IMPORT_REHEARSE_EVIDENCE === 'true' || (!expectProduction && process.env.TARGET_DATA_IMPORT_REHEARSE_EVIDENCE !== 'false');

function positiveInt(value: string | undefined, fallback: number) {
  const parsed = Number(value);
  return Number.isFinite(parsed) && parsed > 0 ? Math.floor(parsed) : fallback;
}

function minValue(name: string, fallback: number) {
  const parsed = Number(process.env[name]);
  return Number.isFinite(parsed) && parsed >= 0 ? Math.floor(parsed) : fallback;
}

function addCheck(name: string, status: CheckStatus, detail: string) {
  checks.push({ name, status, detail });
}

function fail(name: string, detail: string): never {
  addCheck(name, 'fail', detail);
  throw new Error(detail);
}

function assertCheck(condition: unknown, name: string, detail: string) {
  if (!condition) fail(name, detail);
  addCheck(name, 'pass', detail);
}

function assertMin(name: string, actual: number, min: number, unit: string) {
  assertCheck(actual >= min, name, `${actual}/${min} ${unit}`);
}

async function listen(server: Server): Promise<string> {
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const address = server.address();
  if (!address || typeof address === 'string') throw new Error('无法获取本地 data import check server 地址');
  return `http://127.0.0.1:${address.port}`;
}

async function resolveBaseUrl() {
  if (baseUrl) {
    addCheck('目标服务地址', 'pass', baseUrl);
    return;
  }
  if (expectProduction) {
    fail('目标服务地址', '目标数据导入验收必须设置 TARGET_DATA_IMPORT_BASE_URL 或 PRODUCTION_SMOKE_BASE_URL。');
  }
  const app = await createServerAppAsync();
  localServer = createServer(app.handle);
  baseUrl = await listen(localServer);
  addCheck('启动本地数据验收服务', 'pass', baseUrl);
}

async function closeLocalServer() {
  if (!localServer?.listening) return;
  await new Promise<void>((resolve, reject) => {
    localServer?.close((error) => (error ? reject(error) : resolve()));
  });
}

async function request<T = unknown>(urlPath: string, options: RequestInit = {}): Promise<HttpResult<T>> {
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), requestTimeoutMs);
  try {
    const response = await fetch(`${baseUrl}${urlPath}`, {
      ...options,
      signal: controller.signal,
      headers: {
        'content-type': 'application/json',
        ...(token ? { authorization: `Bearer ${token}` } : {}),
        ...(options.headers || {})
      }
    });
    const text = await response.text();
    let body: ApiEnvelope<T> = {};
    if (text) {
      try {
        body = JSON.parse(text) as ApiEnvelope<T>;
      } catch {
        body = { success: false, message: text };
      }
    }
    return { status: response.status, body, text };
  } finally {
    clearTimeout(timeout);
  }
}

function loginPayload() {
  const userId = process.env.TARGET_DATA_IMPORT_USER_ID || process.env.PRODUCTION_SMOKE_USER_ID || process.env.DATA_IMPORT_USER_ID || '';
  const password = process.env.TARGET_DATA_IMPORT_PASSWORD || process.env.PRODUCTION_SMOKE_PASSWORD || process.env.DATA_IMPORT_PASSWORD || '';
  if (expectProduction) {
    if (!userId || !password) fail('目标验收账号', '目标数据导入验收必须设置 TARGET_DATA_IMPORT_USER_ID/TARGET_DATA_IMPORT_PASSWORD，或复用 PRODUCTION_SMOKE_USER_ID/PRODUCTION_SMOKE_PASSWORD。');
    return { userId, password };
  }
  return userId && password ? { userId, password } : { role: process.env.TARGET_DATA_IMPORT_ROLE || 'boss' };
}

async function fetchData<T = unknown>(name: string, urlPath: string) {
  const result = await request<T>(urlPath);
  assertCheck(result.status === 200 && result.body.success !== false, name, `HTTP ${result.status} / traceId ${result.body.traceId || 'missing'}`);
  return result.body.data as T;
}

function rowsFrom(data: unknown): Row[] {
  if (Array.isArray(data)) return data.filter(isRow);
  if (isRow(data)) {
    const list = data.list;
    const items = data.items;
    if (Array.isArray(list)) return list.filter(isRow);
    if (Array.isArray(items)) return items.filter(isRow);
  }
  return [];
}

function totalFrom(data: unknown) {
  if (isRow(data) && typeof data.total === 'number') return data.total;
  return rowsFrom(data).length;
}

function isRow(value: unknown): value is Row {
  return Boolean(value && typeof value === 'object' && !Array.isArray(value));
}

function stringField(row: Row, key: string) {
  const value = row[key];
  return typeof value === 'string' ? value : '';
}

function customerIds(rows: Row[]) {
  return new Set(rows.map((row) => stringField(row, 'customerId')).filter(Boolean));
}

function intersectionCount(first: Set<string>, second: Set<string>, third?: Set<string>) {
  let count = 0;
  first.forEach((id) => {
    if (second.has(id) && (!third || third.has(id))) count += 1;
  });
  return count;
}

function unionCount(...sets: Set<string>[]) {
  const merged = new Set<string>();
  sets.forEach((set) => set.forEach((id) => merged.add(id)));
  return merged.size;
}

function writeReport(status: DataImportReport['status'], counts: Record<string, number>) {
  const outputPath = path.resolve(process.cwd(), reportFile);
  const markdownPath = path.resolve(process.cwd(), markdownFile);
  mkdirSync(path.dirname(outputPath), { recursive: true });
  const report: DataImportReport = {
    generatedAt: new Date().toISOString(),
    status,
    baseUrl,
    expectProduction,
    thresholds,
    counts,
    summary: {
      total: checks.length,
      pass: checks.filter((item) => item.status === 'pass').length,
      fail: checks.filter((item) => item.status === 'fail').length
    },
    checks
  };
  writeFileSync(outputPath, `${JSON.stringify(report, null, 2)}\n`, 'utf8');
  writeFileSync(markdownPath, renderMarkdown(report), 'utf8');
  return { outputPath, markdownPath, report };
}

function renderMarkdown(report: DataImportReport) {
  const lines = [
    '# 首批真实数据导入自动验收报告',
    '',
    `生成时间：${report.generatedAt}`,
    `状态：${report.status}`,
    `目标地址：${report.baseUrl || 'unset'}`,
    `生产严格模式：${report.expectProduction ? '是' : '否'}`,
    '',
    '## 数据计数',
    '',
    '| 指标 | 实际值 | 最低要求 |',
    '| --- | ---: | ---: |',
    `| 客户主档 | ${report.counts.customers || 0} | ${report.thresholds.customers} |`,
    `| CRM会员 | ${report.counts.crmMembers || 0} | ${report.thresholds.crmMembers} |`,
    `| POS订单 | ${report.counts.posOrders || 0} | ${report.thresholds.posOrders} |`,
    `| 跟进任务 | ${report.counts.followTasks || 0} | ${report.thresholds.followTasks} |`,
    `| 会员权益 | ${report.counts.memberships || 0} | ${report.thresholds.memberships} |`,
    `| 支付订单 | ${report.counts.payments || 0} | ${report.thresholds.payments} |`,
    `| 沟通证据 | ${report.counts.communicationRecords || 0} | ${report.thresholds.communicationRecords} |`,
    `| TicNote听记 | ${report.counts.ticNoteRecords || 0} | ${report.thresholds.ticNoteRecords} |`,
    `| 短信/企微触达 | ${report.counts.smsOrWecomRecords || 0} | ${report.thresholds.smsOrWecomRecords} |`,
    `| 对话分析结果 | ${report.counts.conversationAnalysis || 0} | ${report.thresholds.conversationAnalysis} |`,
    `| AI销售教练复盘 | ${report.counts.aiReviews || 0} | ${report.thresholds.aiReviews} |`,
    `| CRM+POS+任务同客闭环 | ${report.counts.closedLoopCustomers || 0} | ${report.thresholds.closedLoopCustomers} |`,
    `| 完整证据闭环客户 | ${report.counts.fullEvidenceLoopCustomers || 0} | ${report.thresholds.fullEvidenceLoopCustomers} |`,
    '',
    '## 检查项',
    '',
    '| 项目 | 状态 | 详情 |',
    '| --- | --- | --- |',
    ...report.checks.map((item) => `| ${item.name} | ${item.status === 'pass' ? '通过' : '失败'} | ${item.detail} |`),
    '',
    report.status === 'pass' && report.expectProduction
      ? `通过后可在目标环境记录：\`TARGET_DATA_IMPORT_PASSED_AT=${report.generatedAt}\``
      : report.status === 'pass'
        ? '本次是本地 dry-run，只证明脚本和接口读取逻辑可用，不能作为目标环境 `TARGET_DATA_IMPORT_PASSED_AT` 证据。'
        : '未通过时不能设置 `TARGET_DATA_IMPORT_PASSED_AT`，先补齐缺失数据或下调明确审批过的阈值。',
    ''
  ];
  return `${lines.join('\n')}\n`;
}

async function run() {
  const counts: Record<string, number> = {};
  try {
    await resolveBaseUrl();
    const health = await request<{ status?: string }>('/api/health');
    assertCheck(health.status === 200 && health.body.success && health.body.data?.status === 'ok', '健康检查', `HTTP ${health.status}`);

    const login = await request<{ token?: string }>('/api/auth/login', {
      method: 'POST',
      body: JSON.stringify(loginPayload())
    });
    assertCheck(login.status === 200 && Boolean(login.body.data?.token), '验收账号登录', `HTTP ${login.status}`);
    token = String(login.body.data?.token || '');

    const customersData = await fetchData('客户主档接口', '/api/customers?page=1&pageSize=200');
    const crmData = await fetchData('CRM会员接口', '/api/crm/members?page=1&pageSize=200');
    const posData = await fetchData('POS订单接口', '/api/pos/orders?page=1&pageSize=200');
    const taskData = await fetchData('跟进任务接口', '/api/follow-tasks?page=1&pageSize=200');
    const membershipData = await fetchData('会员权益接口', '/api/memberships?page=1&pageSize=200');
    const paymentData = await fetchData('支付订单接口', '/api/payments?page=1&pageSize=200');
    const workbenchData = await fetchData<Row>('工作台上下文接口', '/api/workbench/context');
    let communicationData = await fetchData<CommunicationsContext>('沟通证据链接口', '/api/communications/context');
    const aiCoachData = await fetchData<Row>('AI销售教练概览接口', '/api/ai-coach/summary');
    let aiReviewData = await fetchData('AI销售教练复盘接口', '/api/ai-coach/reviews');

    const customers = rowsFrom(customersData);
    const crmMembers = rowsFrom(crmData);
    const posOrders = rowsFrom(posData);
    const followTasks = rowsFrom(taskData);
    const memberships = rowsFrom(membershipData);
    const payments = rowsFrom(paymentData);
    let aiReviews = rowsFrom(aiReviewData);
    const workbenchOrders = rowsFrom(workbenchData.orders);
    const workbenchCrmMembers = rowsFrom(workbenchData.crmMembers);
    let wecomMessages = rowsFrom(communicationData.wecomMessages);
    let smsRecords = rowsFrom(communicationData.smsSendRecords);
    let ticNoteRecords = rowsFrom(communicationData.ticNoteRecords);
    let interactions = rowsFrom(communicationData.interactions);
    let communicationPosOrders = rowsFrom(communicationData.posOrders);
    let conversationAnalysisResults = rowsFrom(communicationData.conversationAnalysisResults);

    if (rehearseEvidenceLoop) {
      const crmIdsForRehearsal = customerIds(crmMembers);
      const posIdsForRehearsal = customerIds(posOrders.length ? posOrders : communicationPosOrders);
      const taskIdsForRehearsal = customerIds(followTasks);
      const candidateTicNote = ticNoteRecords.find((record) => {
        const customerId = stringField(record, 'customerId');
        return customerId && crmIdsForRehearsal.has(customerId) && posIdsForRehearsal.has(customerId) && taskIdsForRehearsal.has(customerId);
      });
      const candidateCustomerId = stringField(candidateTicNote || {}, 'customerId');
      const candidateTask = followTasks.find((task) => stringField(task, 'customerId') === candidateCustomerId);
      assertCheck(Boolean(candidateTicNote && candidateTask), '本地完整闭环候选客户', candidateCustomerId ? `customerId=${candidateCustomerId}` : '缺少同时具备CRM、POS、任务和TicNote的客户');

      const ticNoteId = candidateTicNote ? stringField(candidateTicNote, 'id') : '';
      const taskId = candidateTask ? stringField(candidateTask, 'id') : '';
      const analysis = await request<Row>(`/api/ticnote/records/${encodeURIComponent(ticNoteId)}/analyze`, { method: 'POST' });
      const analysisRow = isRow(analysis.body.data) ? analysis.body.data : {};
      assertCheck(
        analysis.status === 200 && analysis.body.success !== false && stringField(analysisRow, 'analysisStatus') === 'success',
        '本地TicNote对话分析闭环',
        `HTTP ${analysis.status}, status=${stringField(analysisRow, 'analysisStatus') || 'missing'}, customerId=${stringField(analysisRow, 'customerId') || 'missing'}`
      );

      const review = await request<Row>('/api/ai-coach/reviews/generate', {
        method: 'POST',
        body: JSON.stringify({ taskId })
      });
      const reviewRow = isRow(review.body.data) ? review.body.data : {};
      assertCheck(
        review.status === 200 && review.body.success !== false && stringField(reviewRow, 'customerId') === candidateCustomerId,
        '本地AI销售教练复盘闭环',
        `HTTP ${review.status}, reviewId=${stringField(reviewRow, 'id') || 'missing'}, customerId=${stringField(reviewRow, 'customerId') || 'missing'}`
      );

      communicationData = await fetchData<CommunicationsContext>('沟通证据链复验接口', '/api/communications/context');
      aiReviewData = await fetchData('AI销售教练复盘复验接口', '/api/ai-coach/reviews');
      wecomMessages = rowsFrom(communicationData.wecomMessages);
      smsRecords = rowsFrom(communicationData.smsSendRecords);
      ticNoteRecords = rowsFrom(communicationData.ticNoteRecords);
      interactions = rowsFrom(communicationData.interactions);
      communicationPosOrders = rowsFrom(communicationData.posOrders);
      conversationAnalysisResults = rowsFrom(communicationData.conversationAnalysisResults);
      aiReviews = rowsFrom(aiReviewData);
    }

    const communicationRecords = wecomMessages.length + smsRecords.length + ticNoteRecords.length + interactions.length;
    const smsOrWecomRecords = smsRecords.length + wecomMessages.length;
    const aiReviewCount = Math.max(
      aiReviews.length,
      typeof aiCoachData.reviewCount === 'number' ? aiCoachData.reviewCount : 0
    );
    const crmCustomerIds = customerIds(crmMembers);
    const posCustomerIds = customerIds(posOrders.length ? posOrders : communicationPosOrders);
    const taskCustomerIds = customerIds(followTasks);
    const conversationAnalysisCustomerIds = customerIds(conversationAnalysisResults);
    const aiReviewCustomerIds = customerIds(aiReviews);
    const communicationCustomerIds = new Set<string>();
    [wecomMessages, smsRecords, ticNoteRecords, interactions, conversationAnalysisResults].forEach((rows) => {
      customerIds(rows).forEach((id) => communicationCustomerIds.add(id));
    });
    const fullEvidenceLoopCustomerIds = new Set<string>();
    crmCustomerIds.forEach((id) => {
      if (
        posCustomerIds.has(id) &&
        taskCustomerIds.has(id) &&
        communicationCustomerIds.has(id) &&
        conversationAnalysisCustomerIds.has(id) &&
        aiReviewCustomerIds.has(id)
      ) {
        fullEvidenceLoopCustomerIds.add(id);
      }
    });

    counts.customers = totalFrom(customersData);
    counts.crmMembers = totalFrom(crmData);
    counts.posOrders = totalFrom(posData);
    counts.followTasks = totalFrom(taskData);
    counts.memberships = totalFrom(membershipData);
    counts.payments = totalFrom(paymentData);
    counts.communicationRecords = communicationRecords;
    counts.ticNoteRecords = ticNoteRecords.length;
    counts.smsOrWecomRecords = smsOrWecomRecords;
    counts.conversationAnalysis = conversationAnalysisResults.length;
    counts.aiReviews = aiReviewCount;
    counts.closedLoopCustomers = intersectionCount(crmCustomerIds, posCustomerIds, taskCustomerIds);
    counts.fullEvidenceLoopCustomers = fullEvidenceLoopCustomerIds.size;
    counts.conversationAnalysisLinkedCustomers = intersectionCount(new Set(customers.map((item) => stringField(item, 'id')).filter(Boolean)), conversationAnalysisCustomerIds);
    counts.aiReviewLinkedCustomers = intersectionCount(new Set(customers.map((item) => stringField(item, 'id')).filter(Boolean)), aiReviewCustomerIds);
    counts.communicationLinkedCustomers = intersectionCount(new Set(customers.map((item) => stringField(item, 'id')).filter(Boolean)), communicationCustomerIds);
    counts.workbenchImportedEvidence = workbenchOrders.length + workbenchCrmMembers.length;
    counts.identityLinkedCustomers = intersectionCount(crmCustomerIds, posCustomerIds);
    counts.evidenceLinkedCustomers = unionCount(posCustomerIds, communicationCustomerIds);

    assertMin('客户主档已落库', counts.customers, thresholds.customers, '个客户');
    assertMin('CRM会员已同步', counts.crmMembers, thresholds.crmMembers, '条会员');
    assertMin('POS订单已挂接', counts.posOrders, thresholds.posOrders, '笔订单');
    assertMin('跟进任务已生成', counts.followTasks, thresholds.followTasks, '项任务');
    assertMin('会员权益可查询', counts.memberships, thresholds.memberships, '条权益');
    assertMin('支付订单可查询', counts.payments, thresholds.payments, '笔支付');
    assertMin('沟通证据链有记录', counts.communicationRecords, thresholds.communicationRecords, '条证据');
    assertMin('TicNote听记样本', counts.ticNoteRecords, thresholds.ticNoteRecords, '条听记');
    assertMin('短信或企微触达样本', counts.smsOrWecomRecords, thresholds.smsOrWecomRecords, '条触达');
    assertMin('对话分析结果样本', counts.conversationAnalysis, thresholds.conversationAnalysis, '条分析结果');
    assertMin('AI销售教练复盘样本', counts.aiReviews, thresholds.aiReviews, '条复盘');
    assertMin('同一客户CRM+POS+任务闭环', counts.closedLoopCustomers, thresholds.closedLoopCustomers, '位客户');
    assertMin('完整证据闭环客户', counts.fullEvidenceLoopCustomers, thresholds.fullEvidenceLoopCustomers, '位客户');
    assertCheck(counts.identityLinkedCustomers > 0 || thresholds.closedLoopCustomers === 0, 'CRM和POS身份挂接', `${counts.identityLinkedCustomers} 位客户同时有 CRM 和 POS 证据`);
    assertCheck(counts.conversationAnalysisLinkedCustomers > 0 || thresholds.conversationAnalysis === 0, '对话分析挂接客户', `${counts.conversationAnalysisLinkedCustomers} 位客户有对话分析证据`);
    assertCheck(counts.aiReviewLinkedCustomers > 0 || thresholds.aiReviews === 0, 'AI复盘挂接客户', `${counts.aiReviewLinkedCustomers} 位客户有AI销售教练复盘`);
    assertCheck(counts.workbenchImportedEvidence > 0, '工作台消费导入数据', `工作台返回 ${counts.workbenchImportedEvidence} 条 CRM/POS 证据`);
    assertCheck(counts.evidenceLinkedCustomers > 0, '客户证据链可追溯', `${counts.evidenceLinkedCustomers} 位客户存在消费或沟通证据`);

    const failCount = checks.filter((item) => item.status === 'fail').length;
    const { outputPath, markdownPath, report } = writeReport(failCount > 0 ? 'fail' : 'pass', counts);
    if (failCount > 0) {
      console.error(`Target data import check failed: ${failCount} failed.`);
      console.error(`reportFile=${outputPath}`);
      process.exit(1);
    }
    console.log('\nTarget data import check passed.');
    console.log(`checks=${checks.length}`);
    console.log(`reportFile=${outputPath}`);
    console.log(`reportMarkdown=${markdownPath}`);
    if (expectProduction) {
      console.log(`TARGET_DATA_IMPORT_PASSED_AT=${report.generatedAt}`);
    } else {
      console.log('Dry-run only: do not use this output as TARGET_DATA_IMPORT_PASSED_AT evidence.');
    }
  } finally {
    await closeLocalServer();
  }
}

run().catch(async (error) => {
  await closeLocalServer();
  if (!checks.some((item) => item.status === 'fail')) {
    addCheck('数据导入验收异常', 'fail', error instanceof Error ? error.message : String(error));
  }
  const { outputPath } = writeReport('fail', {});
  console.error(error instanceof Error ? error.message : String(error));
  console.error(`reportFile=${outputPath}`);
  process.exit(1);
});
