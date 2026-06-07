import { readFileSync } from 'node:fs';
import path from 'node:path';
import '../server/env';
import { getProductionStartupCheck, maskDatabaseUrl } from '../server/db/databaseConfig';

type EnvCheckStatus = 'pass' | 'warning' | 'blocker';

interface EnvCheck {
  id: string;
  status: EnvCheckStatus;
  title: string;
  detail: string;
  nextAction?: string;
}

const strict = process.env.PRODUCTION_ENV_STRICT === 'true' || process.env.APP_MODE === 'production' || process.env.VITE_APP_MODE === 'production' || process.env.NODE_ENV === 'production';
const allowBootstrap = process.env.PRODUCTION_ENV_ALLOW_BOOTSTRAP === 'true';
const manualDataMode = process.env.DATA_INGEST_MODE?.trim() === 'manual';
const requireProviders = process.env.PRODUCTION_ENV_REQUIRE_PROVIDERS === 'true' || (strict && !manualDataMode);
const providerPrefixes = ['POS', 'CRM', 'WECOM', 'TICNOTE', 'SMS', 'PAYMENT'];
const requiredProviderEnabledKeys = [
  'REAL_POS_PROVIDER_ENABLED',
  'REAL_CRM_PROVIDER_ENABLED',
  'REAL_WECOM_PROVIDER_ENABLED',
  'REAL_TICNOTE_PROVIDER_ENABLED',
  'REAL_SMS_PROVIDER_ENABLED',
  'REAL_PAYMENT_PROVIDER_ENABLED'
];
const checks: EnvCheck[] = [];

function add(check: EnvCheck) {
  checks.push(check);
}

function env(name: string) {
  return process.env[name]?.trim();
}

function isPlaceholder(value?: string) {
  return !value || /replace|example|your-|placeholder|changeme|xxx/i.test(value);
}

