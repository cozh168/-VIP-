import { mkdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';

type EnvRequirement = {
  name: string;
  requiredValue?: string;
  pattern?: string;
  optional?: boolean;
  fallbackFrom?: string[];
  secret?: boolean;
  description: string;
  missingImpact: string;
};

const root = process.cwd();
const reportDir = path.resolve(root, process.env.TARGET_READINESS_DIR || 'reports');
const jsonFile = path.resolve(reportDir, process.env.TARGET_READINESS_JSON || 'target-readiness-pack.json');
const markdownFile = path.resolve(reportDir, process.env.TARGET_READINESS_MD || 'target-readiness-pack.md');
const generatedAt = new Date().toISOString();

const providerPrefixes = ['POS', 'CRM', 'WECOM', 'TICNOTE', 'SMS', 'PAYMENT'];

const envRequirements: EnvRequirement[] = [
  { name: 'APP_MODE', requiredValue: 'production', description: '后端生产模式', missingImpact: '生产启动门禁不会按正式规则运行。' },
  { name: 'VITE_APP_MODE', requiredValue: 'production', description: '前端生产模式', missingImpact: '前端可能仍按演示模式暴露 mock 行为。' },
  { name: 'NODE_ENV', requiredValue: 'production', description: 'Node运行模式', missingImpact: '运行时优化和日志行为不符合生产。' },
  { name: 'DATABASE_URL', pattern: '^postgres(ql)?://', secret: true, description: 'PostgreSQL连接串', missingImpact: '业务数据不能进入正式生产数据库。' },
  { name: 'SESSION_SECRET', secret: true, description: '会话签名密钥，不少于32位', missingImpact: '登录会话安全不达标。' },
  { name: 'PAYMENT_CALLBACK_TOKEN', secret: true, description: '支付回调校验token', missingImpact: '支付回调无法可信验收。' },
  { name: 'SMS_CALLBACK_TOKEN', secret: true, description: '短信回调校验token', missingImpact: '短信状态回调无法可信验收。' },
  { name: 'TICNOTE_ANALYSIS_CALLBACK_TOKEN', secret: true, description: 'TicNote对话分析回调校验token', missingImpact: '通义听悟/对话分析回调无法可信验收。' },
  { name: 'EXTERNAL_PROVIDER_MODE', requiredValue: 'real', description: '外部接口真实模式', missingImpact: '系统可能仍使用 mock provider。' },
  { name: 'TASK_GENERATION_SCHEDULER_ENABLED', requiredValue: 'true', description: '后端任务生成调度', missingImpact: '会员到期、生日、TicNote下次跟进可能依赖人工触发。' },
  { name: 'PRODUCTION_SMOKE_BASE_URL', pattern: '^https://', description: '目标环境HTTPS地址', missingImpact: '无法证明目标服务对外可访问。' },
  { name: 'PRODUCTION_SMOKE_USER_ID', description: '目标环境验收账号', missingImpact: '无法跑真实登录和角色权限smoke。' },
  { name: 'PRODUCTION_SMOKE_PASSWORD', secret: true, description: '目标环境验收账号密码', missingImpact: '无法跑真实登录和角色权限smoke。' },
  { name: 'TARGET_DATA_IMPORT_BASE_URL', pattern: '^https://', fallbackFrom: ['PRODUCTION_SMOKE_BASE_URL'], description: '首批数据导入目标地址，可复用smoke地址', missingImpact: '无法执行 target:data-import 和 target:data-import-check。' },
  { name: 'TARGET_DATA_IMPORT_USER_ID', fallbackFrom: ['PRODUCTION_SMOKE_USER_ID'], description: '首批数据导入账号，可复用smoke账号', missingImpact: '无法登录目标系统执行CRM/POS导入。' },
  { name: 'TARGET_DATA_IMPORT_PASSWORD', fallbackFrom: ['PRODUCTION_SMOKE_PASSWORD'], secret: true, description: '首批数据导入账号密码，可复用smoke密码', missingImpact: '无法登录目标系统执行CRM/POS导入。' },
  { name: 'TARGET_DATA_IMPORT_CONFIRM', requiredValue: 'import', description: '目标CSV导入写入确认', missingImpact: 'target:data-import 会拒绝写入真实业务数据。' },
  { name: 'TARGET_CRM_CSV_FILE', description: '首批CRM会员CSV文件路径', missingImpact: '无法执行CRM会员和客户主档导入。' },
  { name: 'TARGET_POS_CSV_FILE', description: '首批POS订单CSV文件路径', missingImpact: '无法执行POS消费证据导入。' },
  { name: 'PRODUCTION_LOAD_BASE_URL', pattern: '^https://', fallbackFrom: ['PRODUCTION_SMOKE_BASE_URL'], description: '负载冒烟HTTPS地址，可复用smoke地址', missingImpact: '无法独立记录负载冒烟目标。' },
  { name: 'PRODUCTION_LOAD_USER_ID', fallbackFrom: ['PRODUCTION_SMOKE_USER_ID'], description: '负载冒烟账号，可复用smoke账号', missingImpact: '无法跑核心API负载冒烟。' },
  { name: 'PRODUCTION_LOAD_PASSWORD', fallbackFrom: ['PRODUCTION_SMOKE_PASSWORD'], secret: true, description: '负载冒烟账号密码，可复用smoke密码', missingImpact: '无法跑核心API负载冒烟。' },
  ...providerPrefixes.flatMap((prefix) => [
    { name: `REAL_${prefix}_PROVIDER_ENABLED`, requiredValue: 'true', description: `${prefix}真实provider运行开关`, missingImpact: `${prefix}不能进入真实联调验收。` },
    { name: `${prefix}_PROVIDER_PROXY_URL`, pattern: '^https://', description: `${prefix}统一HTTP provider proxy地址`, missingImpact: `${prefix}契约检查只能返回 NOT_CONFIGURED。` },
    { name: `${prefix}_PROVIDER_PROXY_TOKEN`, optional: true, secret: true, description: `${prefix} provider proxy鉴权token，如代理不需要可留空但需有接口团队确认`, missingImpact: `${prefix}代理如要求鉴权则无法连接。` }
  ])
];

const evidenceMarkers = [
  'GO_LIVE_CHECK_PASSED_AT',
  'PREPROD_DEPLOYMENT_CHECK_PASSED_AT',
  'RELEASE_PACKAGE_CHECK_PASSED_AT',
  'PROVIDER_CONTRACT_PASSED_AT',
  'POSTGRES_REHEARSAL_PASSED_AT',
  'TARGET_DATA_IMPORT_PASSED_AT',
  'PRODUCTION_SMOKE_PASSED_AT',
  'LOAD_TEST_PASSED_AT',
  'TARGET_GO_LIVE_CHECK_PASSED_AT'
];

const targetSteps = [
  {
    order: 1,
    name: '部署发布包',
    command: 'tar -xzf release/laoyou-pizza-vip-sales-service-*.tar.gz && npm ci --omit=dev && npm run build',
    expectedEvidence: '应用代码、dist和server可在目标服务器安装构建。'
  },
  {
    order: 2,
    name: '配置目标环境变量',
    command: '按 reports/target-readiness-pack.md 填入生产环境变量，真实Secret只进入部署平台或服务器环境变量。',
    expectedEvidence: 'APP_MODE、DATABASE_URL、SESSION_SECRET、provider proxy和验收账号均已配置。'
  },
  {
    order: 3,
    name: '生产环境变量严格预检',
    command: 'PRODUCTION_ENV_STRICT=true PRODUCTION_ENV_REQUIRE_PROVIDERS=true npm run env:production-check',
    expectedEvidence: '生产模式、PostgreSQL、Secret、provider开关和proxy均通过。'
  },
  {
    order: 4,
    name: '真实provider契约检查',
    command: 'PROVIDER_CONTRACT_STRICT=true PROVIDER_CONTRACT_REPORT_FILE=reports/provider-contract-check.json npm run provider:contract-check',
    expectedEvidence: 'PROVIDER_CONTRACT_PASSED_AT=<ISO时间>'
  },
  {
    order: 5,
    name: 'PostgreSQL迁移、备份和smoke演练',
    command: 'APP_MODE=production VITE_APP_MODE=production DATABASE_URL=postgres://... npm run db:postgres:rehearsal',
    expectedEvidence: 'POSTGRES_REHEARSAL_PASSED_AT=<ISO时间>'
  },
  {
    order: 6,
    name: '导入首批CRM/POS CSV',
    command: 'TARGET_DATA_IMPORT_BASE_URL=https://... TARGET_DATA_IMPORT_USER_ID=... TARGET_DATA_IMPORT_PASSWORD=... TARGET_DATA_IMPORT_CONFIRM=import TARGET_CRM_CSV_FILE=/secure/import/crm-members.csv TARGET_POS_CSV_FILE=/secure/import/pos-orders.csv npm run target:data-import',
    expectedEvidence: 'reports/target-data-import-latest.md/json，CRM/POS CSV成功写入目标系统，失败行为0，工作台可消费导入证据。'
  },
  {
    order: 7,
    name: '首批真实数据导入验收',
    command: 'TARGET_DATA_IMPORT_BASE_URL=https://... TARGET_DATA_IMPORT_USER_ID=... TARGET_DATA_IMPORT_PASSWORD=... npm run target:data-import-check',
    expectedEvidence: 'TARGET_DATA_IMPORT_PASSED_AT=<ISO时间>，reports/target-data-import-check-latest.md/json，CRM建档、POS挂接、任务生成、沟通证据链和AI销售教练均能消费真实样本；至少1位客户形成CRM+POS+任务+沟通+对话分析+AI复盘完整证据闭环。'
  },
  {
    order: 8,
    name: '生产服务smoke验收',
    command: 'PRODUCTION_SMOKE_BASE_URL=https://... PRODUCTION_SMOKE_USER_ID=... PRODUCTION_SMOKE_PASSWORD=... npm run smoke:production',
    expectedEvidence: 'PRODUCTION_SMOKE_PASSED_AT=<ISO时间>'
  },
  {
    order: 9,
    name: '核心API负载冒烟',
    command: 'PRODUCTION_LOAD_BASE_URL=https://... PRODUCTION_LOAD_USER_ID=... PRODUCTION_LOAD_PASSWORD=... npm run load:production',
    expectedEvidence: 'LOAD_TEST_PASSED_AT=<ISO时间>'
  },
  {
    order: 10,
    name: '目标环境总验收',
    command: 'npm run go-live:target-check',
    expectedEvidence: 'TARGET_GO_LIVE_CHECK_PASSED_AT=<ISO时间>，reports/target-go-live-check-latest.md/json 和 release evidence 进入 ready_for_trial。'
  }
];

function envStatus(item: EnvRequirement) {
  const value = process.env[item.name]?.trim();
  const fallback = item.fallbackFrom?.find((name) => Boolean(process.env[name]?.trim()));
  const fallbackValue = fallback ? process.env[fallback]?.trim() : undefined;
  const effectiveValue = value || fallbackValue;
  const set = Boolean(value);
  const ok = item.optional
    ? true
    : item.requiredValue
      ? effectiveValue === item.requiredValue
    : item.pattern
      ? Boolean(effectiveValue && new RegExp(item.pattern).test(effectiveValue))
      : Boolean(effectiveValue);
  return {
    ...item,
    set,
    fallback,
    ok,
    valueMasked: !effectiveValue
      ? item.optional
        ? 'optional'
        : 'unset'
      : item.secret
        ? maskSecret(effectiveValue || '')
        : `${effectiveValue}${!value && fallback ? `（复用${fallback}）` : ''}`
  };
}

function maskSecret(value: string) {
  if (value.length <= 8) return 'set';
  return `${value.slice(0, 3)}***${value.slice(-3)}`;
}

function statusIcon(ok: boolean) {
  return ok ? '通过' : '待配置';
}

const envChecks = envRequirements.map(envStatus);
const markerChecks = evidenceMarkers.map((name) => ({ name, value: process.env[name]?.trim() || '', set: Boolean(process.env[name]?.trim()) }));

const jsonReport = {
  generatedAt,
  targetState: envChecks.every((item) => item.ok) && markerChecks.every((item) => item.set) ? 'ready_marked' : 'target_setup_required',
  summary: {
    envTotal: envChecks.length,
    envReady: envChecks.filter((item) => item.ok).length,
    evidenceTotal: markerChecks.length,
    evidenceMarked: markerChecks.filter((item) => item.set).length
  },
  envChecks,
  evidenceMarkers: markerChecks,
  targetSteps
};

const markdown = [
  '# 老友批萨 VIP 系统目标环境执行包',
  '',
  `生成时间：${generatedAt}`,
  '',
  '## 用途',
  '',
  '这份文件给实施、后端和第三方接口团队使用。它不证明当前机器已经生产就绪，只列出客户目标环境必须配置的变量、必须执行的命令和必须归档的证据。',
  '',
  '正式结论只看 `npm run go-live:target-check` 和 `reports/release-evidence.md`。本地 `go-live:check` 只能证明发布包和壳层完整，不能替代目标环境 PostgreSQL、真实 provider、smoke 和负载验收。',
  '',
  '`npm run go-live:target-check` 无论前置项失败还是执行失败，都会输出 `reports/target-go-live-check-latest.md/json`，实施人员应优先按其中“下一步”逐项补齐。',
  '',
  '## 当前环境配置检查',
  '',
  '| 变量 | 当前状态 | 当前值 | 用途 | 缺失影响 |',
  '| --- | --- | --- | --- | --- |',
  ...envChecks.map((item) => `| \`${item.name}\` | ${statusIcon(item.ok)} | \`${item.valueMasked}\` | ${item.description} | ${item.missingImpact} |`),
  '',
  '## 必须归档的通过标记',
  '',
  '| 标记 | 当前状态 | 说明 |',
  '| --- | --- | --- |',
  ...markerChecks.map((item) => `| \`${item.name}\` | ${item.set ? '已设置' : '未设置'} | ${item.set ? item.value : '目标环境对应命令通过后再设置'} |`),
  '',
  '## 目标环境执行顺序',
  '',
  ...targetSteps.map((step) => [
    `### ${step.order}. ${step.name}`,
    '',
    '```bash',
    step.command,
    '```',
    '',
    `验收证据：${step.expectedEvidence}`,
    ''
  ].join('\n')),
  '## 不允许的上线方式',
  '',
  '- 不允许用本地 mock provider 代替真实 provider 联调。',
  '- 不允许用本地内存/JSON/SQLite 作为正式生产数据库。',
  '- 不允许把 `mockPaymentCallback`、前端模拟支付成功或本地 stub 当作真实支付成功。',
  '- 不允许把真实 Secret 写入前端代码、发布文档、Git仓库或 release 报告。',
  '- 不允许跳过 `go-live:target-check` 直接对客户声明上线就绪。',
  ''
].join('\n');

mkdirSync(reportDir, { recursive: true });
writeFileSync(jsonFile, `${JSON.stringify(jsonReport, null, 2)}\n`);
writeFileSync(markdownFile, `${markdown}\n`);

console.log('\nTarget readiness pack generated');
console.log(`envReady=${jsonReport.summary.envReady}/${jsonReport.summary.envTotal}`);
console.log(`evidenceMarked=${jsonReport.summary.evidenceMarked}/${jsonReport.summary.evidenceTotal}`);
console.log(`json=${path.relative(root, jsonFile)}`);
console.log(`markdown=${path.relative(root, markdownFile)}`);
