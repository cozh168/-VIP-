import { createServer, type Server } from 'node:http';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { parseSimpleCsv } from '../src/utils/csvImport';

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

interface TemplatePayload {
  fileName?: string;
  createMissingCustomers?: boolean;
  rows?: Record<string, string>[];
}

interface TemplateCheck {
  name: string;
  status: CheckStatus;
  detail: string;
}

interface ImportTemplateCheckReport {
  generatedAt: string;
  status: 'pass' | 'fail';
  baseUrl: string;
  isolatedRuntime: boolean;
  templates: {
    crmCsv: string;
    posCsv: string;
    ticNoteCsv: string;
    wecomCsv: string;
    smsCsv: string;
    paymentCsv: string;
    crmPayloadExample: string;
    posPayloadExample: string;
  };
  counts: Record<string, number>;
  summary: {
    total: number;
    pass: number;
    fail: number;
  };
  checks: TemplateCheck[];
}

const root = process.cwd();
const reportFile = process.env.IMPORT_TEMPLATE_CHECK_REPORT_FILE?.trim() || 'reports/import-template-check-latest.json';
const markdownFile = reportFile.replace(/\.json$/i, '.md');
const requestTimeoutMs = Number(process.env.IMPORT_TEMPLATE_CHECK_TIMEOUT_MS || 8000);
const crmCsvFile = 'fixtures/import-templates/crm-members-template.csv';
const posCsvFile = 'fixtures/import-templates/pos-orders-template.csv';
const ticNoteCsvFile = 'fixtures/import-templates/ticnote-records-template.csv';
const wecomCsvFile = 'fixtures/import-templates/wecom-messages-template.csv';
const smsCsvFile = 'fixtures/import-templates/sms-records-template.csv';
const paymentCsvFile = 'fixtures/import-templates/payment-orders-template.csv';
const crmPayloadFile = 'fixtures/import-templates/crm-upload-payload.example.json';
const posPayloadFile = 'fixtures/import-templates/pos-upload-payload.example.json';
const checks: TemplateCheck[] = [];
const counts: Record<string, number> = {};
let server: Server | undefined;
let baseUrl = '';
let token = '';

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

function configureIsolatedRuntime() {
  process.env.APP_MODE = 'demo';
  process.env.VITE_APP_MODE = 'demo';
  process.env.SERVER_DATA_FILE = '';
  process.env.SERVER_SQLITE_FILE = '';
  process.env.DATABASE_URL = '';
  process.env.EXTERNAL_PROVIDER_MODE = process.env.EXTERNAL_PROVIDER_MODE || 'mock';
}

function resolve(relativePath: string) {
  return path.resolve(root, relativePath);
}

function readTemplateCsv(relativePath: string, requiredHeaders: string[]) {
  const text = readFileSync(resolve(relativePath), 'utf8');
  const rows = parseSimpleCsv(text);
  const headers = Object.keys(rows[0] || {});
  assertCheck(rows.length > 0, `${relativePath} 可解析`, `rows=${rows.length}`);
  for (const header of requiredHeaders) {
    assertCheck(headers.includes(header), `${relativePath} 字段 ${header}`, `headers=${headers.join(',')}`);
  }
  return rows;
}

function readPayloadExample(relativePath: string, requiredFields: string[]) {
  const payload = JSON.parse(readFileSync(resolve(relativePath), 'utf8')) as TemplatePayload;
  const rows = Array.isArray(payload.rows) ? payload.rows : [];
  assertCheck(Boolean(payload.fileName && rows.length), `${relativePath} 请求结构`, `fileName=${payload.fileName || 'missing'}, rows=${rows.length}`);
  for (const field of requiredFields) {
    assertCheck(Object.prototype.hasOwnProperty.call(rows[0] || {}, field), `${relativePath} 字段 ${field}`, `rowFields=${Object.keys(rows[0] || {}).join(',')}`);
  }
  return payload;
}

async function listen(appServer: Server): Promise<string> {
  await new Promise<void>((resolveListen) => appServer.listen(0, '127.0.0.1', resolveListen));
  const address = appServer.address();
  if (!address || typeof address === 'string') throw new Error('无法获取模板导入验收服务地址');
  return `http://127.0.0.1:${address.port}`;
}