function isPostgresUrl(value?: string) {
  return Boolean(value && /^postgres(ql)?:\/\//.test(value));
}

function isHttpsUrl(value?: string) {
  return Boolean(value && /^https:\/\//.test(value));
}

function hasNativeWuuxiangCrmConfig() {
  const baseUrl = env('WUXIANG_CRM_BASE_URL') || env('CRM_BASE_URL');
  const productId = env('WUXIANG_CRM_PRODUCT_ID') || env('CRM_PRODUCT_ID');
  const publicKey = env('WUXIANG_CRM_PUBLIC_KEY') || env('CRM_PUBLIC_KEY');
  return Boolean(isHttpsUrl(baseUrl) && productId && !isPlaceholder(productId) && publicKey && !isPlaceholder(publicKey));
}

function hasNativeWuuxiangPosConfig() {
  const baseUrl = env('WUXIANG_POS_BASE_URL') || env('POS_BASE_URL');
  const appId = env('WUXIANG_POS_APP_ID') || env('POS_APP_ID');
  const accessId = env('WUXIANG_POS_ACCESS_ID') || env('POS_ACCESS_ID');
  const centerId = env('WUXIANG_POS_CENTER_ID') || env('POS_CENTER_ID');
  return Boolean(isHttpsUrl(baseUrl) && appId && !isPlaceholder(appId) && accessId && !isPlaceholder(accessId) && centerId && !isPlaceholder(centerId));
}

function checkExampleFile() {
  const file = path.resolve(process.cwd(), '.env.production.example');
  try {
    const content = readFileSync(file, 'utf8');
    const required = [
      'APP_MODE=production',
      'VITE_APP_MODE=production',
      'DATA_INGEST_MODE=manual',
      'DATABASE_URL=postgres://',
      'SESSION_SECRET=',
      'EXTERNAL_PROVIDER_MODE=real',
      'REAL_LLM_PROVIDER_ENABLED=true',
      'BAILIAN_API_KEY=',
      'BAILIAN_OPENAI_BASE_URL=',
	      'BAILIAN_MODEL=',
	      'PAYMENT_CALLBACK_TOKEN=',
	      'SMS_CALLBACK_TOKEN=',
	      'TICNOTE_ANALYSIS_CALLBACK_TOKEN='
    ];
    const missing = required.filter((item) => !content.includes(item));
    add({
      id: 'env-example',
      status: missing.length ? 'blocker' : 'pass',
      title: '生产环境变量样例',
      detail: missing.length ? `缺少 ${missing.join('、')}` : '.env.production.example 已包含核心生产变量。',
      nextAction: missing.length ? '补齐生产环境变量样例，避免实施人员漏配。' : undefined
    });
  } catch (error) {
    add({
      id: 'env-example',
      status: 'blocker',
      title: '生产环境变量样例',
      detail: error instanceof Error ? error.message : String(error),
      nextAction: '创建 .env.production.example。'
    });
  }
}

function checkRuntimeMode() {
  const appMode = env('APP_MODE');
  const viteMode = env('VITE_APP_MODE');
  const nodeEnv = env('NODE_ENV');
  add({
    id: 'runtime-mode',
    status: appMode === 'production' && viteMode === 'production' ? 'pass' : strict ? 'blocker' : 'warning',
    title: '运行模式',
    detail: `APP_MODE=${appMode || 'unset'}，VITE_APP_MODE=${viteMode || 'unset'}，NODE_ENV=${nodeEnv || 'unset'}`,
    nextAction: appMode === 'production' && viteMode === 'production' ? undefined : '生产部署必须设置 APP_MODE=production 和 VITE_APP_MODE=production。'
  });
}

function checkDatabaseAndStartupGate() {
  const databaseUrl = env('DATABASE_URL');
  const startup = getProductionStartupCheck();
  add({
    id: 'database-url',
    status: isPostgresUrl(databaseUrl) ? 'pass' : strict ? 'blocker' : 'warning',
    title: 'PostgreSQL数据库',
    detail: databaseUrl ? maskDatabaseUrl(databaseUrl) : 'DATABASE_URL 未配置',
    nextAction: isPostgresUrl(databaseUrl) ? undefined : '正式生产必须配置 DATABASE_URL=postgres://...。'
  });
  add({
    id: 'startup-gate',
    status: startup.allowed ? 'pass' : 'blocker',
    title: '生产启动门禁',
    detail: startup.allowed ? `启动门禁允许，数据库=${startup.database.backend}。` : startup.message || '启动门禁未通过。',
    nextAction: startup.allowed ? undefined : '按启动门禁提示修复环境变量。'
  });
}

function checkSecret(name: string, minLength: number, title: string, requiredInProduction = true) {
  const value = env(name);
  const missing = !value || value.length < minLength || isPlaceholder(value);
  add({
    id: name.toLowerCase(),
    status: missing ? requiredInProduction && strict ? 'blocker' : 'warning' : 'pass',
    title,
    detail: missing ? `${name} 未配置、过短或仍是占位值。` : `${name} 已配置，长度 ${value.length}。`,
    nextAction: missing ? `设置长度不少于 ${minLength} 的 ${name}，不要使用样例占位值。` : undefined
  });
}

function checkBootstrapSafety() {
  const bootstrap = env('BOOTSTRAP_ADMIN_PASSWORD');
  add({
    id: 'bootstrap-password',
    status: bootstrap && !allowBootstrap ? 'blocker' : bootstrap ? 'warning' : 'pass',
    title: '首次初始化临时密码',
    detail: bootstrap ? 'BOOTSTRAP_ADMIN_PASSWORD 当前存在。' : '未设置首次初始化临时密码。',
    nextAction: bootstrap && !allowBootstrap ? '初始化正式管理员密码后移除 BOOTSTRAP_ADMIN_PASSWORD；确需首次初始化时临时设置 PRODUCTION_ENV_ALLOW_BOOTSTRAP=true。' : undefined
  });
}

function checkProviderMode() {
  const mode = env('EXTERNAL_PROVIDER_MODE');
  const dataMode = env('DATA_INGEST_MODE');
  const ready = mode === 'real' || manualDataMode;
  add({
    id: 'provider-mode',
    status: ready ? 'pass' : strict ? 'blocker' : 'warning',
    title: '外部接口模式',
    detail: `EXTERNAL_PROVIDER_MODE=${mode || 'unset'}，DATA_INGEST_MODE=${dataMode || 'unset'}${manualDataMode ? '（CRM/POS接口预留，当前使用CSV/手工录入）' : ''}`,
    nextAction: ready ? undefined : '生产部署真实接口模式必须设置 EXTERNAL_PROVIDER_MODE=real；手工数据阶段设置 DATA_INGEST_MODE=manual。'
  });
}

function checkProviderEnv() {
  providerPrefixes.forEach((prefix, index) => {
    const enabledKey = requiredProviderEnabledKeys[index];
    const urlKey = `${prefix}_PROVIDER_PROXY_URL`;
    const enabled = env(enabledKey) === 'true';
    const url = env(urlKey);
    const nativeWuuxiangCrm = prefix === 'CRM' && hasNativeWuuxiangCrmConfig();
    const nativeWuuxiangPos = prefix === 'POS' && hasNativeWuuxiangPosConfig();
    const providerUrlReady = isHttpsUrl(url) || nativeWuuxiangCrm || nativeWuuxiangPos;
    const manualReserved = manualDataMode && (prefix === 'POS' || prefix === 'CRM');
    add({
      id: enabledKey.toLowerCase(),
      status: enabled || manualReserved ? 'pass' : requireProviders ? 'blocker' : 'warning',
      title: `${prefix} provider运行开关`,
      detail: manualReserved && !enabled ? `${enabledKey}=${env(enabledKey) || 'unset'}，接口预留，待授权参数；当前使用CSV/手工录入。` : `${enabledKey}=${env(enabledKey) || 'unset'}`,
      nextAction: enabled || manualReserved ? undefined : `真实联调前设置 ${enabledKey}=true。`
    });
    add({
      id: urlKey.toLowerCase(),
      status: providerUrlReady || manualReserved ? 'pass' : requireProviders ? 'blocker' : 'warning',
      title: `${prefix} provider代理地址`,
      detail: manualReserved && !providerUrlReady ? '接口预留，待授权参数；当前使用CSV/手工录入。' : nativeWuuxiangCrm ? '已配置吴享CRM原生 crm7api。' : nativeWuuxiangPos ? '已配置吴享POS原生 datatransfer。' : url ? url : `${urlKey} 未配置`,
      nextAction: providerUrlReady || manualReserved ? undefined : prefix === 'CRM' ? `真实联调前设置 HTTPS ${urlKey}，或配置 WUXIANG_CRM_BASE_URL / WUXIANG_CRM_PRODUCT_ID / WUXIANG_CRM_PUBLIC_KEY。` : prefix === 'POS' ? `真实联调前设置 HTTPS ${urlKey}，或配置 WUXIANG_POS_BASE_URL / WUXIANG_POS_APP_ID / WUXIANG_POS_ACCESS_ID / WUXIANG_POS_CENTER_ID。` : `真实联调前设置 HTTPS ${urlKey}。`
    });
  });
}

function checkLlmEnv() {
  const enabled = env('REAL_LLM_PROVIDER_ENABLED') === 'true' || env('AI_PROVIDER') === 'bailian' || env('LLM_PROVIDER') === 'bailian';
  const key = env('BAILIAN_API_KEY') || env('ALIYUN_BAILIAN_API_KEY') || env('DASHSCOPE_API_KEY');
  const baseUrl = env('BAILIAN_OPENAI_BASE_URL') || env('BAILIAN_OPENAI_COMPATIBLE_URL') || env('DASHSCOPE_BASE_URL');
  const model = env('BAILIAN_MODEL') || env('DASHSCOPE_MODEL') || env('AI_MODEL');
  add({
    id: 'real-llm-provider-enabled',
    status: enabled ? 'pass' : strict ? 'blocker' : 'warning',
    title: 'AI大模型Provider运行开关',
    detail: `REAL_LLM_PROVIDER_ENABLED=${env('REAL_LLM_PROVIDER_ENABLED') || 'unset'}，AI_PROVIDER=${env('AI_PROVIDER') || 'unset'}`,
    nextAction: enabled ? undefined : '正式AI助手和销售训练建议必须设置 REAL_LLM_PROVIDER_ENABLED=true 或 AI_PROVIDER=bailian。'
  });
  add({
    id: 'bailian-api-key',
    status: key && !isPlaceholder(key) ? 'pass' : strict ? 'blocker' : 'warning',
    title: '阿里云百炼API Key',
    detail: key && !isPlaceholder(key) ? `BAILIAN_API_KEY 已配置，长度 ${key.length}。` : 'BAILIAN_API_KEY 未配置或仍是占位值。',
    nextAction: key && !isPlaceholder(key) ? undefined : '把百炼 API Key 配置到后端环境变量或密钥系统，不要写入前端。'
  });
  add({
    id: 'bailian-openai-base-url',
    status: baseUrl && isHttpsUrl(baseUrl) ? 'pass' : strict ? 'blocker' : 'warning',
    title: '百炼OpenAI兼容地址',
    detail: baseUrl || 'BAILIAN_OPENAI_BASE_URL 未配置',
    nextAction: baseUrl && isHttpsUrl(baseUrl) ? undefined : '配置 HTTPS 百炼 OpenAI兼容 base URL。'
  });
  add({
    id: 'bailian-model',
    status: model && !isPlaceholder(model) ? 'pass' : strict ? 'blocker' : 'warning',
    title: '百炼模型名',
    detail: model || 'BAILIAN_MODEL 未配置',
    nextAction: model && !isPlaceholder(model) ? undefined : '配置 BAILIAN_MODEL，例如 qwen-plus 或百炼控制台给出的模型/应用调用名。'
  });
}

function checkScheduler() {
  const enabled = env('TASK_GENERATION_SCHEDULER_ENABLED');
  add({
    id: 'task-generation-scheduler',
    status: enabled === 'true' ? 'pass' : 'warning',
    title: '后端任务生成调度',
    detail: `TASK_GENERATION_SCHEDULER_ENABLED=${enabled || 'unset'}`,
    nextAction: enabled === 'true' ? undefined : '正式试点建议启用后端任务生成调度，避免依赖人工触发。'
  });
}

function printReport() {
  const blockers = checks.filter((item) => item.status === 'blocker');
  const warnings = checks.filter((item) => item.status === 'warning');
  console.log('\nProduction environment check report');
  console.log(`strict=${strict}, requireProviders=${requireProviders}, allowBootstrap=${allowBootstrap}, dataIngestMode=${env('DATA_INGEST_MODE') || 'unset'}`);
  checks.forEach((item) => {
    const prefix = item.status === 'pass' ? 'PASS' : item.status === 'warning' ? 'WARN' : 'BLOCK';
    console.log(`[${prefix}] ${item.title}: ${item.detail}`);
    if (item.nextAction) console.log(`        next=${item.nextAction}`);
  });
  if (blockers.length > 0) {
    console.error(`\nProduction environment check failed: ${blockers.length} blocker, ${warnings.length} warning.`);
    process.exit(1);
  }
  console.log(`\nProduction environment check passed: ${checks.length} checks, ${warnings.length} warning.`);
}

checkExampleFile();
checkRuntimeMode();
checkDatabaseAndStartupGate();
checkSecret('SESSION_SECRET', 32, '会话签名密钥');
checkSecret('PAYMENT_CALLBACK_TOKEN', 16, '支付回调校验token');
checkSecret('SMS_CALLBACK_TOKEN', 16, '短信回调校验token');
checkSecret('TICNOTE_ANALYSIS_CALLBACK_TOKEN', 16, 'TicNote对话分析回调校验token');
checkBootstrapSafety();
checkProviderMode();
checkProviderEnv();
checkLlmEnv();
checkScheduler();
printReport();
