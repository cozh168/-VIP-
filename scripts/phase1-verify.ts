import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';

const root = process.cwd();

const testEnv: NodeJS.ProcessEnv = {
  APP_MODE: 'demo',
  VITE_APP_MODE: 'demo',
  NODE_ENV: 'test',
  EXTERNAL_PROVIDER_MODE: 'mock',
  SESSION_SECRET: 'laoyou-phase1-verify-session-secret-20260603',
  REAL_POS_PROVIDER_ENABLED: 'false',
  REAL_CRM_PROVIDER_ENABLED: 'false',
  REAL_WECOM_PROVIDER_ENABLED: 'false',
  REAL_TICNOTE_PROVIDER_ENABLED: 'false',
  REAL_SMS_PROVIDER_ENABLED: 'false',
  REAL_PAYMENT_PROVIDER_ENABLED: 'false',
  REAL_REVIEW_PROVIDER_ENABLED: 'false',
  REAL_LLM_PROVIDER_ENABLED: 'false',
  AI_PROVIDER: ''
};

const buildEnv: NodeJS.ProcessEnv = {
  APP_MODE: 'production',
  VITE_APP_MODE: 'production',
  NODE_ENV: 'production',
  EXTERNAL_PROVIDER_MODE: 'mock',
  SESSION_SECRET: 'laoyou-phase1-verify-session-secret-20260603',
  REAL_POS_PROVIDER_ENABLED: 'false',
  REAL_CRM_PROVIDER_ENABLED: 'false',
  REAL_WECOM_PROVIDER_ENABLED: 'false',
  REAL_TICNOTE_PROVIDER_ENABLED: 'false',
  REAL_SMS_PROVIDER_ENABLED: 'false',
  REAL_PAYMENT_PROVIDER_ENABLED: 'false',
  REAL_REVIEW_PROVIDER_ENABLED: 'false',
  REAL_LLM_PROVIDER_ENABLED: 'false',
  AI_PROVIDER: ''
};

function run(command: string, args: string[], env: NodeJS.ProcessEnv = {}) {
  const result = spawnSync(command, args, {
    cwd: root,
    stdio: 'inherit',
    shell: process.platform === 'win32',
    env: { ...process.env, ...env }
  });
  if (result.status !== 0) {
    throw new Error(`${command} ${args.join(' ')} failed with code ${result.status ?? 'unknown'}`);
  }
}

function checkFile(relativePath: string) {
  const fullPath = path.join(root, relativePath);
  if (!fs.existsSync(fullPath)) {
    throw new Error(`缺少阶段一文件：${relativePath}`);
  }
}

const steps = [
  { name: 'typecheck:server', run: () => run('npm', ['run', 'typecheck:server']) },
  { name: 'server:test', run: () => run('npm', ['run', 'server:test'], testEnv) },
  { name: 'test', run: () => run('npm', ['run', 'test'], testEnv) },
  { name: 'build', run: () => run('npm', ['run', 'build'], buildEnv) }
];

console.log('阶段一验收：检查必需文件…');
checkFile('.env.pilot.example');
checkFile('docs/dev-setup.md');
checkFile('docs/phase1-checklist.md');
checkFile('docs/phase1-delivery.md');
checkFile('fixtures/phase1/pos-import-sample.csv');
checkFile('fixtures/phase1/crm-import-sample.csv');
checkFile('src/services/lookupService.ts');

const failures: string[] = [];
for (const step of steps) {
  console.log(`\n▶ ${step.name}`);
  try {
    step.run();
    console.log(`✓ ${step.name}`);
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    failures.push(`${step.name}: ${message}`);
    console.error(`✗ ${step.name}: ${message}`);
  }
}

if (failures.length) {
  console.error('\n阶段一验收未通过：');
  failures.forEach((item) => console.error(`- ${item}`));
  process.exit(1);
}

console.log('\n阶段一代码门禁全部通过。请在 production + 后端 API 环境下手工走通：登录 → 客户池 → 任务 → 写跟进 → POS/CRM CSV 导入。');
