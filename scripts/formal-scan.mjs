import fs from 'node:fs';
import path from 'node:path';

const root = process.cwd();
const srcRoot = path.join(root, 'src');
const serverRoot = path.join(root, 'server');
const presentationDirs = ['pages', 'components', 'layouts'].map((dir) => path.join(srcRoot, dir));

function walk(dir, files = []) {
  if (!fs.existsSync(dir)) return files;
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) walk(full, files);
    else if (/\.(ts|tsx|js|jsx)$/.test(entry.name)) files.push(full);
  }
  return files;
}

const allFiles = walk(srcRoot);
const serverFiles = walk(serverRoot);
const presentationFiles = presentationDirs.flatMap((dir) => walk(dir));
const apiFirstServiceFiles = new Set(
  [
    'authService.ts',
    'userService.ts',
    'storeService.ts',
    'customerService.ts',
    'followTaskService.ts',
    'paymentService.ts',
    'smsService.ts',
    'membershipService.ts',
    'assignmentService.ts',
    'reportService.ts',
    'communicationService.ts',
    'aiAssistantService.ts',
    'workbenchContextService.ts',
    'auditService.ts',
    'salesKpiService.ts',
    'aiCoachService.ts',
    'posService.ts',
    'crmService.ts',
    'wecomService.ts',
    'ticNoteService.ts',
    'integrationService.ts',
    'aiSuggestionService.ts',
    'followNodeService.ts',
    'followTaskContextService.ts',
    'followUpContextService.ts',
    'knowledgeBaseService.ts',
    'receptionService.ts',
    'scriptTemplateService.ts',
    'vipService.ts',
    'systemConfigService.ts'
  ].map((file) =>
    path.join(srcRoot, 'services', file)
  )
);

const failures = [];
const warnings = [];

const apiClientFile = path.join(srcRoot, 'services', 'apiClient.ts');
const productionDemoGatewayFile = path.join(srcRoot, 'services', 'demoDataGateway.production.ts');
const viteConfigFile = path.join(root, 'vite.config.ts');
const serverAppFile = path.join(serverRoot, 'app.ts');
const serverIndexFile = path.join(serverRoot, 'index.ts');
const externalProvidersFile = path.join(serverRoot, 'providers', 'externalProviders.ts');
const postgresBackupFile = path.join(serverRoot, 'db', 'postgres', 'postgresBackup.ts');
const productionSmokeFile = path.join(root, 'scripts', 'production-smoke.ts');
const productionLoadFile = path.join(root, 'scripts', 'production-load-check.ts');
const providerContractCheckFile = path.join(root, 'scripts', 'provider-contract-check.ts');
const providerContractStubCheckFile = path.join(root, 'scripts', 'provider-contract-stub-check.ts');
const providerHandoffPackFile = path.join(root, 'scripts', 'provider-handoff-pack.ts');
const targetReadinessPackFile = path.join(root, 'scripts', 'target-readiness-pack.ts');
const productionEnvCheckFile = path.join(root, 'scripts', 'production-env-check.ts');
const ciWorkflowCheckFile = path.join(root, 'scripts', 'ci-workflow-check.ts');
const releaseEvidenceFile = path.join(root, 'scripts', 'release-evidence.ts');
const releasePackageCheckFile = path.join(root, 'scripts', 'release-package-check.ts');
const releaseBundleFile = path.join(root, 'scripts', 'release-bundle.ts');
const releaseFinalizeFile = path.join(root, 'scripts', 'release-finalize.ts');
const releaseBundleVerifyFile = path.join(root, 'scripts', 'release-bundle-verify.ts');
const releaseBundleSmokeFile = path.join(root, 'scripts', 'release-bundle-smoke.ts');
const releaseAttestFile = path.join(root, 'scripts', 'release-attest.ts');
const goLiveFinalizeFile = path.join(root, 'scripts', 'go-live-finalize.ts');
const targetGoLiveCheckFile = path.join(root, 'scripts', 'target-go-live-check.ts');
const targetDataImportFile = path.join(root, 'scripts', 'target-data-import.ts');
const targetDataImportCheckFile = path.join(root, 'scripts', 'target-data-import-check.ts');
const importTemplateCheckFile = path.join(root, 'scripts', 'import-template-check.ts');
const targetEvidencePackFile = path.join(root, 'scripts', 'target-evidence-pack.ts');
const preprodDeploymentCheckFile = path.join(root, 'scripts', 'preprod-deployment-check.ts');
const productionEnvExampleFile = path.join(root, '.env.production.example');
const preprodEnvExampleFile = path.join(root, '.env.preprod.example');
const dockerfileFile = path.join(root, 'Dockerfile');
const dockerComposePreprodFile = path.join(root, 'docker-compose.preprod.yml');
const dockerignoreFile = path.join(root, '.dockerignore');
const providerProxyOpenApiFile = path.join(root, 'docs', 'provider-proxy-openapi.yaml');
const providerProxyStubFile = path.join(root, 'scripts', 'provider-proxy-stub.ts');
const postgresRehearsalFile = path.join(root, 'scripts', 'postgres-production-rehearsal.ts');
const qualityGateWorkflowFile = path.join(root, '.github', 'workflows', 'quality-gates.yml');
const targetGoLiveWorkflowFile = path.join(root, '.github', 'workflows', 'target-go-live.yml');
const packageJsonFile = path.join(root, 'package.json');
const typesFile = path.join(srcRoot, 'types', 'index.ts');
const aiSuggestionFile = path.join(srcRoot, 'utils', 'aiSuggestion.ts');
const aiCoachDomainFile = path.join(serverRoot, 'domain', 'aiCoachDomain.ts');
const operationAssetDomainFile = path.join(serverRoot, 'domain', 'operationAssetDomain.ts');

function rel(file) {
  return path.relative(root, file);
}

function lineOf(content, index) {
  return content.slice(0, index).split('\n').length;
}

function stripQueryAndNormalize(apiPath) {
  return apiPath
    .split('?')[0]
    .replace(/\$\{[^}]+\}/g, ':param')
    .replace(/:[A-Za-z0-9_]+/g, ':param')
    .replace(/\/+/g, '/')
    .replace(/[),.;，。]+$/g, '');
}

function readQuotedValue(source, start) {
  let index = start;
  while (/\s/.test(source[index] || '')) index += 1;
  const quote = source[index];
  if (!['"', "'", '`'].includes(quote)) return null;
  let value = '';
  for (let i = index + 1; i < source.length; i += 1) {
    const char = source[i];
    if (char === '\\') {
      value += source[i + 1] || '';
      i += 1;
      continue;
    }
    if (char === quote) return { value, end: i + 1 };
    value += char;
  }
  return null;
}

function readCall(source, openIndex) {
  let depth = 0;
  let quote = null;
  for (let i = openIndex; i < source.length; i += 1) {
    const char = source[i];
    if (quote) {
      if (char === '\\') {
        i += 1;
      } else if (char === quote) {
        quote = null;
      }
      continue;
    }
    if (['"', "'", '`'].includes(char)) {
      quote = char;
      continue;
    }
    if (char === '(') depth += 1;
    if (char === ')') {
      depth -= 1;
      if (depth === 0) return source.slice(openIndex + 1, i);
    }
  }
  return null;
}

