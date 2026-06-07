import { createServer, type Server } from 'node:http';
import { mkdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import dayjs from 'dayjs';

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

interface RehearsalCheck {
  name: string;
  status: CheckStatus;
  detail: string;
}

interface ImportApiRehearsalReport {
  generatedAt: string;
  status: 'pass' | 'fail';
  baseUrl: string;
  isolatedRuntime: boolean;
  sample: {
    customerName: string;
    memberNo: string;
    orderNo: string;
    ticNoteRecordId?: string;
    taskId?: string;
  };
  counts: Record<string, number>;
  summary: {
    total: number;
    pass: number;
    fail: number;
  };
  checks: RehearsalCheck[];
}

const reportFile = process.env.IMPORT_API_REHEARSAL_REPORT_FILE?.trim() || 'reports/import-api-rehearsal-latest.json';
const markdownFile = reportFile.replace(/\.json$/i, '.md');
const requestTimeoutMs = Number(process.env.IMPORT_API_REHEARSAL_TIMEOUT_MS || 8000);
const checks: RehearsalCheck[] = [];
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

async function listen(appServer: Server): Promise<string> {
  await new Promise<void>((resolve) => appServer.listen(0, '127.0.0.1', resolve));
  const address = appServer.address();
  if (!address || typeof address === 'string') throw new Error('无法获取导入接口演练服务地址');
  return `http://127.0.0.1:${address.port}`;
}

async function closeServer() {
  if (!server?.listening) return;
  await new Promise<void>((resolve, reject) => server?.close((error) => (error ? reject(error) : resolve())));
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

function rowsFrom(data: unknown): Row[] {
  if (Array.isArray(data)) return data.filter(isRow);
  if (isRow(data)) {
    if (Array.isArray(data.list)) return data.list.filter(isRow);
    if (Array.isArray(data.items)) return data.items.filter(isRow);
  }
  return [];
}

function isRow(value: unknown): value is Row {
  return Boolean(value && typeof value === 'object' && !Array.isArray(value));
}

function stringField(row: Row | undefined, key: string) {
  const value = row?.[key];
  return typeof value === 'string' ? value : '';
}

function numberField(row: Row | undefined, key: string) {
  const value = row?.[key];
  return typeof value === 'number' ? value : Number(value || 0);
}

function writeReport(status: ImportApiRehearsalReport['status'], sample: ImportApiRehearsalReport['sample']) {
  const outputPath = path.resolve(process.cwd(), reportFile);
  const markdownPath = path.resolve(process.cwd(), markdownFile);
  mkdirSync(path.dirname(outputPath), { recursive: true });
  const report: ImportApiRehearsalReport = {
    generatedAt: new Date().toISOString(),
    status,
    baseUrl,
    isolatedRuntime: true,
    sample,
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

function renderMarkdown(report: ImportApiRehearsalReport) {
  return `${[
    '# 导入接口与证据闭环本地演练报告',
    '',
    `生成时间：${report.generatedAt}`,
    `状态：${report.status}`,
    `隔离运行：${report.isolatedRuntime ? '是' : '否'}`,
    `临时服务：${report.baseUrl}`,
    '',
    '## 样本',
    '',
    `- 客户：${report.sample.customerName}`,
    `- 会员编号：${report.sample.memberNo}`,
    `- POS订单号：${report.sample.orderNo}`,
    '',
    '## 计数',
    '',
    '| 指标 | 数量 |',
    '| --- | ---: |',
    `| CRM成功行 | ${report.counts.crmSuccess || 0} |`,
    `| CRM重复创建数 | ${report.counts.crmDuplicateCreated || 0} |`,
    `| POS成功行 | ${report.counts.posSuccess || 0} |`,
    `| POS失败行 | ${report.counts.posFailed || 0} |`,
    `| 任务生成数 | ${report.counts.generatedTasks || 0} |`,
    `| 样本任务数 | ${report.counts.sampleTasks || 0} |`,
    `| TicNote绑定数 | ${report.counts.linkedTicNotes || 0} |`,
    `| 对话分析结果 | ${report.counts.conversationAnalysis || 0} |`,
    `| AI销售教练复盘 | ${report.counts.aiReviews || 0} |`,
    `| 完整证据闭环客户 | ${report.counts.fullEvidenceLoopCustomers || 0} |`,
    '',
    '## 检查项',
    '',
    '| 项目 | 状态 | 详情 |',
    '| --- | --- | --- |',
    ...report.checks.map((item) => `| ${item.name} | ${item.status === 'pass' ? '通过' : '失败'} | ${item.detail} |`),
    '',
    '说明：本演练只使用隔离内存服务和假样本，证明 CRM/POS 导入、任务生成、TicNote、对话分析、沟通证据链和 AI 销售教练复盘链路可执行；目标环境真实数据仍以 `npm run target:data-import-check` 为准。',
    ''
  ].join('\n')}\n`;
}

async function run() {
  const runId = String(Date.now());
  const phone = `139${runId.slice(-8)}`;
  const customerName = `导入演练客户${phone.slice(-4)}`;
  const memberNo = `IMP-M-${runId.slice(-8)}`;
  const orderNo = `IMP-POS-${runId.slice(-8)}`;
  const sample: ImportApiRehearsalReport['sample'] = { customerName, memberNo, orderNo };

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
    assertCheck(login.status === 200 && Boolean(login.body.data?.token), '演练账号登录', `HTTP ${login.status}`);
    token = String(login.body.data?.token || '');

    const crm = await request<Row>('/api/crm/upload', {
      method: 'POST',
      body: JSON.stringify({
        fileName: `crm-import-rehearsal-${runId}.csv`,
        createMissingCustomers: true,
        rows: [
          {
            姓名: customerName,
            手机号: phone,
            会员编号: memberNo,
            门店ID: 'store-001',
            会员等级: '金卡',
            注册时间: dayjs().subtract(2, 'day').format('YYYY-MM-DD HH:mm:ss'),
            生日: dayjs().add(3, 'day').format('YYYY-MM-DD'),
            标签: '导入演练;CRM重点客户',
            权益: '生日券;会员折扣',
            储值余额: '23000',
            积分: '580',
            券包数量: '3',
            状态: '正常'
          }
        ]
      })
    });
    const crmData = crm.body.data || {};
    counts.crmSuccess = numberField(crmData, 'successCount');
    assertCheck(crm.status === 200 && counts.crmSuccess === 1 && numberField(crmData, 'createdCustomerCount') === 1, 'CRM导入自动建档', `success=${counts.crmSuccess}, created=${numberField(crmData, 'createdCustomerCount')}`);

    const duplicateCrm = await request<Row>('/api/crm/upload', {
      method: 'POST',
      body: JSON.stringify({
        fileName: `crm-import-rehearsal-duplicate-${runId}.csv`,
        createMissingCustomers: true,
        rows: [{ 姓名: customerName, 手机号: phone, 会员编号: memberNo, 门店ID: 'store-001', 会员等级: '金卡' }]
      })
    });
    counts.crmDuplicateCreated = numberField(duplicateCrm.body.data || {}, 'createdCustomerCount');
    assertCheck(duplicateCrm.status === 200 && counts.crmDuplicateCreated === 0, 'CRM重复导入幂等', `createdCustomerCount=${counts.crmDuplicateCreated}`);

    const customersData = await apiData<Row[]>('客户列表查询', `/api/customers?keyword=${encodeURIComponent(customerName)}`);
    const customer = rowsFrom(customersData).find((item) => stringField(item, 'name') === customerName);
    const customerId = stringField(customer, 'id');
    assertCheck(Boolean(customerId && stringField(customer, 'memberId') === memberNo), '客户主档可查询', `customerId=${customerId || 'missing'}, memberId=${stringField(customer, 'memberId')}`);

    const assign = await request<Row>(`/api/customers/${encodeURIComponent(customerId)}/assign`, {
      method: 'POST',
      body: JSON.stringify({ salesId: 'u-sales-1', reason: '导入接口演练分配销售' })
    });
    assertCheck(assign.status === 200 && assign.body.success !== false, '导入客户可分配销售', `HTTP ${assign.status}`);

    const pos = await request<Row>('/api/pos/upload', {
      method: 'POST',
      body: JSON.stringify({
        fileName: `pos-import-rehearsal-${runId}.csv`,
        rows: [
          {
            订单号: orderNo,
            手机号: `${phone.slice(0, 3)}-${phone.slice(3, 7)}-${phone.slice(7)}`,
            会员编号: memberNo,
            门店ID: 'store-001',
            消费时间: dayjs().subtract(1, 'day').hour(19).minute(30).second(0).format('YYYY-MM-DD HH:mm:ss'),
            订单金额: '198',
            实付金额: '188',
            菜品明细: '榴莲披萨*1*128;水果茶*2*60',
            支付方式: '微信支付',
            桌号: 'A08',
            收银员: '导入演练'
          },
          {
            订单号: `${orderNo}-BAD`,
            手机号: '13900009999',
            门店ID: 'store-001',
            实付金额: '30'
          }
        ]
      })
    });
    const posData = pos.body.data || {};
    counts.posSuccess = numberField(posData, 'successCount');
    counts.posFailed = numberField(posData, 'failedCount');
    assertCheck(pos.status === 200 && counts.posSuccess === 1 && counts.posFailed === 1, 'POS导入匹配和错误行', `success=${counts.posSuccess}, failed=${counts.posFailed}`);

    const detail = await apiData<Row>('客户详情消费证据', `/api/customers/${encodeURIComponent(customerId)}`);
    const detailCustomer = isRow(detail.customer) ? detail.customer : {};
    const detailOrders = rowsFrom(detail.orders);
    assertCheck(numberField(detailCustomer, 'totalSpend') >= 188 && detailOrders.some((item) => stringField(item, 'orderNo') === orderNo), '客户详情消费汇总', `totalSpend=${numberField(detailCustomer, 'totalSpend')}, orders=${detailOrders.length}`);

    const generated = await request<Row[]>('/api/follow-tasks/generate', { method: 'POST' });
    assertCheck(generated.status === 200 && generated.body.success !== false, '服务节点任务生成', `HTTP ${generated.status} / traceId ${generated.body.traceId || 'missing'}`);
    counts.generatedTasks = rowsFrom(generated.body.data).length;
    const taskData = await apiData<Row[]>('样本任务查询', `/api/follow-tasks?keyword=${encodeURIComponent(customerName)}`);
    const sampleTasks = rowsFrom(taskData).filter((task) => stringField(task, 'customerId') === customerId);
    counts.sampleTasks = sampleTasks.length;
    assertCheck(counts.sampleTasks > 0, '导入客户进入任务闭环', `sampleTasks=${counts.sampleTasks}, generated=${counts.generatedTasks}`);
    sample.taskId = stringField(sampleTasks[0], 'id');

    const ticNoteRecordsData = await apiData('TicNote听记记录查询', '/api/ticnote/records?page=1&pageSize=100');
    const ticNoteRecord = rowsFrom(ticNoteRecordsData)[0];
    const ticNoteRecordId = stringField(ticNoteRecord, 'id');
    assertCheck(Boolean(ticNoteRecordId), 'TicNote演练样本存在', `recordId=${ticNoteRecordId || 'missing'}`);
    sample.ticNoteRecordId = ticNoteRecordId;

    const linkedTicNote = await request<Row>(`/api/ticnote/records/${encodeURIComponent(ticNoteRecordId)}/link`, {
      method: 'POST',
      body: JSON.stringify({ customerId })
    });
    counts.linkedTicNotes = linkedTicNote.status === 200 && stringField(linkedTicNote.body.data as Row, 'customerId') === customerId ? 1 : 0;
    assertCheck(counts.linkedTicNotes === 1, 'TicNote绑定导入客户', `HTTP ${linkedTicNote.status}`);

    const ticNoteFollow = await request<Row>(`/api/ticnote/records/${encodeURIComponent(ticNoteRecordId)}/follow-record`, { method: 'POST' });
    assertCheck(ticNoteFollow.status === 200 && ticNoteFollow.body.success !== false, 'TicNote生成沟通证据', `HTTP ${ticNoteFollow.status}`);

    const conversationAnalysis = await request<Row>(`/api/ticnote/records/${encodeURIComponent(ticNoteRecordId)}/analyze`, { method: 'POST' });
    counts.conversationAnalysis = conversationAnalysis.status === 200 && stringField(conversationAnalysis.body.data as Row, 'customerId') === customerId ? 1 : 0;
    assertCheck(
      counts.conversationAnalysis === 1 && stringField(conversationAnalysis.body.data as Row, 'analysisStatus') === 'success',
      'TicNote对话分析生成结果',
      `HTTP ${conversationAnalysis.status}, status=${stringField(conversationAnalysis.body.data as Row, 'analysisStatus')}`
    );

    const aiReview = await request<Row>('/api/ai-coach/reviews/generate', {
      method: 'POST',
      body: JSON.stringify({ taskId: sample.taskId })
    });
    counts.aiReviews = aiReview.status === 200 && stringField(aiReview.body.data as Row, 'customerId') === customerId ? 1 : 0;
    assertCheck(counts.aiReviews === 1, 'AI销售教练生成复盘', `HTTP ${aiReview.status}, reviewId=${stringField(aiReview.body.data as Row, 'id')}`);

    const communication = await apiData<Row>('沟通证据链消费对话分析', '/api/communications/context');
    const analysisRows = rowsFrom(communication.conversationAnalysisResults);
    const ticNoteRows = rowsFrom(communication.ticNoteRecords);
    const interactionRows = rowsFrom(communication.interactions);
    const sampleHasCommunication =
      analysisRows.some((item) => stringField(item, 'customerId') === customerId) &&
      ticNoteRows.some((item) => stringField(item, 'customerId') === customerId) &&
      interactionRows.some((item) => stringField(item, 'customerId') === customerId);
    counts.fullEvidenceLoopCustomers = sampleHasCommunication && counts.aiReviews === 1 && counts.sampleTasks > 0 && counts.posSuccess === 1 && counts.crmSuccess === 1 ? 1 : 0;
    assertCheck(
      counts.fullEvidenceLoopCustomers === 1,
      '导入演练完整证据闭环',
      `crm=${counts.crmSuccess}, pos=${counts.posSuccess}, task=${counts.sampleTasks}, ticnote=${ticNoteRows.length}, analysis=${analysisRows.length}, review=${counts.aiReviews}`
    );

    const workbench = await apiData<Row>('工作台消费导入数据', '/api/workbench/context');
    const workbenchCrm = rowsFrom(workbench.crmMembers);
    const workbenchOrders = rowsFrom(workbench.orders);
    assertCheck(workbenchCrm.some((item) => stringField(item, 'memberNo') === memberNo) && workbenchOrders.some((item) => stringField(item, 'orderNo') === orderNo), '工作台可消费导入证据', `crmMembers=${workbenchCrm.length}, orders=${workbenchOrders.length}`);

    const logs = await apiData<Row[]>('导入同步日志', '/api/integrations/logs');
    assertCheck(rowsFrom(logs).some((item) => stringField(item, 'provider') === 'CRM') && rowsFrom(logs).some((item) => stringField(item, 'provider') === 'POS'), '导入日志可追溯', `logs=${rowsFrom(logs).length}`);

    const { outputPath, markdownPath } = writeReport('pass', sample);
    console.log('\nImport API rehearsal passed.');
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
    addCheck('导入接口演练异常', 'fail', error instanceof Error ? error.message : String(error));
  }
  const fallback = { customerName: 'unknown', memberNo: 'unknown', orderNo: 'unknown' };
  const { outputPath } = writeReport('fail', fallback);
  console.error(error instanceof Error ? error.message : String(error));
  console.error(`reportFile=${outputPath}`);
  process.exit(1);
});
