import { createServer, type Server } from 'node:http';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { createServerAppAsync } from '../server/app';
import { MAX_CSV_IMPORT_ROWS, parseSimpleCsv } from '../src/utils/csvImport';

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

interface ImportCheck {
  name: string;
  status: CheckStatus;
  detail: string;
}

interface TargetDataImportReport {
  generatedAt: string;
  status: 'pass' | 'fail';
  baseUrl: string;
  expectProduction: boolean;
  sourceFiles: {
    crmCsv: string;
    posCsv: string;
    ticNoteCsv?: string;
    wecomCsv?: string;
    smsCsv?: string;
    paymentCsv?: string;
  };
  counts: Record<string, number>;
  summary: {
    total: number;
    pass: number;
    fail: number;
  };
  checks: ImportCheck[];
}

const root = process.cwd();
const baseUrlFromEnv = process.env.TARGET_DATA_IMPORT_BASE_URL || process.env.DATA_IMPORT_BASE_URL || process.env.PRODUCTION_SMOKE_BASE_URL || '';
const expectProduction = process.env.TARGET_DATA_IMPORT_EXPECT_PRODUCTION !== 'false';
const requestTimeoutMs = positiveInt(process.env.TARGET_DATA_IMPORT_TIMEOUT_MS, 15000);
const reportFile = process.env.TARGET_DATA_IMPORT_RUN_REPORT_FILE?.trim() || process.env.TARGET_DATA_IMPORT_OUTPUT_FILE?.trim() || 'reports/target-data-import-latest.json';
const markdownFile = reportFile.replace(/\.json$/i, '.md');
const crmCsvFile = process.env.TARGET_CRM_CSV_FILE?.trim() || 'fixtures/import-templates/crm-members-template.csv';
const posCsvFile = process.env.TARGET_POS_CSV_FILE?.trim() || 'fixtures/import-templates/pos-orders-template.csv';
const ticNoteCsvFile = process.env.TARGET_TICNOTE_CSV_FILE?.trim() || (!expectProduction ? 'fixtures/import-templates/ticnote-records-template.csv' : '');
const wecomCsvFile = process.env.TARGET_WECOM_CSV_FILE?.trim() || (!expectProduction ? 'fixtures/import-templates/wecom-messages-template.csv' : '');
const smsCsvFile = process.env.TARGET_SMS_CSV_FILE?.trim() || (!expectProduction ? 'fixtures/import-templates/sms-records-template.csv' : '');
const paymentCsvFile = process.env.TARGET_PAYMENT_CSV_FILE?.trim() || (!expectProduction ? 'fixtures/import-templates/payment-orders-template.csv' : '');
const createMissingCustomers = process.env.TARGET_CRM_CREATE_MISSING_CUSTOMERS !== 'false';
const generateTasks = process.env.TARGET_DATA_IMPORT_GENERATE_TASKS !== 'false';
const runEvidenceActions = process.env.TARGET_DATA_IMPORT_RUN_EVIDENCE_ACTIONS === 'true' || (!expectProduction && process.env.TARGET_DATA_IMPORT_RUN_EVIDENCE_ACTIONS !== 'false');
const sampleLimit = positiveInt(process.env.TARGET_DATA_IMPORT_SAMPLE_LIMIT, 10);
const checks: ImportCheck[] = [];
const counts: Record<string, number> = {};
let baseUrl = baseUrlFromEnv.replace(/\/$/, '');
let token = '';
let localServer: Server | undefined;

