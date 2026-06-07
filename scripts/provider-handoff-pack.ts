import { mkdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { coreExternalProviders, getExternalProviderContracts } from '../server/providers/externalProviders';

const root = process.cwd();
const reportDir = path.resolve(root, process.env.PROVIDER_HANDOFF_DIR || 'reports');
const jsonFile = path.resolve(reportDir, process.env.PROVIDER_HANDOFF_JSON || 'provider-handoff-pack.json');
const markdownFile = path.resolve(reportDir, process.env.PROVIDER_HANDOFF_MD || 'provider-handoff-pack.md');
const generatedAt = new Date().toISOString();

const envPrefixes: Record<string, string> = {
  POS: 'POS',
  CRM: 'CRM',
  企业微信: 'WECOM',
  TicNote: 'TICNOTE',
  短信: 'SMS',
  支付: 'PAYMENT',
  评价: 'REVIEW'
};

const contracts = getExternalProviderContracts();
const coreContracts = contracts.filter((item) => coreExternalProviders.includes(item.provider));
const reservedContracts = contracts.filter((item) => !coreExternalProviders.includes(item.provider));

function proxyEnv(provider: string) {
  const prefix = envPrefixes[provider] || provider.toUpperCase();
  return {
    enabled: `REAL_${prefix}_PROVIDER_ENABLED`,
    url: `${prefix}_PROVIDER_PROXY_URL`,
    token: `${prefix}_PROVIDER_PROXY_TOKEN`,
    timeout: `${prefix}_PROVIDER_PROXY_TIMEOUT_MS`
  };
}

function providerSection(contract: (typeof contracts)[number]) {
  const env = proxyEnv(contract.provider);
  return [
    `### ${contract.provider}`,
    '',
    `- 接入级别：${contract.tier === 'core' ? '核心接口，正式试点必须接入或明确未启用' : '预留接口，不阻塞核心上线'}`,
    `- 运行开关：\`${env.enabled}=true\``,
    `- 代理地址：\`${env.url}=https://...\``,
    `- 代理Token：\`${env.token}=...\`，仅后端环境变量保存，不进入前端和发布文档`,
    `- 超时配置：\`${env.timeout}=8000\` 或全局 \`PROVIDER_PROXY_TIMEOUT_MS\``,
    `- 必需能力：${contract.requiredCapabilities.map((item) => `\`${item}\``).join('、') || '无'}`,
    `- 可选能力：${contract.optionalCapabilities.map((item) => `\`${item}\``).join('、') || '无'}`,
    `- 配置清单：${contract.configChecklist.join('、')}`,
    `- 入站对象：${contract.inboundObjects.join('、')}`,
    `- 出站动作：${contract.outboundOperations.join('、')}`,
    `- 幂等键：${contract.idempotencyKey}`,
    `- 证据表：${contract.evidenceTables.map((item) => `\`${item}\``).join('、')}`,
    `- 未配置行为：${contract.notConfiguredBehavior}`,
    ''
  ].join('\n');
}

const jsonReport = {
  generatedAt,
  releaseBoundary: '正式前后端壳层已完成；真实 POS、CRM、企业微信、TicNote、短信、支付厂商实现需由 provider proxy 接入。',
  coreProviderCount: coreContracts.length,
  reservedProviderCount: reservedContracts.length,
  coreProviders: coreContracts.map((contract) => ({
    ...contract,
    env: proxyEnv(contract.provider)
  })),
  reservedProviders: reservedContracts.map((contract) => ({
    ...contract,
    env: proxyEnv(contract.provider)
  })),
  requiredCommands: [
    'npm run provider:contract-stub-check',
    'PROVIDER_CONTRACT_STRICT=true *_PROVIDER_PROXY_URL=https://... npm run provider:contract-check',
    'APP_MODE=production VITE_APP_MODE=production DATABASE_URL=postgres://... npm run db:postgres:rehearsal',
    'npm run go-live:target-check'
  ],
	  callbackTokens: ['PAYMENT_CALLBACK_TOKEN', 'SMS_CALLBACK_TOKEN', 'TICNOTE_ANALYSIS_CALLBACK_TOKEN'],
  forbiddenClientSecrets: ['CorpSecret', 'AccessKeySecret', '微信支付密钥', '支付宝私钥', '短信Secret']
};

const markdown = [
  '# 老友批萨 VIP 系统接口交接包',
  '',
  `生成时间：${generatedAt}`,
  '',
  '## 交接结论',
  '',
  '当前系统已经具备正式前后端壳层、PostgreSQL生产仓库、权限脱敏、审计、状态机、交付门禁和 provider proxy 契约。后续真实上线时，第三方团队只需要按本交接包接入 6 个核心 provider proxy，并在目标环境跑严格验收。',
  '',
  '不要把本地 stub、mock 同步或前端演示按钮当作真实接口成功。生产模式下，真实 provider 未配置时必须返回 `NOT_CONFIGURED`，系统仍可通过手动录入、导入和后端业务接口跑销售跟进闭环。',
  '',
  '## 必接核心接口',
  '',
  '| Provider | 必需能力 | 代理地址环境变量 | 运行开关 | 证据表 |',
  '| --- | --- | --- | --- | --- |',
  ...coreContracts.map((contract) => {
    const env = proxyEnv(contract.provider);
    return `| ${contract.provider} | ${contract.requiredCapabilities.join('、')} | \`${env.url}\` | \`${env.enabled}\` | ${contract.evidenceTables.map((item) => `\`${item}\``).join('<br/>')} |`;
  }),
  '',
  '## 统一代理端点',
  '',
  '- `GET /health?provider=...`：连接测试。',
  '- `POST /sync`：POS、CRM、企业微信、TicNote 等同步。',
  '- `POST /wecom/send`：发送企业微信消息或支付链接。',
  '- `POST /sms/send`：发送短信。',
  '- `POST /payment/orders`：创建支付订单。',
  '- `POST /payment/status`：查询支付状态。',
  '',
  '所有会触达客户或创建支付的契约检查请求都必须支持 `dryRun: true`、`contractCheck: true` 和 `idempotencyKey`，代理服务不得在 dry-run 请求中真实发送或收款。',
  '',
  '## 验收命令',
  '',
  '```bash',
  'npm run provider:contract-stub-check',
  '',
  'PROVIDER_CONTRACT_STRICT=true \\',
  'POS_PROVIDER_PROXY_URL=https://... \\',
  'CRM_PROVIDER_PROXY_URL=https://... \\',
  'WECOM_PROVIDER_PROXY_URL=https://... \\',
  'TICNOTE_PROVIDER_PROXY_URL=https://... \\',
  'SMS_PROVIDER_PROXY_URL=https://... \\',
  'PAYMENT_PROVIDER_PROXY_URL=https://... \\',
  'npm run provider:contract-check',
  '',
  'APP_MODE=production \\',
  'VITE_APP_MODE=production \\',
  'DATABASE_URL=postgres://... \\',
  'npm run db:postgres:rehearsal',
  '',
  'npm run go-live:target-check',
  '```',
  '',
  '## 安全边界',
  '',
  '- 前端不得保存或展示 CorpSecret、短信 AccessKeySecret、支付密钥、支付宝私钥。',
  '- provider proxy 负责真实厂商签名、Secret 管理、重试、验签和回调安全。',
  '- 本系统只记录脱敏配置、请求证据、回调证据、失败原因和幂等键。',
  '- 支付成功必须来自 provider 回调或后端查询，前端不能模拟线上支付成功。',
  '- 短信发送前必须校验授权、退订、黑名单、频控、夜间发送和敏感词。',
  '',
  '## Provider 明细',
  '',
  ...coreContracts.map(providerSection),
  reservedContracts.length ? '## 预留接口' : '',
  '',
  ...reservedContracts.map(providerSection)
].join('\n');

mkdirSync(reportDir, { recursive: true });
writeFileSync(jsonFile, `${JSON.stringify(jsonReport, null, 2)}\n`);
writeFileSync(markdownFile, `${markdown}\n`);

console.log('\nProvider handoff pack generated');
console.log(`core=${coreContracts.length}, reserved=${reservedContracts.length}`);
console.log(`json=${path.relative(root, jsonFile)}`);
console.log(`markdown=${path.relative(root, markdownFile)}`);
