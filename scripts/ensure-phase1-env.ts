import { randomBytes } from 'node:crypto';
import { copyFileSync, existsSync, readFileSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';

const root = process.cwd();
const envPath = resolve(root, '.env');
const pilotPath = resolve(root, '.env.pilot.example');

function parseEnv(content: string) {
  const map = new Map<string, string>();
  const lines = content.split(/\r?\n/);
  for (const line of lines) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith('#')) continue;
    const splitAt = trimmed.indexOf('=');
    if (splitAt <= 0) continue;
    map.set(trimmed.slice(0, splitAt).trim(), trimmed.slice(splitAt + 1).trim());
  }
  return map;
}

function serializeEnv(map: Map<string, string>, pilotComments: string) {
  const keys = new Set([...map.keys()]);
  const pilotKeys = parseEnv(pilotComments);
  pilotKeys.forEach((_, key) => keys.add(key));

  const ordered = [
    'APP_MODE',
    'VITE_APP_MODE',
    'NODE_ENV',
    'PORT',
    'SERVE_STATIC_FRONTEND',
    'STATIC_FRONTEND_DIR',
    'SERVER_SQLITE_FILE',
    'ALLOW_TRIAL_DATABASE_IN_PRODUCTION',
    'SESSION_SECRET',
    'SESSION_TTL_SECONDS',
    'PAYMENT_CALLBACK_TOKEN',
    'SMS_CALLBACK_TOKEN',
    'LOGIN_LOCK_THRESHOLD',
    'LOGIN_LOCK_MINUTES',
    'BOOTSTRAP_ADMIN_PASSWORD',
    'EXTERNAL_PROVIDER_MODE',
    'VITE_API_BASE_URL',
    'REAL_LLM_PROVIDER_ENABLED',
    'AI_PROVIDER',
    'BAILIAN_API_KEY',
    'BAILIAN_OPENAI_BASE_URL',
    'BAILIAN_MODEL',
    'BAILIAN_TIMEOUT_MS',
    'TASK_GENERATION_SCHEDULER_ENABLED',
    'TASK_GENERATION_SCHEDULER_INTERVAL_MS'
  ];

  const lines: string[] = [
    '# 阶段一本地验收（由 scripts/ensure-phase1-env.ts 合并生成/补全）',
    '# 首次老板登录可用 BOOTSTRAP_ADMIN_PASSWORD；登录成功后建议删除该行并改正式密码。'
  ];

  const valueFor = (key: string) => {
    const value = map.has(key) ? map.get(key) : pilotKeys.get(key);
    return value === undefined || value === 'undefined' ? '' : value;
  };

  const written = new Set<string>();
  for (const key of ordered) {
    if (!map.has(key)) continue;
    lines.push(`${key}=${valueFor(key)}`);
    written.add(key);
  }
  for (const key of keys) {
    if (written.has(key)) continue;
    lines.push(`${key}=${valueFor(key)}`);
  }
  return `${lines.join('\n')}\n`;
}

const pilotDefaults: Record<string, string> = existsSync(pilotPath)
  ? Object.fromEntries(parseEnv(readFileSync(pilotPath, 'utf8')))
  : {};

const phase1Defaults: Record<string, string> = {
  APP_MODE: 'production',
  VITE_APP_MODE: 'production',
  NODE_ENV: 'production',
  PORT: '8787',
  SERVE_STATIC_FRONTEND: 'true',
  STATIC_FRONTEND_DIR: 'dist',
  SERVER_SQLITE_FILE: './data/laoyou-vip.sqlite',
  ALLOW_TRIAL_DATABASE_IN_PRODUCTION: 'true',
  SESSION_TTL_SECONDS: pilotDefaults.SESSION_TTL_SECONDS || '28800',
  LOGIN_LOCK_THRESHOLD: pilotDefaults.LOGIN_LOCK_THRESHOLD || '5',
  LOGIN_LOCK_MINUTES: pilotDefaults.LOGIN_LOCK_MINUTES || '30',
  EXTERNAL_PROVIDER_MODE: 'mock',
  TASK_GENERATION_SCHEDULER_ENABLED: 'true',
  TASK_GENERATION_SCHEDULER_INTERVAL_MS: pilotDefaults.TASK_GENERATION_SCHEDULER_INTERVAL_MS || '21600000',
  BOOTSTRAP_ADMIN_PASSWORD: 'LaoyouPhase1!2026',
  VITE_API_BASE_URL: ''
};

const existing = existsSync(envPath) ? parseEnv(readFileSync(envPath, 'utf8')) : new Map<string, string>();
const preserveIfSet = ['BAILIAN_API_KEY', 'BAILIAN_OPENAI_BASE_URL', 'BAILIAN_MODEL', 'REAL_LLM_PROVIDER_ENABLED', 'AI_PROVIDER'];

if (existsSync(envPath)) {
  copyFileSync(envPath, resolve(root, '.env.backup-before-phase1'));
}

const merged = new Map(existing);
for (const [key, value] of Object.entries(phase1Defaults)) {
  if (preserveIfSet.includes(key) && merged.get(key)) continue;
  merged.set(key, value);
}

const secret = merged.get('SESSION_SECRET') || '';
if (secret.length < 32 || secret.includes('replace-with')) {
  merged.set('SESSION_SECRET', randomBytes(24).toString('hex'));
}

for (const key of ['PAYMENT_CALLBACK_TOKEN', 'SMS_CALLBACK_TOKEN']) {
  const value = merged.get(key) || '';
  if (value.length < 16 || value.includes('replace-with')) {
    merged.set(key, randomBytes(24).toString('hex'));
  }
}

if (!merged.get('BOOTSTRAP_ADMIN_PASSWORD')) {
  merged.set('BOOTSTRAP_ADMIN_PASSWORD', phase1Defaults.BOOTSTRAP_ADMIN_PASSWORD);
}

writeFileSync(envPath, serializeEnv(merged, existsSync(pilotPath) ? readFileSync(pilotPath, 'utf8') : ''), 'utf8');

console.log('已写入阶段一 .env（原文件备份为 .env.backup-before-phase1）');
console.log('端口: 8787 | SQLite: ./data/laoyou-vip.sqlite');
console.log('首次老板登录: userId=u-boss，密码使用 BOOTSTRAP_ADMIN_PASSWORD（见 .env，勿提交仓库）');