function extractApiCalls(files) {
  const calls = [];
  for (const file of files) {
    const content = fs.readFileSync(file, 'utf8');
    let index = 0;
    while ((index = content.indexOf('apiRequest', index)) !== -1) {
      const openIndex = content.indexOf('(', index);
      if (openIndex === -1) break;
      const args = readCall(content, openIndex);
      if (!args) {
        index += 'apiRequest'.length;
        continue;
      }
      const firstArg = readQuotedValue(args, 0);
      if (!firstArg || !firstArg.value.startsWith('/api/')) {
        index = openIndex + args.length + 2;
        continue;
      }
      const method = args.match(/\bmethod\s*:\s*['"]([A-Z]+)['"]/)?.[1] || 'GET';
      calls.push({
        method,
        path: stripQueryAndNormalize(firstArg.value),
        authFalse: /\bauth\s*:\s*false\b/.test(args),
        file,
        line: lineOf(content, index)
      });
      index = openIndex + args.length + 2;
    }
  }
  return calls;
}

function extractServerRoutes() {
  const serverFile = path.join(root, 'server', 'app.ts');
  if (!fs.existsSync(serverFile)) return [];
  const content = fs.readFileSync(serverFile, 'utf8');
  const routes = [];
  let index = 0;
  while ((index = content.indexOf('addRoute', index)) !== -1) {
    const openIndex = content.indexOf('(', index);
    if (openIndex === -1) break;
    const args = readCall(content, openIndex);
    if (!args) {
      index += 'addRoute'.length;
      continue;
    }
    const methodArg = readQuotedValue(args, 0);
    const pathArg = methodArg ? readQuotedValue(args, args.indexOf(',', methodArg.end) + 1) : null;
    if (methodArg && pathArg) {
      routes.push({
        method: methodArg.value,
        path: stripQueryAndNormalize(pathArg.value),
        authFalse: /,\s*false\s*$/.test(args.trim()),
        file: serverFile,
        line: lineOf(content, index)
      });
    }
    index = openIndex + args.length + 2;
  }
  return routes;
}

function extractDocumentedApiPaths() {
  const docFile = path.join(root, 'docs', 'api-contract.md');
  if (!fs.existsSync(docFile)) return new Set();
  const content = fs.readFileSync(docFile, 'utf8');
  const paths = new Set();
  const regex = /\/api\/[^\s`，。,)]+/g;
  let match;
  while ((match = regex.exec(content))) {
    paths.add(stripQueryAndNormalize(match[0]));
  }
  return paths;
}

function assertApiContractCoverage() {
  const frontendCalls = extractApiCalls(allFiles);
  const serverRoutes = extractServerRoutes();
  const documentedPaths = extractDocumentedApiPaths();
  const serverSet = new Set(serverRoutes.map((route) => `${route.method} ${route.path}`));
  const authFreeEndpoints = new Set([
    'GET /api/health',
	    'POST /api/auth/login',
	    'GET /api/auth/login-options',
	    'POST /api/payment-provider/callback',
	    'POST /api/sms/provider-callback',
	    'POST /api/conversation-analysis/callback'
	  ]);
  const seen = new Set();

  for (const route of serverRoutes) {
    const key = `${route.method} ${route.path}`;
    if (route.authFalse && !authFreeEndpoints.has(key)) {
      failures.push(`${rel(route.file)}:${route.line}: ${key} 在后端设置了 auth:false；除登录接口外，业务接口必须鉴权`);
    }
  }

  for (const call of frontendCalls) {
    const key = `${call.method} ${call.path}`;
    if (call.authFalse && !authFreeEndpoints.has(key)) {
      failures.push(`${rel(call.file)}:${call.line}: ${key} 设置了 auth:false；业务接口必须携带后端 token`);
    }
    if (seen.has(key)) continue;
    seen.add(key);
    if (!serverSet.has(key)) {
      failures.push(`${rel(call.file)}:${call.line}: 前端调用 ${key}，但 server/app.ts 未实现同方法同路径路由`);
    }
    if (!documentedPaths.has(call.path)) {
      failures.push(`${rel(call.file)}:${call.line}: 前端调用 ${key}，但 docs/api-contract.md 未记录该接口路径`);
    }
  }
}

for (const file of allFiles) {
  const content = fs.readFileSync(file, 'utf8');
  if (content.includes('mockPaymentCallback')) failures.push(`${rel(file)}: 禁止保留旧 mockPaymentCallback 入口`);
  if (content.includes('https://vip-pay.laoyoupizza.cn')) failures.push(`${rel(file)}: 禁止在前端保留支付示例域名`);
  if (/\b(CorpSecret|accessKeySecret|paymentSecret|apiKeySecret)\b/.test(content)) failures.push(`${rel(file)}: 禁止出现明文 Secret 字段`);
}

for (const file of serverFiles) {
  const content = fs.readFileSync(file, 'utf8');
  if (content.includes('mockPaymentCallback') || content.includes('/mock-callback')) {
    failures.push(`${rel(file)}: 后端禁止保留前端模拟支付回调入口，请使用支付服务商回调接口`);
  }
}

if (fs.existsSync(serverAppFile)) {
  const content = fs.readFileSync(serverAppFile, 'utf8');
  if (/from ['"]\.\/db\/sqliteRepository['"]/.test(content) || /\b(loadSqlite|upsertSqlite|appendSqlite)\w*/.test(content)) {
    failures.push('server/app.ts: HTTP 路由禁止直接依赖 SQLite repository，请通过 businessReadRepository/businessWriteRepository 端口读写');
  }
}

if (fs.existsSync(serverIndexFile)) {
  const content = fs.readFileSync(serverIndexFile, 'utf8');
  if (!content.includes('getProductionStartupCheck')) {
    failures.push('server/index.ts: 生产后端启动必须执行数据库安全校验，避免 APP_MODE=production 误用内存/JSON/未实现数据库');
  }
  if (!content.includes('createServerAppAsync')) {
    failures.push('server/index.ts: 生产后端启动必须使用异步应用初始化，确保 PostgreSQL 仓库先加载再监听端口');
  }
}

if (fs.existsSync(externalProvidersFile)) {
  const content = fs.readFileSync(externalProvidersFile, 'utf8');
  if (!content.includes('registerExternalProviderAdapter') || !content.includes('missingRealProviderRequirements')) {
    failures.push('server/providers/externalProviders.ts: 真实provider必须通过显式adapter注册和缺口检查，不能只靠REAL_*环境开关冒充成功');
  }
  if (!content.includes('registerHttpProviderAdaptersFromEnv') || !content.includes('PROVIDER_PROXY_URL')) {
    failures.push('server/providers/externalProviders.ts: 必须提供基于环境变量的HTTP provider proxy适配器，便于生产联调不改业务代码接入真实接口代理');
  }
  if (!content.includes('providerContracts') || !content.includes('idempotencyKey') || !content.includes('notConfiguredBehavior')) {
    failures.push('server/providers/externalProviders.ts: 6个核心provider必须保留契约矩阵，包含幂等键和NOT_CONFIGURED行为');
  }
  for (const field of ['runtimeContractFields', 'dryRun: false', 'contractCheck: false', 'externalUserId', 'phone', 'stableHash(content)']) {
    if (!content.includes(field)) {
      failures.push(`server/providers/externalProviders.ts: HTTP provider proxy正式运行请求必须包含 ${field}`);
    }
  }
}

if (fs.existsSync(typesFile) && fs.existsSync(aiSuggestionFile)) {
  const typesContent = fs.readFileSync(typesFile, 'utf8');
  const aiContent = fs.readFileSync(aiSuggestionFile, 'utf8');
  for (const field of ['modelVersion', 'confidence', 'evidenceItems', 'knowledgeReferences', 'reviewRequired']) {
    if (!typesContent.includes(field) || !aiContent.includes(field)) {
      failures.push(`AI建议正式化缺口: AiSuggestion 必须包含并生成 ${field}，保证销售建议可追溯、可复核`);
    }
  }
}

if (fs.existsSync(typesFile) && fs.existsSync(aiCoachDomainFile) && fs.existsSync(serverAppFile)) {
  const typesContent = fs.readFileSync(typesFile, 'utf8');
  const domainContent = fs.readFileSync(aiCoachDomainFile, 'utf8');
  const appContent = fs.readFileSync(serverAppFile, 'utf8');
  for (const field of ['reviewStatus', 'appealStatus', 'rubricVersion', 'modelVersion', 'confidence']) {
    if (!typesContent.includes(field) || !domainContent.includes(field)) {
      failures.push(`AI质检治理缺口: SalesActionReview 必须包含并维护 ${field}，避免AI评分直接用于绩效问责`);
    }
  }
  for (const workflow of ['reviewSalesActionReviewWorkflow', 'appealSalesActionReviewWorkflow', 'resolveSalesActionReviewAppealWorkflow']) {
    if (!domainContent.includes(workflow) || !appContent.includes(workflow)) {
      failures.push(`AI质检治理缺口: 后端必须暴露 ${workflow}，支持人工复核和销售申诉闭环`);
    }
  }
}

if (fs.existsSync(typesFile) && fs.existsSync(operationAssetDomainFile) && fs.existsSync(serverAppFile)) {
  const typesContent = fs.readFileSync(typesFile, 'utf8');
  const domainContent = fs.readFileSync(operationAssetDomainFile, 'utf8');
  const appContent = fs.readFileSync(serverAppFile, 'utf8');
  for (const field of ['version', 'revision', 'reviewerId', 'reviewedAt', 'referenceCount', 'lastReferencedAt']) {
    if (!typesContent.includes(field) || !domainContent.includes(field)) {
      failures.push(`AI知识库治理缺口: KnowledgeItem 必须包含并维护 ${field}，保证AI引用知识可审核、可追溯`);
    }
  }
  for (const workflow of ['reviewKnowledgeItemWorkflow', 'recordKnowledgeReferenceWorkflow']) {
    if (!domainContent.includes(workflow) || !appContent.includes(workflow)) {
      failures.push(`AI知识库治理缺口: 后端必须暴露 ${workflow}，支持知识审核发布和引用追踪`);
    }
  }
}

const systemConfigDomainFile = path.join(serverRoot, 'domain', 'systemConfigDomain.ts');
if (fs.existsSync(systemConfigDomainFile) && fs.existsSync(typesFile)) {
  const content = fs.readFileSync(systemConfigDomainFile, 'utf8');
  for (const field of ['goLiveChecklist', 'buildGoLiveChecklistReport', 'postgres-target-rehearsal', 'provider-integration', 'load-test']) {
    if (!content.includes(field)) {
      failures.push(`生产交付门禁缺口: /api/system/status 必须返回 ${field}，明确正式交付前还缺哪些目标环境验证`);
    }
  }
}

if (fs.existsSync(productionSmokeFile)) {
  const content = fs.readFileSync(productionSmokeFile, 'utf8');
  if (!content.includes('/api/integrations/provider-contracts') || !content.includes('coreProviders')) {
    failures.push('scripts/production-smoke.ts: 生产smoke必须校验6个核心provider契约矩阵');
  }
  if (!content.includes('/api/integrations/provider-requests')) {
    failures.push('scripts/production-smoke.ts: 生产smoke必须校验provider请求日志证据');
  }
  if (!content.includes('coreWorkflowControls') || !content.includes('requiredWorkflowIds')) {
    failures.push('scripts/production-smoke.ts: 生产smoke必须校验任务、支付、会员和客户分配的后端状态机');
  }
  if (!content.includes('production-smoke-latest.json') || !content.includes('PRODUCTION_SMOKE_PASSED_AT')) {
    failures.push('scripts/production-smoke.ts: 生产smoke必须输出 production-smoke-latest.json 和 PRODUCTION_SMOKE_PASSED_AT，目标环境验收需要可归档证据');
  }
}

if (!fs.existsSync(productionLoadFile)) {
  failures.push('scripts/production-load-check.ts: 生产交付必须保留核心API负载冒烟入口，避免只靠功能测试判断可交付');
} else {
  const content = fs.readFileSync(productionLoadFile, 'utf8');
  for (const field of ['/api/workbench/context', '/api/customers', '/api/follow-tasks', '/api/payments', '/api/reports/boss', 'p95ThresholdMs']) {
    if (!content.includes(field)) {
      failures.push(`scripts/production-load-check.ts: 生产负载冒烟必须覆盖 ${field}`);
    }
  }
}

if (!fs.existsSync(providerContractCheckFile)) {
  failures.push('scripts/provider-contract-check.ts: 真实接口接入必须保留HTTP provider proxy契约自检脚本');
} else {
  const content = fs.readFileSync(providerContractCheckFile, 'utf8');
  for (const field of ['coreExternalProviders', 'PROVIDER_CONTRACT_STRICT', 'dryRun', '/health?provider=', '/sync', '/wecom/send', '/sms/send', '/payment/orders']) {
    if (!content.includes(field)) {
      failures.push(`scripts/provider-contract-check.ts: provider契约自检必须覆盖 ${field}`);
    }
  }
}

if (!fs.existsSync(productionEnvExampleFile)) {
  failures.push('.env.production.example: 正式交付必须提供生产环境变量样例');
} else {
  const content = fs.readFileSync(productionEnvExampleFile, 'utf8');
	  for (const field of ['APP_MODE=production', 'VITE_APP_MODE=production', 'DATABASE_URL=postgres://', 'SESSION_SECRET=', 'EXTERNAL_PROVIDER_MODE=real', 'PAYMENT_CALLBACK_TOKEN=', 'SMS_CALLBACK_TOKEN=', 'TICNOTE_ANALYSIS_CALLBACK_TOKEN=']) {
    if (!content.includes(field)) {
      failures.push(`.env.production.example: 生产环境变量样例必须包含 ${field}`);
    }
  }
}

if (!fs.existsSync(preprodEnvExampleFile)) {
  failures.push('.env.preprod.example: 预生产交付必须提供 compose 环境变量样例');
} else {
  const content = fs.readFileSync(preprodEnvExampleFile, 'utf8');
	  for (const field of ['POSTGRES_PASSWORD=', 'SESSION_SECRET=', 'PAYMENT_CALLBACK_TOKEN=', 'SMS_CALLBACK_TOKEN=', 'TICNOTE_ANALYSIS_CALLBACK_TOKEN=', 'PRODUCTION_SMOKE_BASE_URL=', 'REAL_POS_PROVIDER_ENABLED=']) {
    if (!content.includes(field)) {
      failures.push(`.env.preprod.example: 预生产环境样例必须包含 ${field}`);
    }
  }
}

if (!fs.existsSync(productionEnvCheckFile)) {
  failures.push('scripts/production-env-check.ts: 正式交付必须保留生产环境变量预检脚本');
} else {
  const content = fs.readFileSync(productionEnvCheckFile, 'utf8');
	  for (const field of ['getProductionStartupCheck', 'SESSION_SECRET', 'PAYMENT_CALLBACK_TOKEN', 'SMS_CALLBACK_TOKEN', 'TICNOTE_ANALYSIS_CALLBACK_TOKEN', 'REAL_POS_PROVIDER_ENABLED', 'TASK_GENERATION_SCHEDULER_ENABLED']) {
    if (!content.includes(field)) {
      failures.push(`scripts/production-env-check.ts: 生产环境预检必须覆盖 ${field}`);
    }
  }
}

if (!fs.existsSync(dockerfileFile)) {
  failures.push('Dockerfile: 正式交付必须提供可复现的应用容器镜像构建文件');
} else {
  const content = fs.readFileSync(dockerfileFile, 'utf8');
  for (const field of ['npm run build', 'SERVE_STATIC_FRONTEND', 'npm", "run", "server:start']) {
    if (!content.includes(field)) {
      failures.push(`Dockerfile: 容器镜像必须覆盖 ${field}`);
    }
  }
}

if (!fs.existsSync(dockerComposePreprodFile)) {
  failures.push('docker-compose.preprod.yml: 正式交付必须提供 PostgreSQL + 应用的预生产部署骨架');
} else {
  const content = fs.readFileSync(dockerComposePreprodFile, 'utf8');
	  for (const field of ['postgres:16-alpine', 'DATABASE_URL', 'SESSION_SECRET', 'PAYMENT_CALLBACK_TOKEN', 'SMS_CALLBACK_TOKEN', 'TICNOTE_ANALYSIS_CALLBACK_TOKEN', 'REAL_POS_PROVIDER_ENABLED', 'healthcheck']) {
    if (!content.includes(field)) {
      failures.push(`docker-compose.preprod.yml: 预生产部署骨架必须覆盖 ${field}`);
    }
  }
}

if (!fs.existsSync(dockerignoreFile)) {
  failures.push('.dockerignore: 正式交付必须提供 Docker 构建上下文排除规则，避免打包本地数据和报告');
}

if (!fs.existsSync(providerProxyOpenApiFile)) {
  failures.push('docs/provider-proxy-openapi.yaml: 真实provider团队必须有统一HTTP proxy OpenAPI契约');
} else {
  const content = fs.readFileSync(providerProxyOpenApiFile, 'utf8');
  for (const field of ['/health', '/sync', '/wecom/send', '/sms/send', '/payment/orders', '/payment/status', 'dryRun', 'idempotencyKey']) {
    if (!content.includes(field)) {
      failures.push(`docs/provider-proxy-openapi.yaml: provider OpenAPI 契约必须覆盖 ${field}`);
    }
  }
}

if (!fs.existsSync(providerProxyStubFile)) {
  failures.push('scripts/provider-proxy-stub.ts: 真实provider联调前必须提供本地契约stub，方便接口团队验证返回结构');
} else {
  const content = fs.readFileSync(providerProxyStubFile, 'utf8');
  for (const field of ['PROVIDER_PROXY_STUB_PORT', 'dryRun', 'idempotencyKey', '/payment/orders', '/sms/send']) {
    if (!content.includes(field)) {
      failures.push(`scripts/provider-proxy-stub.ts: provider stub 必须覆盖 ${field}`);
    }
  }
}

if (!fs.existsSync(providerContractStubCheckFile)) {
  failures.push('scripts/provider-contract-stub-check.ts: 正式交付必须保留provider契约stub自动验收脚本，避免人工拼接proxy URL漏测');
} else {
  const content = fs.readFileSync(providerContractStubCheckFile, 'utf8');
  for (const field of ['provider-proxy-stub.ts', 'provider:contract-check', 'PROVIDER_CONTRACT_STRICT', 'POS_PROVIDER_PROXY_URL', 'PAYMENT_PROVIDER_PROXY_URL', 'provider-contract-stub-check-latest.json']) {
    if (!content.includes(field)) {
      failures.push(`scripts/provider-contract-stub-check.ts: provider契约stub验收必须覆盖 ${field}`);
    }
  }
}

if (!fs.existsSync(providerHandoffPackFile)) {
  failures.push('scripts/provider-handoff-pack.ts: 正式交付必须保留provider接口交接包生成脚本，避免接口交接文档和后端契约漂移');
} else {
  const content = fs.readFileSync(providerHandoffPackFile, 'utf8');
  for (const field of ['getExternalProviderContracts', 'provider-handoff-pack.md', 'provider-handoff-pack.json', 'POS_PROVIDER_PROXY_URL', 'PAYMENT_PROVIDER_PROXY_URL', 'NOT_CONFIGURED']) {
    if (!content.includes(field)) {
      failures.push(`scripts/provider-handoff-pack.ts: provider接口交接包必须覆盖 ${field}`);
    }
  }
}

if (!fs.existsSync(targetReadinessPackFile)) {
  failures.push('scripts/target-readiness-pack.ts: 正式交付必须保留目标环境执行包生成脚本，避免实施现场遗漏生产变量和验收标记');
} else {
  const content = fs.readFileSync(targetReadinessPackFile, 'utf8');
  for (const field of ['target-readiness-pack.md', 'target-readiness-pack.json', 'APP_MODE', 'DATABASE_URL', 'PRODUCTION_SMOKE_BASE_URL', 'TARGET_GO_LIVE_CHECK_PASSED_AT', 'target:data-import', 'go-live:target-check']) {
    if (!content.includes(field)) {
      failures.push(`scripts/target-readiness-pack.ts: 目标环境执行包必须覆盖 ${field}`);
    }
  }
}

if (!fs.existsSync(preprodDeploymentCheckFile)) {
  failures.push('scripts/preprod-deployment-check.ts: 正式交付必须保留预生产部署包静态校验脚本');
} else {
  const content = fs.readFileSync(preprodDeploymentCheckFile, 'utf8');
  for (const field of ['Dockerfile', 'docker-compose.preprod.yml', '.env.preprod.example', 'docs/provider-proxy-openapi.yaml', 'preprod:check', 'PREPROD_DEPLOYMENT_CHECK_PASSED_AT']) {
    if (!content.includes(field)) {
      failures.push(`scripts/preprod-deployment-check.ts: 预生产部署包校验必须覆盖 ${field}`);
    }
  }
}

if (!fs.existsSync(ciWorkflowCheckFile)) {
  failures.push('scripts/ci-workflow-check.ts: 正式交付必须保留CI工作流静态校验脚本，避免质量门禁配置漂移');
} else {
  const content = fs.readFileSync(ciWorkflowCheckFile, 'utf8');
  for (const field of ['quality-gates.yml', 'target-go-live.yml', 'npm run go-live:check', 'npm run go-live:target-check', 'ci-workflow-check-latest.json']) {
    if (!content.includes(field)) {
      failures.push(`scripts/ci-workflow-check.ts: CI工作流校验必须覆盖 ${field}`);
    }
  }
}

if (!fs.existsSync(qualityGateWorkflowFile)) {
  failures.push('.github/workflows/quality-gates.yml: 正式交付必须提供研发侧自动质量门禁，避免本地手工漏跑 go-live:check');
} else {
  const content = fs.readFileSync(qualityGateWorkflowFile, 'utf8');
  for (const field of ['pull_request', 'workflow_dispatch', 'npm ci', 'npm run go-live:check', 'npm run release:evidence', 'npm run release:finalize', 'npm run release:verify', 'npm run release:smoke', 'npm run release:attest', 'actions/upload-artifact']) {
    if (!content.includes(field)) {
      failures.push(`.github/workflows/quality-gates.yml: 自动质量门禁必须覆盖 ${field}`);
    }
  }
}

if (!fs.existsSync(targetGoLiveWorkflowFile)) {
  failures.push('.github/workflows/target-go-live.yml: 正式交付必须提供目标环境手动验收工作流，避免实施现场漏配真实环境变量');
} else {
  const content = fs.readFileSync(targetGoLiveWorkflowFile, 'utf8');
  for (const field of ['workflow_dispatch', 'npm ci', 'npm run go-live:target-check', 'npm run target:evidence-pack', 'DATABASE_URL', 'TICNOTE_ANALYSIS_CALLBACK_TOKEN', 'TARGET_DATA_IMPORT_BASE_URL', 'TARGET_DATA_IMPORT_PASSED_AT', 'POS_PROVIDER_PROXY_URL', 'PAYMENT_PROVIDER_PROXY_URL', 'PRODUCTION_SMOKE_BASE_URL', 'PRODUCTION_LOAD_BASE_URL', 'actions/upload-artifact']) {
    if (!content.includes(field)) {
      failures.push(`.github/workflows/target-go-live.yml: 目标环境验收工作流必须覆盖 ${field}`);
    }
  }
  if (content.includes('backups/**')) {
    failures.push('.github/workflows/target-go-live.yml: 目标环境验收不得上传 backups/**，原始PostgreSQL备份可能包含客户数据');
  }
}

if (!fs.existsSync(releasePackageCheckFile)) {
  failures.push('scripts/release-package-check.ts: 正式交付必须保留发布包清单校验脚本');
} else {
  const content = fs.readFileSync(releasePackageCheckFile, 'utf8');
  for (const field of ['docs/release-manifest.json', 'requiredFiles', 'requiredScripts', 'forbiddenFiles', 'secretScanFiles', 'RELEASE_PACKAGE_CHECK_PASSED_AT']) {
    if (!content.includes(field)) {
      failures.push(`scripts/release-package-check.ts: 发布包清单校验必须覆盖 ${field}`);
    }
  }
}

if (!fs.existsSync(releaseBundleFile)) {
  failures.push('scripts/release-bundle.ts: 正式交付必须保留白名单发布包生成脚本，避免手工压缩整个工作区');
} else {
  const content = fs.readFileSync(releaseBundleFile, 'utf8');
  for (const field of ['docs/release-manifest.json', 'requiredFiles', 'requiredDirectories', 'forbiddenFiles', 'release-bundle-latest.json', 'RELEASE_CHECKSUMS.sha256', 'DELIVERY_INDEX.md', 'go-live:target-check', 'tar']) {
    if (!content.includes(field)) {
      failures.push(`scripts/release-bundle.ts: 发布包生成必须覆盖 ${field}`);
    }
  }
}

if (fs.existsSync(path.join(root, 'docs', 'release-manifest.json'))) {
  const manifestContent = fs.readFileSync(path.join(root, 'docs', 'release-manifest.json'), 'utf8');
  for (const field of [
    'docs/import-api.md',
    'fixtures/import-templates/README.md',
    'fixtures/import-templates/crm-members-template.csv',
    'fixtures/import-templates/pos-orders-template.csv',
    'fixtures/import-templates/ticnote-records-template.csv',
    'fixtures/import-templates/wecom-messages-template.csv',
    'fixtures/import-templates/sms-records-template.csv',
    'fixtures/import-templates/payment-orders-template.csv',
    'fixtures/import-templates/crm-upload-payload.example.json',
    'fixtures/import-templates/pos-upload-payload.example.json',
    'fixtures/import-templates/target-data-import.env.example',
    'reports/import-api-rehearsal-latest.md',
    'reports/import-api-rehearsal-latest.json',
    'reports/import-template-check-latest.md',
    'reports/import-template-check-latest.json',
    'reports/target-data-import-latest.md',
    'reports/target-data-import-latest.json',
    'import:template-check',
    'target:data-import',
    'target:data-import:local'
  ]) {
    if (!manifestContent.includes(field)) {
      failures.push(`docs/release-manifest.json: 发布包必须包含导入接口交付材料 ${field}`);
    }
  }
}

const importApiDocFile = path.join(root, 'docs', 'import-api.md');
if (!fs.existsSync(importApiDocFile)) {
  failures.push('docs/import-api.md: 正式交付必须提供导入接口字段字典和最小闭环样本说明');
} else {
  const content = fs.readFileSync(importApiDocFile, 'utf8');
  for (const field of [
    'POST /api/crm/upload',
    'POST /api/pos/upload',
    'POST /api/ticnote/upload',
    'POST /api/wecom/upload',
    'POST /api/sms/upload',
    'POST /api/payments/upload',
    'POST /api/follow-tasks/generate',
    'POST /api/ticnote/records/:id/analyze',
    'POST /api/conversation-analysis/callback',
    'TARGET_DATA_IMPORT_BASE_URL',
    'TARGET_DATA_IMPORT_CONFIRM',
    'TARGET_CRM_CSV_FILE',
    'TARGET_POS_CSV_FILE',
    'TARGET_TICNOTE_CSV_FILE',
    'TARGET_WECOM_CSV_FILE',
    'TARGET_SMS_CSV_FILE',
    'TARGET_PAYMENT_CSV_FILE',
    'TARGET_DATA_MIN_FULL_LOOP_CUSTOMERS',
    '完整证据闭环客户',
    'npm run target:data-import',
    'npm run import:api-rehearsal',
    'npm run import:template-check'
  ]) {
    if (!content.includes(field)) {
      failures.push(`docs/import-api.md: 导入接口手册必须覆盖 ${field}`);
    }
  }
}

const importTemplateFiles = [
  ['fixtures/import-templates/README.md', ['CRM', 'POS', 'TicNote', '企业微信', '短信', '支付', 'import:template-check', 'target:data-import', 'target:data-import-check']],
  ['fixtures/import-templates/crm-members-template.csv', ['姓名', '手机号', '会员编号', '门店ID', '储值余额', '券包数量']],
  ['fixtures/import-templates/pos-orders-template.csv', ['订单号', '手机号', '会员编号', '门店ID', '菜品明细', '实付金额']],
  ['fixtures/import-templates/ticnote-records-template.csv', ['听记ID', '手机号', '会员编号', '门店ID', '逐字稿', '摘要', '下一步动作']],
  ['fixtures/import-templates/wecom-messages-template.csv', ['消息ID', '手机号', '会员编号', '门店ID', '消息内容', '状态', '发送时间']],
  ['fixtures/import-templates/sms-records-template.csv', ['短信ID', '手机号', '会员编号', '门店ID', '短信内容', '状态', '发送时间']],
  ['fixtures/import-templates/payment-orders-template.csv', ['支付订单ID', '手机号', '会员编号', '门店ID', '商品名称', '实付金额', '支付状态']],
  ['fixtures/import-templates/crm-upload-payload.example.json', ['createMissingCustomers', 'rows', '会员编号', '门店ID']],
  ['fixtures/import-templates/pos-upload-payload.example.json', ['rows', '订单号', '菜品明细', '实付金额']],
  ['fixtures/import-templates/target-data-import.env.example', ['TARGET_DATA_IMPORT_BASE_URL', 'TARGET_DATA_IMPORT_USER_ID', 'TARGET_DATA_IMPORT_PASSWORD', 'TARGET_DATA_IMPORT_CONFIRM', 'TARGET_CRM_CSV_FILE', 'TARGET_POS_CSV_FILE', 'TARGET_TICNOTE_CSV_FILE', 'TARGET_WECOM_CSV_FILE', 'TARGET_SMS_CSV_FILE', 'TARGET_PAYMENT_CSV_FILE', 'TARGET_DATA_IMPORT_RUN_EVIDENCE_ACTIONS', 'TARGET_DATA_MIN_FULL_LOOP_CUSTOMERS']]
];
for (const [file, fields] of importTemplateFiles) {
  const fullPath = path.join(root, file);
  if (!fs.existsSync(fullPath)) {
    failures.push(`${file}: 正式交付必须包含可填写导入模板`);
    continue;
  }
  const content = fs.readFileSync(fullPath, 'utf8');
  for (const field of fields) {
    if (!content.includes(field)) failures.push(`${file}: 导入模板必须包含 ${field}`);
  }
}

if (!fs.existsSync(importTemplateCheckFile)) {
  failures.push('scripts/import-template-check.ts: 正式交付必须保留导入模板自动验收脚本，避免模板文件和真实接口契约漂移');
} else {
  const content = fs.readFileSync(importTemplateCheckFile, 'utf8');
  for (const field of ['parseSimpleCsv', 'crm-members-template.csv', 'pos-orders-template.csv', 'ticnote-records-template.csv', 'wecom-messages-template.csv', 'sms-records-template.csv', 'payment-orders-template.csv', '/api/crm/upload', '/api/pos/upload', '/api/ticnote/upload', '/api/wecom/upload', '/api/sms/upload', '/api/payments/upload', '/api/workbench/context', '/api/communications/context', '/api/integrations/logs', 'import-template-check-latest.json']) {
    if (!content.includes(field)) {
      failures.push(`scripts/import-template-check.ts: 导入模板验收必须覆盖 ${field}`);
    }
  }
}

if (!fs.existsSync(releaseFinalizeFile)) {
  failures.push('scripts/release-finalize.ts: 正式交付必须保留发布包封包脚本，确保最新证据写回发布包并重签校验和');
} else {
  const content = fs.readFileSync(releaseFinalizeFile, 'utf8');
  for (const field of ['release-bundle-latest.json', 'reports/release-evidence.md', 'reports/import-api-rehearsal-latest.json', 'reports/import-template-check-latest.json', 'reports/target-data-import-latest.json', 'RELEASE_CHECKSUMS.sha256', 'tar', 'RELEASE_BUNDLE_FINALIZED_AT']) {
    if (!content.includes(field)) {
      failures.push(`scripts/release-finalize.ts: 发布包封包必须覆盖 ${field}`);
    }
  }
}

if (!fs.existsSync(releaseBundleVerifyFile)) {
  failures.push('scripts/release-bundle-verify.ts: 正式交付必须保留发布包完整性校验脚本，避免压缩包内容不可复验');
} else {
  const content = fs.readFileSync(releaseBundleVerifyFile, 'utf8');
  for (const field of ['release-bundle-latest.json', 'RELEASE_CHECKSUMS.sha256', 'requiredFiles', 'forbiddenFiles', 'tar', 'release-bundle-verify-latest.json']) {
    if (!content.includes(field)) {
      failures.push(`scripts/release-bundle-verify.ts: 发布包完整性校验必须覆盖 ${field}`);
    }
  }
}

if (!fs.existsSync(releaseBundleSmokeFile)) {
  failures.push('scripts/release-bundle-smoke.ts: 正式交付必须保留发布包独立烟测脚本，避免客户拿到的tar包无法安装或构建');
} else {
  const content = fs.readFileSync(releaseBundleSmokeFile, 'utf8');
  for (const field of ['release-bundle-latest.json', 'tar', 'npm', 'ci', 'build', 'server:test', 'import:api-rehearsal', 'import:template-check', 'target:data-import:local', 'release-bundle-smoke-latest.json']) {
    if (!content.includes(field)) {
      failures.push(`scripts/release-bundle-smoke.ts: 发布包独立烟测必须覆盖 ${field}`);
    }
  }
}

if (!fs.existsSync(releaseAttestFile)) {
  failures.push('scripts/release-attest.ts: 正式交付必须保留最终发布包证明脚本，避免verify/smoke报告与最终tar包脱节');
} else {
  const content = fs.readFileSync(releaseAttestFile, 'utf8');
  for (const field of ['release-bundle-latest.json', 'release-bundle-verify-latest.json', 'release-bundle-smoke-latest.json', 'release-final-attestation-latest.json', 'archiveSha256', 'smoke晚于最终封包']) {
    if (!content.includes(field)) {
      failures.push(`scripts/release-attest.ts: 最终发布包证明必须覆盖 ${field}`);
    }
  }
}

if (!fs.existsSync(goLiveFinalizeFile)) {
  failures.push('scripts/go-live-finalize.ts: 正式交付必须保留go-live完成落证脚本，避免人工补写通过时间');
} else {
  const content = fs.readFileSync(goLiveFinalizeFile, 'utf8');
  for (const field of ['go-live-check-latest.json', 'reports/import-api-rehearsal-latest.json', 'reports/import-template-check-latest.json', 'reports/target-data-import-latest.json', 'release:evidence', 'release:finalize', 'release:verify', 'release:smoke', 'release:attest', 'GO_LIVE_CHECK_STARTED_AT', 'GO_LIVE_CHECK_PASSED_AT', 'startedAt', 'completedAt', 'partial']) {
    if (!content.includes(field)) {
      failures.push(`scripts/go-live-finalize.ts: go-live完成落证必须覆盖 ${field}`);
    }
  }
}

if (!fs.existsSync(releaseEvidenceFile)) {
  failures.push('scripts/release-evidence.ts: 正式交付必须保留交付证据包生成脚本，避免只靠口头判断是否可交付');
} else {
  const content = fs.readFileSync(releaseEvidenceFile, 'utf8');
  for (const field of ['GO_LIVE_CHECK_PASSED_AT', 'PREPROD_DEPLOYMENT_CHECK_PASSED_AT', 'RELEASE_PACKAGE_CHECK_PASSED_AT', 'TARGET_GO_LIVE_CHECK_PASSED_AT', 'POSTGRES_REHEARSAL_PASSED_AT', 'PROVIDER_CONTRACT_PASSED_AT', 'TARGET_DATA_IMPORT_PASSED_AT', 'PRODUCTION_SMOKE_PASSED_AT', 'LOAD_TEST_PASSED_AT', 'archiveMismatch', 'staleBeforeFinalized', 'staleBeforeBundle', 'missingFinalAttestationReport', 'completedAt', 'goLiveReportStatus=partial']) {
    if (!content.includes(field)) {
      failures.push(`scripts/release-evidence.ts: 交付证据包必须覆盖 ${field}`);
    }
  }
  for (const command of ['npm run go-live:check', 'npm run go-live:target-check', 'npm run target:evidence-pack', 'npm run ci:check', 'npm run handoff:provider-pack', 'npm run handoff:target-pack', 'npm run release:check', 'npm run release:bundle', 'npm run release:verify', 'npm run release:smoke', 'npm run release:attest', 'npm run db:postgres:rehearsal', 'npm run provider:contract-stub-check', 'npm run provider:contract-check', 'npm run import:api-rehearsal', 'npm run import:template-check', 'npm run target:data-import', 'npm run target:data-import:local', 'npm run target:data-import-check', 'npm run smoke:production', 'npm run load:production']) {
    if (!content.includes(command)) {
      failures.push(`scripts/release-evidence.ts: 交付证据包必须明确 ${command}`);
    }
  }
}

if (!fs.existsSync(targetGoLiveCheckFile)) {
  failures.push('scripts/target-go-live-check.ts: 正式交付必须保留目标环境严格验收脚本，避免把本地dry-run误当上线验收');
} else {
  const content = fs.readFileSync(targetGoLiveCheckFile, 'utf8');
  for (const field of ['PRODUCTION_ENV_STRICT', 'PROVIDER_CONTRACT_STRICT', 'SMOKE_EXPECT_PRODUCTION', 'LOAD_EXPECT_PRODUCTION', 'TARGET_DATA_IMPORT_EXPECT_PRODUCTION', 'TARGET_DATA_IMPORT_PASSED_AT', 'TARGET_GO_LIVE_CHECK_PASSED_AT', 'target-go-live-check-latest.json', 'target-go-live-check-latest.md']) {
    if (!content.includes(field)) {
      failures.push(`scripts/target-go-live-check.ts: 目标环境严格验收必须覆盖 ${field}`);
    }
  }
  for (const command of ['env:production-check', 'provider:contract-check', 'db:postgres:rehearsal', 'target:data-import-check', 'smoke:production', 'load:production', 'release:evidence', 'target:evidence-pack']) {
    if (!content.includes(command)) {
      failures.push(`scripts/target-go-live-check.ts: 目标环境严格验收必须串起 ${command}`);
    }
  }
}

if (!fs.existsSync(targetDataImportFile)) {
  failures.push('scripts/target-data-import.ts: 正式交付必须保留目标环境CRM/POS CSV导入执行器，避免客户拿到真实CSV后仍需手写导入脚本');
} else {
  const content = fs.readFileSync(targetDataImportFile, 'utf8');
  for (const field of ['TARGET_DATA_IMPORT_CONFIRM', 'TARGET_CRM_CSV_FILE', 'TARGET_POS_CSV_FILE', 'TARGET_TICNOTE_CSV_FILE', 'TARGET_WECOM_CSV_FILE', 'TARGET_SMS_CSV_FILE', 'TARGET_PAYMENT_CSV_FILE', 'TARGET_DATA_IMPORT_RUN_EVIDENCE_ACTIONS', 'parseSimpleCsv', '/api/crm/upload', '/api/pos/upload', '/api/ticnote/upload', '/api/wecom/upload', '/api/sms/upload', '/api/payments/upload', '/api/follow-tasks/generate', '/api/workbench/context', '/api/communications/context', 'target-data-import-latest.json']) {
    if (!content.includes(field)) {
      failures.push(`scripts/target-data-import.ts: 目标CSV导入执行器必须覆盖 ${field}`);
    }
  }
}

if (!fs.existsSync(targetDataImportCheckFile)) {
  failures.push('scripts/target-data-import-check.ts: 正式交付必须保留首批真实数据导入自动验收脚本');
} else {
  const content = fs.readFileSync(targetDataImportCheckFile, 'utf8');
  for (const field of ['TARGET_DATA_MIN_FULL_LOOP_CUSTOMERS', 'fullEvidenceLoopCustomers', 'conversationAnalysisLinkedCustomers', 'aiReviewLinkedCustomers', '/api/ai-coach/reviews', '完整证据闭环客户']) {
    if (!content.includes(field)) {
      failures.push(`scripts/target-data-import-check.ts: 首批真实数据验收必须覆盖 ${field}`);
    }
  }
}

if (!fs.existsSync(targetEvidencePackFile)) {
  failures.push('scripts/target-evidence-pack.ts: 正式交付必须保留目标环境安全证据包脚本，避免上传原始数据库备份或明文Secret');
} else {
  const content = fs.readFileSync(targetEvidencePackFile, 'utf8');
  for (const field of ['target-evidence-pack-latest.tar.gz', 'target-evidence-pack-latest.sha256', 'backups/**', 'target-data-import.json', 'target-data-import-check.json', 'production-smoke-latest.json', 'provider-contract-check.json', 'validationIssues', 'ready_for_trial']) {
    if (!content.includes(field)) {
      failures.push(`scripts/target-evidence-pack.ts: 目标环境安全证据包必须覆盖 ${field}`);
    }
  }
}

if (!fs.existsSync(postgresRehearsalFile)) {
  failures.push('scripts/postgres-production-rehearsal.ts: 生产交付必须保留PostgreSQL迁移、备份和smoke演练入口');
} else {
  const content = fs.readFileSync(postgresRehearsalFile, 'utf8');
  if (!content.includes('runPostgresMigrations') || !content.includes('exportPostgresSnapshotBackup') || !content.includes('production-smoke.ts') || !content.includes('postgres-rehearsal-latest.json') || !content.includes('原始备份可能包含客户资料和业务数据')) {
    failures.push('scripts/postgres-production-rehearsal.ts: PostgreSQL演练必须串起migration、backup、production smoke，并输出不含原始客户数据的演练报告');
  }
}

if (!fs.existsSync(postgresBackupFile)) {
  failures.push('server/db/postgres/postgresBackup.ts: 生产 PostgreSQL 必须保留备份、校验和恢复演练入口');
} else {
  const content = fs.readFileSync(postgresBackupFile, 'utf8');
  if (!content.includes('verifyPostgresBackupManifest') || !content.includes('POSTGRES_RESTORE_CONFIRM')) {
    failures.push('server/db/postgres/postgresBackup.ts: PostgreSQL 恢复必须校验备份完整性，并要求显式恢复确认');
  }
}

if (fs.existsSync(packageJsonFile)) {
  const packageJson = JSON.parse(fs.readFileSync(packageJsonFile, 'utf8'));
  if (!packageJson.scripts?.['db:postgres:plan'] || !packageJson.scripts?.['db:postgres:migrate']) {
    failures.push('package.json: 生产数据库必须保留 PostgreSQL migration plan/migrate 脚本');
  }
  if (!packageJson.scripts?.['db:postgres:backup'] || !packageJson.scripts?.['db:postgres:backup:verify'] || !packageJson.scripts?.['db:postgres:restore']) {
    failures.push('package.json: 生产数据库必须保留 PostgreSQL backup/verify/restore 脚本');
  }
  if (!packageJson.scripts?.['db:postgres:rehearsal']) {
    failures.push('package.json: 生产数据库必须保留 PostgreSQL rehearsal 脚本');
  }
  if (!packageJson.scripts?.['smoke:production']) {
    failures.push('package.json: 生产部署必须保留 smoke:production 验收脚本');
  }
  if (!packageJson.scripts?.['load:production']) {
    failures.push('package.json: 生产部署必须保留 load:production 核心API负载冒烟脚本');
  }
  if (!packageJson.scripts?.['import:api-rehearsal']) {
    failures.push('package.json: 正式交付必须保留 import:api-rehearsal 导入接口本地演练脚本');
  }
  if (!packageJson.scripts?.['import:template-check']) {
    failures.push('package.json: 正式交付必须保留 import:template-check 导入模板自动验收脚本');
  }
  if (!packageJson.scripts?.['target:data-import'] || !packageJson.scripts?.['target:data-import:local']) {
    failures.push('package.json: 正式交付必须保留 target:data-import 和 target:data-import:local 目标CSV导入执行脚本');
  }
  if (!packageJson.scripts?.['provider:contract-check']) {
    failures.push('package.json: 真实接口接入必须保留 provider:contract-check 契约自检脚本');
  }
  if (!packageJson.scripts?.['provider:stub']) {
    failures.push('package.json: 真实接口联调必须保留 provider:stub 本地契约stub脚本');
  }
  if (!packageJson.scripts?.['provider:contract-stub-check']) {
    failures.push('package.json: 真实接口联调必须保留 provider:contract-stub-check 本地stub自动验收脚本');
  }
  if (!packageJson.scripts?.['handoff:provider-pack']) {
    failures.push('package.json: 正式交付必须保留 handoff:provider-pack 接口交接包生成脚本');
  }
  if (!packageJson.scripts?.['handoff:target-pack']) {
    failures.push('package.json: 正式交付必须保留 handoff:target-pack 目标环境执行包生成脚本');
  }
  if (!packageJson.scripts?.['ci:check']) {
    failures.push('package.json: 正式交付必须保留 ci:check CI工作流校验脚本');
  }
  if (!packageJson.scripts?.['env:production-check']) {
    failures.push('package.json: 正式交付必须保留 env:production-check 生产环境预检脚本');
  }
  if (!packageJson.scripts?.['preprod:check']) {
    failures.push('package.json: 正式交付必须保留 preprod:check 预生产部署包校验脚本');
  }
  if (!packageJson.scripts?.['release:check']) {
    failures.push('package.json: 正式交付必须保留 release:check 发布包清单校验脚本');
  }
  if (!packageJson.scripts?.['release:bundle']) {
    failures.push('package.json: 正式交付必须保留 release:bundle 白名单发布包生成脚本');
  }
  if (!packageJson.scripts?.['release:finalize']) {
    failures.push('package.json: 正式交付必须保留 release:finalize 发布包封包脚本');
  }
  if (!packageJson.scripts?.['release:verify']) {
    failures.push('package.json: 正式交付必须保留 release:verify 发布包完整性校验脚本');
  }
  if (!packageJson.scripts?.['release:smoke']) {
    failures.push('package.json: 正式交付必须保留 release:smoke 发布包独立烟测脚本');
  }
  if (!packageJson.scripts?.['release:attest']) {
    failures.push('package.json: 正式交付必须保留 release:attest 最终发布包证明脚本');
  }
  if (!packageJson.scripts?.['release:evidence']) {
    failures.push('package.json: 正式交付必须保留 release:evidence 证据包生成脚本');
  }
  if (!packageJson.scripts?.['go-live:finalize']) {
    failures.push('package.json: 正式交付必须保留 go-live:finalize 一键门禁落证脚本');
  }
  if (!packageJson.scripts?.['go-live:target-check']) {
    failures.push('package.json: 正式交付必须保留 go-live:target-check 目标环境严格验收脚本');
  }
  if (!packageJson.scripts?.['target:evidence-pack']) {
    failures.push('package.json: 正式交付必须保留 target:evidence-pack 目标环境安全证据包脚本');
  }
  if (!packageJson.scripts?.['go-live:check']) {
    failures.push('package.json: 正式交付必须保留 go-live:check 一键验收脚本');
  } else {
    const goLiveScript = packageJson.scripts['go-live:check'];
    for (const command of ['npm run ci:check', 'npm run preprod:check', 'npm run handoff:provider-pack', 'npm run handoff:target-pack', 'npm run release:evidence', 'npm run release:check', 'npm run release:bundle', 'npm run release:verify', 'npm run release:smoke', 'npm run env:production-check', 'npm run provider:contract-stub-check', 'npm run provider:contract-check', 'npm run import:api-rehearsal', 'npm run import:template-check', 'npm run target:data-import:local', 'npm run load:production', 'npm run test:e2e', 'npm run go-live:finalize']) {
      if (!goLiveScript.includes(command)) {
        failures.push(`package.json: go-live:check 必须纳入 ${command}`);
      }
    }
    if (!goLiveScript.includes('PROVIDER_CONTRACT_ALLOW_MISSING=true') || !goLiveScript.includes('LOAD_EXPECT_PRODUCTION=false')) {
      failures.push('package.json: go-live:check 本地门禁必须以安全dry-run方式执行provider契约和负载冒烟，不能误要求真实外部接口');
    }
    if (goLiveScript.indexOf('npm run import:api-rehearsal') > goLiveScript.indexOf('npm run release:bundle')) {
      failures.push('package.json: go-live:check 必须先执行 import:api-rehearsal 再打发布包，确保完整闭环演练报告进入交付包');
    }
    if (goLiveScript.indexOf('npm run import:template-check') > goLiveScript.indexOf('npm run release:bundle')) {
      failures.push('package.json: go-live:check 必须先执行 import:template-check 再打发布包，确保模板验收报告进入交付包');
    }
    if (goLiveScript.indexOf('npm run target:data-import:local') > goLiveScript.indexOf('npm run release:bundle')) {
      failures.push('package.json: go-live:check 必须先执行 target:data-import:local 再打发布包，确保目标CSV导入执行器报告进入交付包');
    }
  }
  if (!packageJson.dependencies?.pg) {
    failures.push('package.json: 生产 PostgreSQL 仓库必须声明 pg 运行时依赖');
  }
}

for (const file of presentationFiles) {
  const content = fs.readFileSync(file, 'utf8');
  if (/from ['"].*mock\/data['"]/.test(content)) failures.push(`${rel(file)}: 页面/组件/布局禁止直接 import mock/data`);
}

for (const file of allFiles) {
  const content = fs.readFileSync(file, 'utf8');
  if (/from ['"].*mock\/data['"]/.test(content) && !rel(file).startsWith('src/services/') && !rel(file).startsWith('src/mock/')) {
    warnings.push(`${rel(file)}: mock 数据入口后续应继续迁移到 apiClient/mockAdapter`);
  }
  if (rel(file).startsWith('src/services/') && /from ['"].*mock\/data['"]/.test(content) && !rel(file).endsWith('demoDataGateway.ts') && !rel(file).endsWith('mockAdapter.ts')) {
    warnings.push(`${rel(file)}: service 层仍静态 import mock/data，后续应迁移为 apiClient 或 demoRuntime 动态演示数据`);
  }
}

for (const file of apiFirstServiceFiles) {
  if (!fs.existsSync(file)) continue;
  const content = fs.readFileSync(file, 'utf8');
  if (/from ['"].*mock\/data['"]/.test(content)) failures.push(`${rel(file)}: API-first service 禁止静态 import mock/data`);
  if (/from ['"].\.\/helpers['"]/.test(content)) failures.push(`${rel(file)}: API-first service 禁止依赖 legacy helpers，避免正式构建拉入 mockDB`);
}

if (fs.existsSync(apiClientFile)) {
  const content = fs.readFileSync(apiClientFile, 'utf8');
  if (!/appMode\s*===\s*['"]production['"]/.test(content)) {
    failures.push('src/services/apiClient.ts: 正式模式必须强制走后端API，不能因缺少 VITE_API_BASE_URL 静默回退 mock');
  }
}

if (!fs.existsSync(productionDemoGatewayFile)) {
  failures.push('src/services/demoDataGateway.production.ts: 正式模式必须提供演示数据隔离网关');
} else {
  const content = fs.readFileSync(productionDemoGatewayFile, 'utf8');
  if (/mock\/data/.test(content)) {
    failures.push('src/services/demoDataGateway.production.ts: 正式模式演示数据隔离网关禁止 import mock/data');
  }
}

if (fs.existsSync(viteConfigFile)) {
  const content = fs.readFileSync(viteConfigFile, 'utf8');
  if (!content.includes('demoDataGateway.production.ts') || !content.includes("'./demoDataGateway'")) {
    failures.push('vite.config.ts: VITE_APP_MODE=production 必须把 ./demoDataGateway 替换为 demoDataGateway.production.ts，避免生产包打入演示数据');
  }
  if (!content.includes('**/release/**')) {
    failures.push('vite.config.ts: 测试配置必须排除 release/**，避免生成交付包后重复发现测试文件');
  }
}

assertApiContractCoverage();

if (warnings.length) {
  console.warn(`\nFormal scan warnings (${warnings.length}):`);
  warnings.forEach((item) => console.warn(`- ${item}`));
}

if (failures.length) {
  console.error(`\nFormal scan failed (${failures.length}):`);
  failures.forEach((item) => console.error(`- ${item}`));
  process.exit(1);
}

console.log('Formal scan passed.');