async function closeServer() {
  if (!server?.listening) return;
  await new Promise<void>((resolveClose, reject) => server?.close((error) => (error ? reject(error) : resolveClose())));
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

async function apiData<T = unknown>(name: string, urlPath: string) {
  const result = await request<T>(urlPath);
  assertCheck(result.status === 200 && result.body.success !== false, name, `HTTP ${result.status} / traceId ${result.body.traceId || 'missing'}`);
  return result.body.data as T;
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

function writeReport(status: ImportTemplateCheckReport['status']) {
  const outputPath = resolve(reportFile);
  const markdownPath = resolve(markdownFile);
  mkdirSync(path.dirname(outputPath), { recursive: true });
  const report: ImportTemplateCheckReport = {
    generatedAt: new Date().toISOString(),
    status,
    baseUrl,
    isolatedRuntime: true,
    templates: {
      crmCsv: crmCsvFile,
      posCsv: posCsvFile,
      ticNoteCsv: ticNoteCsvFile,
      wecomCsv: wecomCsvFile,
      smsCsv: smsCsvFile,
      paymentCsv: paymentCsvFile,
      crmPayloadExample: crmPayloadFile,
      posPayloadExample: posPayloadFile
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

function renderMarkdown(report: ImportTemplateCheckReport) {
  return `${[
    '# 导入模板可用性自动验收报告',
    '',
    `生成时间：${report.generatedAt}`,
    `状态：${report.status}`,
    `隔离运行：${report.isolatedRuntime ? '是' : '否'}`,
    '',
    '## 模板文件',
    '',
    `- CRM CSV：${report.templates.crmCsv}`,
    `- POS CSV：${report.templates.posCsv}`,
    `- TicNote CSV：${report.templates.ticNoteCsv}`,
    `- 企微 CSV：${report.templates.wecomCsv}`,
    `- 短信 CSV：${report.templates.smsCsv}`,
    `- 支付 CSV：${report.templates.paymentCsv}`,
    `- CRM JSON样例：${report.templates.crmPayloadExample}`,
    `- POS JSON样例：${report.templates.posPayloadExample}`,
    '',
    '## 计数',
    '',
    '| 指标 | 数量 |',
    '| --- | ---: |',
    `| CRM模板行 | ${report.counts.crmTemplateRows || 0} |`,
    `| CRM导入成功 | ${report.counts.crmSuccess || 0} |`,
    `| CRM自动建档 | ${report.counts.crmCreatedCustomers || 0} |`,
    `| POS模板行 | ${report.counts.posTemplateRows || 0} |`,
    `| POS导入成功 | ${report.counts.posSuccess || 0} |`,
    `| POS失败行 | ${report.counts.posFailed || 0} |`,
    `| TicNote模板行 | ${report.counts.ticNoteTemplateRows || 0} |`,
    `| TicNote导入成功 | ${report.counts.ticNoteSuccess || 0} |`,
    `| 企微模板行 | ${report.counts.wecomTemplateRows || 0} |`,
    `| 企微导入成功 | ${report.counts.wecomSuccess || 0} |`,
    `| 短信模板行 | ${report.counts.smsTemplateRows || 0} |`,
    `| 短信导入成功 | ${report.counts.smsSuccess || 0} |`,
    `| 支付模板行 | ${report.counts.paymentTemplateRows || 0} |`,
    `| 支付导入成功 | ${report.counts.paymentSuccess || 0} |`,
    `| 工作台CRM证据 | ${report.counts.workbenchCrmMatches || 0} |`,
    `| 工作台POS证据 | ${report.counts.workbenchOrderMatches || 0} |`,
    `| 沟通中心TicNote证据 | ${report.counts.communicationTicNoteMatches || 0} |`,
    `| 沟通中心企微证据 | ${report.counts.communicationWecomMatches || 0} |`,
    `| 沟通中心短信证据 | ${report.counts.communicationSmsMatches || 0} |`,
    `| 沟通中心支付证据 | ${report.counts.communicationPaymentMatches || 0} |`,
    '',
    '## 检查项',
    '',
    '| 项目 | 状态 | 详情 |',
    '| --- | --- | --- |',
    ...report.checks.map((item) => `| ${item.name} | ${item.status === 'pass' ? '通过' : '失败'} | ${item.detail} |`),
    '',
    '说明：本报告只验证交付包内可填写模板和导入接口能在隔离后端中真实跑通；客户目标环境真实数据仍以 `npm run target:data-import-check` 为最终验收。',
    ''
  ].join('\n')}\n`;
}

function assertPayloadMatchesCsv(payload: TemplatePayload, csvRows: Record<string, string>[], uniqueField: string, name: string) {
  const payloadRows = Array.isArray(payload.rows) ? payload.rows : [];
  for (const payloadRow of payloadRows) {
    const uniqueValue = payloadRow[uniqueField];
    assertCheck(Boolean(uniqueValue), `${name} JSON样例关键字段`, `${uniqueField}=${uniqueValue || 'missing'}`);
    const csvRow = csvRows.find((row) => row[uniqueField] === uniqueValue);
    assertCheck(Boolean(csvRow), `${name} JSON样例可在CSV中找到`, `${uniqueField}=${uniqueValue}`);
  }
}

async function uploadTemplateRows(urlPath: string, label: string, fileName: string, rows: Record<string, string>[]) {
  const uploaded = await request<Row>(urlPath, {
    method: 'POST',
    body: JSON.stringify({
      fileName,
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
    `${fileName} 模板导入`,
    `success=${successCount}, failed=${failedCount}`
  );
  return rowsFrom(data.preview);
}

async function run() {
  const crmRows = readTemplateCsv(crmCsvFile, ['姓名', '手机号', '会员编号', '门店ID', '会员等级', '储值余额', '券包数量']);
  const posRows = readTemplateCsv(posCsvFile, ['订单号', '手机号', '会员编号', '门店ID', '消费时间', '菜品明细', '实付金额']);
  const ticNoteRows = readTemplateCsv(ticNoteCsvFile, ['听记ID', '手机号', '会员编号', '门店ID', '逐字稿', '摘要', '下一步动作']);
  const wecomRows = readTemplateCsv(wecomCsvFile, ['消息ID', '手机号', '会员编号', '门店ID', '消息内容', '状态', '发送时间']);
  const smsRows = readTemplateCsv(smsCsvFile, ['短信ID', '手机号', '会员编号', '门店ID', '短信内容', '状态', '发送时间']);
  const paymentRows = readTemplateCsv(paymentCsvFile, ['支付订单ID', '手机号', '会员编号', '门店ID', '商品名称', '实付金额', '支付状态']);
  const crmPayload = readPayloadExample(crmPayloadFile, ['姓名', '手机号', '会员编号', '门店ID']);
  const posPayload = readPayloadExample(posPayloadFile, ['订单号', '手机号', '会员编号', '门店ID']);
  assertPayloadMatchesCsv(crmPayload, crmRows, '会员编号', 'CRM');
  assertPayloadMatchesCsv(posPayload, posRows, '订单号', 'POS');
  counts.crmTemplateRows = crmRows.length;
  counts.posTemplateRows = posRows.length;
  counts.ticNoteTemplateRows = ticNoteRows.length;
  counts.wecomTemplateRows = wecomRows.length;
  counts.smsTemplateRows = smsRows.length;
  counts.paymentTemplateRows = paymentRows.length;

  configureIsolatedRuntime();
  const { createServerAppAsync } = await import('../server/app');
  const app = await createServerAppAsync();
  server = createServer(app.handle);
  baseUrl = await listen(server);

  try {
    const health = await request<{ status?: string }>('/api/health');
    assertCheck(health.status === 200 && health.body.success && health.body.data?.status === 'ok', '隔离服务健康检查', `HTTP ${health.status}`);

    const login = await request<{ token?: string }>('/api/auth/login', {
      method: 'POST',
      body: JSON.stringify({ role: 'boss' })
    });
    assertCheck(login.status === 200 && Boolean(login.body.data?.token), '验收账号登录', `HTTP ${login.status}`);
    token = String(login.body.data?.token || '');

    const crm = await request<Row>('/api/crm/upload', {
      method: 'POST',
      body: JSON.stringify({
        fileName: 'crm-members-template.csv',
        createMissingCustomers: true,
        rows: crmRows
      })
    });
    const crmData = crm.body.data || {};
    counts.crmSuccess = numberField(crmData, 'successCount');
    counts.crmCreatedCustomers = numberField(crmData, 'createdCustomerCount');
    counts.crmFailed = numberField(crmData, 'failedCount');
    assertCheck(
      crm.status === 200 && counts.crmSuccess === crmRows.length && counts.crmCreatedCustomers === crmRows.length && counts.crmFailed === 0,
      'CRM模板导入并自动建档',
      `success=${counts.crmSuccess}, created=${counts.crmCreatedCustomers}, failed=${counts.crmFailed}`
    );

    const pos = await request<Row>('/api/pos/upload', {
      method: 'POST',
      body: JSON.stringify({
        fileName: 'pos-orders-template.csv',
        rows: posRows
      })
    });
    const posData = pos.body.data || {};
    counts.posSuccess = numberField(posData, 'successCount');
    counts.posFailed = numberField(posData, 'failedCount');
    assertCheck(
      pos.status === 200 && counts.posSuccess === posRows.length && counts.posFailed === 0,
      'POS模板导入并匹配CRM客户',
      `success=${counts.posSuccess}, failed=${counts.posFailed}`
    );

    await uploadTemplateRows('/api/ticnote/upload', 'ticNote', 'ticnote-records-template.csv', ticNoteRows);
    await uploadTemplateRows('/api/wecom/upload', 'wecom', 'wecom-messages-template.csv', wecomRows);
    await uploadTemplateRows('/api/sms/upload', 'sms', 'sms-records-template.csv', smsRows);
    await uploadTemplateRows('/api/payments/upload', 'payment', 'payment-orders-template.csv', paymentRows);

    for (const crmRow of crmRows) {
      const memberNo = crmRow['会员编号'];
      const customerRows = rowsFrom(await apiData<Row[]>('客户主档查询', `/api/customers?keyword=${encodeURIComponent(memberNo)}`));
      const customer = customerRows.find((item) => stringField(item, 'memberId') === memberNo);
      const paidAmount = posRows
        .filter((row) => row['会员编号'] === memberNo)
        .reduce((sum, row) => sum + Number(row['实付金额'] || 0), 0);
      assertCheck(Boolean(customer), `客户主档可查 ${memberNo}`, `rows=${customerRows.length}`);
      assertCheck(numberField(customer, 'totalSpend') >= paidAmount, `客户消费汇总 ${memberNo}`, `totalSpend=${numberField(customer, 'totalSpend')}, expected>=${paidAmount}`);
    }

    const workbench = await apiData<Row>('工作台消费模板导入数据', '/api/workbench/context');
    const workbenchCrm = rowsFrom(workbench.crmMembers);
    const workbenchOrders = rowsFrom(workbench.orders);
    counts.workbenchCrmMatches = crmRows.filter((row) => workbenchCrm.some((item) => stringField(item, 'memberNo') === row['会员编号'])).length;
    counts.workbenchOrderMatches = posRows.filter((row) => workbenchOrders.some((item) => stringField(item, 'orderNo') === row['订单号'])).length;
    assertCheck(counts.workbenchCrmMatches === crmRows.length, '工作台可消费CRM模板证据', `matches=${counts.workbenchCrmMatches}/${crmRows.length}`);
    assertCheck(counts.workbenchOrderMatches === posRows.length, '工作台可消费POS模板证据', `matches=${counts.workbenchOrderMatches}/${posRows.length}`);

    const communications = await apiData<Row>('沟通证据中心消费模板导入数据', '/api/communications/context');
    const communicationTicNotes = rowsFrom(communications.ticNoteRecords);
    const communicationWecom = rowsFrom(communications.wecomMessages);
    const communicationSms = rowsFrom(communications.smsSendRecords);
    const communicationPayments = rowsFrom(communications.paymentOrders);
    counts.communicationTicNoteMatches = ticNoteRows.filter((row) => communicationTicNotes.some((item) => stringField(item, 'recordId') === row['听记ID'])).length;
    counts.communicationWecomMatches = wecomRows.filter((row) => communicationWecom.some((item) => stringField(item, 'content') === row['消息内容'])).length;
    counts.communicationSmsMatches = smsRows.filter((row) => communicationSms.some((item) => stringField(item, 'content') === row['短信内容'])).length;
    counts.communicationPaymentMatches = paymentRows.filter((row) => communicationPayments.some((item) => stringField(item, 'transactionNo') === row['交易号'])).length;
    assertCheck(counts.communicationTicNoteMatches === ticNoteRows.length, '沟通中心可消费TicNote模板证据', `matches=${counts.communicationTicNoteMatches}/${ticNoteRows.length}`);
    assertCheck(counts.communicationWecomMatches === wecomRows.length, '沟通中心可消费企微模板证据', `matches=${counts.communicationWecomMatches}/${wecomRows.length}`);
    assertCheck(counts.communicationSmsMatches === smsRows.length, '沟通中心可消费短信模板证据', `matches=${counts.communicationSmsMatches}/${smsRows.length}`);
    assertCheck(counts.communicationPaymentMatches === paymentRows.length, '沟通中心可消费支付模板证据', `matches=${counts.communicationPaymentMatches}/${paymentRows.length}`);

    const logs = rowsFrom(await apiData<Row[]>('导入同步日志查询', '/api/integrations/logs'));
    const requiredLogProviders = ['CRM', 'POS', 'TicNote', '企业微信', '短信', '支付'];
    assertCheck(requiredLogProviders.every((provider) => logs.some((item) => stringField(item, 'provider') === provider)), '导入日志可追溯', `logs=${logs.length}`);

    const generated = await request<Row[]>('/api/follow-tasks/generate', { method: 'POST' });
    assertCheck(generated.status === 200 && generated.body.success !== false, '导入后任务引擎可执行', `HTTP ${generated.status} / traceId ${generated.body.traceId || 'missing'}`);

    const { outputPath, markdownPath } = writeReport('pass');
    console.log('\nImport template check passed.');
    console.log(`checks=${checks.length}`);
    console.log(`reportFile=${outputPath}`);
    console.log(`reportMarkdown=${markdownPath}`);
  } finally {
    await closeServer();
  }
}

run().catch(async (error) => {
  await closeServer();
  if (!checks.some((item) => item.status === 'fail')) {
    addCheck('导入模板验收异常', 'fail', error instanceof Error ? error.message : String(error));
  }
  const { outputPath } = writeReport('fail');
  console.error(error instanceof Error ? error.message : String(error));
  console.error(`reportFile=${outputPath}`);
  process.exit(1);
});