function positiveInt(value: string | undefined, fallback: number) {
  const parsed = Number(value);
  return Number.isFinite(parsed) && parsed > 0 ? Math.floor(parsed) : fallback;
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

function resolve(relativePath: string) {
  return path.resolve(root, relativePath);
}

function configureLocalRuntime() {
  process.env.APP_MODE = 'demo';
  process.env.VITE_APP_MODE = 'demo';
  process.env.SERVER_DATA_FILE = '';
  process.env.SERVER_SQLITE_FILE = '';
  process.env.DATABASE_URL = '';
  process.env.EXTERNAL_PROVIDER_MODE = process.env.EXTERNAL_PROVIDER_MODE || 'mock';
}

async function listen(server: Server): Promise<string> {
  await new Promise<void>((resolveListen) => server.listen(0, '127.0.0.1', resolveListen));
  const address = server.address();
  if (!address || typeof address === 'string') throw new Error('无法获取本地 target data import 服务地址');
  return `http://127.0.0.1:${address.port}`;
}

async function resolveBaseUrl() {
  if (baseUrl) {
    assertCheck(!expectProduction || baseUrl.startsWith('https://') || process.env.TARGET_DATA_IMPORT_ALLOW_HTTP === 'true', '目标服务地址', baseUrl);
    return;
  }
  if (expectProduction) {
    fail('目标服务地址', '目标数据导入必须设置 TARGET_DATA_IMPORT_BASE_URL；本命令会写入目标系统，不能在生产模式自动启动本地服务。');
  }
  configureLocalRuntime();
  const app = await createServerAppAsync();
  localServer = createServer(app.handle);
  baseUrl = await listen(localServer);
  addCheck('启动本地导入服务', 'pass', baseUrl);
}

function assertWriteConfirmed() {
  if (!expectProduction) {
    addCheck('导入写入确认', 'pass', '本地dry-run模式，写入隔离内存服务。');
    return;
  }
  assertCheck(
    process.env.TARGET_DATA_IMPORT_CONFIRM === 'import',
    '导入写入确认',
    '生产目标导入会写入真实业务数据，必须显式设置 TARGET_DATA_IMPORT_CONFIRM=import。'
  );
}

async function closeLocalServer() {
  if (!localServer?.listening) return;
  await new Promise<void>((resolveClose, reject) => {
    localServer?.close((error) => (error ? reject(error) : resolveClose()));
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
  const userId = process.env.TARGET_DATA_IMPORT_USER_ID || process.env.DATA_IMPORT_USER_ID || process.env.PRODUCTION_SMOKE_USER_ID || '';
  const password = process.env.TARGET_DATA_IMPORT_PASSWORD || process.env.DATA_IMPORT_PASSWORD || process.env.PRODUCTION_SMOKE_PASSWORD || '';
  if (expectProduction) {
    if (!userId || !password) fail('目标导入账号', '目标数据导入必须设置 TARGET_DATA_IMPORT_USER_ID/TARGET_DATA_IMPORT_PASSWORD。');
    return { userId, password };
  }
  return userId && password ? { userId, password } : { role: process.env.TARGET_DATA_IMPORT_ROLE || 'boss' };
}

function readCsvRows(relativeOrAbsolutePath: string, label: string) {
  const filePath = path.isAbsolute(relativeOrAbsolutePath) ? relativeOrAbsolutePath : resolve(relativeOrAbsolutePath);
  const rows = parseSimpleCsv(readFileSync(filePath, 'utf8'));
  assertCheck(rows.length > 0 && rows.length <= MAX_CSV_IMPORT_ROWS, `${label} CSV行数`, `${rows.length}/${MAX_CSV_IMPORT_ROWS}`);
  return rows;
}

function readOptionalCsvRows(relativeOrAbsolutePath: string, label: string) {
  if (!relativeOrAbsolutePath) {
    addCheck(`${label} CSV文件`, 'pass', '未设置，跳过可选样本导入。');
    return [] as Record<string, string>[];
  }
  const filePath = path.isAbsolute(relativeOrAbsolutePath) ? relativeOrAbsolutePath : resolve(relativeOrAbsolutePath);
  assertCheck(existsSync(filePath), `${label} CSV文件`, relativeOrAbsolutePath);
  return readCsvRows(relativeOrAbsolutePath, label);
}

function isRow(value: unknown): value is Row {
  return Boolean(value && typeof value === 'object' && !Array.isArray(value));
}

function rowsFrom(data: unknown): Row[] {
  if (Array.isArray(data)) return data.filter(isRow);
  if (isRow(data)) {
    if (Array.isArray(data.list)) return data.list.filter(isRow);
    if (Array.isArray(data.items)) return data.items.filter(isRow);
  }
  return [];
}

function stringField(row: Row | undefined, key: string) {
  const value = row?.[key];
  return typeof value === 'string' ? value : '';
}

function numberField(row: Row | undefined, key: string) {
  const value = row?.[key];
  return typeof value === 'number' ? value : Number(value || 0);
}

async function apiData<T = unknown>(name: string, urlPath: string) {
  const result = await request<T>(urlPath);
  assertCheck(result.status === 200 && result.body.success !== false, name, `HTTP ${result.status} / traceId ${result.body.traceId || 'missing'}`);
  return result.body.data as T;
}

function sampleRows(rows: Record<string, string>[]) {
  return rows.slice(0, Math.min(rows.length, sampleLimit));
}

async function uploadCsvRows(urlPath: string, label: string, fileName: string, rows: Record<string, string>[]) {
  if (!rows.length) {
    counts[`${label}Success`] = 0;
    counts[`${label}Failed`] = 0;
    addCheck(`${label} CSV导入`, 'pass', '未提供CSV，跳过。');
    return { successCount: 0, failedCount: 0, preview: [] as Row[] };
  }
  const uploaded = await request<Row>(urlPath, {
    method: 'POST',
    body: JSON.stringify({
      fileName: path.basename(fileName),
      rows
    })
  });
  const data = uploaded.body.data || {};
  const successCount = numberField(data, 'successCount');
  const failedCount = numberField(data, 'failedCount');
  counts[`${label}Success`] = successCount;
  counts[`${label}Failed`] = failedCount;
  assertCheck(
    uploaded.status === 200 && successCount === rows.length && failedCount === 0,
    `${label} CSV导入`,
    `success=${successCount}, failed=${failedCount}`
  );
  return { successCount, failedCount, preview: rowsFrom(data.preview) };
}

function writeReport(status: TargetDataImportReport['status']) {
  const outputPath = resolve(reportFile);
  const markdownPath = resolve(markdownFile);
  mkdirSync(path.dirname(outputPath), { recursive: true });
  const report: TargetDataImportReport = {
    generatedAt: new Date().toISOString(),
    status,
    baseUrl,
    expectProduction,
    sourceFiles: {
      crmCsv: crmCsvFile,
      posCsv: posCsvFile,
      ticNoteCsv: ticNoteCsvFile || undefined,
      wecomCsv: wecomCsvFile || undefined,
      smsCsv: smsCsvFile || undefined,
      paymentCsv: paymentCsvFile || undefined
    },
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

function renderMarkdown(report: TargetDataImportReport) {
  return `${[
    '# 目标环境CRM/POS CSV导入执行报告',
    '',
    `生成时间：${report.generatedAt}`,
    `状态：${report.status}`,
    `目标地址：${report.baseUrl || 'unset'}`,
    `生产写入模式：${report.expectProduction ? '是' : '否，本地dry-run'}`,
    '',
    '## 来源文件',
    '',
    `- CRM CSV：${report.sourceFiles.crmCsv}`,
    `- POS CSV：${report.sourceFiles.posCsv}`,
    `- TicNote CSV：${report.sourceFiles.ticNoteCsv || '未设置'}`,
    `- 企微 CSV：${report.sourceFiles.wecomCsv || '未设置'}`,
    `- 短信 CSV：${report.sourceFiles.smsCsv || '未设置'}`,
    `- 支付 CSV：${report.sourceFiles.paymentCsv || '未设置'}`,
    '',
    '## 导入计数',
    '',
    '| 指标 | 数量 |',
    '| --- | ---: |',
    `| CRM源行 | ${report.counts.crmRows || 0} |`,
    `| CRM成功 | ${report.counts.crmSuccess || 0} |`,
    `| CRM失败 | ${report.counts.crmFailed || 0} |`,
    `| CRM自动建档 | ${report.counts.crmCreatedCustomers || 0} |`,
    `| POS源行 | ${report.counts.posRows || 0} |`,
    `| POS成功 | ${report.counts.posSuccess || 0} |`,
    `| POS失败 | ${report.counts.posFailed || 0} |`,
    `| TicNote源行 | ${report.counts.ticNoteRows || 0} |`,
    `| TicNote成功 | ${report.counts.ticNoteSuccess || 0} |`,
    `| 企微源行 | ${report.counts.wecomRows || 0} |`,
    `| 企微成功 | ${report.counts.wecomSuccess || 0} |`,
    `| 短信源行 | ${report.counts.smsRows || 0} |`,
    `| 短信成功 | ${report.counts.smsSuccess || 0} |`,
    `| 支付源行 | ${report.counts.paymentRows || 0} |`,
    `| 支付成功 | ${report.counts.paymentSuccess || 0} |`,
    `| 对话分析执行 | ${report.counts.conversationAnalysisActions || 0} |`,
    `| AI复盘生成 | ${report.counts.aiReviewsGenerated || 0} |`,
    `| 任务生成返回 | ${report.counts.generatedTasks || 0} |`,
    `| 工作台CRM样本命中 | ${report.counts.workbenchCrmMatches || 0} |`,
    `| 工作台POS样本命中 | ${report.counts.workbenchOrderMatches || 0} |`,
    `| 沟通中心TicNote样本命中 | ${report.counts.communicationTicNoteMatches || 0} |`,
    `| 沟通中心企微样本命中 | ${report.counts.communicationWecomMatches || 0} |`,
    `| 沟通中心短信样本命中 | ${report.counts.communicationSmsMatches || 0} |`,
    `| 沟通中心支付样本命中 | ${report.counts.communicationPaymentMatches || 0} |`,
    '',
    '## 检查项',
    '',
    '| 项目 | 状态 | 详情 |',
    '| --- | --- | --- |',
    ...report.checks.map((item) => `| ${item.name} | ${item.status === 'pass' ? '通过' : '失败'} | ${item.detail} |`),
    '',
    report.status === 'pass' && report.expectProduction
      ? '导入完成后继续执行 `npm run target:data-import-check`，不要把本报告单独当成完整闭环验收。'
      : report.status === 'pass'
        ? '本次是本地dry-run，只证明CSV导入执行器可用，不能作为目标环境上线证据。'
        : '未通过时不要继续设置目标环境通过标记，先修正CSV失败行或权限配置。',
    ''
  ].join('\n')}\n`;
}

async function run() {
  const crmRows = readCsvRows(crmCsvFile, 'CRM');
  const posRows = readCsvRows(posCsvFile, 'POS');
  const ticNoteRows = readOptionalCsvRows(ticNoteCsvFile, 'TicNote');
  const wecomRows = readOptionalCsvRows(wecomCsvFile, '企微');
  const smsRows = readOptionalCsvRows(smsCsvFile, '短信');
  const paymentRows = readOptionalCsvRows(paymentCsvFile, '支付');
  counts.crmRows = crmRows.length;
  counts.posRows = posRows.length;
  counts.ticNoteRows = ticNoteRows.length;
  counts.wecomRows = wecomRows.length;
  counts.smsRows = smsRows.length;
  counts.paymentRows = paymentRows.length;

  assertWriteConfirmed();
  await resolveBaseUrl();

  try {
    const health = await request<{ status?: string }>('/api/health');
    assertCheck(health.status === 200 && health.body.success && health.body.data?.status === 'ok', '健康检查', `HTTP ${health.status}`);

    const login = await request<{ token?: string }>('/api/auth/login', {
      method: 'POST',
      body: JSON.stringify(loginPayload())
    });
    assertCheck(login.status === 200 && Boolean(login.body.data?.token), '导入账号登录', `HTTP ${login.status}`);
    token = String(login.body.data?.token || '');

    const crm = await request<Row>('/api/crm/upload', {
      method: 'POST',
      body: JSON.stringify({
        fileName: path.basename(crmCsvFile),
        createMissingCustomers,
        rows: crmRows
      })
    });
    const crmData = crm.body.data || {};
    counts.crmSuccess = numberField(crmData, 'successCount');
    counts.crmFailed = numberField(crmData, 'failedCount');
    counts.crmCreatedCustomers = numberField(crmData, 'createdCustomerCount');
    counts.crmMatchedCustomers = numberField(crmData, 'matchedCustomerCount');
    assertCheck(
      crm.status === 200 && counts.crmSuccess === crmRows.length && counts.crmFailed === 0,
      'CRM CSV导入',
      `success=${counts.crmSuccess}, failed=${counts.crmFailed}, created=${counts.crmCreatedCustomers}, matched=${counts.crmMatchedCustomers}`
    );

    const pos = await request<Row>('/api/pos/upload', {
      method: 'POST',
      body: JSON.stringify({
        fileName: path.basename(posCsvFile),
        rows: posRows
      })
    });
    const posData = pos.body.data || {};
    counts.posSuccess = numberField(posData, 'successCount');
    counts.posFailed = numberField(posData, 'failedCount');
    assertCheck(
      pos.status === 200 && counts.posSuccess === posRows.length && counts.posFailed === 0,
      'POS CSV导入',
      `success=${counts.posSuccess}, failed=${counts.posFailed}`
    );

    const ticNoteImport = await uploadCsvRows('/api/ticnote/upload', 'ticNote', ticNoteCsvFile, ticNoteRows);
    const wecomImport = await uploadCsvRows('/api/wecom/upload', 'wecom', wecomCsvFile, wecomRows);
    const smsImport = await uploadCsvRows('/api/sms/upload', 'sms', smsCsvFile, smsRows);
    const paymentImport = await uploadCsvRows('/api/payments/upload', 'payment', paymentCsvFile, paymentRows);

    if (generateTasks) {
      const generated = await request<Row[]>('/api/follow-tasks/generate', { method: 'POST' });
      counts.generatedTasks = rowsFrom(generated.body.data).length;
      assertCheck(generated.status === 200 && generated.body.success !== false, '导入后任务生成', `HTTP ${generated.status}, generated=${counts.generatedTasks}`);
    } else {
      counts.generatedTasks = 0;
      addCheck('导入后任务生成', 'pass', '已按 TARGET_DATA_IMPORT_GENERATE_TASKS=false 跳过。');
    }

    if (runEvidenceActions && ticNoteImport.preview.length) {
      const analysisTargets = ticNoteImport.preview.slice(0, sampleLimit);
      let analysisSuccess = 0;
      for (const record of analysisTargets) {
        const recordId = stringField(record, 'id');
        if (!recordId) continue;
        const analysis = await request<Row>(`/api/ticnote/records/${encodeURIComponent(recordId)}/analyze`, { method: 'POST' });
        const analysisRow = isRow(analysis.body.data) ? analysis.body.data : {};
        if (analysis.status === 200 && analysis.body.success !== false && ['success', 'pending'].includes(stringField(analysisRow, 'analysisStatus'))) analysisSuccess += 1;
        assertCheck(
          analysis.status === 200 && analysis.body.success !== false && ['success', 'pending'].includes(stringField(analysisRow, 'analysisStatus')),
          `TicNote对话分析 ${recordId}`,
          `HTTP ${analysis.status}, status=${stringField(analysisRow, 'analysisStatus') || 'missing'}`
        );
      }
      counts.conversationAnalysisActions = analysisSuccess;

      const tasksData = await apiData<Row[] | Row>('跟进任务样本查询', '/api/follow-tasks?page=1&pageSize=200');
      const taskRows = rowsFrom(tasksData);
      const importedCustomerIds = new Set(analysisTargets.map((item) => stringField(item, 'customerId')).filter(Boolean));
      const reviewTask = taskRows.find((task) => importedCustomerIds.has(stringField(task, 'customerId'))) || taskRows[0];
      if (reviewTask) {
        const review = await request<Row>('/api/ai-coach/reviews/generate', {
          method: 'POST',
          body: JSON.stringify({ taskId: stringField(reviewTask, 'id') })
        });
        const reviewRow = isRow(review.body.data) ? review.body.data : {};
        counts.aiReviewsGenerated = review.status === 200 && review.body.success !== false && stringField(reviewRow, 'id') ? 1 : 0;
        assertCheck(
          counts.aiReviewsGenerated > 0,
          '导入后AI销售教练复盘',
          `HTTP ${review.status}, reviewId=${stringField(reviewRow, 'id') || 'missing'}`
        );
      } else {
        counts.aiReviewsGenerated = 0;
        assertCheck(false, '导入后AI销售教练复盘', '没有可用于生成复盘的跟进任务');
      }
    } else {
      counts.conversationAnalysisActions = 0;
      counts.aiReviewsGenerated = 0;
      addCheck('导入后对话分析和AI复盘', 'pass', runEvidenceActions ? '未导入TicNote样本，跳过。' : '已按 TARGET_DATA_IMPORT_RUN_EVIDENCE_ACTIONS 设置跳过。');
    }

    for (const row of sampleRows(crmRows)) {
      const memberNo = row['会员编号'] || row.memberNo || row.memberId;
      if (!memberNo) continue;
      const customerRows = rowsFrom(await apiData<Row[]>('客户主档样本查询', `/api/customers?keyword=${encodeURIComponent(memberNo)}`));
      assertCheck(customerRows.some((item) => stringField(item, 'memberId') === memberNo), `客户主档样本 ${memberNo}`, `rows=${customerRows.length}`);
    }

    const workbench = await apiData<Row>('工作台导入证据查询', '/api/workbench/context');
    const workbenchCrm = rowsFrom(workbench.crmMembers);
    const workbenchOrders = rowsFrom(workbench.orders);
    counts.workbenchCrmMatches = sampleRows(crmRows).filter((row) => workbenchCrm.some((item) => stringField(item, 'memberNo') === row['会员编号'])).length;
    counts.workbenchOrderMatches = sampleRows(posRows).filter((row) => workbenchOrders.some((item) => stringField(item, 'orderNo') === row['订单号'])).length;
    assertCheck(counts.workbenchCrmMatches > 0, '工作台CRM导入证据', `matches=${counts.workbenchCrmMatches}`);
    assertCheck(counts.workbenchOrderMatches > 0, '工作台POS导入证据', `matches=${counts.workbenchOrderMatches}`);

    const communications = await apiData<Row>('沟通证据链导入证据查询', '/api/communications/context');
    const communicationTicNotes = rowsFrom(communications.ticNoteRecords);
    const communicationWecom = rowsFrom(communications.wecomMessages);
    const communicationSms = rowsFrom(communications.smsSendRecords);
    const communicationPayments = rowsFrom(communications.paymentOrders);
    counts.communicationTicNoteMatches = sampleRows(ticNoteRows).filter((row) => communicationTicNotes.some((item) => stringField(item, 'recordId') === row['听记ID'])).length;
    counts.communicationWecomMatches = sampleRows(wecomRows).filter((row) => communicationWecom.some((item) => stringField(item, 'content') === row['消息内容'])).length;
    counts.communicationSmsMatches = sampleRows(smsRows).filter((row) => communicationSms.some((item) => stringField(item, 'content') === row['短信内容'])).length;
    counts.communicationPaymentMatches = sampleRows(paymentRows).filter((row) => communicationPayments.some((item) => stringField(item, 'transactionNo') === row['交易号'])).length;
    if (ticNoteRows.length) assertCheck(counts.communicationTicNoteMatches > 0, '沟通中心TicNote导入证据', `matches=${counts.communicationTicNoteMatches}`);
    if (wecomRows.length) assertCheck(counts.communicationWecomMatches > 0, '沟通中心企微导入证据', `matches=${counts.communicationWecomMatches}`);
    if (smsRows.length) assertCheck(counts.communicationSmsMatches > 0, '沟通中心短信导入证据', `matches=${counts.communicationSmsMatches}`);
    if (paymentRows.length) assertCheck(counts.communicationPaymentMatches > 0, '沟通中心支付导入证据', `matches=${counts.communicationPaymentMatches}`);

    const logs = rowsFrom(await apiData<Row[]>('同步日志查询', '/api/integrations/logs'));
    const requiredLogProviders = [
      'CRM',
      'POS',
      ticNoteRows.length ? 'TicNote' : '',
      wecomRows.length ? '企业微信' : '',
      smsRows.length ? '短信' : '',
      paymentRows.length ? '支付' : ''
    ].filter(Boolean);
    assertCheck(requiredLogProviders.every((provider) => logs.some((item) => stringField(item, 'provider') === provider)), '同步日志可追溯', `logs=${logs.length}, required=${requiredLogProviders.join('/')}`);

    const { outputPath, markdownPath, report } = writeReport('pass');
    console.log('\nTarget data import completed.');
    console.log(`checks=${checks.length}`);
    console.log(`reportFile=${outputPath}`);
    console.log(`reportMarkdown=${markdownPath}`);
    if (expectProduction) console.log(`TARGET_DATA_IMPORT_COMPLETED_AT=${report.generatedAt}`);
    else console.log('Dry-run only: do not use this output as target environment evidence.');
  } finally {
    await closeLocalServer();
  }
}

run().catch(async (error) => {
  await closeLocalServer();
  if (!checks.some((item) => item.status === 'fail')) {
    addCheck('目标CSV导入异常', 'fail', error instanceof Error ? error.message : String(error));
  }
  const { outputPath } = writeReport('fail');
  console.error(error instanceof Error ? error.message : String(error));
  console.error(`reportFile=${outputPath}`);
  process.exit(1);
});
